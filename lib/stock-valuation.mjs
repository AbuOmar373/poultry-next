import { fail } from './engine.mjs';

const methods = ['Moving Average', 'FIFO', 'LIFO'];
const materialEvents = new Set(['open_stock','purchase','waste','consume','adjust','transfer','return_item']);

export function valuationMethod(data) {
  return data.professional?.find(row=>row.kind==='company')?.valuationMethod ?? methods[0];
}

export function valuationLocked(data) {
  return !!data.events?.some(e=>materialEvents.has(e.type) ||
    e.type==='sale' && (e.item || e.lines?.some(line=>line.item)));
}

export function validateValuationMethod(method, data) {
  const current = valuationMethod(data);
  if (method === undefined) return current;
  if (!methods.includes(method)) fail('تعريف غير صالح');
  if (method !== current && valuationLocked(data))
    fail('لا يمكن تغيير طريقة تقييم المخزون بعد تسجيل حركات المواد.');
  return method;
}

// Capitalize approved costs at the original receipt, before its first issue.
// The same index feeds moving-average and layered replay. A receipt can have
// several independently cancellable vouchers (e.g. freight and customs).
export function landedCharges(data, through, refs, lineKey) {
  const byLine = new Map();
  for (const voucher of data.professional ?? []) {
    if (voucher.kind !== 'stock-landed-cost' || voucher.cancelled) continue;
    if (refs.has(voucher.journalRef)) fail('رقم مستند مكرر: {ref}',{ref:voucher.journalRef});
    refs.add(voucher.journalRef);
    for (const line of voucher.lines) {
      if (line.date > through || !line.amount) continue;
      const key = lineKey(line.ref,line.lineNo || 1);
      if (!byLine.has(key)) byLine.set(key,[]);
      byLine.get(key).push({line, voucher});
    }
  }
  return byLine;
}

// Build receipt layers afresh for every dated replay. A farm using the
// historical moving-average method keeps its original calculation unchanged.
export function stockLayers(data, mulDiv) {
  const method = valuationMethod(data);
  if (method === 'Moving Average') return;
  const fifo = method === 'FIFO';
  const stores = new Map();
  const purchases = new Map();
  function bin(item, location) {
    if (!stores.has(item)) stores.set(item, new Map());
    const byLocation = stores.get(item);
    if (!byLocation.has(location)) byLocation.set(location, {lots:[], head:0});
    return byLocation.get(location);
  }
  function add(item, location, quantity, value, purchase) {
    if (!quantity) return;
    const lot = {quantity, value, used:0, released:0};
    bin(item,location).lots.push(lot);
    if (purchase) purchases.set(purchase, lot);
  }
  function take(item, location, quantity, purchase) {
    const store = bin(item,location);
    let cost = 0;
    const consume = lot => {
      const amount = Math.min(quantity, lot.quantity - lot.used);
      lot.used += amount;
      quantity -= amount;
      // Round cumulative releases to keep even the last minor unit when a
      // single receipt is split across several issues or partial returns.
      const released = mulDiv(lot.value, lot.used, lot.quantity);
      cost += released - lot.released;
      lot.released = released;
    };
    // Return the original receipt first if still held here. Any replacement
    // stock uses the normal issue order and posts a purchase price variance.
    const original = purchase && purchases.get(purchase);
    if (original && purchase.location === location) consume(original);
    while (quantity > 0) {
      const lot = fifo ? store.lots[store.head] : store.lots.at(-1);
      if (!lot) fail('فشل مطابقة السجلات الفرعية مع الحسابات');
      consume(lot);
      if (lot.used === lot.quantity) {
        if (fifo) store.head++;
        else store.lots.pop();
      }
    }
    return cost;
  }
  function transfer(item, from, to, quantity) {
    const value = take(item, from, quantity);
    add(item, to, quantity, value);
    return value;
  }
  return {add, take, transfer};
}
