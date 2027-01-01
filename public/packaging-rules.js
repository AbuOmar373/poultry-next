import { conversionRule, saleUnitRows, scaledFactor } from './conversion-factors.js';
import { divide, parts } from './conversion-ratios.js';
import { saleProduct } from './sale-products.js';

export function packagingMaterial(material, productCode) {
  return material?.group === 'packing' && material.code !== productCode && !material.disabled &&
    material.isStockItem !== false && !material.hasVariants && !material.isFixedAsset && !material.linkedToFlock;
}

// The ratio must be exact. A rounded catalog conversion must never turn a
// fraction of a tray into an extra (or missing) stock movement.
export function traysPerCarton(tray, carton) {
  if (tray?.formula || carton?.formula || !scaledFactor(tray?.factor) || !scaledFactor(carton?.factor)) return;
  const fraction = row => row.ratio || String(row.factor).replace(/^\./, '0.');
  const [n, d] = parts(divide(fraction(carton), fraction(tray)));
  if (d === 1n && n > 1n && n <= 1_000_000_000n) return Number(n);
}

export function packagingUnits(data, item, lookup) {
  const rows = saleUnitRows(data, item, row => lookup(row.unit, row.unitCode)?.code);
  return [{ unit: item.unit, factor: '1', unitCode: item.unitCode }, ...rows]
    .map(row => ({ ...row, code: lookup(row.unit, row.unitCode)?.code }));
}

export function matchPackUnit(rows, name, lookup) {
  if (!name) return;
  const code = lookup(name)?.code;
  return rows.find(row => row.unit === name || (code && row.code === code));
}

export function salePackagingPlan(data, item, unit, lookup, eggs = saleProduct(item) === 'eggs') {
  if (!item || !unit) return;
  const config = item.salePackaging;
  if (!config && !eggs) return;
  const rows = packagingUnits(data, item, lookup);
  const selected = matchPackUnit(rows, unit, lookup);
  const tray = matchPackUnit(rows, config?.trayUnit, lookup);
  const carton = matchPackUnit(rows, config?.cartonUnit, lookup);
  if (selected && selected === tray) return { boxed: false, trays: 1 };
  if (selected && selected === carton) return { boxed: true, trays: traysPerCarton(tray, carton) };
  // The unit picker can also offer catalog conversions absent from the item.
  const code = selected?.code ?? lookup(unit)?.code;
  if (eggs && code === 'tray') return { boxed: false, trays: 1 };
  if (eggs && code === 'carton') {
    const standardTray = rows.find(row => row.code === 'tray') ?? tray ?? conversionRule(data, 'tray', rows[0].code);
    const box = selected ?? conversionRule(data, 'carton', rows[0].code);
    return { boxed: true, trays: traysPerCarton(standardTray, box) };
  }
}
