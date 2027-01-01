import { fiscalEnd, fiscalMonthEnd, fiscalStart, fiscalYearAt, nextFiscalDay } from './fiscal-year.js';

const previousDay=day=>new Date(Date.parse(day+'T00:00:00Z')-86400000).toISOString().slice(0,10);

// A farm can use the calendar before its first configured year or in a
// gap. Never extend the fallback through a custom or disabled fiscal year.
export function fiscalPeriodAt(state, day) {
  const year=fiscalYearAt(state,day);
  if (year) return year;
  const calendar=day.slice(0,4);
  let startDate=calendar+'-01-01', endDate=calendar+'-12-31';
  for (const row of state.professional ?? []) {
    if (row.kind!=='fiscal-year' || row.deleted) continue;
    const first=fiscalStart(row), last=fiscalEnd(row);
    if (last<day && last>=startDate) startDate=nextFiscalDay(last);
    if (first>day && first<=endDate) endDate=previousDay(first);
  }
  return {from:startDate.slice(0,7),to:endDate.slice(0,7),startDate,endDate};
}

export function budgetYear(state, month) {
  // Each month appears once, in the year containing its last day. Daily
  // document validation uses the unrounded bounds in fiscalPeriodAt.
  const year=fiscalPeriodAt(state,fiscalMonthEnd(month));
  if (fiscalEnd(year)===fiscalMonthEnd(year.to)) return year;
  return {...year,to:previousDay(year.to+'-01').slice(0,7)};
}

export function budgetMonths(from, to) {
  // A short or long year has no fixed month count. Bound iteration to the
  // supported calendar so malformed input cannot trigger an unbounded loop.
  const month=/^20\d\d-(?:0[1-9]|1[0-2])$/;
  if (!month.test(from) || !month.test(to)) return [];
  const months = [];
  for (let m = from; m <= to;) {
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
