import { materialAccounts } from './periodic-inventory.js';

export const itemCenterFields = ['buyingCostCenter', 'sellingCostCenter'];
export const itemAccountFields = [
  'discountAccount', 'inventoryAccount', 'expenseAccount', 'provisionalAccount',
  'purchaseExpenseAccount', 'purchaseExpenseContraAccount', 'expenseIncludedInValuation',
  'expenseIncludedInValuationContra', 'purchasePriceVarianceAccount', 'manufacturingVarianceAccount',
  'incomeAccount', 'costOfGoodsSoldAccount', 'deferredExpenseAccount', 'deferredRevenueAccount',
];

// Apply the same ERPNext Item Default filters in the picker and at save time.
// The caller also checks ancestors against the complete chart.
export function itemAccountAllowed(field, account) {
  if (!account || account.isGroup || account.disabled || account.frozen) return false;
  const { group, accountType, code } = account;
  const profitAndLoss = group === 'income' || group === 'expense';
  switch (field) {
    case 'discountAccount': return profitAndLoss;
    case 'inventoryAccount':
      // The original chart has no account types. Flock eggs (124) are
      // inventory too, although their stock ledger is separate from materials.
      return group === 'asset' && (materialAccounts.includes(code) || code === '124' || accountType === 'Stock');
    case 'purchasePriceVarianceAccount':
    case 'manufacturingVarianceAccount': return true;
    case 'provisionalAccount': return group === 'asset' || group === 'liability';
    case 'deferredExpenseAccount': return group === 'asset';
    case 'deferredRevenueAccount': return group === 'liability';
    case 'incomeAccount':
      return profitAndLoss || ['Income Account', 'Temporary'].includes(accountType);
    case 'expenseAccount':
      return profitAndLoss || ['Expense Account', 'Fixed Asset', 'Temporary',
        'Asset Received But Not Billed', 'Capital Work in Progress'].includes(accountType);
    default: return itemAccountFields.includes(field) && group === 'expense';
  }
}
