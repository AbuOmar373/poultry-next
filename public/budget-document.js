import { restrictedAccounts } from './account-types.js';
import { budgetYear, fiscalPeriodAt } from './budget-period.js';
import { fiscalEnd, fiscalMonthEnd } from './fiscal-year.js';
import { compatibleDistribution, periodWeights } from './monthly-distribution.js';

const intervals = new Map([['monthly',1],['quarterly',3],['half-yearly',6],['yearly',12]]);
const validMonth = month => typeof month==='string' && /^20\d\d-(?:0[1-9]|1[0-2])$/.test(month);
const index = month => Number(month.slice(0,4))*12 + Number(month.slice(5))-1;
const monthAt = n => Math.floor(n/12)+'-'+String(n%12+1).padStart(2,'0');

export function budgetAccounts(chart) {
  const blocked = restrictedAccounts(chart);
  return chart.filter(row => !row.isGroup && !blocked.has(row.code) && ['income','expense'].includes(row.group));
}

// An unrestricted template repeats by calendar month across fiscal years.
// A year-specific template must cover the entire budget.
export function budgetTemplates(state,from,to) {
  if (!validMonth(from) || !validMonth(to) || to<from) return [];
  const year=fiscalPeriodAt(state,from+'-01');
  const covered=fiscalMonthEnd(to)<=fiscalEnd(year);
  return (state.professional ?? []).filter(row=>compatibleDistribution(row,year) &&
    (!row.fiscalYear || covered));
}

// Sum only the calendar months actually covered by each period. Allocate
// currency from those exact weights, independently of displayed percentages.
export function budgetPeriodWeights(from,to,frequency,weights) {
  return budgetPeriods(from,to,frequency).map(period=>
    periodWeights({weights},period.from,period.to,'yearly')[0].weight);
}

// Calendars without an explicit fiscal year use the same disjoint fallback
// periods as the rest of the farm. Keep disabled ranges occupied.
export function budgetYears(state,month=state.month) {
  const first = state.start?.slice(0,7);
  const current = validMonth(month) ? month : validMonth(first) ? first : new Date().toISOString().slice(0,7);
  let from = validMonth(first) ? first : current;
  let to = monthAt(Math.min(index('2099-12'), index(current)+60));
  for (const row of state.professional ?? []) {
    if (!['fiscal-year','budget-document'].includes(row.kind) || row.deleted) continue;
    if (row.from < from) from = row.from;
    if (row.to > to) to = row.to;
  }
  const years = [];
  for (let i=index(from); i<=index(to);) {
    const year = budgetYear(state,monthAt(i));
    if (!year.disabled) {
      const full = year.from.endsWith('-01') && year.to.endsWith('-12');
      const label = full ? year.from.slice(0,4) : year.from+' – '+year.to;
      years.push({from:year.from,to:year.to,code:year.code || year.from,name:year.name || label});
    }
    i = index(year.to)+1;
  }
  return years;
}

// Allocate indivisible currency units and thousandths of a percent separately.
// For equal remainders the earlier period gets priority. No rounding is
// carried into the next period or lost when changing the budget amount.
function allocate(weights,total) {
  const sum = weights.reduce((n,w)=>n+BigInt(w),0n);
  const shares = weights.map((weight,i)=>{
    const value = BigInt(total)*BigInt(weight);
    return {i,amount:Number(value/sum),remainder:value%sum};
  });
  const left = total-shares.reduce((n,row)=>n+row.amount,0);
  const order = [...shares].sort((a,b)=>a.remainder===b.remainder ? a.i-b.i : a.remainder>b.remainder ? -1 : 1);
  for (let i=0; i<left; i++) order[i].amount++;
  return shares.map(r=>r.amount);
}

export function budgetPeriods(from,to,frequency,amount=0,weights) {
  const step = intervals.get(frequency);
  if (!step || !validMonth(from) || !validMonth(to) || from>to || !Number.isSafeInteger(amount) || amount<0) return [];
  const start = index(from), end = index(to);
  const count = Math.ceil((end-start+1)/step);
  const parts = weights ?? Array(count).fill(1);
  if (!Array.isArray(parts) || parts.length!==count || !parts.some(Boolean) ||
      !parts.every(n=>Number.isSafeInteger(n) && n>=0)) return [];
  const amounts = allocate(parts,amount);
  const percentages = allocate(parts,100000);
  return amounts.map((value,i)=>({
    from:monthAt(start+i*step),
    to:monthAt(Math.min(end,start+(i+1)*step-1)),
    amount:value,
    percent:(percentages[i]/1000).toFixed(3),
  }));
}
