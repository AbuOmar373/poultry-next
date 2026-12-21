// Positive rational scales. BigInt stays inside the calculation, and reduced
// fractions travel unchanged through JSON, the item master and the ledger.
export function ratio(n, d) {
  if (n <= 0n || d <= 0n) throw new RangeError('Expected a positive conversion ratio');
  let a = n, b = d;
  while (b) [a, b] = [b, a % b];
  return (n / a) + '/' + (d / a);
}

export function parts(value) {
  const text = String(value);
  if (text.length > 160 || !/^\d+(?:[./]\d+)?$/.test(text)) throw new RangeError('Invalid ratio');
  if (text.includes('/')) {
    const [n, d] = text.split('/').map(BigInt);
    if (!n || !d) throw new RangeError('Invalid ratio');
    return [n, d];
  }
  const [whole, fraction = ''] = text.split('.');
  const n = BigInt(whole + fraction);
  if (!n) throw new RangeError('Invalid ratio');
  return [n, 10n ** BigInt(fraction.length)];
}

export function multiply(left, right) {
  const [a, b] = parts(left), [c, d] = parts(right);
  return ratio(a * c, b * d);
}

export function divide(left, right) {
  const [a, b] = parts(left), [c, d] = parts(right);
  return ratio(a * d, b * c);
}

export function inverse(value) {
  const [n, d] = parts(value);
  return ratio(d, n);
}

export function decimalRatio(value, places = 9) {
  const [n, d] = parts(value);
  const scale = 10n ** BigInt(places);
  const rounded = (n * scale + d / 2n) / d;
  if (!places) return String(rounded);
  const digits = String(rounded).padStart(places + 1, '0');
  return (digits.slice(0, -places) + '.' + digits.slice(-places)).replace(/\.?0+$/, '');
}

export function isExact(value, places = 9) {
  const [n, d] = parts(value);
  return n * 10n ** BigInt(places) % d === 0n;
}

// Decimal shifts (µg to kg, ml to L, etc.) are exact. Preserve the ledger's
// rejection of an input that would add or lose a fraction of a stock step.
export function isDecimalSubunit(value) {
  return /^1\/10+$/.test(value);
}

// The ledger stores quantities in thousandths. Only definitions whose
// conversion needs finer precision are rounded, once, on the full amount.
export function stockByRatio(count, value) {
  if (count == null || count < 0n || count > 1_000_000_000_000n) return;
  const [n, d] = parts(value);
  const product = count * n;
  if (product > 1_000_000_000_000n * d) return;
  const result = (product + d / 2n) / d;
  if (count && !result) return;
  return { result: Number(result), rounded: product % d !== 0n };
}
