import { purchaseTaxAccounts, salesTaxAccounts } from './sales-tax-accounts.js';

// Item tax rows can override a sales charge or a purchase charge. Keep
// the company's chart order and show dual-purpose accounts only once.
export function itemTaxAccounts(chart) {
  const eligible = new Set([...salesTaxAccounts(chart), ...purchaseTaxAccounts(chart)]);
  return chart.filter(account => eligible.has(account));
}
