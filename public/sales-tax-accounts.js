import { restrictedAccounts } from './account-types.js';

// The original chart predates account types. Keep its manual charge
// accounts and the correct side of VAT available without a migration.
function chargeAccounts(chart, vat, otherVat, untyped, types) {
  const blocked = restrictedAccounts(chart);
  return chart.filter(a => !a.isGroup && !a.cash && a.manual !== false &&
    !blocked.has(a.code) && a.code !== otherVat &&
    (a.code === vat || (!a.accountType && untyped.includes(a.code)) ||
      ['Tax','Chargeable',...types].includes(a.accountType)));
}

export function salesTaxAccounts(chart) {
  return chargeAccounts(chart, '213', '113', ['513','519'], ['Expense Account']);
}

export function purchaseTaxAccounts(chart) {
  return chargeAccounts(chart, '113', '213', ['406','513','519'],
    ['Income Account','Expenses Included In Valuation']);
}
