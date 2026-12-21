// Shared by the browser and the ledger. Work in billionths and round only
// the final factor, including for inverse and two-step conversions.
export const maxConversionFactor = 1_000_000_000;
export const factorScale = 1_000_000_000n;
const maximum = BigInt(maxConversionFactor) * factorScale;
const temperatures = new Set(['kelvin', 'fahrenheit', 'celsius']);
const frequencies = new Set(['hertz', 'kilohertz', 'megahertz', 'millihertz', 'nanohertz', 'cycleSecond']);

export function requiresFormula(from, to) {
  return (from !== to && temperatures.has(from) && temperatures.has(to)) ||
    (frequencies.has(from) && to?.startsWith('wavelengthIn')) ||
    (frequencies.has(to) && from?.startsWith('wavelengthIn'));
}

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

// The document code breaks ties between intermediaries independently of
// display order. Never chain results from this map into further conversions.
function factorsTo(data, target) {
  const result = new Map();
  const stock = data.units?.find((unit) => unit.code === target);
  if (!stock || stock.enabled === false) return result;
  result.set(target, '1');
  if (!stock.categoryCode) return result;
  const active = new Set(data.units
    .filter((unit) => unit.enabled !== false && unit.categoryCode === stock.categoryCode)
    .map((unit) => unit.code));
  const rows = [];
  for (const row of data.unitConversions ?? []) {
    if (row.referenceOnly || row.categoryCode !== stock.categoryCode ||
        !active.has(row.fromCode) || !active.has(row.toCode) ||
        row.fromCode === row.toCode) continue;
    const value = scaledFactor(row.value);
    if (value) rows.push({ code: row.code, from: row.fromCode, to: row.toCode, value });
  }
  rows.sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
  function add(code, n, d) {
    if (!result.has(code) && !requiresFormula(code, target)) result.set(code, decimal(n, d));
  }

  const outgoing = new Map(), incoming = new Map(), fromStock = new Map();
  for (const row of rows) {
    if (!outgoing.has(row.from)) outgoing.set(row.from, []);
    outgoing.get(row.from).push(row);
    if (row.to === target) {
      add(row.from, row.value);
      incoming.set(row.from, row.value);
    }
    if (row.from === target) fromStock.set(row.to, row.value);
  }
  for (const [to, value] of fromStock) add(to, factorScale ** 2n, value);

  // Prefer a common source, then a common destination, as in ERPNext.
  for (const [middle, value] of incoming)
    for (const row of outgoing.get(middle)) add(row.to, value * factorScale, row.value);
  for (const row of rows)
    if (fromStock.has(row.to)) add(row.from, row.value * factorScale, fromStock.get(row.to));

  // A single intermediate also works when both arrows point along a chain.
  for (const row of rows)
    if (incoming.has(row.to)) add(row.from, row.value * incoming.get(row.to), factorScale);
  for (const [middle, value] of fromStock)
    for (const row of outgoing.get(middle) ?? []) add(row.to, factorScale ** 3n, row.value * value);
  return result;
}

export function conversionFactor(data, fromCode, toCode) {
  return factorsTo(data, toCode).get(fromCode);
}

export function availableConversions(data, stockCode) {
  const factors = factorsTo(data, stockCode);
  return (data.units ?? [])
    .filter((unit) => unit.code !== stockCode && factors.get(unit.code))
    .map((unit) => ({ code: unit.code, factor: factors.get(unit.code) }));
}
