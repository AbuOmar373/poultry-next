import {advanceControls} from '../../../../public/company-accounts.js';
import {dimensionDefinitions,dimensionKey} from '../../../../public/accounting-dimensions.js';
import {customerFields,supplierFields,customerSelections,statementItems} from '../../../../public/customer-filters.js';
import {ageingRanges,defaultAges} from '../../../../public/receivable-filters.js';
import {ledgerDate,ledgerSelections} from '../../../../public/ledger-filters.js';
import {ledgerPostings,monthEarlier} from '../reports/gl-report.js';
import {dimensions} from '../reports/statement-report.js';
import {invoiceCutoff,partyDirectory} from './statements.js';
import {customerLedger,customerLedgerAccount} from './customer-ledger.js';
import {receivableReport} from './receivable-report.js';
import {payableAdvanceSources} from './receivable-ledger.js';
import {activePurchaseHolds} from './matching.js';

const treeFields=new Set(['customerGroup','territory','salesPerson','supplierGroup']);
const order=(a,b)=>a.localeCompare(b,undefined,{numeric:true});
const hierarchical=value=>value.split('/').map(s=>s.trim()).join(' / ');

// Commercial fields in this application live on invoices. Match parties,
// then include all their payments and opening entries, even those posted
// before the first invoice carrying a sales team or a territory.
function directory(state,report,ledger,tr) {
  const {to,invoiceMap,multi,controls,payable,partyType,side,eligible}=report;
  const commercial=payable?supplierFields:customerFields;
  const records=new Map();
  function add(key,name) {
    if (!records.has(key)) records.set(key,{key,name,tax:new Set(),
      ...Object.fromEntries(commercial.map(field=>[field,new Set()]))});
    return records.get(key);
  }
  // Include manual ledger parties in the same disambiguation pass as
  // invoices so equal display names also get distinct filter labels.
  const parties=[...state.invoices,...state.collections?.advances ?? []].filter(row=>
    row.side===side && (!payable || eligible.has(row.partyKey || row.key || row.party)));
  for (const line of ledger.postings) {
    const {meta}=line;
    if (line.date<=to && controls.has(line.account) && meta.partyType===partyType && meta.party)
      parties.push({ref:line.ref,party:meta.party,partyKey:meta.partyKey});
  }
  for (const row of partyDirectory(parties)) add(row.key,row.name);
  const org=new Map((payable?state.purchaseOrganization:state.salesOrganization)?.map(row=>[row.ref,row]));
  const events=new Map(state.events.map(row=>[row.ref,row]));
  const taxes=payable?null:new Map(state.taxDocuments?.rows?.filter(t=>t.status!=='rejected' && t.buyerTaxId).map(t=>[t.ref,t.buyerTaxId]));
  for (const bill of invoiceMap.values()) {
    if (bill.date>to) continue;
    const row=records.get(bill.partyKey || bill.party);
    const tax=payable?org.get(bill.ref)?.supplierTaxId:taxes.get(bill.ref);
    if (tax) row.tax.add(tax);
    for (const key of commercial) {
      const value=org.get(bill.ref)?.[key] ?? events.get(bill.ref)?.[key];
      if (value) row[key].add(treeFields.has(key)?hierarchical(value):value);
    }
  }
  const fields=Object.fromEntries(commercial.map(key=>[key,new Map()]));
  for (const term of state.setup ?? []) if (term.type==='payment_term')
    fields.termRef.set(term.ref,term.name+' · '+term.ref);
  const keys=new Set();
  for (const row of records.values()) {
    let matches=!multi.party || multi.party.includes(row.key);
    for (const key of commercial) {
      const values=[...row[key]];
      const tree=treeFields.has(key);
      for (let value of values) {
        while (value) {
          if (!fields[key].has(value)) fields[key].set(value,value);
          if (!tree || !value.includes(' / ')) break;
          value=value.slice(0,value.lastIndexOf(' / '));
        }
      }
      if (multi[key] && !multi[key].some(id=>id?
          values.some(value=>value===id || tree && value.startsWith(id+' / ')):!values.length)) matches=false;
    }
    if (matches) keys.add(row.key);
  }
  fields.party=new Map([...records].map(([key,row])=>[key,row.name]));
  for (const d of report.dimensions) fields[d.key]=new Map(d.options.map(([key,name])=>[key,name]));
  const options={};
  for (const [key,values] of Object.entries(fields)) {
    for (const id of multi[key] || []) if (id && !values.has(id))
      values.set(id,key==='party'?tr('الطرف غير موجود في الفترة'):id);
    options[key]=[...values].sort((a,b)=>order(a[1],b[1]));
  }
  return {records,options,keys};
}

// Count each invoice once across split lines. Read the advance account
// through the cutoff, since today's unapplied amount can be different.
function outstandingDetails(f) {
  f.totals.count=f.totals.unapplied=f.totals.remaining=0;
  for (const row of f.rows) {
    const refs=new Set();
    row.unapplied=0;
    for (const lines of [row.openingEntries,row.entries]) for (const line of lines) {
      if (f.advanceAccounts.has(line.account)) row.unapplied+=f.payable?line.debit-line.credit:line.credit-line.debit;
      else if (f.invoiceMap.has(line.ref)) refs.add(line.ref);
    }
    row.count=refs.size;
    row.remaining=row.closing+row.unapplied;
    for (const key of ['count','unapplied','remaining']) {
      f.totals[key]+=row[key];
      if (!Number.isSafeInteger(row[key]) || !Number.isSafeInteger(f.totals[key])) throw new RangeError();
    }
  }
}

function receivableScope(f) {
  const {flags,book,account,mode,side}=f;
  const extras=['remarks','terms','future','currency'].filter(k=>flags.has(k) && mode===f.openView);
  if (!account) extras.push(f.partyType==='other'?'employees':'advances');
  if (!flags.has('ignoreFx')) extras.push('revalue');
  return {[side+'Type']:f.partyType,[side+'Date']:f.to,[side+'Basis']:f.basis,[side+'Ranges']:f.ranges.join(','),
    [side+'Flags']:extras.join(','),...(book?{book}:{}),...(account?{account}:{}),
    ...(f.gl.glMulti?{[side+'Multi']:f.gl.glMulti}:{})};
}

// Legacy wages links use the same route and opaque ID as suppliers. Infer
// wages only for an unambiguous single-party link, never from display text.
function payableDirectory(state,params,to,account) {
  const sets={supplier:new Set(),other:new Set()};
  for (const bill of state.invoices) if (bill.side==='ap' && bill.date<=to)
    sets[bill.account==='212'?'other':'supplier'].add(bill.partyKey || bill.party);
  const source=payableAdvanceSources(state,to);
  for (const advance of state.collections?.advances ?? []) if (advance.side==='ap' && advance.date<=to) {
    const employee=source({account:'AD1',ref:advance.ref})?.employee;
    sets[employee?'other':'supplier'].add(advance.key || advance.party);
  }
  const id=params.get('party');
  const wages=account==='212' || !account && sets.other.has(id) && !sets.supplier.has(id);
  const partyType=params.get('csType') || (wages?'other':'supplier');
  return {partyType,eligible:sets[partyType]};
}

export function customerReport(ctx) {
  const {state,tr,params}=ctx;
  const payable=ctx.view==='suppliers';
  const side=payable?'ap':'ar',advanceAccount=payable?'AD1':'AD2',openView=statementItems(payable);
  const today=ctx.today?.() || state.month+'-01';
  const limit=invoiceCutoff({...ctx,month:state.month,today:()=>today});
  const to=params.get('glTo') || limit;
  const mode=params.get('csMode') || (params.has('party')?'ledger':'summary');
  // Preserve the full history on old links from invoices and payment vouchers.
  const first=params.get('period')==='month'?to.slice(0,7)+'-01':
    params.get('period')==='all' || params.has('party')?state.start:monthEarlier(ledgerDate(to)?to:limit);
  const from=params.get('glFrom') || (first<state.start?state.start:first);
  const book=params.get('book') || '',account=params.get('account') || '';
  const flags=new Set((params.get('csFlags') || '').split(',').filter(Boolean));
  const basis=params.get('arBasis')==='posting'?'posting':payable && params.get('arBasis')==='bill'?'bill':'due';
  const ranges=ageingRanges(params.get('arRanges') || state.accountingSettings?.ageingRange);
  const multi=customerSelections(params.get('csMulti'),payable);
  const invalidSelection=params.has('csMulti') && !Object.keys(multi).length;
  const extra={};
  for (const key of ['party','center','project',...dimensionDefinitions(state).map(d=>dimensionKey(d.code))]) {
    if (params.get(key)) multi[key]=[...new Set([params.get(key),...multi[key] ?? []])];
    if (key!=='party' && multi[key]) extra[key]=multi[key];
  }
  const glFlags=['unclosed','allBooks'];
  if (flags.has('ignoreFx')) glFlags.push('ignoreFx');
  if (mode==='ledger') for (const flag of ['showOpening','transaction','remarks','net'])
    if (flags.has(flag)) glFlags.push(flag);
  const currency=mode==='ledger' && params.get('glCurrency');
  if (currency) glFlags.push('closingRate');
  const gl={glFrom:from,glTo:to,glFlags:glFlags.join(','),...(book?{book}:{}),...(currency?{glCurrency:currency}:{})};
  if (Object.keys(extra).length) gl.glMulti=JSON.stringify(extra);
  const ledger=ledgerPostings({...ctx,params:new URLSearchParams(gl)},from.slice(0,7));
  const {partyType,eligible}=payable?payableDirectory(state,params,to,account):{partyType:'customer'};
  const advanceAccounts=advanceControls(state,payable);
  const controls=customerLedgerAccount(state,payable);
  if (payable) for (const code of controls)
    if (!advanceAccounts.has(code) && (code==='212')!==(partyType==='other')) controls.delete(code);
  const books=(state.setup ?? []).filter(t=>t.type==='finance_book');
  const invoiceMap=new Map(state.invoices.filter(row=>row.side===side && row.date<=to &&
    (!payable || (row.account==='212')===(partyType==='other'))).map(b=>[b.ref,b]));
  const f={from,to,today,limit,account,book,books,mode,multi,flags,basis,ranges:ranges || defaultAges,controls,
    side,payable,partyType,eligible,advanceAccount,advanceAccounts,openView,holds:payable && activePurchaseHolds(state,to),
    invoiceMap,dimensions:dimensions(state,ledger,tr),groupBy:params.get('groupBy') || 'consolidated',
    base:ledger.currency,currencies:ledger.fx.currencies,precision:ledger.fxPrecision,gl,rows:[],groups:[],error:ledger.error};
  Object.assign(f,directory(state,f,ledger,tr));
  if (params.has('csInvalid') || invalidSelection ||
      gl.glMulti && !Object.keys(ledgerSelections(gl.glMulti)).length ||
      [...params.keys()].some(key=>key.startsWith('dimension-') && !Object.hasOwn(f.options,key)) ||
      Object.keys(multi).some(key=>!Object.hasOwn(f.options,key))) f.error=tr('راجع فلاتر كشف الحساب ثم أعد المحاولة.');
  else if (account && (!controls.has(account) || advanceAccounts.has(account))) f.error=tr('لا توجد حسابات مطابقة');
  else if (book && !books.some(b=>b.ref===book)) f.error=tr('راجع الدفتر المالي المحدد.');
  else if (!ranges) f.error=tr('أدخل حدودًا متزايدة للأعمار وافصل بينها بفواصل.');
  else if (multi.party?.some(id=>!f.records.has(id))) f.error=tr('الطرف غير موجود في الفترة');
  if (f.error) return f;
  f.arParams=receivableScope(f);
  if (account) gl.account=account;
  if (flags.has('ignoreNotes')) gl.glFlags+=',ignoreNotes';
  try {
    if (mode!==openView) {
      Object.assign(f,customerLedger(state,ledger.postings,{from,to,account,keys:f.keys,payable,partyType,
        ignoreNotes:flags.has('ignoreNotes'),showOpening:mode==='ledger' && flags.has('showOpening')}));
      if (mode==='summary') outstandingDetails(f);
      if (mode==='ledger' && multi.party?.length!==1) f.rows=f.rows.filter(row=>row.entries.length);
      for (const row of f.rows) {
        row.name=f.records.get(row.key)?.name || row.party;
        row.partyType=partyType;
      }
      f.rows.sort((a,b)=>order(a.name,b.name));
    }
    if (mode!=='ledger' || flags.has('ageing')) {
      f.ar=receivableReport({...ctx,view:openView,params:new URLSearchParams(f.arParams)},{
        ignoreNotesFrom:flags.has('ignoreNotes')?from:null,keys:f.keys,
        ledger:mode==='summary'?ledger:undefined,
      });
      if (f.ar.error) return {...f,error:f.ar.error};
      f.groups=f.ar.groups;
      f.byParty=new Map();
      for (const group of f.groups) {
        const {partyKey}=group.total;
        group.total.party=f.records.get(partyKey)?.name || group.total.party;
        f.byParty.set(partyKey,group);
      }
      f.groups.sort((a,b)=>order(a.total.party,b.total.party) || order(a.total.currency,b.total.currency));
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    f.error=tr('تجاوز مجموع الأرصدة دقة الحساب.');
  }
  return f;
}
