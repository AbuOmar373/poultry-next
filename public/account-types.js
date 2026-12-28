// Stored values are language independent. Display labels are translated by the client.
export const accountTypes = Object.freeze([
  'Accumulated Depreciation', 'Asset Received But Not Billed', 'Bank', 'Cash', 'Chargeable',
  'Capital Work in Progress', 'Cost of Goods Sold', 'Current Asset', 'Current Liability',
  'Depreciation', 'Direct Expense', 'Direct Income', 'Equity', 'Expense Account',
  'Expenses Included In Asset Valuation', 'Expenses Included In Valuation', 'Fixed Asset',
  'Income Account', 'Indirect Expense', 'Indirect Income', 'Liability', 'Payable', 'Receivable',
  'Round Off', 'Round Off for Opening', 'Stock', 'Stock Adjustment', 'Stock Received But Not Billed',
  'Stock Delivered But Not Billed', 'Service Received But Not Billed', 'Tax', 'Temporary',
]);

// Existing farms calculate gross profit using egg and item sales less their cost.
export const defaultGross = code => ['401','405','511','518'].includes(code);
export const inGross = account => account.includeInGross ?? defaultGross(account.code);

// A disabled or frozen parent blocks posting to every ledger below it.
export function restrictedAccounts(rows) {
  const byCode = new Map(rows.map(row => [row.code,row]));
  const blocked = new Set();
  for (const account of rows) {
    if (account.isGroup) continue;
    for (let row=account; row; row=byCode.get(row.parent)) {
      if (row.frozen || row.disabled) {
        blocked.add(account.code);
        break;
      }
    }
  }
  return blocked;
}
