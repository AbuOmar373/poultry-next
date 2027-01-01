import { code, date, fail, quantity, scale, today, txt } from './engine.mjs';
import { checkMovementItem } from './items.mjs';
import { unitIndex } from './units.mjs';
import { movementKey, stockTrace } from '../public/stock-trace.js';
import { splitCandidates } from '../public/stock-products.js';
import { priceListKey,stockPriceCurrencies } from '../public/stock-pricing.js';
import { baseCurrency } from '../public/base-currency.js';

const invalid = () => fail('تعريف غير صالح');
const optionalDate = value => value === undefined || value === '' ? '' : date(value);
function checkFields(input, fields) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !fields.includes(key))) invalid();
}
function label(input) {
  const text = txt(input,'الاسم',120);
  if (/[\p{Cc}\p{Cf}]/u.test(text)) invalid();
  return text;
}
function stockItem(data, units, item, day, type) {
  const row = checkMovementItem({ item, date:day, type },data);
  // Eggs and manure are sold from a flock. They have a selling price but
  // cannot be purchased or withdrawn as warehouse components of a kit.
  if (type!=='sale' && row.linkedToFlock && ['eggs','manure'].includes(row.flockProduct))
    fail('هذا الصنف لا يقبل حركات المخزون.');
  const unit = units(row.unit);
  if (!unit?.enabled) fail('وحدة قياس غير صالحة.');
  return { unit:unit.code, whole:row.wholeUnit || unit.wholeUnit };
}

function product(values, data) {
  checkFields(values,['name','lines','disabled']);
  if (!Array.isArray(values.lines) || !values.lines.length || values.lines.length > 100) invalid();
  const name = label(values.name), units = unitIndex(data.units), day = today();
  const seen = new Set();
  const lines = values.lines.map(line => {
    checkFields(line,['item','qty']);
    const item = code(line.item,'الصنف');
    if (seen.has(item)) fail('لا يمكن تكرار المكوّن في الحزمة.');
    seen.add(item);
    const { unit, whole } = stockItem(data, units, item, day);
    const qty = quantity(line.qty,'الكمية',false);
    if (whole && qty % 1000) invalid();
    return { item, unit, qty:String(qty / 1000) };
  });
  return { name, lines, disabled:values.disabled ?? false };
}

function price(values, data, previous) {
  checkFields(values,['item','list','party','buying','currency','rate','from','to','disabled']);
  const item = code(values.item,'الصنف');
  const list = label(values.list).replace(/\s+/gu,' ');
  const party=txt(values.party,'الطرف',160,true);
  if (/[\p{Cc}\p{Cf}]/u.test(party)) invalid();
  const buying = values.buying;
  if (typeof buying !== 'boolean') invalid();
  const from = date(values.from), to = optionalDate(values.to);
  if (to && to < from) invalid();
  const bundle = !data.items.some(i=>i.code===item) &&
    data.professional.find(r=>r.kind==='stock-product' && r.code===item);
  if (bundle && (buying || bundle.disabled)) invalid();
  const unit = bundle ? 'bundle' : stockItem(data,unitIndex(data.units),item,from,buying ? 'purchase' : 'sale').unit;
  const currency = values.currency===undefined?previous?.currency ?? baseCurrency(data):
    txt(values.currency,'رمز العملة',3).toUpperCase();
  if (!stockPriceCurrencies(data,from).has(currency)) fail('افتح حسابًا لهذه العملة أولًا.');
  const rate = String(scale(values.rate,4,'سعر الوحدة',false) / 10000);
  const disabled = values.disabled ?? false;
  if (!disabled && data.professional.some(row => row.kind === 'stock-price' && row.code !== previous?.code &&
      !row.disabled && row.item === item && row.buying === buying && row.currency === currency &&
      (row.party || '')===party && priceListKey(row.list)===priceListKey(list) &&
      (!to || row.from <= to) && (!row.to || row.to >= from)))
    fail('تتداخل فترة السعر مع سعر آخر للصنف والقائمة نفسيهما.');
  return { item, unit, list, ...(party && {party}), buying, rate, currency, from, to, disabled };
}

function coverage(id, values, data, ledger) {
  checkFields(values,['service','warranty']);
  const trace = stockTrace(data.professional,ledger().materialMoves);
  const serial = trace.serials?.get(id);
  if (!serial) invalid();
  const warranty = optionalDate(values.warranty);
  const service = optionalDate(values.service);
  if ([service,warranty].some(expiry => expiry && expiry < serial.first))
    fail('يجب ألا يسبق تاريخ الانتهاء أول استلام للرقم التسلسلي.');
  return { item:serial.item, receipt:serial.receipt.ref, date:serial.first, warranty, service };
}

// The stock ledger already contains the split in two separate allocations
// against a single receipt line. Store its genealogy without posting again.
function split(values,data,previous,ledger) {
  if (previous) {
    checkFields(values,['action']);
    if (values.action !== 'cancel' || previous.cancelled) invalid();
    return { ...previous, cancelled:true };
  }
  checkFields(values,['parentBundle','childBundle']);
  const candidates = splitCandidates(data.professional,ledger().materialMoves);
  const source = candidates.find(row=>row.code===values.parentBundle);
  const target = candidates.find(row=>row.code===values.childBundle);
  if (!source || !target || source.batch===target.batch || source.item!==target.item ||
      movementKey(source)!==movementKey(target)) invalid();
  if (candidates.some(link=>link.batch===target.batch && link.date<target.date)) invalid();
  const parents = new Map(data.professional.filter(row=>row.kind==='stock-split' && !row.cancelled)
    .map(row=>[row.child,row.parent]));
  if (parents.has(target.batch)) invalid();
  const visited = new Set([target.batch]);
  for (let batch=source.batch; batch; batch=parents.get(batch)) {
    if (visited.has(batch)) invalid();
    visited.add(batch);
  }
  return { parent:source.batch, child:target.batch, parentBundle:source.code, childBundle:target.code,
    item:source.item, date:source.date, ref:source.ref, lineNo:source.lineNo, qty:target.qty };
}

// Versioning, role checks and the audit entry are shared with other stock documents.
export function stockProductRecord({kind, code:id, values},data,previous,ledger) {
  if (kind === 'stock-split') return split(values,data,previous,ledger);
  if (kind === 'stock-coverage') return coverage(code(id),values,data,ledger);
  if (values.disabled !== undefined && typeof values.disabled !== 'boolean') invalid();
  if (previous && values.disabled && Object.keys(values).length === 1) return { ...previous, disabled:true };
  if (kind === 'stock-product') {
    if (data.items.some(row=>row.code===code(id))) fail('رمز الحزمة مستخدم لصنف أو حزمة أخرى.');
    return product(values,data);
  }
  if (kind === 'stock-price') return price(values,data,previous);
  invalid();
}
