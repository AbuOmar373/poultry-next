import { code, date, fail, FIXED, scale, snapshotStock, txt } from './engine.mjs';
import { isKilogram } from './input-texts.mjs';
import { assignItemGroup } from './item-groups.mjs';
import { assignItemAccounting } from './item-accounting.mjs';
import { itemPackaging } from './sale-packaging.mjs';
import { checkMovementUnits, movementConversion, unitIndex } from './units.mjs';
import { conversionValue } from '../public/conversion-factors.js';
import { eggPackSize, isEggCountUnit } from '../public/egg-units.js';
import { invoiceItemCode, saleProduct } from '../public/sale-products.js';

const flags = {
  disabled: false,
  wholeUnit: false,
  isStockItem: true,
  isFixedAsset: false,
  isSalesItem: true,
  isPurchaseItem: true,
  allowAlternativeItem: false,
  hasVariants: false,
  isCustomerProvidedItem: false,
  includeInManufacturing: true,
  isSubcontractedItem: false,
  inspectionBeforePurchase: false,
  inspectionBeforeDelivery: false,
};

export function stockUnit(value) {
  const unit = txt(value, 'الوحدة', 30);
  return isKilogram(unit) ? 'كجم' : unit;
}

function decimal(value, precision, label, max) {
  if (typeof value === 'number') value = String(value);
  const text = txt(value, label, 30);
  scale(text, precision, label, true, max * 10 ** precision);
  return text;
}

// Only save the fields supported by the item form. Balances and costs come
// from stock transactions and must never be set through master data.
export function normalizeItem(raw, data, creating) {
  const { items, locations, itemGroups, units: catalog, defaultItemUnitCode } = data;
  const item = {
    code: code(raw.code),
    modified: new Date().toISOString(),
  };
  item.name = txt(raw.name, 'الاسم', 160, true) || item.code;
  assignItemGroup(item, raw, itemGroups, creating);
  const unit = creating && raw.unit === undefined
    ? catalog?.find(row => row.code === (item.group === 'feed' ? 'kg' : defaultItemUnitCode) && row.enabled)?.name
    : raw.unit;
  item.unit = stockUnit(unit);
  if (item.group === 'feed' && item.unit !== 'كجم')
    fail('اختر كجم كوحدة مخزون للأعلاف. للشراء بالأكياس، أضف الكيس ومعامل تحويله في تبويب «وحدة القياس».');
  for (const [key, fallback] of Object.entries(flags)) {
    if (raw[key] !== undefined && typeof raw[key] !== 'boolean') fail('اختيار غير صالح');
    item[key] = raw[key] ?? fallback;
  }
  const variantOf = txt(raw.variantOf, 'قالب الصنف', 50, true);
  if (variantOf) {
    const template = items.find((x) => x.code === variantOf);
    if (item.hasVariants || item.code === variantOf || !template?.hasVariants)
      fail('اختر قالبًا آخر لهذا الصنف. لا يمكن ربط قالب بقالب آخر.');
    if (template.disabled && !items.some((x) => x.code === item.code && x.variantOf === variantOf))
      fail('لا يمكن ربط الصنف بقالب معطّل.');
    item.variantOf = variantOf;
  }
  if (!item.hasVariants && items.some((x) => x.variantOf === item.code))
    fail('افصل الأصناف المرتبطة بهذا القالب أولًا.');
  if (item.isFixedAsset) {
    if (item.isStockItem) fail('لا يمكن تتبّع الأصل الثابت كمخزون.');
    item.assetCategory = txt(raw.assetCategory, 'نوع الأصل');
    if (!Object.hasOwn(FIXED, item.assetCategory)) fail('نوع الأصل غير صالح');
  }
  if (item.isPurchaseItem && item.isCustomerProvidedItem) fail('لا يمكن شراء صنف يوفّره العميل.');
  const previous = creating ? undefined : items.find(row => row.code === item.code);
  for (const field of ['hasBatchNo','hasSerialNo']) {
    if (raw[field] !== undefined && typeof raw[field] !== 'boolean') fail('اختيار غير صالح');
    if (raw[field] ?? previous?.[field]) item[field]=true;
  }
  if (item.hasSerialNo) item.wholeUnit=true;
  const packaging = itemPackaging(raw.salePackaging, previous?.salePackaging);
  if (packaging) item.salePackaging = packaging;
  if (raw.linkedToFlock !== undefined && typeof raw.linkedToFlock !== 'boolean') fail('اختيار غير صالح');
  const linked = raw.linkedToFlock ?? previous?.linkedToFlock;
  if (linked !== undefined) item.linkedToFlock = linked;
  if (linked) {
    if (!isStockItem(item) || !item.isSalesItem) fail('هذا الصنف غير متاح للبيع.');
    const base = unitIndex(catalog)(item.unit) ?? { name: item.unit, enabled: true };
    const count = isEggCountUnit(base);
    item.flockProduct = raw.flockProduct ?? previous?.flockProduct ?? (count ? 'eggs' : 'item');
    if (!['item', 'eggs', 'manure'].includes(item.flockProduct)) fail('نوع البيع غير صالح');
    if (item.flockProduct === 'eggs' && !count)
      fail('وحدة القياس غير متاحة لهذا الصنف. اختر الوحدة من جديد.');
  }
  assignItemAccounting(item, raw, data, previous);
  if ((item.hasBatchNo || item.hasSerialNo) &&
      (!isStockItem(item) || (item.linkedToFlock && item.flockProduct!=='item')))
    fail('التتبع متاح للأصناف التي تتحرك في دفتر المخزون فقط.');
  for (const field of ['defaultLocation', 'supplier']) {
    if (raw[field] === undefined && previous?.[field]) item[field] = previous[field];
  }
  if (raw.defaultLocation) {
    item.defaultLocation = code(raw.defaultLocation, 'المستودع');
    if (!locations.some((x) => x.code === item.defaultLocation))
      fail('{label} غير موجود: {key}', { label: 'المستودع', key: item.defaultLocation });
  }
  if (raw.endOfLife) item.endOfLife = date(raw.endOfLife);
  for (const [key, limit] of Object.entries({
    brand: 160,
    supplier: 160,
    purchaseTaxCategory: 160,
    salesTaxCategory: 160,
    qualityTemplate: 160,
    description: 2000,
    barcode: 80,
    weightUom: 30,
  })) {
    const value = txt(raw[key], 'الصنف', limit, true);
    if (value) item[key] = value;
  }
  if (item.barcode && items.some((x) => x.code !== item.code && x.barcode === item.barcode))
    fail('الباركود مستخدم لصنف آخر.');
  for (const [key, precision, label, max] of [
    ['standardRate', 4, 'سعر الوحدة', 100_000_000],
    ['weightPerUnit', 4, 'وزن الوحدة', 100_000_000],
    ['minOrderQty', 3, 'الكمية', 1_000_000_000],
    ['safetyStock', 3, 'الكمية', 1_000_000_000],
    ['leadTimeDays', 0, 'عدد الأيام', 36500],
    ['warrantyPeriod', 0, 'عدد الأيام', 36500],
    ['maxDiscount', 2, 'نسبة الخصم', 100],
  ]) {
    if (raw[key] !== undefined && raw[key] !== '') item[key] = decimal(raw[key], precision, label, max);
  }
  const units = new Set([item.unit]);
  if (raw.uoms !== undefined) {
    if (!Array.isArray(raw.uoms) || raw.uoms.length > 50) fail('راجع وحدات القياس الإضافية.');
    item.uoms = raw.uoms.map((row) => {
      const unit = stockUnit(row?.unit);
      if (units.has(unit)) fail('لا يمكن تكرار وحدة القياس.');
      units.add(unit);
      // Only a blank cell may use the catalog. Invalid manual values must fail.
      const blank = row.factor == null || row.factor === '';
      const factor = blank ? '' : conversionValue(row.factor);
      if (factor === undefined) fail('أدخل معاملًا أكبر من صفر وحتى مليار، بتسع منازل عشرية كحد أقصى.');
      return { unit, factor };
    });
  }
  for (const key of ['purchaseUom', 'salesUom']) {
    if (!raw[key]) continue;
    const unit = stockUnit(raw[key]);
    // An omitted override follows the main unit, including translations.
    if (unit !== item.unit) item[key] = unit;
  }
  return item;
}

export const isStockItem = (item) => item.isStockItem !== false && !item.isFixedAsset && !item.hasVariants;

// Validate new or changed movements only. Replaying an older movement after an item
// is disabled, expired or made unavailable for purchase must still work.
export function checkMovementItem(event, data) {
  const key = invoiceItemCode(event);
  const item = data.items.find((x) => x.code === key);
  if (!item) fail('{label} غير موجود: {key}', { label: 'الصنف', key });
  if (item.disabled) fail('الصنف معطّل.');
  if (!isStockItem(item)) fail('هذا الصنف لا يقبل حركات المخزون.');
  if (item.endOfLife && event.date > item.endOfLife) fail('تاريخ الحركة بعد نهاية عمر الصنف.');
  if (event.type === 'purchase' && item.isPurchaseItem === false) fail('هذا الصنف غير متاح للشراء.');
  if (event.type === 'sale' && item.isSalesItem === false) fail('هذا الصنف غير متاح للبيع.');
  return item;
}

// Only new sales follow the current master. An existing sale keeps its
// original warehouse or flock when the item is later reclassified.
function checkSaleSource(line, item) {
  // Older clients could use a count item for eggs before the checkbox existed.
  if (line.product === 'eggs' && item.linkedToFlock === undefined) return;
  if (saleProduct(item) !== line.product) fail('نوع البيع غير صالح');
  if (item.linkedToFlock && !line.flock) fail('أدخل {label}', { label: 'القطيع' });
  if (!item.linkedToFlock && line.flock) fail('نوع البيع غير صالح');
}

export function checkItemMovement(event, data, { expectedFactor, expectedFormula, expectedRatio } = {}, prior) {
  const item = checkMovementItem(event, data);
  if (event.type === 'sale' && !prior) checkSaleSource(event, item);
  const conversion = event.uom ? movementConversion(data, item, event.uom, event.type) : { factor: '1' };
  if (!conversion) fail('وحدة القياس غير متاحة لهذا الصنف. اختر الوحدة من جديد.');
  snapshotStock(event, item, expectedFactor, conversion, expectedFormula, expectedRatio);
  checkMovementUnits(event, item, data.units);
}

// The item defines the unit and rate, while the flock owns the stock.
// Never assign .item or a warehouse to the posted egg sale.
export function snapshotEggSale(line, date, data, input, prior) {
  const movement = { type: 'sale', date, item: line.eggItem, qty: line.qty };
  const item = checkMovementItem(movement, data);
  if (!prior) checkSaleSource(line, item);
  const lookup = unitIndex(data.units);
  const base = lookup(item.unit), entered = lookup(line.eggUom);
  if (!isEggCountUnit(base)) fail('وحدة القياس غير متاحة لهذا الصنف. اختر الوحدة من جديد.');
  if (!entered) fail('وحدة قياس غير صالحة.');
  if (entered !== base || prior) movement.uom = line.eggUom;
  const rule = prior ? { factor: prior.pack } :
    movement.uom ? movementConversion(data, item, movement.uom, 'sale') : { factor: '1' };
  const pack = eggPackSize(rule);
  if (!pack) fail('وحدة القياس غير متاحة لهذا الصنف. اختر الوحدة من جديد.');
  if (input.pack !== undefined && Number(line.pack) !== Number(pack))
    fail('تغيّر معامل التحويل. اختر الوحدة من جديد.');
  snapshotStock(movement, { wholeUnit: true }, input.expectedFactor, rule, input.expectedFormula, input.expectedRatio);
  checkMovementUnits(movement, item, data.units);
  line.pack = pack;
  line.stockQty = movement.stockQty;
}
