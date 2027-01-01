import { stockRepostingRecord } from './stock-reposting.mjs';
import { code, date, fail, quantity, today, txt } from './engine.mjs';
import { checkItemMovement } from './items.mjs';
import { validateInvoiceDate } from './sales-bulk.mjs';
import { stockWarehouseRecord, stockPutawayRecord } from './stock-warehouse.mjs';
import { stockAlternativeRecord } from './stock-alternatives.mjs';
import { stockSetupKinds, stockSetupRecord } from './stock-setup.mjs';
import { stockProductRecord } from './stock-products.mjs';
import { stockLandedCostRecord, landedCostAt } from './stock-landed-cost.mjs';
import { checkTracking } from './stock-tracking.mjs';
import { stockToolRecord } from './stock-tools.mjs';
import { shippingAt, stockShippingRecord } from './stock-shipping.mjs';

const movementType = { purchase: 'purchase', transfer: 'transfer', issue: 'consume' };
const decimal = units => String(units / 1000);
const lineKey = row => [row.item, row.location, row.to || ''].join(':');
const openRequest = row => row.status === 'submitted' || row.status === 'partial';

function locationOf(data, value) {
  const id = code(value, 'المستودع');
  if (!data.locations.some(row => row.code === id))
    fail('{label} غير موجود: {key}', { label: 'المستودع', key: id });
  return id;
}

function stockQuantity(data, item, day, type, value, allowZero = false) {
  const qty = decimal(quantity(value, 'الكمية', allowZero));
  // Reuse the same unit and item restrictions as the eventual stock posting.
  checkItemMovement({ type, date: day, item, qty }, data, {});
  return qty;
}

function reorderRule(values, data, previous) {
  const item = code(values.item, 'الصنف');
  const location = locationOf(data, values.location);
  const disabled = values.disabled ?? false;
  if (typeof disabled !== 'boolean') fail('تعريف غير صالح');
  if (disabled && previous) return { ...previous, disabled };
  if (!disabled && data.professional.some(row => row.kind === 'stock-reorder' && !row.disabled &&
      row.code !== previous?.code && row.item === item && row.location === location))
    fail('يوجد حد إعادة طلب نشط لهذا الصنف في المستودع.');
  const day = today();
  return {
    item, location, disabled,
    level: stockQuantity(data, item, day, 'purchase', values.level, true),
    orderQty: stockQuantity(data, item, day, 'purchase', values.orderQty),
  };
}

function newRequest(values, data) {
  const { purpose, lines, action } = values;
  if (typeof purpose !== 'string' || !Object.hasOwn(movementType, purpose) ||
      !Array.isArray(lines) || !lines.length || lines.length > 100)
    fail('اختر غرض الطلب وأدخل من بند واحد إلى 100 بند.');
  const day = date(values.date);
  validateInvoiceDate(data, day);
  const requiredBy = values.requiredBy ? date(values.requiredBy) : day;
  if (requiredBy < day) fail('لا يمكن أن يسبق الاستحقاق تاريخ المستند.');
  const note = txt(values.note, 'الملاحظة', 500, true);
  if (note.includes('\0')) fail('طلب غير صالح');
  const seen = new Set();
  const rows = lines.map(line => {
    const item = code(line?.item, 'الصنف');
    const location = locationOf(data, line.location);
    const to = purpose === 'transfer' ? locationOf(data, line.to) : '';
    if (location === to) fail('اختر موقعين مختلفين');
    const qty = stockQuantity(data, item, requiredBy, movementType[purpose], line.qty);
    const key = lineKey({ item, location, to });
    if (seen.has(key)) fail('اجمع كميات الصنف المتكررة للمستودع نفسه في بند واحد.');
    seen.add(key);
    return { item, location, to, qty, fulfilled: '0', links: [] };
  });
  return {
    date: day, requiredBy, note, purpose, lines: rows, reserved: false, picked: false,
    status: action === 'draft' ? 'draft' : 'submitted',
  };
}

function withLinks(line, links) {
  const filled = links.reduce((sum, link) => sum + quantity(link.qty), 0);
  return { ...line, links, fulfilled: decimal(filled) };
}

function updateProgress(request, lines) {
  const status = lines.every(line => quantity(line.fulfilled) === quantity(line.qty)) ? 'completed'
    : lines.some(line => line.links.length) ? 'partial' : 'submitted';
  // Picking confirms the exact outstanding lines. Linking or unlinking a
  // voucher changes those quantities, even when part of the hold remains.
  return { ...request, lines, status, reserved: status !== 'completed' && request.reserved, picked: false };
}

// Matching an existing voucher is a planning operation. Each line consumes
// only unallocated stock units, even when a receipt repeats an item or uses
// purchase packs. A request never creates another movement or journal entry.
function linkMovement(data, request, ref, ledger) {
  const remaining = new Map();
  for (const move of ledger().materialMoves) {
    if (move.ref !== ref || move.date < request.date || move.type !== movementType[request.purpose]) continue;
    const key = lineKey(move);
    const received = remaining.get(key)?.units ?? 0;
    remaining.set(key, { date: move.date, units: received + Math.abs(move.qty) });
  }
  for (const other of data.professional) {
    if (other.kind !== 'stock-request' || other.status === 'cancelled') continue;
    for (const line of other.lines) {
      const available = remaining.get(lineKey(line));
      if (!available) continue;
      const link = line.links.find(entry => entry.ref === ref);
      if (link) available.units -= quantity(link.qty);
    }
  }
  let changed = false;
  const lines = request.lines.map(line => {
    const available = remaining.get(lineKey(line));
    if (!available || available.units <= 0 || line.links.some(link => link.ref === ref)) return line;
    const units = Math.min(available.units, quantity(line.qty) - quantity(line.fulfilled));
    if (!units) return line;
    changed = true;
    return withLinks(line, [...line.links, { ref, date: available.date, qty: decimal(units) }]);
  });
  if (!changed) fail('اختر حركة مطابقة للطلب لها كمية متبقية للربط.');
  return updateProgress(request, lines);
}

function materialRequest(values, data, previous, ledger) {
  const { action } = values;
  if (action === 'draft' || action === 'submit') {
    if (!previous || previous.status === 'draft') return newRequest(values, data);
  } else if (previous && previous.status !== 'cancelled') {
    if (action === 'cancel') {
      if (previous.lines.some(line => line.links.length)) fail('افصل الحركات المرتبطة قبل إلغاء طلب المواد.');
      return { ...previous, status: 'cancelled', reserved: false, picked: false };
    }
    if (action === 'unlink') {
      const ref = txt(values.ref, 'رقم المستند', 80);
      if (previous.lines.some(line => line.links.some(link => link.ref === ref)))
        return updateProgress(previous, previous.lines.map(line =>
          withLinks(line, line.links.filter(link => link.ref !== ref))));
    }
    if (openRequest(previous)) {
      if (action === 'fulfill') return linkMovement(data, previous, txt(values.ref, 'رقم المستند', 80), ledger);
      if (previous.purpose !== 'purchase') {
        if (action === 'reserve' && !previous.reserved) return { ...previous, reserved: true, picked: false };
        if (previous.reserved) {
          if (action === 'release') return { ...previous, reserved: false, picked: false };
          if (action === 'pick' && !previous.picked) return { ...previous, picked: true };
          if (action === 'unpick' && previous.picked) return { ...previous, picked: false };
        }
      }
    }
  }
  fail('هذه العملية غير متاحة في حالة طلب المواد الحالية.');
}

// Called under the tenant write lock, both when a reservation changes and
// after a ledger replay (including backdated entries, corrections and voids).
export function checkStockReservations(records, inventory) {
  const held = records.filter(row => row.kind === 'stock-request' && row.reserved);
  if (!held.length) return;
  const balances = new Map(inventory.map(row => [row.code, row.locations]));
  const remaining = new Map();
  for (const request of held) for (const line of request.lines) {
    const key = line.item + ':' + line.location;
    const available = remaining.get(key) ?? balances.get(line.item)?.[line.location] ?? 0;
    const needed = quantity(line.qty) - quantity(line.fulfilled);
    if (needed > available)
      fail('رصيد {item} في {loc} لا يغطي الحجوزات. راجع طلب المواد {ref}.',
        { item: line.item, loc: line.location, ref: request.code });
    remaining.set(key, available - needed);
  }
}

export function stockDocumentLinks(records, cancelling = false) {
  const links = new Map();
  for (const row of records) {
    if (row.kind==='stock-split' && !row.cancelled && row.ref) links.set(row.ref,row.code);
    if (row.kind === 'stock-landed-cost' && !row.cancelled) {
      for (const line of row.lines) links.set(line.ref,row.code);
      for (const charge of row.charges ?? [row]) if (charge.expenseRef) links.set(charge.expenseRef,row.code);
    } else if (row.kind === 'stock-request') {
      for (const line of row.lines) for (const link of line.links) links.set(link.ref, row.code);
    } else if (!row.cancelled && row.ref && ['stock-bundle', 'stock-quality', 'stock-packing'].includes(row.kind)) {
      if (!cancelling || !row.posted) links.set(row.ref, row.code);
    }
  }
  return links;
}

export function stockItemInUse(records, item, { quantitiesOnly = false } = {}) {
  return records.some(row => {
    if (row.kind === 'stock-request')
      return row.status !== 'cancelled' && row.lines.some(line => line.item === item);
    if (row.kind === 'stock-alternative') return !row.disabled && (row.item === item || row.alternative === item);
    if (row.kind === 'stock-product') return !row.disabled && row.lines.some(line=>line.item===item);
    if (row.item !== item || row.disabled || row.cancelled) return false;
    if (['stock-reorder','stock-putaway','stock-price'].includes(row.kind)) return true;
    // Classifications and unposted batches require a stock item but store
    // no unit-dependent quantity. A cleared classification only retains its version.
    if (quantitiesOnly) return false;
    return ['stock-batch','stock-item-manufacturer','stock-quality-inspection-template'].includes(row.kind) ||
      (row.kind === 'stock-item' && !!(row.brand || row.attribute || row.tariff));
  });
}

const privateStockKinds = new Set(['stock-packing','stock-price','stock-shipping-rule','stock-shipment-parcel-template',
  'stock-delivery-settings','stock-manufacturer','stock-item-manufacturer','stock-customs-tariff-number',
  'stock-closing','stock-repost','stock-reposting-settings']);
export function stockProjection(records, end, financial) {
  const result = [];
  for (const row of records) {
    if (row.kind==='stock-landed-cost') {
      const voucher=financial && landedCostAt(row,end);
      if (voucher) result.push(voucher);
      continue;
    }
    if (!row.kind.startsWith('stock-') || row.date > end || (!financial && privateStockKinds.has(row.kind))) continue;
    if (row.kind === 'stock-shipment' || row.kind === 'stock-trip') {
      if (financial) result.push(shippingAt(row,end));
    } else if (row.kind === 'stock-request' && row.lines.some(line => line.links.some(link => link.date > end))) {
      result.push(updateProgress(row, row.lines.map(line => withLinks(line, line.links.filter(link => link.date <= end)))));
    } else if (!financial && row.kind === 'stock-item') {
      const {tariff,...fields}=row;
      result.push(fields);
    } else if (!financial && row.kind === 'stock-warehouse') {
      const { phone, email, ...publicFields } = row;
      result.push(publicFields);
    } else result.push(row);
  }
  return result;
}

export function stockDocument(body, data, context, ledger) {
  const { kind, values, version } = body ?? {};
  const financial = ['owner', 'accountant'].includes(context.role);
  if (typeof kind !== 'string' || !kind.startsWith('stock-') || !Number.isSafeInteger(version) ||
      version < 0 || !values || typeof values !== 'object' || Array.isArray(values)) fail('تعريف غير صالح');
  if (!financial && (context.role !== 'warehouse' || !['stock-request', 'stock-bundle', 'stock-quality', 'stock-batch'].includes(kind)))
    fail('ليست لديك صلاحية لهذه العملية');
  const id = code(body.code);
  const previous = data.professional.find(row => row.kind === kind && row.code === id);
  if (version !== (previous?.version ?? 0)) return null;
  let fields;
  switch (kind) {
    case 'stock-repost':
    case 'stock-closing':
    case 'stock-reposting-settings':
      fields = stockRepostingRecord({...body,code:id},data,previous,ledger,context);
      break;
    case 'stock-landed-cost':
      fields = stockLandedCostRecord(body,data,previous,ledger,context);
      break;
    case 'stock-product':
    case 'stock-price':
    case 'stock-coverage':
    case 'stock-split':
      fields = stockProductRecord(body,data,previous,ledger,context);
      break;
    case 'stock-shipment':
    case 'stock-trip':
      fields = stockShippingRecord(body,data,previous,ledger);
      break;
    case 'stock-alternative':
      fields = stockAlternativeRecord(body, data, previous);
      break;
    case 'stock-putaway':
      fields = stockPutawayRecord(body, data, previous, ledger);
      break;
    case 'stock-request':
      fields = materialRequest(values, data, previous, ledger);
      break;
    case 'stock-reorder':
      fields = reorderRule(values, data, previous);
      break;
    case 'stock-warehouse':
    case 'stock-warehouse-type':
      fields = stockWarehouseRecord(body, data, previous, context);
      break;
    default:
      if (kind==='stock-bundle' && previous && data.professional.some(row=>row.kind==='stock-split' &&
          !row.cancelled && [row.parentBundle,row.childBundle].includes(id)))
        fail('المستند مرتبط بمستند المخزون {ref}. افصل الارتباط أولًا.',{ref:id});
      if (previous?.posted && kind==='stock-bundle') fail('ألغِ الحركة الأصلية لإلغاء حزم التتبع المرتبطة بها.');
      fields = stockSetupKinds.has(kind) ? stockSetupRecord(body,data,previous,ledger,context)
        : stockToolRecord({ ...body, code: id }, data, previous, context, ledger);
  }
  const record = { ...fields, kind, code: id, version: version + 1 };
  if (kind==='stock-bundle' && record.cancelled)
    checkTracking(data.items,data.professional.filter(row=>row!==previous),ledger().materialMoves);
  if (kind === 'stock-request' && record.reserved)
    checkStockReservations([...data.professional.filter(row => row !== previous), record], ledger().inventory);
  return record;
}
