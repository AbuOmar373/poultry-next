import { fiscalYearAt } from './fiscal-year.js';

export function budgetYear(state, month) {
  const year = fiscalYearAt(state, month);
  if (year) return year;
  const calendar = month.slice(0, 4);
  // A farm may have defined its first non-calendar year partway through
  // an otherwise unconfigured calendar year. Keep the two periods disjoint.
  const months = budgetMonths(calendar + '-01', calendar + '-12');
  let start = months.indexOf(month), end = start;
  while (start > 0 && !fiscalYearAt(state, months[start - 1])) start--;
  while (end < 11 && !fiscalYearAt(state, months[end + 1])) end++;
  return { from: months[start], to: months[end] };
}

export function budgetMonths(from, to) {
  const months = [];
  for (let m = from; m <= to && months.length < 12;) {
    months.push(m);
    const next = new Date(m + '-01T00:00:00Z');
    next.setUTCMonth(next.getUTCMonth() + 1);
    m = next.toISOString().slice(0, 7);
  }
  return months;
}

// Calendar-month percentages are relative weights on short fiscal years.
// Largest remainders assign any spare halalas deterministically.
export function monthAmounts(months, amount, percentages) {
  const weights = months.map(month => percentages ? percentages[Number(month.slice(5)) - 1] : 1);
  const total = weights.reduce((sum, n) => sum + n, 0);
  if (!total) return null;
  const shares = weights.map((weight, i) => {
    const product = BigInt(weight) * BigInt(amount);
    return { i, amount: Number(product / BigInt(total)), fraction: Number(product % BigInt(total)) };
  });
  const extra = amount - shares.reduce((sum, share) => sum + share.amount, 0);
  const ordered = [...shares].sort((a, b) => b.fraction - a.fraction || a.i - b.i);
  for (let i = 0; i < extra; ++i) ordered[i].amount++;
  return shares.map(share => share.amount);
}
