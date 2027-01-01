import { In } from 'typeorm';
import { fiscalYearAt } from '../public/fiscal-year.js';
import { guardApprovalEvent } from './stock-approvals.mjs';
import { chart, compute, date, fail, monthEnd, normalizeEvent, snapshotStock, txt } from './engine.mjs';
import { snapshotAllocation } from './professional-budget.mjs';
import { checkCenterSelection } from './center-guards.mjs';
import { enabledCashAccount } from './chart-of-accounts.mjs';
import { validateInvoiceDate } from './sales-bulk.mjs';
import { checkItemMovement, checkMovementItem, snapshotEggSale } from './items.mjs';
import { resizePackaging } from './sale-packaging.mjs';
import { checkBundleComponents } from './stock-bundles.mjs';
import { checkMovementUnits, unitIndex } from './units.mjs';
import { stockDocumentLinks } from './stock-documents.mjs';
import { stockEditableFields } from './stock-custom-fields.mjs';
import { customDefinition } from '../public/stock-custom-fields.js';

// Only the fields named here may change. Definitions and compound postings
// with their own header/signature must be maintained through their own flows.
const fieldsByType = {
  consume: ['qty', 'location', 'flock'],
  waste: ['qty', 'location'],
  transfer: ['qty', 'location', 'to'],
  adjust: ['qty', 'price', 'location'],
  daily: ['collected', 'rejected', 'waste', 'dead', 'flock'],
  mortality: ['count', 'flock'],
  egg_waste: ['qty', 'flock'],
  flock: ['count', 'price', 'freight', 'dueDate'],
  ready: ['lastDay', 'residual'],
  dispose: ['amount', 'dueDate'],
  expense: ['amount', 'dueDate'],
  capital: ['amount', 'cashAccount'],
  draw: ['amount', 'cashAccount'],
  pay: ['amount', 'cashAccount'],
  receive: ['amount', 'cashAccount'],
  purchase: ['dueDate'],
  sale: ['dueDate'],
  open_due: ['amount', 'dueDate'],
  open_stock: ['qty', 'amount', 'location'],
  open_flock: ['count', 'amount', 'residual'],
  open_egg: ['qty', 'amount', 'flock'],
  open_cash: ['amount', 'cashAccount'],
  asset: ['amount', 'residual', 'dueDate'],
  asset_add: ['amount', 'dueDate'],
  open_asset: ['amount', 'residual'],
  journal: [],
};
const numericFields = new Set(['qty','amount','price','freight','count','collected','rejected','waste','dead','residual']);

function editFields(e) {
  if (!Object.hasOwn(fieldsByType, e.type) || e.voided || e.postedAllocation || e.postedInvoicePayment ||
      e.fxAccount || e.transfer || e.postedWriteOff || e.postedWithholding || e.postedPeriodic ||
      e.postedDisposal || e.postedClosing || e.bankAccountRef) return [];
  const fields = [...fieldsByType[e.type]];
  // A list price, exchange quote or automatic tax rule is tied to its original date.
  // Changing the date would require issuing a new priced/taxed snapshot.
  const quoted = line => Boolean(line.postedPrice?.revision);
  if (!e.type.startsWith('open_') && !e.opening && !e.invoiceRateRef && !e.postedTaxRules &&
      !e.postedSalesTax && !e.postedPurchaseTax && !e.postedItemTax &&
      !(e.lines ?? [e]).some(quoted)) fields.unshift('date');
  if (e.type === 'expense' && e.admin !== 'yes') fields.push('flock');
  if (e.type === 'open_flock' && e.producing === 'yes') fields.push('lastDay');
  if (e.type === 'purchase' || e.type === 'sale') {
    for (const [i,line] of (e.lines ?? [e]).entries()) {
      const prefix = e.lines ? 'lines.' + i + '.' : '';
      // Non-linear unit conversions also tie the quoted rate to the entered quantity.
      if (!quoted(line) || !line.formula) fields.push(prefix + 'qty');
      if (!quoted(line) && line.listRate === undefined) fields.push(prefix + 'price');
      if (e.type === 'purchase') fields.push(prefix + 'freight');
    }
  }
  return [...fields, 'note'];
}

async function protectedRefs(db, key, data) {
  const blocked = new Set(stockDocumentLinks(data.professional).keys());
  const activeJournals = new Set();
  const holds = new Set(data.purchaseHolds.map(hold => hold.invoice));
  for (const e of data.events) {
    if (e.voided) continue;
    if (e.type === 'journal') activeJournals.add(e.ref);
    if (e.type === 'pay' && holds.has(e.invoice)) blocked.add(e.ref);
    if (e.transactionRef) blocked.add(e.transactionRef);
    if (e.paymentRef) blocked.add(e.paymentRef);
    if (e.journalRef) blocked.add(e.journalRef);
    if (e.postedInvoicePayment || ['return_item','credit_note','debit_note','electronic_record'].includes(e.type))
      blocked.add(e.invoice);
  }
  for (const record of [...data.purchaseReceipts, ...data.salesDeliveries])
    if (!record.cancelled) for (const ref of record.invoices) blocked.add(ref);
  for (const entry of data.paymentEntries) for (const ref of entry.refs) blocked.add(ref);
  for (const entry of data.journalEntries) {
    if (!activeJournals.has(entry.ref)) continue;
    blocked.add(entry.ref);
    for (const line of entry.lines) if (line.reference) blocked.add(line.reference);
  }
  for (const invoice of holds) blocked.add(invoice);
  const tax = await db.manager.getRepository('tax_documents').find({where:key, select:{ref:true}});
  for (const row of tax) blocked.add(row.ref);
  const bulk = await db.manager.getRepository('masters').find({
    where: {...key, kind: In(['salesReceipt', 'purchasePayment'])}, select:{payload:true},
  });
  for (const row of bulk) for (const ref of JSON.parse(row.payload).refs) blocked.add(ref);
  return blocked;
}

function fieldAt(event, path) {
  const [field,index,key] = path.split('.');
  return field === 'lines' ? [event.lines[index], key] : [event, field];
}

function fieldValue(event, path) {
  const [row,key] = fieldAt(event, path);
  return row[key] ?? (key === 'cashAccount' ? '111' : '');
}

function applyChanges(original, visible, fields, changes, data) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) fail('طلب غير صالح');
  const edited = structuredClone(original);
  const paths = Object.keys(changes);
  for (const path of paths) {
    const value = changes[path];
    if (!fields.includes(path) || typeof value !== 'string' || value.includes('\0') ||
        value.length > 500 || (!value.trim() && !['note','dueDate'].includes(path))) fail('طلب غير صالح');
    const [row,key] = fieldAt(edited,path);
    row[key] = value.trim();
  }
  validateInvoiceDate(data, date(edited.date));
  // Normalize for validation only. Rebuilding the entire event from client
  // input would discard posted currency, tax and allocation snapshots.
  const normalized = normalizeEvent(edited, data.baseCurrency);
  const diff = [];
  for (const path of paths) {
    const [row,key] = fieldAt(edited,path);
    const [clean] = fieldAt(normalized,path);
    const before = fieldValue(visible, path);
    const after = clean[key] ?? '';
    if (before === after || (numericFields.has(key) && before !== '' && Number(before) === Number(after))) {
      const [old] = fieldAt(original,path);
      if (old[key] === undefined) delete row[key];
      else row[key] = old[key];
      continue;
    }
    if (clean[key] === undefined) delete row[key];
    else row[key] = after;
    diff.push({field:path, before, after});
  }
  if (!diff.length) fail('عدّل حقلًا واحدًا على الأقل قبل الحفظ.');
  if (diff.some(d => d.field === 'cashAccount') && !enabledCashAccount(chart(data.customAccounts),edited.cashAccount))
    fail('اختر حسابًا نقديًا.');
  if (edited.defaulted) edited.defaulted = edited.defaulted.filter(key => !diff.some(d => d.field === key));
  for (const [i,line] of (edited.lines ?? [edited]).entries()) {
    const prefix = edited.lines ? 'lines.' + i + '.' : '';
    const prior = original.lines?.[i] ?? original;
    if (prior.postedBundle) {
      if (line.qty!==prior.qty || edited.date!==original.date || line.location!==prior.location)
        checkBundleComponents(line,edited.date,data);
      if (line.qty!==prior.qty) {
        line.stockQty=line.qty;
        diff.push({field:prefix+'stockQty', before:prior.stockQty, after:line.stockQty});
      }
      continue;
    }
    if (edited.type === 'sale' && (line.qty !== prior.qty || edited.date !== original.date))
      resizePackaging(line, prior, data, edited.date);
    if (line.eggItem && (line.qty !== prior.qty || edited.date !== original.date)) {
      snapshotEggSale(line, edited.date, data, line, prior);
      if (line.stockQty !== prior.stockQty)
        diff.push({field:prefix+'stockQty', before:prior.stockQty, after:line.stockQty});
    }
    if (!line.item && !line.manureItem) continue;
    const move = {...line, type:edited.type, date:edited.date};
    if (line.qty !== prior.qty) {
      if (prior.stockQty === undefined) checkItemMovement(move,data,{},prior);
      else {
        // The old movement retains its unit and exact conversion, including
        // ratios and formulas, even if the master has since been revised.
        const item = checkMovementItem(move, data);
        if (move.uom && !unitIndex(data.units)(move.uom)) fail('وحدة قياس غير صالحة.');
        snapshotStock(move,item,undefined,prior);
        checkMovementUnits(move,item,data.units);
      }
      for (const key of ['stockQty','factor','ratio','formula']) if (move[key] !== undefined) line[key] = move[key];
      if (line.stockQty !== prior.stockQty)
        diff.push({field:prefix+'stockQty', before:prior.stockQty ?? prior.qty, after:line.stockQty});
    } else if (edited.date !== original.date || ['location','to','price','freight','amount','flock'].some(k => line[k] !== prior[k])) {
      checkMovementItem(move, data);
    }
  }
  return {edited, diff};
}

export function documentEditStore({db, datasetKey, events, load, texts, sha, latestMonth, checkBill, checkAll, audit}) {
  function version(mode, event) {
    // Origin markers may arrive in a different order from the localization
    // query. Version the actual displayed values and persisted identity.
    const {textOrigins, ...record} = event;
    return sha(JSON.stringify([datasetKey(mode), record]));
  }
  async function documentEdits(mode, data, month) {
    const end = monthEnd(month);
    if (end <= data.closedThrough) return {};
    const blocked = await protectedRefs(db, datasetKey(mode), data);
    const result = Object.create(null);
    for (const event of data.events) {
      if (event.date <= data.closedThrough || event.date > end || blocked.has(event.ref) ||
          fiscalYearAt(data,event.date)?.disabled) continue;
      const fields = stockEditableFields(data,event,editFields(event));
      if (fields.length) result[event.ref] = {fields, version:version(mode,event)};
    }
    return result;
  }

  async function editDocument(mode, body, actor, language) {
    const ref = txt(body.ref,'رقم المستند',80);
    const reason = txt(body.reason,'سبب التعديل',500);
    if (reason.includes('\0') || Object.keys(body).some(k => !['ref','version','changes','reason','mode'].includes(k)))
      fail('طلب غير صالح');
    const data = await load(mode);
    const source = data.events.find(e => e.ref === ref);
    if (!source) fail('المستند غير موجود أو ملغى');
    validateInvoiceDate(data,source.date);
    const allFields = editFields(source);
    const fields = stockEditableFields(data,source,allFields);
    if (Object.keys(body.changes ?? {}).some(k=>allFields.includes(k) && !fields.includes(k)))
      fail('ليست لديك صلاحية لهذه العملية');
    const key = datasetKey(mode);
    if (!fields.length || (await protectedRefs(db,key,data)).has(ref))
      fail('لا يمكن تعديل هذا المستند من السجل بسبب نوعه أو ارتباطه بمستند آخر.');
    const {seq,voided,voidReason,author,created,...original} = source;
    // Localize a copy so a translated name is never written to the ledger.
    const [visible] = (await texts.localize({...data,events:[{...source}]},language)).events;
    if (body.version !== version(mode,visible)) return null;
    const {edited,diff} = applyChanges(original,visible,fields,body.changes,data);
    if (diff.some(change=>change.field==='note') && !edited.note?.trim()) {
      const remarks=customDefinition(data,source.type).standard?.find(f=>f.fieldname==='remarks');
      if (remarks?.reqd) fail('أدخل {label}',{label:remarks.label || 'الملاحظة'});
    }
    guardApprovalEvent(edited,data.professional);
    if (edited.date !== source.date) {
      snapshotAllocation(edited,data);
      checkCenterSelection(data.events,edited);
    }
    if (edited.supplierBill && edited.date !== source.date) await checkBill(mode,edited,ref,data);
    const through = [latestMonth(data),edited.date.slice(0,7)].sort().at(-1);
    const previous = compute(data,through);
    if (diff.some(d => d.field === 'note'))
      edited.note = await texts.updateDocumentNote(mode,ref,original.note,edited.note,language);
    const result = await events.update({...key,seq,ref,voided:0,date:source.date,type:source.type},
      {date:edited.date,payload:JSON.stringify(edited)});
    if (result.affected !== 1) fail('تغيّر المستند. أعد فتحه وراجع القيم قبل الحفظ.');
    // Replay through the later of the old and new posting horizons. A failed
    // dependency, balance or frozen-account check rolls back the same transaction.
    await checkAll(mode,language,[source],previous);
    await audit(mode,'edit',actor,JSON.stringify({ref,type:source.type,language,reason,changes:diff}));
    return {ref};
  }
  return {documentEdits,editDocument};
}
