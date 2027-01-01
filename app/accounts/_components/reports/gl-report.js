import {splitEntry} from '../../../../public/center-allocation.js';
import {dimensionDefinitions,dimensionKey,lineScope} from '../../../../public/accounting-dimensions.js';
import {conversionBasis,ledgerDate,ledgerGroups,ledgerSelections} from '../../../../public/ledger-filters.js';
import {fiscalYearAt,fiscalStart} from '../../../../public/fiscal-year.js';
import {fiscalPeriodAt} from '../../../../public/budget-period.js';
import {accountGroups,accountLabel,accountScope} from '../ledger/account-scope.js';
import {centerScope} from '../ledger/cost-centers.js';
import {dimensionReport} from '../ledger/custom-dimensions.js';
import {ledgerCurrency,ledgerSource} from './gl-source.js';

const endOfMonth = month => new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10);
export function monthEarlier(day) {
  const end=new Date(Date.UTC(+day.slice(0,4),+day.slice(5,7)-1,0)).toISOString().slice(0,10);
  return end.slice(0,8)+(end.slice(8)<day.slice(8)?end.slice(8):day.slice(8));
}
const add = (a,b) => a+b;
const unique = values => [...new Set(values)];
const split = amount => [Math.max(0,amount),Math.max(0,-amount)];
const net = row => row.debit-row.credit;
const empty = () => ({debit:0,credit:0});
const creditAccounts = new Set(['112','211','212']);
const combine = (target,source) => {
  target.debit+=source.debit;
  target.credit+=source.credit;
};
const fxTypes=new Set(['fx_revalue','exchange_gain_loss','exchange_rate_revaluation']);
const isOpening = event => event?.opening || event?.type?.startsWith('open_');

function ledgerFilters({state,params,tr,ledgerDetails,today:ctxToday},from) {
  const chart=state.chartOfAccounts ?? [];
  const nodes=new Map(chart.map(a=>[a.code,a]));
  const categories=(state.professional ?? []).filter(row=>row.kind==='account-category' && !row.disabled && !row.deleted);
  const code=params.get('category');
  const category=categories.find(c=>c.code===code || c.aliases?.includes(code));
  const accounts=new Map(state.trial.filter(r=>!category || category.accounts.includes(r.account))
    .map(r=>[r.account,{...r,label:accountLabel({code:r.account,name:r.name,number:nodes.get(r.account)?.number})}]));
  const groups=Object.entries(accountGroups(tr)).filter(([code])=>!category?.group || code===category.group);
  for (const row of chart)
    if (row.isGroup && (!category?.group || row.group===category.group)) groups.push([row.code,accountLabel(row)]);
  const options=[...groups.map(([code,name])=>[code,tr('مجموعة')+' · '+name]),
    ...Array.from(accounts,([code,row])=>[code,row.label])];
  const extra=ledgerSelections(params.get('glMulti'));
  const flags=new Set((params.get('glFlags') || '').split(',').filter(Boolean));
  const custom=dimensionReport(state,params,tr);
  const filters={...custom.filters};
  const center=params.get('center');
  const centers=(state.setup ?? []).filter(e=>e.type==='cost_center');
  if (center && centers.some(c=>c.ref===center)) filters.center=center;
  if (category) filters.category=category.code;
  const selected=(key,primary)=>unique([...(primary?[primary]:[]),...(extra[key] ?? [])]);
  const account=options.some(([id])=>id===params.get('account')) ? params.get('account') : '';
  const selection=selected('account',account);
  const scope=new Set(selection.flatMap(code=>[...accountScope(chart,code)]));
  // Round the same population before narrowing a trial-balance drill-down
  // to one account. Otherwise a half unit could move to a different ledger.
  const deferAccount=flags.has('trialBasis') && flags.has('closingRate') && selection.length;
  if (selection.length && !deferAccount) for (const key of accounts.keys()) if (!scope.has(key)) accounts.delete(key);
  const centerFilter=selected('center',filters.center);
  const includedCenters=new Set(centerFilter.flatMap(id=>id?[...centerScope(state,id)]:['']));
  const dimensions=dimensionDefinitions(state).map(rule=>[rule,selected(dimensionKey(rule.code),filters[dimensionKey(rule.code)])]);
  const partyKey=params.get('glPartyKey');
  const parties=partyKey?[]:selected('party',params.get('party'));
  const projects=selected('project');
  const start=state.start || state.history[0].month+'-01';
  const limit=endOfMonth(state.month);
  const today=ctxToday?.();
  const last=params.get('glTo') || (today && today<limit ? today : limit);
  // A period cell in a financial statement uses the rate of the report end.
  const asOf=params.get('glRateDate');
  const rateDate=flags.has('closingRate') && ledgerDate(asOf) && asOf>=last && asOf<=limit &&
    (!today || asOf<=today) ? asOf : last;
  const rolling=last===today && !['from','glFrom','glTo','voucher'].some(key=>params.has(key));
  const active=!rolling && !params.has('from') && !params.has('voucher') && fiscalYearAt(state,last);
  const initial=rolling ? monthEarlier(last) : active && active.from===from ? fiscalStart(active) : from+'-01';
  const first=params.get('glFrom') || (initial<start ? start : initial);
  if (rolling) from=first.slice(0,7);
  const year=flags.has('trialBasis') ? fiscalPeriodAt(state,first) : fiscalYearAt(state,first);
  const bookDefault=state.professional?.find(r=>r.kind==='dimension' && r.code==='book' && !r.disabled)?.defaultRef;
  const voucher=params.get('voucher') || '', day=params.get('day'), against=params.get('against') || '';
  // Explicit source-document links must continue to show all their legs.
  if (ledgerDetails && bookDefault && !voucher && !filters.book && !flags.has('allBooks')) flags.add('defaultBook');
  const group=ledgerGroups.includes(params.get('groupBy')) ? params.get('groupBy') : 'consolidated';
  const partyType=params.get('partyType') || '';
  const fx=ledgerCurrency(state);
  const wallet=state.fx?.accounts?.find(row=>row.ref===params.get('fxAccount'));
  const currency=params.get('glCurrency') || (wallet && !flags.has('company') ? wallet.currency : fx.base);
  const originalWallet=wallet && currency===wallet.currency && !flags.has('closingRate');
  const detailed=!!(ledgerDetails || params.has('groupBy') || flags.size || params.has('against') ||
    params.has('glCurrency') || params.has('glFrom') || params.has('glMulti') || partyType) && !flags.has('compact');
  let error='';
  if (!ledgerDate(first) || !ledgerDate(last) || first>last || last>limit || first<start || today && last>today)
    error=tr('اختر فترة صحيحة ضمن تواريخ الدفتر.');
  else if (code && !category) error=tr('تصنيف الحساب')+' · '+tr('غير متاح');
  else if (group==='account' && selection.some(id=>!groups.some(([key])=>key===id)))
    error=tr('للتجميع حسب الحساب اختر مجموعة حسابات أو جميع الحسابات.');
  else if (group==='voucher' && voucher)
    error=tr('أزل رقم السند أو اختر التجميع الموحّد حسب السند.');
  else if (flags.has('company') && currency!==fx.base)
    error=tr('اختر عملة الشركة عند تفعيل عرض المبالغ بعملة الشركة.');
  else if (flags.has('defaultBook') && bookDefault && filters.book && filters.book!==bookDefault)
    error=tr('ألغِ تضمين الدفتر الافتراضي لاختيار دفتر مالي مختلف.');
  else if (params.get('fxAccount') && !wallet)
    error=tr('حساب العملة')+' · '+tr('غير متاح');
  else if (!fx.currencies.includes(currency))
    error=tr('لا يوجد سعر صرف لعملة العرض حتى نهاية الفترة.');
  return {from,first,last,rateDate,start,limit,year,rolling,category,categories,options,account,accounts,selection,extra,flags,
    accountScope:deferAccount?scope:null,
    filters,dimensions,custom,centers,includedCenters,parties,partyKey,projects,bookDefault,partyType,group,fx,currency,
    detailed,voucher,day,against,wallet,originalWallet,error};
}

// Allocate before filtering a single center. New snapshots split transaction
// units directly. Historical snapshots used the proportions of rounded book amounts.
function scopedLines(entry,source,allocate) {
  const lines=entry.lines.map((line,index)=>{
    const meta=source(entry,line,index);
    return {...line,index,meta,transactionDebit:meta.transactionDebit,transactionCredit:meta.transactionCredit};
  });
  if (!allocate) return lines.map(line=>({line,part:{...entry,...lineScope(entry,line)},meta:line.meta}));
  const pieces=splitEntry({...entry,lines});
  const distributed=new Map();
  return pieces.flatMap(part=>part.lines.map(line=>{
    const {meta,index}=line;
    if (Object.hasOwn(part,'allocationSource')) return {line,part,meta:{...meta,
      transactionDebit:line.transactionDebit,transactionCredit:line.transactionCredit}};
    const whole=entry.lines[index].debit || entry.lines[index].credit;
    const amount=line.debit || line.credit;
    if (whole===amount || !whole) return {line,part,meta};
    const prior=distributed.get(index) ?? 0;
    distributed.set(index,prior+amount);
    const share=value=>{
      const cumulative=n=>Number((BigInt(value || 0)*BigInt(n)+BigInt(whole)/2n)/BigInt(whole));
      return cumulative(prior+amount)-cumulative(prior);
    };
    return {line,part,meta:{...meta,transactionDebit:share(meta.transactionDebit),transactionCredit:share(meta.transactionCredit)}};
  }));
}

function matches(f,row) {
  const {book,center,dimensions,project,meta}=row;
  if (!f.accounts.has(row.account)) return false;
  if (f.wallet && (row.account!=='FX1' || row.movement?.fxAccount!==f.wallet.ref)) return false;
  if (f.includedCenters.size && !f.includedCenters.has(center || '')) return false;
  if (f.flags.has('defaultBook')) {
    if (book && book!==(f.filters.book || f.bookDefault)) return false;
  } else if (f.flags.has('commonBook')) {
    if (book && book!==f.filters.book) return false;
  } else if (f.filters.book && book!==f.filters.book) return false;
  if (f.projects.length && !f.projects.includes(project)) return false;
  if (f.dimensions.some(([rule,values])=>values.length && !values.includes(dimensions?.[rule.code] || ''))) return false;
  if (f.partyType && f.partyType!==meta.partyType) return false;
  if (f.partyKey ? f.partyKey!==meta.partyKey : f.parties.length && !f.parties.includes(meta.party)) return false;
  if (f.group==='party' && !f.partyType && !['supplier','customer'].includes(meta.partyType)) return false;
  if (f.against && f.against!==meta.againstVoucher) return false;
  if (f.flags.has('ignoreFx') && (fxTypes.has(meta.voucherCode) || fxTypes.has(meta.subtypeCode))) return false;
  if (f.flags.has('ignoreNotes') && meta.systemNote && (!f.partyKey || row.date>=f.first)) return false;
  if (row.periodClosing && f.flags.has(row.opening?'noPriorClosing':'noCurrentClosing')) return false;
  if (!f.flags.has('unclosed') && f.year && row.date<fiscalStart(f.year) &&
      ['expense','income'].includes(f.accounts.get(row.account).group)) return false;
  return true;
}

function convert(row,f) {
  if (f.currency===f.fx.base) return row;
  if (f.originalWallet) {
    // Revaluations change carrying amounts, never the balance in wallet units.
    const units=row.movement.units ? row.meta.transactionDebit-row.meta.transactionCredit : 0;
    return {...row,debit:Math.max(0,units),credit:Math.max(0,-units)};
  }
  const {meta}=row;
  const original=f.useOriginal && meta.transactionCurrency===f.currency;
  return {...row,debit:original?meta.transactionDebit:f.fx.convert(row.debit,f.currency,f.rateDate),
    credit:original?meta.transactionCredit:f.fx.convert(row.credit,f.currency,f.rateDate)};
}

export function merge(list,f) {
  if (f.group!=='consolidated') return list;
  const result=new Map();
  for (const row of list) {
    const {date,ref,account,lineNo,meta,center,book,dimensions,project}=row;
    // Numbered cash legs must remain individually traceable to bank matches.
    const key=JSON.stringify([date,meta.voucherCode,ref,account,meta.partyType,meta.partyKey || meta.party,meta.transactionCurrency,
      lineNo,row.cancelled,book,...(f.flags.has('noDimensions')?[]:[center,project,Object.entries(dimensions ?? {}).sort()])]);
    const current=result.get(key);
    if (!current) {
      result.set(key,{...row,meta:{...meta},againstRefs:new Set([meta.againstVoucher].filter(Boolean))});
      continue;
    }
    combine(current,row);
    current.meta.transactionDebit+=meta.transactionDebit;
    current.meta.transactionCredit+=meta.transactionCredit;
    if (meta.againstVoucher) current.againstRefs.add(meta.againstVoucher);
    current.meta.againstVoucher=[...current.againstRefs].join('، ');
    for (const name of ['billNo','remarks']) if (meta[name] && meta[name]!==current.meta[name])
      current.meta[name]=[current.meta[name],meta[name]].filter(Boolean).join(' · ');
    current.against=unique([...current.against,...row.against]);
    if (f.flags.has('net') && (creditAccounts.has(account) || f.partyAccounts.has(account))) {
      [current.debit,current.credit]=split(net(current));
      [current.meta.transactionDebit,current.meta.transactionCredit]=split(current.meta.transactionDebit-current.meta.transactionCredit);
    }
  }
  return [...result.values()];
}

export function arrange(rows,f) {
  const grouped=['voucher','account','party'].includes(f.group);
  const buckets=new Map();
  const total=empty(), balances=new Map(), openings=new Map();
  const key=row=>{
    if (f.group==='party') return JSON.stringify([row.meta.partyType,row.meta.partyKey || row.meta.party]);
    if (f.group==='voucher') return JSON.stringify([row.meta.voucherCode,row.meta.voucherRef || row.ref]);
    return row.account;
  };
  const movements=[];
  for (const row of rows) {
    const id=key(row);
    if (!buckets.has(id)) buckets.set(id,{first:row,rows:[],opening:0,closing:0,...empty()});
    const bucket=buckets.get(id);
    if (row.opening) {
      bucket.opening+=net(row);
      openings.set(id,bucket.opening);
    }
    if (!row.cancelled) {
      bucket.closing+=net(row);
      balances.set(id,bucket.closing);
    }
    // A link from a voucher keeps the actual account balance after that
    // movement, even when other movements aren't part of the printed list.
    if (row.opening || f.voucher && (f.voucher!==row.ref && f.voucher!==row.meta.voucherRef ||
        f.day && f.day!==row.date)) continue;
    if (!row.cancelled) {
      combine(bucket,row);
      combine(total,row);
    }
    row.balance=row.cancelled ? null : bucket.closing;
    bucket.rows.push(row);
    movements.push(row);
  }
  const summary=(kind,bucket)=>({kind,first:bucket.first,
    debit:kind==='subtotal'?bucket.debit:null,credit:kind==='subtotal'?bucket.credit:null,
    balance:kind==='group'?null:kind==='subtotal'?net(bucket):kind==='opening'?bucket.opening:bucket.closing});
  const items=[];
  if (grouped) {
    const groups=[...buckets.values()];
    if (f.group==='account') groups.sort((a,b)=>a.first.account.localeCompare(b.first.account,undefined,{numeric:true}));
    if (f.group==='voucher') groups.sort((a,b)=>a.first.date.localeCompare(b.first.date) ||
      a.first.meta.voucherCode.localeCompare(b.first.meta.voucherCode) || a.first.ref.localeCompare(b.first.ref));
    for (const bucket of groups) {
      if (!bucket.rows.length && (!bucket.opening || f.voucher || f.group==='voucher')) continue;
      const withBalance=f.group!=='voucher' && !f.voucher;
      items.push(summary('group',bucket));
      if (withBalance && !f.flags.has('noOpening')) items.push(summary('opening',bucket));
      items.push(...bucket.rows,summary('subtotal',bucket));
      if (withBalance) items.push(summary('closing',bucket));
    }
  } else {
    if (!f.voucher && !f.flags.has('noOpening')) for (const account of f.accounts.keys()) {
      const value=openings.get(account) ?? 0;
      if (value || f.selection.includes(account)) items.push({kind:'opening',account,balance:value});
    }
    items.push(...movements);
  }
  const debit=[...balances.values()].map(n=>Math.max(0,n)).reduce(add,0);
  const credit=[...balances.values()].map(n=>Math.max(0,-n)).reduce(add,0);
  const opening=[...openings.values()].reduce(add,0);
  return {items,total:{...total,opening,closing:debit-credit,closingDebit:debit,closingCredit:credit},
    count:movements.length};
}

// Convert cumulative totals on each side, keeping opening and movements
// separate. Individual shares sum to the exact rounded company-side total.
function trialConversion(lines,f) {
  const totals=[0,0,0,0], converted=[0,0,0,0];
  return lines.map(row=>{
    if (row.cancelled) return convert(row,f);
    const side=row.debit?'debit':'credit';
    const i=(row.opening?0:2)+(row.debit?0:1);
    totals[i]+=row[side];
    const next=f.fx.convert(totals[i],f.currency,f.rateDate);
    const amount=next===null?null:next-converted[i];
    converted[i]=next;
    return {...row,[side]:amount};
  });
}

function conversionScope(ctx,f) {
  if (!f.flags.has('trialBasis') || !f.flags.has('closingRate')) return f;
  const basis=conversionBasis(ctx.params.get('glBasis'));
  if (!basis || basis.first>f.first || basis.first<f.start) return f;
  // A cumulative balance-sheet cell narrows the statement by dimension and
  // end date only. Keep its opening boundary fixed for the two rounding pools.
  if (!f.flags.has('noOpening') && (!f.flags.has('unclosed') || basis.first!==f.first ||
      !(f.flags.has('showOpening') || f.flags.has('noPriorClosing') && f.flags.has('noCurrentClosing')))) return f;
  const params=new URLSearchParams(ctx.params);
  params.set('glFrom',basis.first);
  params.set('glTo',f.rateDate);
  if (basis.key) {
    const multi={...f.extra};
    if (basis.primary) params.set(basis.key,basis.primary);
    else params.delete(basis.key);
    if (basis.values.length) multi[basis.key]=basis.values;
    else delete multi[basis.key];
    params.set('glMulti',JSON.stringify(multi));
  }
  return ledgerFilters({...ctx,params},basis.first.slice(0,7));
}

export function ledgerPostings(ctx,from) {
  const {state,tr,TYPE}=ctx;
  const f=ledgerFilters(ctx,from);
  const scope=conversionScope(ctx,f);
  f.partyAccounts=new Set((state.chartOfAccounts ?? []).filter(a=>['Payable','Receivable'].includes(a.accountType)).map(a=>a.code));
  const source=ledgerSource(state,tr,TYPE,f.last);
  const events=new Map(state.events.map(event=>[event.ref,event]));
  const walletMovements=new Map((state.fx?.movements ?? []).map(m=>[m.ref,m]));
  const candidates=[], partyChoices=new Map(), projectChoices=new Map();
  const taxByRef=new Map((state.taxDocuments?.rows ?? []).filter(r=>r.buyerTaxId && r.status!=='rejected')
    .map(r=>[r.ref,r]));
  const partyTax=new Map();
  const entries=[...state.journal];
  if (f.flags.has('cancelled')) entries.push(...(state.cancelledLedger ?? []));
  entries.sort((a,b)=>a.date.localeCompare(b.date));
  const projectRule=f.dimensions.find(([rule])=>rule.code.toUpperCase()==='PROJECT' || rule.name==='المشروع')?.[0];
  f.projectRule=projectRule;
  const projects=new Map((state.assets ?? []).map(a=>[a.code,a.name]));
  const allocated=f.includedCenters.size || f.detailed && !f.flags.has('noDimensions');
  for (const entry of entries) {
    const {ref,date,cancelled,voidReason}=entry;
    const raw=entry.event ?? events.get(ref);
    const event=raw?.date===date?raw:null;
    const projectAsset=event?.type==='asset'?event.code:event?.asset;
    // Cash-flow drill-downs must exclude opening vouchers dated inside
    // the period even when the ledger's opening balance is suppressed.
    if (f.flags.has('skipOpening') && isOpening(event)) continue;
    const opening=date<scope.first || (isOpening(event) && f.voucher!==ref && !f.flags.has('showOpening') &&
      !f.flags.has('noOpening'));
    const sides=[true,false].map(debit=>unique(entry.lines.filter(line=>Boolean(line.debit)===debit).map(l=>l.account)));
    for (const {line,part,meta} of scopedLines(entry,source,allocated)) {
      const {account,lineNo,debit,credit}=line;
      const {center,book,dimensions,flock}=part;
      const project=part.project || dimensions?.[projectRule?.code] || event?.project || projectAsset || '';
      if (project) projectChoices.set(project,projectRule?.options.find(o=>o.code===project)?.name || projects.get(project) || project);
      if (meta.party) {
        partyChoices.set(JSON.stringify([meta.partyType,meta.party]),[meta.partyType,meta.party]);
        // Statement links carry an immutable key. The controls display the
        // current localized label, including any duplicate-name suffix.
        if (f.partyKey && meta.partyKey===f.partyKey && meta.partyType===f.partyType)
          f.extra.party=f.parties=[meta.party];
        const tax=taxByRef.get(meta.partyRef);
        if (tax && !cancelled && meta.partyType==='customer' && f.parties.includes(meta.party)) partyTax.set(tax.buyerTaxId,tax);
      }
      if (f.error || date>scope.last || opening && (cancelled || f.flags.has('noOpening'))) continue;
      const row={ref,date,desc:entry.desc,linked:!!event && !cancelled,account,lineNo,debit,credit,center,book,
        periodClosing:entry.periodClosing || meta.subtypeCode==='period_closing',
        dimensions,flock,project,meta,cancelled,voidReason,opening,against:sides[debit || meta.transactionDebit?1:0],
        originalName:entry.accountNames?.[account],movement:entry.movement ?? walletMovements.get(ref)};
      if (matches(scope,row)) candidates.push(row);
    }
  }
  // Apply one valuation basis to the whole report. Mixing historical amounts
  // with closing rates on the opposite side would create spurious differences.
  const active=candidates.filter(row=>!row.cancelled);
  f.useOriginal=!f.flags.has('closingRate') && active.length>0 &&
    active.every(row=>row.meta.transactionCurrency===f.currency);
  if (!f.error && f.currency!==f.fx.base && !f.originalWallet && !f.fx.quote(f.currency,f.rateDate) &&
      (!f.useOriginal || candidates.some(row=>row.meta.transactionCurrency!==f.currency)))
    f.error=tr('لا يوجد سعر صرف لعملة العرض حتى نهاية الفترة.');
  const converted=f.error?[]:f.flags.has('trialBasis') && f.flags.has('closingRate') && f.currency!==f.fx.base ?
    trialConversion(candidates,f) : candidates.map(row=>convert(row,f));
  if (converted.some(row=>!Number.isSafeInteger(row.debit) || !Number.isSafeInteger(row.credit)))
    f.error=tr('راجع مبلغ بند القيد وسعر صرفه.');
  const postings=f.error?[]:scope!==f || f.accountScope?converted.filter(row=>
    (!f.accountScope || f.accountScope.has(row.account)) &&
    (scope===f || (row.opening || row.date>=f.first) && row.date<=f.last && matches(f,row))):converted;
  return {...f,postings,partyChoices:[...partyChoices.values()],projectChoices:[...projectChoices],
    partyTax:f.parties.length===1 && f.partyType==='customer' && partyTax.size===1 ? [...partyTax.values()][0] : null,
    numbered:postings.some(r=>r.lineNo),fxPrecision:f.fx.precision(f.currency)};
}

export function generalLedger(ctx,from) {
  const {postings,...f}=ledgerPostings(ctx,from);
  return {...f,...arrange(merge(postings,f),f)};
}
