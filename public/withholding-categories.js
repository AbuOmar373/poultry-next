import { restrictedAccounts } from './account-types.js';
import { minorUnits } from './invoice-currency.js';
import { taxCategoryKey } from './sales-tax-templates.js';

// WH1 is the original withholding control account. Other subledgers have
// their own reconciliation rules and cannot receive unrelated tax postings.
export function withholdingAccounts(chart) {
  const blocked = restrictedAccounts(chart);
  return chart.filter(a => !a.isGroup && !a.cash && !blocked.has(a.code) &&
    ['asset','liability'].includes(a.group) && (a.code === 'WH1' || a.manual !== false));
}

export function categoryForParty(state, side, party) {
  const key = taxCategoryKey(party);
  if (!key || !['supplier','customer'].includes(side)) return;
  for (const category of state.professional ?? []) {
    if (category.kind !== 'tax-withholding-category' || category.deleted || category.disabled) continue;
    const link = category.associations?.find(row => row.side === side && taxCategoryKey(row.party) === key);
    if (link) return {category,group:link.group ?? ''};
  }
}

// The first matching row owns a shared boundary day, as in ERPNext.
// An empty group is an exact match, never a fallback for a named group.
export function withholdingRate(category, date, group = '') {
  if (!category || category.disabled || category.deleted || !/^20\d\d-\d\d-\d\d$/.test(date)) return;
  const stamp = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0,10) !== date) return;
  const key = taxCategoryKey(group);
  return category.rates?.find(row => row.fromDate <= date && date <= row.toDate && taxCategoryKey(row.group) === key);
}

// Amounts and history are base-currency minor units within the selected
// rate period. A zero quote still records the basis towards the next payment.
export function withholdingQuote(category, {date,group = '',gross,net,prior = 0,priorTax = 0,digits = 2,
  ignoreThreshold = false}) {
  const row = withholdingRate(category,date,group);
  if (!row || ![2,3].includes(digits) || (category.disableCumulativeThreshold && category.disableTransactionThreshold)) return;
  const base = category.basis === 'gross' ? gross : net;
  if (![base,prior,priorTax].every(n => Number.isSafeInteger(n) && n >= 0) || !Number.isSafeInteger(prior + base)) return;
  const bps = minorUnits(row.rate,2);
  const single = category.disableTransactionThreshold ? 0 : minorUnits(row.singleThreshold || '0',digits);
  const cumulative = category.disableCumulativeThreshold ? 0 : minorUnits(row.cumulativeThreshold || '0',digits);
  if (bps == null || bps >= 10000 || single == null || cumulative == null || (cumulative && single > cumulative)) return;

  let taxable = 0;
  if (category.disableCumulativeThreshold) {
    if (ignoreThreshold || base >= single) taxable = base;
  } else if (category.taxOnExcess) {
    taxable = Math.max(0, base - Math.max(0,cumulative - prior));
  } else if (ignoreThreshold || priorTax > 0 || prior + base >= cumulative ||
      (!category.disableTransactionThreshold && base >= single)) {
    // On first crossing include the previously untaxed transactions. Once
    // settled, only the current basis is charged, even below both limits.
    taxable = priorTax || !cumulative ? base : prior + base;
  }
  // Round once at final precision, including for three-decimal currencies.
  const unit = category.roundOff ? 10n ** BigInt(digits) : 1n;
  const divisor = unit * 10000n;
  const tax = Number(((BigInt(taxable) * BigInt(bps) + divisor / 2n) / divisor) * unit);
  if (!Number.isSafeInteger(tax)) return;
  return {rate:String(row.rate),tax,base,taxable,fromDate:row.fromDate,toDate:row.toDate,group:row.group ?? ''};
}
