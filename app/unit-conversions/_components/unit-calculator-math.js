import { availableConversions, conversionRatio, conversionValue, formulaFor } from '../../../public/conversion-factors.js';
import { formulaParts } from '../../../public/conversion-formulas.js';
import { decimalRatio, divide, isExact, ratio } from '../../../public/conversion-ratios.js';
import { stockConversions } from '../../../public/stock-units.js';
import { findUnit } from '../../units/_components/units.js';

// A stock row describes one unit in the item's base unit. Preserve fractions
// from the catalog and saved items, including older proportional formulas.
function scale(row) {
  if (!row.formula) return row.ratio ?? conversionValue(row.factor);
  if (row.formula.startsWith('ratio:')) return row.formula.slice(6);
  if (row.formula === 'meter:ellsUk' || row.formula === 'ellsUk:meter')
    return ratio(...formulaParts(row.formula, '1'));
}

function itemScales(data, item) {
  const rows = stockConversions(data, item);
  const scales = new Map();
  if (!rows[0]?.code) return scales;
  for (const row of rows) {
    if (!row.code) continue;
    const factor = scale(row);
    if (factor || row.formula) scales.set(row.code, factor);
  }
  return scales;
}

export function calculatorUnits(data, item) {
  if (!item) return data.units.filter((unit) => unit.enabled !== false);
  return [...itemScales(data, item).keys()].map((code) => findUnit(data, '', code));
}

function rule(data, scales, from, to) {
  if (!from || !to || from === to || (scales && (!scales.has(from) || !scales.has(to)))) return;
  const formula = formulaFor(data, from, to);
  if (formula) return { formula };
  // Cartons and trays both convert to eggs, and a bag of feed and a gram
  // both convert to kg. Divide before rounding either side to stock precision.
  if (scales?.get(from) && scales.get(to)) return { ratio: divide(scales.get(from), scales.get(to)) };
  const factor = conversionRatio(data, from, to);
  if (factor) return { ratio: factor };
}

export function calculatorTargets(data, item, fromCode) {
  if (!item) return availableConversions(data, fromCode).map(({ code }) => findUnit(data, '', code));
  const scales = itemScales(data, item);
  return [...scales.keys()].filter((code) => rule(data, scales, fromCode, code))
    .map((code) => findUnit(data, '', code));
}

export function calculateConversion(data, item, fromCode, toCode, quantity) {
  const conversion = rule(data, item ? itemScales(data, item) : undefined, fromCode, toCode);
  if (!conversion) return;
  const result = formulaParts(conversion.formula ?? 'ratio:' + conversion.ratio, quantity);
  if (!result) return;
  const [n, d] = result;
  if (!n) return { ...conversion, value: '0', approximate: false };
  // Keep at least nine significant digits even for sub-nano quantities. Never
  // round a small nonzero reading to zero or pass it through floating point.
  const magnitude = n < 0n ? -n : n;
  const places = Math.max(18, String(d).length - String(magnitude).length + 9);
  const fraction = ratio(magnitude, d);
  const value = (n < 0n ? '-' : '') + decimalRatio(fraction, places);
  return { ...conversion, value, approximate: !isExact(fraction, places) };
}
