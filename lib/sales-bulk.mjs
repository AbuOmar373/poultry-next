import { compute, date, fail, normalizeEvent, today, txt } from './engine.mjs';
import { fiscalYearAt } from '../public/fiscal-year.js';
import { prepareProfessionalEvent, snapshotProfessional } from './professional-accounting.mjs';

function invalid(type) {
  fail(type==='purchase' ? 'اختر من فاتورة شراء معتمدة إلى 100 فاتورة دون تكرار.' : 'اختر من فاتورة بيع معتمدة إلى 100 فاتورة دون تكرار.');
}

export function invoiceReferences(type,values) {
  if (!Array.isArray(values) || !values.length || values.length > 100) invalid(type);
  const refs = values.map(ref => txt(ref, 'مرجع الفاتورة', 80));
  if (new Set(refs).size !== refs.length) invalid(type);
  return refs;
}

export function invoiceSelection(type,data, refs, day) {
  const byRef = new Map(data.events.filter(e => e.type === type).map(e => [e.ref,e]));
  const selected = refs.map(ref => byRef.get(ref));
  if (selected.some(row => !row)) invalid(type);
  if (day) {
    if (selected.some(row => row.date > day)) fail('تاريخ المستند يسبق إحدى الفواتير المختارة.');
    // Compare immutable source identities, never translated display labels.
    if (selected.some(row => row.party !== selected[0].party))
      fail(type==='purchase' ? 'اختر فواتير شراء لمورّد واحد.' : 'اختر فواتير بيع لعميل واحد.');
  }
  return selected;
}

export function validateInvoiceDate(data, day) {
  if (day < data.start) fail('التاريخ قبل بداية التسجيل؛ راجع الإعدادات');
  if (day <= data.closedThrough) fail('الفترة مقفلة؛ لا يمكن التعديل');
  if (data.mode === 'live' && day > today()) fail('لا تُسجل عملية مستقبلية على البيانات الفعلية');
  if (fiscalYearAt(data, day.slice(0,7))?.disabled) fail('السنة المالية معطّلة. راجع تاريخ الحركة.');
}

export function invoicePayments(type,data, body, ref) {
  const {entries,cashAccount,fxAccount,paymentMode,paymentRateRef,settlementRateRef,note} = body;
  if (!Array.isArray(entries) || entries.length > 100) invalid(type);
  const invoices = invoiceReferences(type,entries.map(row => row?.invoice));
  const day = date(body.date);
  if (Boolean(fxAccount) === Boolean(cashAccount))
    fail('اختر حسابًا واحدًا للسداد بالعملة الأساسية أو الأجنبية.');
  // Only caller-controlled fields form the replay key. A change to a default
  // payment mode or an exchange-rate policy cannot turn a retry into a new bill.
  return invoices.map((invoice,i) => normalizeEvent({
    type:type==='purchase'?'pay':'receive', date:day, ref:ref+'-'+(i+1), invoice, amount:entries[i].amount, note,
    cashAccount, fxAccount, paymentMode, settlementRateRef, paymentRateRef,
  }, data.baseCurrency));
}

export function prepareInvoicePayments(type,data, entries, through) {
  const day = entries[0].date;
  validateInvoiceDate(data, day);
  invoiceSelection(type,data, entries.map(e => e.invoice), day);
  const bills = new Map(compute(data,through).invoices.map(row => [row.ref,row]));
  const currencies = new Set();
  for (const entry of entries) {
    const bill = bills.get(entry.invoice);
    if (!bill?.balance) fail(type==='purchase' ? 'اختر فواتير شراء لها رصيد مستحق.' : 'اختر فواتير بيع لها رصيد مستحق.');
    currencies.add(bill.foreign?.currency ?? data.baseCurrency);
  }
  if (currencies.size !== 1) fail(type==='purchase' ? 'اختر فواتير شراء بعملة واحدة.' : 'اختر فواتير بيع بعملة واحدة.');
  return entries.map(raw => {
    const prepared = prepareProfessionalEvent(raw,data);
    const event = normalizeEvent(prepared.event,data.baseCurrency);
    snapshotProfessional(event,data,prepared.defaulted);
    return event;
  });
}

export function checkUndelivered(type,data, refs) {
  const picked = new Set(refs);
  const notes = type==='purchase' ? data.purchaseReceipts : data.salesDeliveries;
  if (notes.some(d => !d.cancelled && d.invoices.some(ref => picked.has(ref))))
    fail(type==='purchase' ? 'يوجد إشعار استلام سارٍ لإحدى الفواتير المختارة.' : 'توجد مذكرة تسليم سارية لإحدى الفواتير المختارة.');
}

export function prepareDelivery(type,data, body, author) {
  const ref = txt(body?.ref,'رقم المستند',72);
  const invoices = invoiceReferences(type,body.invoices);
  const day = date(body.date);
  const note = txt(body.note,'الملاحظة',500,true);
  const notes = type==='purchase' ? data.purchaseReceipts : data.salesDeliveries;
  const existing = notes.find(d => d.ref === ref);
  if (existing) {
    if (existing.cancelled || existing.date !== day || existing.note !== note ||
        JSON.stringify(existing.invoices) !== JSON.stringify(invoices))
      fail('رقم المستند مستخدم مسبقًا: {ref}', {ref});
    return {record:existing, alreadySaved:true};
  }
  validateInvoiceDate(data, day);
  const [first] = invoiceSelection(type,data, invoices, day);
  checkUndelivered(type,data,invoices);
  if (data.events.some(e => e.type === 'return_item' && invoices.includes(e.invoice)))
    fail(type==='purchase' ? 'لا يمكن إصدار إشعار استلام لفاتورة لها مرتجع.' : 'لا يمكن إصدار مذكرة تسليم لفاتورة لها مرتجع.');
  // Invoice posting has already moved these goods. The delivery is a
  // non-posting document linked to the immutable lines, not a second movement.
  return {record:{code:ref,ref,date:day,invoices,party:first.party,note,author,cancelled:false},alreadySaved:false};
}

// Administrative metadata only. A new hold prevents new disbursements,
// including backdated ones, without invalidating the historical ledger.
export function preparePurchaseHolds(data, body, actor, through) {
  const invalid = () => fail('راجع حالة تعليق فاتورة الشراء وتاريخ رفع التعليق.');
  const refs = invoiceReferences('purchase',body?.invoices);
  const { action } = body;
  if (!['hold','reschedule','release'].includes(action)) invalid();
  const releaseDate = body.releaseDate ? date(body.releaseDate) : '';
  const reason = txt(body.reason,'الملاحظة',500,true);
  const current = data.mode==='live' ? today() : '';
  const invoices = invoiceSelection('purchase',data,refs);
  const old = new Map(data.purchaseHolds.map(h=>[h.invoice,h]));
  const unpaid = new Set(compute(data,through).invoices.filter(b=>b.balance>0).map(b=>b.ref));
  return invoices.map(bill=>{
    const prior = old.get(bill.ref);
    if (action!=='hold' && !prior) invalid();
    if (action==='release') return {code:bill.ref,invoice:bill.ref};
    if (!unpaid.has(bill.ref)) fail('اختر فواتير شراء لها رصيد مستحق.');
    if (releaseDate && (releaseDate<=current || releaseDate<=bill.date)) invalid();
    if (action==='hold' && prior && (!prior.releaseDate || current && prior.releaseDate>current)) invalid();
    return {code:bill.ref,invoice:bill.ref,author:actor,releaseDate,
      reason:action==='reschedule' && !reason ? prior.reason : reason};
  });
}
