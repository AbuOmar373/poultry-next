import { formulaBetween, requiresFormula, wavelengthMetres } from './conversion-formulas.js';
import { decimalRatio, inverse, isDecimalSubunit, isExact, multiply, parts, ratio } from './conversion-ratios.js';
import { latinDigits } from './digits.js';
export {
  convertFormula, formulaFor, formulaText, requiresFormula, reverseFormula, stockFormulaQuantity,
} from './conversion-formulas.js';

export function normalizeNumber(text) {
  return latinDigits(text.trim()).replace('٫', '.').replace(/[\u061c\u200e\u200f]/gu, '').replace('−', '-').replace(/^\./, '0.').replace(/^-\./, '-0.');
}

// The nine-place limit applies to editable factors. Built-in conversions and
// calculated reciprocals can carry higher precision through to posting.
export const maxConversionFactor = 1_000_000_000;
export const factorScale = 1_000_000_000n;
const maximum = BigInt(maxConversionFactor) * factorScale;

export function scaledFactor(value) {
  if (typeof value === 'number' && value > 0 && value < 1e-6 && Number(value.toFixed(9)) === value)
    value = value.toFixed(9);
  if (typeof value !== 'string' && typeof value !== 'number') return;
  const text = String(value).trim();
  if (text.length > 30 || !/^(?:\d+|\d*\.\d{1,9})$/.test(text)) return;
  const [integer, fraction = ''] = text.split('.');
  const result = BigInt(integer + fraction.padEnd(9, '0'));
  if (result > 0n && result <= maximum) return result;
}

function decimal(numerator, denominator = 1n) {
  const rounded = (numerator + denominator / 2n) / denominator;
  if (!rounded || rounded > maximum) return;
  const digits = String(rounded).padStart(10, '0');
  return (digits.slice(0, -9) + '.' + digits.slice(-9)).replace(/\.?0+$/, '');
}

export function conversionValue(input) {
  const value = scaledFactor(input);
  return value && decimal(value);
}

// A variant's own definition wins. A template factor is meaningful only
// when it converts to the very same stock unit as the variant.
export function saleUnitRows(data, item, baseCode) {
  const rows = item.uoms ?? [];
  if (!item.variantOf) return rows;
  const template = data.items.find(row => row.code === item.variantOf && row.hasVariants && !row.disabled);
  const base = baseCode(item);
  return template?.uoms?.length && base && baseCode(template) === base
    ? rows.concat(template.uoms) : rows;
}

// Store the exact ratio for each edge in both directions. Prefer the direct
// edge, then a common source, a common destination and finally a chain.
// Sorting BOTH document IDs makes ties independent of traversal direction.
function factorsTo(data, target) {
  const result = new Map();
  const stock = data.units?.find((unit) => unit.code === target);
  if (!stock || stock.enabled === false) return result;
  result.set(target, { ratio: '1/1' });
  if (!stock.categoryCode) return result;
  const active = new Map(data.units
    .filter((unit) => unit.enabled !== false && unit.categoryCode === stock.categoryCode)
    .map((unit) => [unit.code, unit.standardCode ?? unit.code]));
  const edges = new Map();
  const link = (to, from, row, value, forward) => {
    if (!edges.has(to)) edges.set(to, []);
    edges.get(to).push({ from, code: row.code, ratio: value, forward, standard: !!row.ratio });
  };
  for (const row of data.unitConversions ?? []) {
    const { fromCode: from, toCode: to } = row;
    if (row.referenceOnly || row.formula || row.categoryCode !== stock.categoryCode ||
        !active.has(from) || !active.has(to) || from === to || requiresFormula(active.get(from), active.get(to))) continue;
    const scaled = scaledFactor(row.value);
    if (!scaled) continue;
    const value = row.ratio && decimalRatio(row.ratio) === row.value ? row.ratio : ratio(scaled, factorScale);
    link(to, from, row, value, true);
    link(from, to, row, inverse(value), false);
  }
  const direct = edges.get(target) ?? [];
  for (const edge of direct) result.set(edge.from, edge);
  const metres = wavelengthMetres(active.get(target));
  if (metres && stock.categoryCode === 'frequencyAndWavelength') {
    for (const [code, standard] of active) {
      const source = wavelengthMetres(standard);
      if (source && !result.has(code)) result.set(code, { ratio: ratio(source, metres), standard: true });
    }
  }
  for (const last of direct) {
    for (const first of edges.get(last.from) ?? []) {
      const { from } = first;
      const current = result.get(from);
      if ((current && !current.rank) || requiresFormula(active.get(from), active.get(target))) continue;
      const priority = first.forward === last.forward ? 2 : last.forward ? 0 : 1;
      const rank = priority + '/' + [first.code, last.code].sort().join('/');
      if (!current || rank < current.rank) result.set(from, {
        rank, ratio: multiply(first.ratio, last.ratio), standard: first.standard || last.standard,
      });
    }
  }
  return result;
}

// A nine-place decimal is an editor value, not a calculation input. For
// standard sizes which do not fit stock precision, or repeating reciprocals,
// retain the fraction until the actual transaction quantity is known.
function rule(edge) {
  if (!edge) return;
  // Two legal factors can produce a ratio outside the editor's bounds.
  // Keep both directions usable without rounding a tiny scale to zero.
  const [n, d] = parts(edge.ratio);
  if (n > d * factorScale || d > n * factorScale) return { formula: 'ratio:' + edge.ratio };
  const factor = decimalRatio(edge.ratio);
  const exact = isDecimalSubunit(edge.ratio) || isExact(edge.ratio, edge.standard ? 3 : 9);
  return exact ? { factor } : { factor, ratio: edge.ratio };
}

export function conversionRatio(data, fromCode, toCode) {
  return factorsTo(data, toCode).get(fromCode)?.ratio;
}

export function conversionRule(data, fromCode, toCode) {
  return rule(factorsTo(data, toCode).get(fromCode));
}

export function conversionFactor(data, fromCode, toCode) {
  const conversion = conversionRule(data, fromCode, toCode);
  if (conversion?.formula) return decimalRatio(conversion.formula.slice(6), 27);
  return conversion?.factor;
}

export function availableConversions(data, stockCode) {
  const factors = factorsTo(data, stockCode);
  const units = data.units ?? [];
  const stock = units.find((u) => u.code === stockCode);
  const result = [];
  for (const unit of units) {
    const { code } = unit;
    if (code === stockCode) continue;
    const formula = formulaBetween(unit, stock);
    if (formula) result.push({ code, formula });
    else {
      const conversion = rule(factors.get(code));
      if (conversion) result.push({ code, ...conversion });
    }
  }
  return result;
}
