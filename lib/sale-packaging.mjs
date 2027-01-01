import { code, fail, txt } from './engine.mjs';
import { unitIndex } from './units.mjs';
import { invoiceItemCode } from '../public/sale-products.js';
import {
  matchPackUnit, packagingMaterial, packagingUnits, salePackagingPlan, traysPerCarton,
} from '../public/packaging-rules.js';

const invalid = () => fail('راجع أصناف التعبئة ووحدات البيع في بطاقة الصنف.');
const invalidRatio = () => fail('يجب أن يساوي الكرتون عددًا صحيحًا من الأطباق أكبر من واحد.');

export function itemPackaging(raw, previous) {
  if (raw === undefined) return previous && { ...previous };
  if (raw === null) return;
  if (typeof raw !== 'object' || Array.isArray(raw)) invalid();
  const rule = { trayUnit: txt(raw.trayUnit, 'الوحدة', 30), trayItem: code(raw.trayItem, 'الصنف') };
  if (raw.cartonUnit || raw.cartonItem) {
    rule.cartonUnit = txt(raw.cartonUnit, 'الوحدة', 30);
    rule.cartonItem = code(raw.cartonItem, 'الصنف');
  }
  return rule;
}

function material(data, product, id, role, lookup, day) {
  const row = data.items.find(i => i.code === id);
  if (!packagingMaterial(row, product.code)) invalid();
  const unit = lookup(row.unit);
  if (unit?.enabled === false || (role === 'tray' ? unit?.code === 'carton' : unit?.code === 'tray')) invalid();
  if (day && row.endOfLife && day > row.endOfLife) fail('تاريخ الحركة بعد نهاية عمر الصنف.');
}

// Called after the item UOM table is resolved, including catalog factors.
export function checkItemPackaging(item, data) {
  const config = item.salePackaging;
  if (!config) return;
  if (item.isSalesItem === false || item.isStockItem === false || item.isFixedAsset || item.hasVariants) invalid();
  const lookup = unitIndex(data.units);
  const rows = packagingUnits(data, item, lookup);
  const tray = matchPackUnit(rows, config.trayUnit, lookup);
  if (!tray || tray.code === 'carton' || tray.formula || lookup(tray.unit)?.enabled === false) invalid();
  config.trayUnit = tray.unit;
  material(data, item, config.trayItem, 'tray', lookup);
  if (config.cartonUnit) {
    const carton = matchPackUnit(rows, config.cartonUnit, lookup);
    if (!carton || carton.code === 'tray' || config.trayItem === config.cartonItem || lookup(carton.unit)?.enabled === false) invalid();
    if (!traysPerCarton(tray, carton)) invalidRatio();
    config.cartonUnit = carton.unit;
    material(data, item, config.cartonItem, 'carton', lookup);
  }
}

function selection(raw) {
  if (raw === undefined) return;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      Object.keys(raw).some(k => !['trayItem', 'cartonItem', 'location'].includes(k))) invalid();
  const choice = { trayItem: code(raw.trayItem, 'الصنف'), location: code(raw.location, 'المستودع') };
  if (raw.cartonItem) choice.cartonItem = code(raw.cartonItem, 'الصنف');
  return choice;
}

export function samePackaging(original, raw) {
  return (original.lines ?? [original]).every((line, i) => {
    const request = selection((raw.lines?.[i] ?? raw).packaging);
    return JSON.stringify(line.packaging) === JSON.stringify(request);
  });
}

function quantity(qty, multiplier) {
  const count = Number(qty);
  if (!Number.isSafeInteger(count) || count <= 0 || !Number.isSafeInteger(multiplier) ||
      multiplier < 1 || count * multiplier > 1_000_000_000)
    fail('أدخل عددًا صحيحًا من وحدات البيع المعبأة.');
  return String(count * multiplier);
}

// The client may choose a material and a warehouse, never the quantities to issue.
export function snapshotPackaging(event, raw, data) {
  const lookup = unitIndex(data.units);
  if (event.lines && raw.packaging !== undefined) invalid();
  for (const [i, line] of (event.lines ?? [event]).entries()) {
    const input = raw.lines?.[i] ?? raw;
    const choice = selection(input.packaging);
    const item = data.items.find(x => x.code === invoiceItemCode(line));
    const eggs = line.product === 'eggs';
    // An unnamed manual pack cannot distinguish a tray from a carton.
    // Historical invoices are replayed without passing through this gate.
    if (eggs && !item && (line.eggUom ? ['tray','carton'].includes(lookup(line.eggUom)?.code) : Number(line.pack) > 1))
      fail('اختر صنف البيض ووحدة البيع لتحديد مواد التعبئة.');
    const plan = salePackagingPlan(data, item, line.eggUom || line.uom || item?.unit, lookup, eggs);
    if (!plan) {
      if (choice) invalid();
      continue;
    }
    if (!plan.trays) invalidRatio();
    if (!choice || plan.boxed !== Boolean(choice.cartonItem))
      fail('اختر مواد التعبئة ومستودعها لإتمام البيع.');
    const { trayItem, cartonItem, location } = choice;
    if (trayItem === cartonItem || !data.locations.some(row => row.code === location)) invalid();
    material(data, item, trayItem, 'tray', lookup, event.date);
    line.packaging = choice;
    line.postedPackaging = [{ item: trayItem, location, qty: quantity(line.qty, plan.trays) }];
    if (plan.boxed) {
      material(data, item, cartonItem, 'carton', lookup, event.date);
      line.postedPackaging.push({ item: cartonItem, location, qty: quantity(line.qty, 1) });
    }
  }
}

// Audit edits retain the original packaging recipe even after a master change.
export function resizePackaging(line, prior, data, day) {
  if (!prior.postedPackaging) return;
  const lookup = unitIndex(data.units);
  const product = { code: invoiceItemCode(prior) };
  line.postedPackaging = prior.postedPackaging.map(row => {
    material(data, product, row.item, row.item === prior.packaging.trayItem ? 'tray' : 'carton', lookup, day);
    return { ...row, qty: quantity(line.qty, Number(row.qty) / Number(prior.qty)) };
  });
}
