import { findUnit } from './unit-lookup.js';
import { stockRule } from './conversion-formulas.js';
import { availableConversions, requiresFormula, saleUnitRows } from './conversion-factors.js';

// Item factors override proportional conversions. A fixed multiplier cannot
// replace a temperature or wavelength formula, even on an older item.
export function stockConversions(data, item, type) {
  if (!item) return [];
  const base = findUnit(data, item.unit, item.unitCode);
  if (base?.enabled === false) return [];
  const rows = [{ unit: item.unit, code: base?.code, factor: '1' }];
  const conversions = new Map(base ? availableConversions(data, base.code).map((row) => [row.code, row]) : []);
  const seen = new Set([base?.code]);
  const definitions = type === 'sale'
    ? saleUnitRows(data, item, row => findUnit(data, row.unit, row.unitCode)?.code) : item.uoms ?? [];
  for (const row of definitions) {
    const unit = findUnit(data, row.unit);
    if (unit && (unit.enabled === false || seen.has(unit.code))) continue;
    const special = requiresFormula(unit?.standardCode ?? unit?.code, base?.standardCode ?? base?.code);
    const formula = special ? conversions.get(unit?.code)?.formula : row.formula;
    if (!formula && special) continue;
    if (unit) seen.add(unit.code);
    const rule = row.ratio ? { factor: row.factor, ratio: row.ratio } : { factor: row.factor };
    rows.push({ unit: row.unit, code: unit?.code, ...(formula ? { formula } : stockRule(unit, base, rule)) });
  }
  for (const [code, conversion] of conversions) {
    if (seen.has(code)) continue;
    const unit = findUnit(data, '', code);
    if (!unit || unit.enabled === false) continue;
    rows.push({ unit: unit.name, code, ...stockRule(unit, base, conversion) });
  }
  return rows;
}
