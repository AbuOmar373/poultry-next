import {compute, date, dayNo, fail} from './engine.mjs';
import {invoiceReferences, validateInvoiceDate} from './sales-bulk.mjs';
import {discountedBill,discountPortion,installmentSettlement} from '../public/installment-settlement.js';
import {cashSettlementAmounts, minorUnits} from '../public/invoice-currency.js';

const invalid = () => fail('اختر فواتير شراء لها رصيد مستحق.');
function add(a,b) {
  if (!Number.isSafeInteger(a+b)) fail('تجاوز حد الدقة الحسابية');
  return a+b;
}

// Rows can be repeated by account or dimension, and their displayed
// balance can be historical. Accept identifiers only, never report amounts.
function selectedTerms(refs,rows=[]) {
  if (!Array.isArray(rows) || rows.length>100) invalid();
  const result=new Map();
  for (const row of rows) {
    const {invoice,installmentNo}=row ?? {};
    if (!refs.includes(invoice) || !Number.isSafeInteger(installmentNo) ||
        installmentNo<1 || installmentNo>12) invalid();
    const terms=result.get(invoice) ?? [];
    if (terms.includes(installmentNo)) invalid();
    terms.push(installmentNo);
    result.set(invoice,terms);
  }
  if (refs.length-result.size+rows.length>100) invalid();
  for (const list of result.values()) list.sort((a,b)=>a-b);
  return result;
}

// Reproduce posting in installment order. The last FX payment absorbs
// the remaining carrying amount even if earlier rows rounded up or down.
function priceRows(bill,numbers,day,quote,basePrecision,decimal) {
  const currency=bill.foreign;
  const precision=currency?.precision ?? basePrecision;
  const current={...bill,...(currency && {foreign:{...currency}})};
  const result={entries:[],amount:0,discounted:0,paymentAmount:0,outstanding:0};
  for (const installmentNo of numbers ?? [undefined]) {
    const part=installmentNo?bill.paymentSchedule?.[installmentNo-1]:bill;
    const amount=(part?.foreign ?? part)?.balance;
    if (!amount) fail('راجع القسط المحدد ورصيده والمبلغ بعد خصم السداد المبكر.');
    const selected=installmentSettlement(current,{date:day,amount,installmentNo,basePrecision});
    if (!selected) fail('راجع القسط المحدد ورصيده والمبلغ بعد خصم السداد المبكر.');
    const {net,discounted}=selected;
    const payment = currency ? quote && cashSettlementAmounts(discountedBill(current,amount,discounted),net,
      minorUnits(quote.fxRate,6),0,basePrecision) : {applied:net,paymentAmount:net};
    if (!payment) return null;
    const applied=add(payment.applied,discountPortion(current,amount,discounted));
    current.balance-=applied;
    if (currency) current.foreign.balance-=amount;
    result.entries.push({invoice:bill.ref,amount:decimal(amount,precision),...(installmentNo && {installmentNo})});
    result.amount=add(result.amount,amount);
    result.discounted=add(result.discounted,discounted);
    result.outstanding=add(result.outstanding,applied);
    result.paymentAmount=add(result.paymentAmount,payment.paymentAmount);
  }
  return result;
}

function plan(data,through,day,refs,retries,decimal,selected) {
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
    const quote = bill.foreign && rates.get(currency);
    const payment=priceRows(bill,selected.get(ref),day,quote,data.basePrecision,decimal);
    if (!payment) {exclude('rate');continue;}
    const id = JSON.stringify([bill.party,bill.account,currency]);
    if (!groups.has(id)) groups.set(id,{supplier:bill.party,account:bill.account,currency,precision,
      refs:[],entries:[],amount:0,outstanding:0,paymentAmount:0,...(quote && {rateRef:quote.ref})});
    const group = groups.get(id);
    if (payment.discounted) group.discounted=add(group.discounted ?? 0,payment.discounted);
    group.refs.push(ref);
    group.entries.push(...payment.entries);
    group.amount = add(group.amount,payment.amount);
    group.outstanding = add(group.outstanding,payment.outstanding);
    group.paymentAmount = add(group.paymentAmount,payment.paymentAmount);
  }
  return {groups:[...groups.values()],excluded,paymentMode,cashAccount};
}

export async function payableDrafts(data,body,{scope,through,signature,editable,decimal,saveDraft}) {
  if (!Array.isArray(body.refs) || !body.refs.length || body.refs.length>10000 ||
      body.refs.some(ref=>typeof ref!=='string' || ref.includes('\0'))) invalid();
  const refs = invoiceReferences('purchase',[...new Set(body.refs.map(ref=>ref.trim()))]).sort();
  const selected=selectedTerms(refs,body.installments);
  const day = date(body.date);
  validateInvoiceDate(data,day);
  const create = body.action==='draftPayables';
  if (create && (typeof body.token!=='string' || !/^[0-9a-f]{64}$/.test(body.token))) invalid();
  const prefix = create && 'AP-'+day.replaceAll('-','')+'-'+body.token.slice(0,16)+'-';
  const retries = new Map(data.paymentDrafts.filter(d=>create && d.ref.startsWith(prefix)).map(d=>[d.ref,d]));
  const {groups,excluded,paymentMode,cashAccount} = plan(data,through,day,refs,retries,decimal,selected);
  const token = signature([scope,day,refs,groups,excluded,paymentMode,cashAccount,...(selected.size?[[...selected].sort()]:[])]);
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
