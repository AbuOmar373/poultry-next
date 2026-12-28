import {compute, date, dayNo, fail} from './engine.mjs';
import {invoiceReferences, validateInvoiceDate} from './sales-bulk.mjs';
import {cashSettlementAmounts, minorUnits} from '../public/invoice-currency.js';

const invalid = () => fail('اختر فواتير شراء لها رصيد مستحق.');
function add(a,b) {
  if (!Number.isSafeInteger(a+b)) fail('تجاوز حد الدقة الحسابية');
  return a+b;
}

// The report can show a historical balance, multiple installments or a
// dimension's share. Only the live, full purchase invoice is a payment target.
function plan(data,through,day,refs,retries,decimal) {
  const ledger = compute(data,through);
  const events = new Map(data.events.map(e=>[e.ref,e]));
  const policy = data.professional.find(row=>row.kind==='policy' && !row.disabled);
  const method = events.get(policy?.paymentMode);
  const paymentMode = method?.type==='payment_mode' && method.date<=day ? method.ref : undefined;
  const cashAccount = (paymentMode && method.defaultAccount) || data.accountingSettings.cashAccount;
  const bills = new Map(ledger.invoices.filter(i=>i.side==='ap').map(i=>[i.ref,i]));
  const held = new Set(data.purchaseHolds.filter(h=>!h.releaseDate || h.releaseDate>day).map(h=>h.invoice));
  const pending = new Set(data.paymentDrafts.filter(d=>d.type==='pay' && !retries.has(d.ref))
    .flatMap(d=>d.entries.map(e=>e.invoice)));
  const transfers = new Set(data.journalEntries.filter(j=>j.voucherType==='intercompany').map(j=>j.ref));
  const rates = new Map();
  for (const rate of ledger.fx.rates) {
    if (rate.date>day || !['market','buy'].includes(rate.purpose)) continue;
    if (policy?.enforceFreshRates && dayNo(day)-dayNo(rate.sourceDate || rate.date)>policy.staleDays) continue;
    const prior = rates.get(rate.currency);
    if (!prior || prior.date<rate.date || (prior.date===rate.date && rate.purpose==='buy'))
      rates.set(rate.currency,rate);
  }
  const groups = new Map(), excluded = [];
  for (const ref of refs) {
    const event = events.get(ref), bill = bills.get(ref);
    const exclude = reason => excluded.push({ref,reason});
    if (event?.type==='debit_note' || event?.type==='return_item') {exclude('debit');continue;}
    if (transfers.has(ref)) {exclude('internal');continue;}
    if (event?.type!=='purchase' || !bill) {exclude('unavailable');continue;}
    if (bill.date>day) {exclude('date');continue;}
    if (bill.balance<=0 || (bill.foreign && bill.foreign.balance<=0)) {exclude('paid');continue;}
    if (held.has(ref)) {exclude('hold');continue;}
    if (pending.has(ref)) {exclude('draft');continue;}
    const currency = bill.foreign?.currency ?? data.baseCurrency;
    const precision = bill.foreign?.precision ?? data.basePrecision;
    const amount = bill.foreign?.balance ?? bill.balance;
    const quote = bill.foreign && rates.get(currency);
    // One payment entry accepts a single invoice currency and one quote.
    // Round each leg as the posting engine will, not the aggregate.
    const payment = bill.foreign
      ? quote && cashSettlementAmounts(bill,amount,minorUnits(quote.fxRate,6),0,data.basePrecision)?.paymentAmount
      : bill.balance;
    if (!payment) {exclude('rate');continue;}
    const id = JSON.stringify([bill.party,bill.account,currency]);
    if (!groups.has(id)) groups.set(id,{supplier:bill.party,account:bill.account,currency,precision,
      refs:[],entries:[],amount:0,outstanding:0,paymentAmount:0,...(quote && {rateRef:quote.ref})});
    const group = groups.get(id);
    group.refs.push(ref);
    group.entries.push({invoice:ref,amount:decimal(amount,precision)});
    group.amount = add(group.amount,amount);
    group.outstanding = add(group.outstanding,bill.balance);
    group.paymentAmount = add(group.paymentAmount,payment);
  }
  return {groups:[...groups.values()],excluded,paymentMode,cashAccount};
}

export async function payableDrafts(data,body,{scope,through,signature,editable,decimal,saveDraft}) {
  if (!Array.isArray(body.refs) || !body.refs.length || body.refs.length>10000 ||
      body.refs.some(ref=>typeof ref!=='string' || ref.includes('\0'))) invalid();
  const refs = invoiceReferences('purchase',[...new Set(body.refs.map(ref=>ref.trim()))]).sort();
  const day = date(body.date);
  validateInvoiceDate(data,day);
  const create = body.action==='draftPayables';
  if (create && (typeof body.token!=='string' || !/^[0-9a-f]{64}$/.test(body.token))) invalid();
  const prefix = create && 'AP-'+day.replaceAll('-','')+'-'+body.token.slice(0,16)+'-';
  const retries = new Map(data.paymentDrafts.filter(d=>create && d.ref.startsWith(prefix)).map(d=>[d.ref,d]));
  const {groups,excluded,paymentMode,cashAccount} = plan(data,through,day,refs,retries,decimal);
  const token = signature([scope,day,refs,groups,excluded,paymentMode,cashAccount]);
  if (!create) return {date:day,currency:data.baseCurrency,precision:data.basePrecision,token,
    groups:groups.map(({entries,...group})=>group),excluded};
  // Avoid saving a different allocation from the one reviewed. The request
  // supplies no balances, party identity, account, rate or event payload.
  if (token!==body.token) return null;
  if (!groups.length) invalid();
  const drafts = groups.map((group,index)=>editable({
    type:'pay',ref:prefix+(index+1),date:day,paymentMode,cashAccount,partyRef:group.refs[0],party:group.supplier,
    amount:decimal(group.paymentAmount,data.basePrecision),entries:group.entries,settlementRateRef:group.rateRef,
  }));
  const result = {count:drafts.length,refs:drafts.map(d=>d.ref),alreadySaved:!!retries.size};
  if (retries.size) {
    // Only an exact retry of every still-unmodified draft is successful.
    if (retries.size!==drafts.length || drafts.some(d=>!retries.has(d.ref) ||
        signature(editable(retries.get(d.ref)))!==signature(d))) return null;
    return result;
  }
  for (const draft of drafts) await saveDraft(draft);
  return result;
}
