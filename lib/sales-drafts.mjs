import { randomUUID } from 'node:crypto';
import { In, LessThanOrEqual } from 'typeorm';
import { date, fail, monthEnd, purchaseTextLimits, saleTextLimits, txt } from './engine.mjs';
import { dimensionPairs } from '../public/accounting-dimensions.js';
import { applyHeaderTemplate } from './sales-tax-templates.mjs';

const duplicate = ref => fail('رقم المستند مستخدم مسبقًا: {ref}', { ref });
const header = {
  party:160, partyRef:80, invoiceRateRef:80, dueDate:10, dueEdited:3,
  center:80, book:80, termRef:80, note:500, amendedFrom:80, taxTemplate:80, taxRevision:500,
};
const lineFields = {
  product:16, qty:50, price:50, taxRate:50, listRate:50, discountRate:50, taxRevision:500, taxTemplate:80,
  manualTax:3, item:50, location:50, uom:160, unitCode:50, flock:80, pack:50, eggUom:80,
  center:80, book:80, expectedFactor:80, expectedFormula:500, expectedRatio:160,
};

// Persist only the editable input. Drafts can lack prices, customers and even
// items, but never contain client-supplied totals or frozen ledger snapshots.
function fields(raw, limits, invalid) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid();
  const values = {};
  for (const [key,max] of Object.entries(limits)) {
    if (raw[key] == null || raw[key] === '') continue;
    const text = typeof raw[key]==='number' ? String(raw[key]) : raw[key];
    if (typeof text!=='string' || text.length>max || text.includes('\0')) invalid();
    if (text.trim()) values[key] = text.trim();
  }
  const pairs = dimensionPairs(raw.dimensions);
  if (!pairs) invalid();
  if (pairs.length) values.dimensions = Object.fromEntries(pairs);
  return values;
}
function editable(raw,limits,invalid) {
  const lines = raw.lines ?? [];
  if (!Array.isArray(lines) || lines.length>50) invalid();
  const lineLimits = raw.type==='purchase' ? {...lineFields,freight:50} : lineFields;
  const event = {type:raw.type,ref:txt(raw.ref,'رقم المستند',80),date:date(raw.date),...fields(raw,limits,invalid),
    lines:lines.map(row=>fields(row,lineLimits,invalid))};
  if (event.ref.includes('\0')) invalid();
  if (event.dueDate) date(event.dueDate);
  if (event.billDate) date(event.billDate);
  return applyHeaderTemplate(event);
}

function posting(draft,limits,invalid) {
  const event = editable(draft,limits,invalid);
  const [line] = event.lines;
  // Only the single-item path allows a free delivery. It must still post
  // stock and respect the individual row's overriding dimensions.
  if (event.lines.length===1 && line.price && Number(line.price)===0 &&
      !line.discountRate && !line.listRate && !event.invoiceRateRef) {
    delete event.lines;
    return {...event,...line,dimensions:{...event.dimensions,...line.dimensions}};
  }
  return event;
}

function paymentFor(event, invoice, payment, invalid) {
  if (!payment || Object.keys(payment).some(k=>k!=='amount' && k!=='cashAccount')) invalid();
  const {cashAccount,amount} = payment;
  if (typeof cashAccount!=='string' || !cashAccount) fail('اختر حسابًا نقديًا.');
  if (!Number.isFinite(amount) || amount<=0) fail('راجع قيمة {label}',{label:'المبلغ'});
  // The allocation identifies the party. A foreign amount is in invoice
  // currency and the settlement engine uses that invoice's rate for base cash.
  const type = event.type==='purchase' ? 'pay' : 'receive';
  return {type,ref:type.toUpperCase()+'-'+randomUUID(),invoice,date:event.date,amount,cashAccount,
    center:event.center,dimensions:event.dimensions};
}

export function invoiceDraftStore(type,{masters,events,datasetKey,saveEvent,audit,moveOrganization,partyKey,checkBill}) {
  const purchase = type==='purchase';
  const kind = purchase ? 'purchaseDraft' : 'salesDraft';
  const limits = {...header,...(purchase ? purchaseTextLimits : saleTextLimits)};
  const invalid = () => fail(purchase ? 'راجع رقم مسودة فاتورة الشراء وبنودها.' : 'راجع رقم مسودة فاتورة المبيعات وبنودها.');
  const key = (mode,code) => ({...datasetKey(mode),kind,code});
  async function cancelled(mode,month) {
    const rows = await events.find({
      where:{...datasetKey(mode),type,voided:1,date:LessThanOrEqual(monthEnd(month))},
      select:{payload:true,author:true,created:true,void_reason:true},order:{seq:'DESC'},
    });
    return rows.map(row=>{
      const {cancelledLedger,...event} = JSON.parse(row.payload);
      return {...event,author:row.author,created:row.created,partyKey:event.party && partyKey(mode,event.party),
        voided:true,voidReason:row.void_reason};
    });
  }

  // One successor per cancellation. If that successor is itself cancelled,
  // amend it rather than creating a second branch off the original invoice.
  async function checkAmendment(mode,event,drafts,editing) {
    if (!event.amendedFrom) return;
    const invoices = await events.find({
      where:{...datasetKey(mode),type},select:{ref:true,voided:true,payload:true},
    });
    const ref = event.amendedFrom;
    if (!invoices.some(s=>s.ref===ref && s.voided) ||
        invoices.some(s=>JSON.parse(s.payload).amendedFrom===ref) ||
        drafts.some(d=>d.ref!==editing && d.amendedFrom===ref))
      fail(purchase ? 'اختر فاتورة شراء ملغاة لم يسبق تعديلها.' : 'اختر فاتورة مبيعات ملغاة لم يسبق تعديلها.');
  }

  async function saveDraft(mode,body,actor,language) {
    if (!body || !['save','delete','submit'].includes(body.action)) invalid();
    const {action} = body;
    const bulk = body.drafts!==undefined;
    if (body.payment!==undefined && (action!=='submit' || bulk)) invalid();
    if (bulk && (action==='save' || body.originalRef!==undefined || body.version!==undefined ||
        body.event!==undefined || !Array.isArray(body.drafts) || !body.drafts.length || body.drafts.length>50)) invalid();
    const requests = bulk ? body.drafts : [body];
    const records = await masters.find({
      where:{...datasetKey(mode),kind:In(['salesDraft','purchaseDraft','paymentDraft','journalDraft'])},select:{payload:true},
    });
    const reserved = records.map(r=>JSON.parse(r.payload));
    const drafts = reserved.filter(d=>d.type===type);
    const selected = new Set();
    const work = [];
    // Resolve every optimistic revision before any write. A stale revision
    // returns a conflict to Nest, rather than throwing and rolling back.
    for (const request of requests) {
      if (!request || !Number.isSafeInteger(request.version) || (bulk && request.payment!==undefined)) invalid();
      const {version,originalRef} = request;
      const fresh = originalRef===undefined;
      if (fresh && (bulk || version!==0 || !body.event || action==='delete')) invalid();
      if (!fresh && (typeof originalRef!=='string' || !originalRef || selected.has(originalRef))) invalid();
      const old = fresh ? null : drafts.find(d=>d.ref===originalRef);
      if (!fresh && (!old || old.version!==version)) return null;
      selected.add(originalRef);
      work.push(old);
    }
    const results = [];
    for (const old of work) {
      if (action==='delete') {
        await masters.delete(key(mode,old.ref));
        await moveOrganization(mode,old.ref);
        await audit(mode,'master',actor,kind+' '+old.ref+' · حذف');
        results.push({ref:old.ref,removed:true});
        continue;
      }
      const event = body.event ?? (old && posting(old,limits,invalid));
      if (event?.type!==type || (old && (event.amendedFrom || '')!==(old.amendedFrom || ''))) invalid();
      if (action==='save') {
        const fields = editable(event,limits,invalid);
        const {ref} = fields;
        if (reserved.some(d=>d!==old && d.ref===ref) || await events.existsBy({...datasetKey(mode),ref})) duplicate(ref);
        await checkAmendment(mode,fields,drafts,old?.ref);
        if (fields.supplierBill) await checkBill(mode,fields,old?.ref);
        // The audit sequence is unique even after a draft was removed and
        // a different user subsequently reused the same number.
        const {time,id} = await audit(mode,'master',actor,kind+' '+ref+(old ? ' · تعديل' : ''));
        const updated = {...fields,version:Number(id),modified:time,author:old?.author ?? actor,modifiedBy:actor,language};
        if (old) await masters.delete(key(mode,old.ref));
        await masters.insert({...key(mode,ref),payload:JSON.stringify(updated)});
        if (old) await moveOrganization(mode,old.ref,ref);
        return updated;
      }
      if (old) await masters.delete(key(mode,old.ref));
      // Release the reserved number and replay the complete invoice inside
      // this same farm transaction. Any posting error restores every draft.
      const result = await saveEvent(mode,event,actor,body.event ? language : old.language);
      if (result.alreadySaved) duplicate(result.ref);
      if (body.payment!==undefined) {
        const payment = paymentFor(event,result.ref,body.payment,invalid);
        const paid = await saveEvent(mode,payment,actor,language,{invoicePayment:true});
        if (paid.alreadySaved) duplicate(paid.ref);
        result.paymentRef = paid.ref;
      }
      if (old) await moveOrganization(mode,old.ref,result.ref);
      results.push(result);
    }
    return bulk ? {count:results.length,refs:results.map(r=>r.ref)} : results[0];
  }
  return { saveDraft, cancelled, checkAmendment };
}
