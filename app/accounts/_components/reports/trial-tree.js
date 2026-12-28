import {statementAccounts} from '../ledger/account-scope.js';

const empty = () => [0, 0, 0, 0, 0, 0];
const split = value => [Math.max(0, value), Math.max(0, -value)];

function ledgerValues([openingDr, openingCr, debit, credit] = empty(), gross) {
  if (gross) return [openingDr, openingCr, debit, credit, openingDr + debit, openingCr + credit];
  const opening = openingDr - openingCr;
  return [...split(opening), debit, credit, ...split(opening + (debit - credit))];
}

// Keep the two sides of different ledgers separate. Netting a second time
// at a parent would cancel a cash balance against an overdraft in its sibling.
export function trialTree(state, amounts, {tr = String, flat = false, gross = false, zeros = false} = {}) {
  const rows = statementAccounts(state, tr);
  const sums = new Map();
  const total = empty();
  for (const row of rows) {
    row.values = row.isGroup ? empty() : ledgerValues(amounts.get(row.code), gross);
    sums.set(row.code, row.values);
  }
  for (let i = rows.length - 1; i >= 0; i--) {
    const {parent, values} = rows[i];
    const target = parent ? sums.get(parent) : total;
    for (let j = 0; j < values.length; j++) target[j] += values[j];
  }
  if (!total.every(Number.isSafeInteger)) throw new RangeError(tr('تجاوز مجموع الأرصدة دقة الحساب.'));

  const visible = rows.filter(row => (!flat || !row.isGroup) && (zeros || row.values.some(Boolean)));
  if (flat) for (const row of visible) {
    row.parent = '';
    row.depth = 0;
  }
  return {rows:visible, total};
}
