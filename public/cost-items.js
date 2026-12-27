import { isExpenseItem } from './expense-items.js';

// A source has one posting path. The user-facing label is never a posting rule.
export const COST_SOURCE_GROUPS = {
  receipt: 'flock',
  consumption: 'materials',
  wages: 'wages',
  service: 'services',
  depreciation: 'depreciation',
  flockLoad: 'flockLoad',
};

export function isAccrualCostItem(item, items, date) {
  if (!item?.active || !['wages', 'service'].includes(item.source) ||
      item.group !== COST_SOURCE_GROUPS[item.source]) return false;
  if (!item.serviceItem) return true;
  return item.source === 'service' &&
    items.some(row => row.code === item.serviceItem && isExpenseItem(row, date));
}
