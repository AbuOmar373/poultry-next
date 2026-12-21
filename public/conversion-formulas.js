import { inverse, isDecimalSubunit, parts } from './conversion-ratios.js';

// Canonical identifiers are stable even if a farm relabels a unit. The same
// expression is used for a preview, a new stock movement and historical replay.
// Absolute zero in hundredths of each degree, and relative scale in ninths.
const temperatures = new Map([
  ['kelvin', [0n, 9n]], ['celsius', [-27315n, 9n]], ['fahrenheit', [-45967n, 5n]],
]);
// Integer scales keep the vacuum relation f λ = c exact through the final division.
const frequencies = new Map([
  ['nanohertz', 1n], ['millihertz', 1_000_000n], ['hertz', 1_000_000_000n],
  ['cycleSecond', 1_000_000_000n], ['kilohertz', 1_000_000_000_000n], ['megahertz', 1_000_000_000_000_000n],
]);
const wavelengths = new Map([
  ['wavelengthInKilometres', 1_000n], ['wavelengthInMegametres', 1_000_000n], ['wavelengthInGigametres', 1_000_000_000n],
]);
const lightSpeed = 299_792_458n;
const expressions = new Map([
  ['meter:ellsUk', 'ell = m / 1.143'],
  ['ellsUk:meter', 'm = ell × 1.143'],
  ['celsius:fahrenheit', '°F = °C × 9/5 + 32'],
  ['fahrenheit:celsius', '°C = (°F − 32) × 5/9'],
  ['celsius:kelvin', 'K = °C + 273.15'],
  ['kelvin:celsius', '°C = K − 273.15'],
  ['fahrenheit:kelvin', 'K = (°F − 32) × 5/9 + 273.15'],
  ['kelvin:fahrenheit', '°F = (K − 273.15) × 9/5 + 32'],
]);
const symbols = {
  hertz: 'Hz', cycleSecond: 'cycle/s', nanohertz: 'nHz', millihertz: 'mHz', kilohertz: 'kHz', megahertz: 'MHz',
  wavelengthInKilometres: 'km', wavelengthInMegametres: 'Mm', wavelengthInGigametres: 'Gm',
};

export function requiresFormula(from, to) {
  return (from !== to && temperatures.has(from) && temperatures.has(to)) ||
    (frequencies.has(from) && wavelengths.has(to)) || (wavelengths.has(from) && frequencies.has(to));
}

export function formulaBetween(from, to) {
  if (!from || !to || from.enabled === false || to.enabled === false || from.categoryCode !== to.categoryCode) return;
  const a = from.standardCode ?? from.code, b = to.standardCode ?? to.code;
  if (!requiresFormula(a, b)) return;
  if (from.categoryCode !== (temperatures.has(a) ? 'temperature' : 'frequencyAndWavelength')) return;
  return a + ':' + b;
}

export function formulaFor(data, fromCode, toCode) {
  return formulaBetween(data.units?.find((u) => u.code === fromCode), data.units?.find((u) => u.code === toCode));
}

// The reciprocal of 1.143 never terminates. Keep the editable catalog factor
// for display, but use the exact fraction when posting the default inverse.
// A farm-specific factor with another value still takes precedence.
const ellInverse = format(1000n, 1143n, 9);
export function stockRule(from, to, rule) {
  if (rule?.factor === ellInverse && (from?.standardCode ?? from?.code) === 'meter' &&
      (to?.standardCode ?? to?.code) === 'ellsUk') return { formula: 'meter:ellsUk' };
  return rule;
}

export function wavelengthMetres(code) {
  return wavelengths.get(code);
}

function pair(formula) {
  if (typeof formula !== 'string') return;
  const [from, to, extra] = formula.split(':');
  if (extra === undefined && (requiresFormula(from, to) || expressions.has(formula))) return [from, to];
}

function ratioFormula(formula) {
  if (typeof formula === 'string' && /^ratio:[1-9]\d{0,69}\/[1-9]\d{0,69}$/.test(formula)) return formula.slice(6);
}

export function reverseFormula(formula) {
  const scale = ratioFormula(formula);
  if (scale) return 'ratio:' + inverse(scale);
  return pair(formula)?.reverse().join(':');
}

function waveDivisor(from, to) {
  return (frequencies.get(from) ?? frequencies.get(to)) * (wavelengths.get(from) ?? wavelengths.get(to));
}

export function formulaText(formula) {
  const scale = ratioFormula(formula);
  if (scale) return '× (' + scale + ')';
  if (expressions.has(formula)) return expressions.get(formula);
  const units = pair(formula);
  if (!units) return '';
  const [from, to] = units;
  const constant = format(lightSpeed * 1_000_000_000n, waveDivisor(from, to), 15);
  return symbols[to] + ' = ' + constant + ' / ' + symbols[from];
}

// Signed decimals are valid readings. Inventory has stricter limits below.
export function formulaParts(formula, quantity) {
  const units = pair(formula);
  const ratio = ratioFormula(formula);
  if ((!units && !ratio) || (typeof quantity !== 'string' && typeof quantity !== 'number')) return;
  const text = typeof quantity === 'number' && Math.abs(quantity) < 1e-6 && Number(quantity.toFixed(18)) === quantity
    ? quantity.toFixed(18) : String(quantity).trim();
  if (text.length > 40 || !/^[+-]?(?:\d+|\d*\.\d{1,18})$/.test(text)) return;
  const n = BigInt(text.replace('.', ''));
  const d = 10n ** BigInt(text.split('.')[1]?.length ?? 0);
  if (ratio) {
    const [a, b] = parts(ratio);
    return [a * n, b * d];
  }
  const [from, to] = units;
  if (formula === 'meter:ellsUk') return [n * 1000n, d * 1143n];
  if (formula === 'ellsUk:meter') return [n * 1143n, d * 1000n];
  if (temperatures.has(from)) {
    const [zero, scale] = temperatures.get(from);
    const [targetZero, targetScale] = temperatures.get(to);
    const absolute = (100n * n - zero * d) * scale;
    if (absolute < 0n) return;
    return [absolute + targetZero * d * targetScale, 100n * d * targetScale];
  }
  if (n <= 0n) return;
  return [lightSpeed * 1_000_000_000n * d, waveDivisor(from, to) * n];
}

function format(n, d, digits) {
  const magnitude = ((n < 0n ? -n : n) * 10n ** BigInt(digits) + d / 2n) / d;
  const sign = n < 0n && magnitude ? '-' : '';
  if (!digits) return sign + magnitude;
  const text = String(magnitude).padStart(digits + 1, '0');
  return sign + (text.slice(0, -digits) + '.' + text.slice(-digits)).replace(/\.?0+$/, '');
}

export function convertFormula(formula, quantity, digits = 9) {
  if (!Number.isInteger(digits) || digits < 0 || digits > 18) return;
  const result = formulaParts(formula, quantity);
  if (result) return format(...result, digits);
}

export function formulaNeedsRounding(formula, quantity) {
  const result = formulaParts(formula, quantity);
  return !!result && result[0] * 1000n % result[1] !== 0n;
}

export function stockFormulaQuantity(formula, quantity, allowZero = false) {
  const text = String(quantity).trim();
  const scale = ratioFormula(formula);
  if (!/^\d*\.?\d+$/.test(text) || (text.split('.')[1]?.length ?? 0) > 3 ||
      Number(text) > 1_000_000_000 || (!scale && Number(text) === 0)) return;
  const result = formulaParts(formula, quantity);
  if (!result) return;
  const [n, d] = result;
  if (n < 0n || n > 1_000_000_000n * d) return;
  if (scale && isDecimalSubunit(scale) && n * 1000n % d !== 0n) return;
  const rounded = format(n, d, 3);
  if (rounded !== '0' || (allowZero && n === 0n)) return rounded;
}
