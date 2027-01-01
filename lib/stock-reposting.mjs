import { createHash } from 'node:crypto';
import { code, date, fail, nextDay, quantity, txt } from './engine.mjs';
import { isStockItem } from './items.mjs';
import { validateInvoiceDate } from './sales-bulk.mjs';
import { valuationMethod } from './stock-valuation.mjs';
import { stockReport } from '../public/stock-reports.js';
import { stockAtDate } from '../public/periodic-inventory.js';

const invalid = () => fail('تعريف غير صالح');
const periodError = () => fail('اختر فترة مخزون مفتوحة بعد آخر إقفال.');
const defaults = {requireItem:false, skipUnchanged:true, requireReconciled:false};

function latestClosing(records) {
  let last;
  for (const row of records) if (row.kind === 'stock-closing' && !row.cancelled &&
    (!last || last.date < row.date)) last = row;
  return last;
}

// A check on final totals alone would miss two offsetting corrections.
// Use the posting order and stable business keys, never translated labels.
// Each close covers the full prefix so only the latest lock needs checking.
function movementDigest(data,ledger,through) {
  const hash = createHash('sha256');
  for (const m of ledger.materialMoves) if (m.date <= through) {
    hash.update(JSON.stringify([m.date,m.ref,m.lineNo,m.type,m.item,m.location,m.to,m.flock,m.invoice,
      m.qty,m.value,m.balance,m.balanceValue,m.transferValue,m.landedCost]));
  }
  // A count exactly matching the ledger posts no stock movement. It still
  // represents a signed physical count in the closed period.
  for (const e of data.events) if (!e.voided && e.type === 'adjust' && e.date <= through) {
    hash.update(JSON.stringify([e.date,e.ref,e.item,e.location,quantity(e.stockQty ?? e.qty)]));
  }
  return hash.digest('hex');
}

export function checkStockClosing(data,ledger) {
  const last = latestClosing(data.professional ?? []);
  if (last && last.digest !== movementDigest(data,ledger,last.date))
    fail('لا يمكن تغيير حركات المخزون حتى تاريخ الإقفال {date}.',{date:last.date});
}

function settings(id,values) {
  if (id !== 'settings' || Object.keys(values).some(key=>!Object.hasOwn(defaults,key))) invalid();
  const result = {...defaults,...values};
  if (Object.values(result).some(value=>typeof value !== 'boolean')) invalid();
  return result;
}

// compute() already reconstructs purchase layers, transfers, subsequent
// issues and the general ledger from source documents on every read. Repost
// calls it under the farm's write lock, then persists an inspection snapshot
// without double-posting any accounting or warehouse movement.
export function stockRepostingRecord({kind,code:id,values},data,previous,ledger,context) {
  if (!['owner','accountant'].includes(context.role)) fail('ليست لديك صلاحية لهذه العملية');
  if (kind === 'stock-reposting-settings') return settings(id,values);
  const closing = kind === 'stock-closing';
  if (!closing && kind !== 'stock-repost') invalid();
  const last = latestClosing(data.professional);
  if (previous) {
    if (!closing || previous.cancelled || values.action !== 'cancel') invalid();
    if (last?.code !== previous.code) fail('ألغِ آخر إقفال للمخزون أولًا.');
    validateInvoiceDate(data,previous.date);
    return {...previous,cancelled:true,status:'cancelled',reason:txt(values.reason,'سبب الإلغاء',500)};
  }
  if (values.action !== 'submit') invalid();
  const day = date(values.date);
  validateInvoiceDate(data,day);
  const start = last ? nextDay(last.date) : data.start;
  const openFrom = data.closedThrough && data.closedThrough >= start ? nextDay(data.closedThrough) : start;
  const from = closing ? start : values.from ? date(values.from) : openFrom;
  if (from > day || (!closing && from < openFrom)) periodError();
  if (!closing) validateInvoiceDate(data,from);
  if (closing && (values.item || values.location || values.from && values.from !== from)) periodError();
  const item = values.item ? code(values.item,'الصنف') : '';
  const location = values.location ? code(values.location,'المستودع') : '';
  if (item && !data.items.some(i=>i.code===item && isStockItem(i))) invalid();
  if (location && !data.locations.some(l=>l.code===location) &&
    !data.professional.some(r=>r.kind==='stock-warehouse' && r.isGroup && r.code===location)) invalid();
  const policy = data.professional.find(row=>row.kind==='stock-reposting-settings') ?? defaults;
  if (!closing && policy.requireItem && !item) fail('تتطلب إعدادات إعادة الترحيل اختيار صنف.');
  const note = txt(values.note,'الملاحظة',500,true);
  const result = ledger();
  checkStockClosing(data,result);
  const differences = stockAtDate(result,day);
  if (!closing && policy.requireReconciled && differences.some(row=>row.difference))
    fail('سوِّ فروق المخزون مع الحسابات قبل إعادة الترحيل.');
  const method = valuationMethod(data);
  const {bins} = stockReport({...result,locations:data.locations,stockRecords:data.professional,valuationMethod:method},
    {from,to:day,item,location});
  // A moving-average change at another warehouse can affect this bin
  // without a local movement. Keep such revaluations in scoped results.
  const lines = bins.filter(b=>b.count || b.value !== b.openingValue ||
    (closing || !policy.skipUnchanged) && b.qty);
  if (!closing && !lines.length) fail('لا توجد حركات مخزون مطابقة للفترة المحددة.');
  const value = lines.reduce((sum,line)=>sum+line.value,0);
  if (!Number.isSafeInteger(value)) fail('تجاوز حد الدقة الحسابية');
  return {date:day,from,item,location,note,status:'completed',valuationMethod:method,lines,
    count:lines.reduce((sum,line)=>sum+line.count,0),value,differences,
    ...(closing && {digest:movementDigest(data,result,day)})};
}
