import {advanceControls} from '../../../../public/company-accounts.js';
import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {ageingSide,ageingRanges,receivableSelections,defaultAges} from '../../../../public/receivable-filters.js';
import {ledgerDate,ledgerSelections} from '../../../../public/ledger-filters.js';
import {dimensionDefinitions,dimensionKey} from '../../../../public/accounting-dimensions.js';
import {ledgerPostings} from '../reports/gl-report.js';
import {dimensions} from '../reports/statement-report.js';
import {invoiceCutoff} from './statements.js';
import {ageReceivable,receivableTerms} from './receivable-age.js';
import {receivableVouchers,payableAdvanceSources} from './receivable-ledger.js';
import {activePurchaseHolds} from './matching.js';

const salesFields=['customerGroup','territory','salesPerson','salesPartner'];
const dateDiff=(end,start)=>(Date.parse(end)-Date.parse(start))/86400000;
const order=(a,b)=>a.localeCompare(b,undefined,{numeric:true});
const sumFields=['invoiced','credit','paid','outstanding','notDue','totalDue','overdue','future','remaining'];
const byParty=r=>JSON.stringify([r.currency,r.partyType,r.partyKey]);
function add(a,b) {
  const n=(a ?? 0)+b;
  if (!Number.isSafeInteger(n)) throw new RangeError();
  return n;
}

// Compare with all ledger legs for the party in the same account, book
// and dimensions, independently of the invoice filters and aging schedule.
function ledgerBalances(f,state,postings,control) {
  const balances=new Map();
  const original=f.flags.has('currency');
  const advanceAccounts=advanceControls(state,f.payable);
  const advances=!f.account && f.flags.has('advances');
  const advanceSource=f.payable && (advances || f.employees) && payableAdvanceSources(state,f.date);
  const assetBills=new Map(),edits=new Map();
  if (f.payable) {
    const bills=new Map(state.invoices.map(b=>[b.ref,b]));
    for (const event of state.events) {
      if (event.type==='asset') assetBills.set(event.code,bills.get(event.ref));
      if (event.type==='asset_edit') edits.set(event.ref,event.asset);
    }
  }
  for (const line of postings) {
    const {account,meta,debit,credit,cancelled}=line;
    if (cancelled) continue;
    const advance=advanceAccounts.has(account) && advanceSource && advanceSource(line);
    const employee=advance?.employee;
    if (!control.has(account) && !(f.employees && employee) && !(advances && advanceAccounts.has(account))) continue;
    const currency=original && meta.transactionCurrency || f.base;
    const amount=original && meta.transactionCurrency?meta.transactionDebit-meta.transactionCredit:debit-credit;
    const asset=assetBills.get(edits.get(line.ref));
    const partyType=employee || account==='212'?'other':advance?'supplier':meta.partyType || (f.payable?'supplier':'customer');
    const partyKey=advance?.key || asset?.partyKey || asset?.party || meta.partyKey || meta.party || '';
    const key=byParty({currency,partyType,partyKey});
    balances.set(key,add(balances.get(key),f.payable?-amount:amount));
  }
  return balances;
}

function aggregate(rows) {
  const {currency,precision,buckets}=rows[0];
  const total={currency,precision,buckets:buckets.map(()=>0),count:new Set(rows.map(r=>r.ref)).size};
  for (const row of rows) {
    for (const key of sumFields) total[key]=add(total[key],row[key]);
    if (row.discounted) total.discounted=add(total.discounted,row.discounted);
    row.buckets.forEach((n,i)=>total.buckets[i]=add(total.buckets[i],n));
  }
  if (total.discounted) total.netPaid=total.paid-total.discounted;
  return total;
}

function groupsOf(rows,key) {
  const groups=new Map();
  for (const row of rows) {
    const id=key(row);
    if (!groups.has(id)) groups.set(id,[]);
    groups.get(id).push(row);
  }
  return Array.from(groups.values());
}

function documentDetails(state,{date,payable,commercial,organization}) {
  const info=new Map(organization.map(row=>[row.ref,row]));
  const holds=payable && activePurchaseHolds(state,date);
  const notes=new Map();
  for (const d of (payable?state.purchaseReceipts:state.salesDeliveries) ?? []) {
    if (d.cancelled || d.date>date) continue;
    for (const invoice of d.invoices) {
      if (!notes.has(invoice)) notes.set(invoice,[]);
      notes.get(invoice).push(d.ref);
    }
  }
  return row=>{
    const doc=row.event ?? {};
    const fields=info.get(row.ref);
    for (const key of commercial) row[key]=fields?.[key] || doc[key] || '';
    row.termRef=doc.termRef || '';
    row.contact=[doc.contactName,doc.contactPhone].filter(Boolean).join(' · ');
    row.order=(payable?doc.purchaseOrder:doc.customerOrder) || '';
    if (payable) row.hold=holds.get(row.ref);
    row.delivery=notes.get(row.ref) || [];
  };
}

function filterOptions(f,state,ledger,vouchers) {
  const partners=new Map(),data=new Map(f.commercial.map(key=>[key,new Set()]));
  f.partyKinds=new Map();
  const include=(key,party,type)=>{
    partners.set(key,party);
    if (!f.partyKinds.has(key)) f.partyKinds.set(key,new Set());
    f.partyKinds.get(key).add(type);
  };
  for (const row of vouchers) include(row.partyKey,row.party,row.partyType);
  for (const bill of state.invoices ?? []) if (bill.side===f.side && bill.date<=f.date) {
    const key=bill.partyKey || bill.party;
    include(key,bill.party,bill.account==='212'?'other':f.payable?'supplier':'customer');
  }
  for (const record of [...f.organization,...vouchers])
    for (const [key,set] of data) if (record[key]) {
      set.add(record[key]);
      if (key==='supplierGroup') {
        const path=record[key].split(' / ');
        while (path.length>1) {
          path.pop();
          set.add(path.join(' / '));
        }
      }
    }
  const options={party:[...partners].filter(([key])=>key),termRef:(state.setup ?? [])
    .filter(t=>t.type==='payment_term').map(t=>[t.ref,t.name+' · '+t.ref])};
  for (const [key,set] of data) options[key]=[...set].map(id=>[id,id]);
  f.dimensions=dimensions(state,ledger,f.tr);
  for (const d of f.dimensions) options[d.key]=d.options;
  for (const [key,list] of Object.entries(options)) {
    const known=new Set(list.map(([id])=>id));
    for (const id of f.multi[key] ?? []) if (id && !known.has(id)) list.push([id,id]);
    list.sort((a,b)=>order(a[1],b[1]));
  }
  f.options=options;
}

function assemble(f,state,vouchers,balances) {
  const {flags,multi,asOf}=f;
  const matches=(key,id)=>!multi[key]?.length || multi[key].includes(id) ||
    key==='supplierGroup' && multi[key].some(group=>group && id.startsWith(group+' / '));
  const rows=[];
  for (const row of vouchers) {
    if (f.type && row.partyType!==f.type || !matches('party',row.partyKey) ||
        !matches('termRef',row.termRef) || f.commercial.some(key=>!matches(key,row[key]))) continue;
    const parts=flags.has('terms')?receivableTerms(row,state):[row];
    for (const part of parts) {
      if (!part.outstanding && !part.revaluation) continue;
      const aged=ageReceivable(part,f);
      const late=dateDiff(asOf,part.due || part.date)>0 && part.outstanding>0;
      aged.overdue=late?part.outstanding:0;
      const status=part.outstanding<0?(f.payable?'debit':'credit'):part.paid || part.credit?'partial':'unpaid';
      if (f.status && (f.status==='overdue'?!late:f.status==='hold'?!part.hold:f.status!==status)) continue;
      rows.push(aged);
    }
  }
  rows.sort((a,b)=>order(a.currency,b.currency) || (flags.has('group')?order(a.party,b.party):0) ||
    order(a.date,b.date) || order(a.ref,b.ref) || (a.termIndex || 0)-(b.termIndex || 0));
  const totals=groupsOf(rows,r=>r.currency).map(aggregate);
  const groups=groupsOf(rows,byParty).map(items=>{
    const {party,partyType,partyKey}=items[0];
    const total={...aggregate(items),party,partyKey,partyType};
    if (f.summary) {
      for (const key of f.commercial) total[key]=[...new Set(items.map(r=>r[key]).filter(Boolean))].join('، ');
      total.advanceAmount=items.reduce((n,r)=>add(n,r.invoice?0:Math.max(0,r.paid-r.invoiced)),0);
      total.paid=add(total.paid,-total.advanceAmount);
      const currency=totals.find(t=>t.currency===total.currency);
      currency.paid=add(currency.paid,-total.advanceAmount);
      currency.advanceAmount=add(currency.advanceAmount,total.advanceAmount);
      if (balances) {
        total.glBalance=balances.get(byParty(total)) ?? 0;
        total.difference=add(total.outstanding,-total.glBalance);
        currency.glBalance=add(currency.glBalance,total.glBalance);
        currency.difference=add(currency.difference,total.difference);
      }
    }
    return {items,total};
  });
  return {...f,rows,groups,totals};
}

export function receivableReport(ctx,statement={}) {
  const {params,state,tr}=ctx;
  const today=ctx.today?.() || state.month+'-01';
  const limit=invoiceCutoff({...ctx,month:state.month,today:()=>today});
  const side=ageingSide(ctx.view),payable=side==='ap';
  const get=key=>params.get(side+key);
  const date=get('Date') || limit;
  const asOf=get('On')==='today'?today:date;
  const basis=get('Basis')==='posting'?'posting':payable && get('Basis')==='bill'?'bill':'due';
  const flags=new Set((get('Flags') || '').split(',').filter(Boolean));
  const multi=receivableSelections(get('Multi'));
  const ranges=ageingRanges(get('Ranges') || state.accountingSettings?.ageingRange);
  const account=params.get('account') || '';
  const type=get('Type') || '';
  if (type && type!=='customer') delete multi.customerGroup;
  if (type && type!=='supplier') delete multi.supplierGroup;
  const employees=payable && !account && flags.has('employees');
  const book=params.get('book') || '';
  const status=params.get('status') || '';
  const base=baseCurrency(state);
  const deposits=advanceControls(state,payable);
  const accounts=(state.chartOfAccounts ?? []).filter(a=>!a.isGroup && !deposits.has(a.code) && (payable?
    ['211','212'].includes(a.code) || a.accountType==='Payable':a.code==='112' || a.accountType==='Receivable'));
  const books=(state.setup ?? []).filter(t=>t.type==='finance_book');
  const extra={};
  for (const key of ['party','center','project',...dimensionDefinitions(state).map(d=>dimensionKey(d.code))]) {
    const id=params.get(key);
    if (id) multi[key]=[...new Set([id,...multi[key] ?? []])];
    if (key!=='party' && multi[key]) extra[key]=multi[key];
  }
  const ledgerFlags=['unclosed','allBooks'];
  if (!flags.has('revalue')) ledgerFlags.push('ignoreFx');
  const gl={glFrom:state.start,glTo:date,glFlags:ledgerFlags.join(','),...(book?{book}:{})};
  if (Object.keys(extra).length) gl.glMulti=JSON.stringify(extra);
  const through=flags.has('future')?limit:date;
  const ledger=statement.ledger ?? ledgerPostings({...ctx,params:new URLSearchParams({...gl,glTo:through})},state.start.slice(0,7));
  const f={tr,account,accounts,book,books,type,status,flags,date,limit,asOf,basis,multi,base,gl,through,
    side,payable,employees,commercial:payable?['supplierGroup']:salesFields,
    organization:(payable?state.purchaseOrganization:state.salesOrganization) ?? [],
    ranges:ranges || defaultAges,summary:ctx.view?.endsWith('-summary'),today,rows:[],totals:[],groups:[],error:ledger.error};
  if (!ledgerDate(date) || date<state.start || date>limit) f.error=tr('اختر فترة صحيحة ضمن تواريخ الدفتر.');
  else if (!ranges) f.error=tr('أدخل حدودًا متزايدة للأعمار وافصل بينها بفواصل.');
  else if (account && !accounts.some(a=>a.code===account)) f.error=tr('لا توجد حسابات مطابقة');
  else if (book && !books.some(b=>b.ref===book)) f.error=tr('راجع الدفتر المالي المحدد.');
  else if (gl.glMulti && !Object.keys(ledgerSelections(gl.glMulti)).length) f.error=tr('قلّل عدد الاختيارات ثم أعد المحاولة.');
  try {
    const control=new Set(accounts.map(a=>a.code));
    const past=[],later=[];
    for (const line of ledger.postings) {
      if (statement.ignoreNotesFrom && line.date>=statement.ignoreNotesFrom && line.date<=date && line.meta.systemNote) continue;
      if (account && line.account!==account && control.has(line.account)) continue;
      (line.date<=date?past:later).push(line);
    }
    const vouchers=f.error?[]:receivableVouchers(state,past,later,{
      groupVoucher:flags.has('voucher'),partyCurrency:flags.has('currency'),includeAdvances:!account && flags.has('advances'),
      reportDate:date,base,precision:currencyPrecision(state),revalue:flags.has('revalue'),payable,employeeAdvances:employees,
    });
    const enrich=documentDetails(state,f);
    for (const row of vouchers) enrich(row);
    filterOptions(f,state,ledger,vouchers);
    const balances=f.summary && flags.has('glBalance')?ledgerBalances(f,state,past,control):null;
    return assemble(f,state,statement.keys?vouchers.filter(row=>statement.keys.has(row.partyKey)):vouchers,balances);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    filterOptions(f,state,ledger,[]);
    return {...f,error:tr('تجاوز مجموع الأرصدة دقة الحساب.')};
  }
}
