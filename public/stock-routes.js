import { ledgerDate } from './ledger-filters.js';

export const extraStockViews = new Set([
  'item-balance-simple', 'serial-batch-balance',
  'cancelled-vouchers','stock-valuation-comparison','batch-split-tree',
  'warehouse-item-age', 'total-stock-summary', 'stock-summary', 'recommended-reorder', 'reserved-stock', 'product-bundle-balance',
  'serial-batch-summary', 'serial-status', 'serial-ledger', 'serial-warranty', 'serial-service', 'batch-history', 'available-batches', 'available-serials',
  'transfer-requests', 'items-to-request', 'delayed-items',
  'item-price-stock', 'price-list-rates', 'item-where-used', 'product-bundle',
  'ledger-variance', 'ledger-invariants', 'balance-errors', 'value-errors', 'serial-valuation', 'bundle-errors', 'fifo-comparison', 'batch-comparison', 'serial-comparison', 'negative-batches',
]);
export const setupStockViews = new Set([
  'manufacturer', 'item-manufacturer', 'customs-tariff-number', 'stock-entry-type', 'quality-inspection-parameter', 'quality-inspection-template', 'shipping-rule', 'shipment-parcel-template', 'delivery-settings', 'item-variant-settings',
]);
export const stockViews = new Set([
  'custom-fields',
  ...extraStockViews, ...setupStockViews,
  'approvals','dimension-valuation','work-order', 'subcontracting-order','subcontract-purchase','workstation','job-card','employee','payroll',
  'item-standard-cost', 'unquoted-requests', 'bom-search',
  'landed-cost-voucher', 'stock-closing-entry', 'repost-item-valuation', 'stock-reposting-settings',
  'dashboard', 'item', 'warehouse', 'material-request', 'stock-entry', 'stock-reconciliation',
  'purchase-order', 'sales-order', 'purchase-receipt', 'delivery-note', 'stock-ledger', 'stock-balance', 'stock-projected-qty',
  'stock-ageing', 'stock-analytics', 'warehouse-balance', 'item-shortage', 'consumption',
  'stock-audit', 'landed-cost', 'quick-stock-balance', 'pick-list', 'quality-inspection',
  'packing-slip', 'serial-no', 'batch', 'serial-and-batch-bundle', 'warehouse-type',
  'reorder', 'stock-settings', 'item-attribute', 'brand', 'stock-reservation', 'item-prices',
  'batch-expiry', 'traceability', 'delayed-orders', 'item-variants', 'stock-dimension',
  'item-alternative', 'putaway-rule', 'warehouse-capacity', 'cogs-by-group', 'purchase-trends', 'delivery-trends',
  'shipment', 'delivery-trip', 'stock-trace-balance',
]);

export function stockParams(input, params) {
  for (const key of ['item','location','group','type','tag','ref','term','status','batch','serial','supplier','order','station','employee','whTerm','whType','whGroup','source','qty','ageRanges','component2','component3','nested']) {
    const value = input.get(key)?.trim();
    if (value && value.length <= 160 && !/[\p{Cc}\p{Cf}]/u.test(value)) params.set(key,value);
  }
  for (const key of ['from','to']) if (ledgerDate(input.get(key))) params.set(key,input.get(key));
  if (input.get('whView') === 'list') params.set('whView','list');
  if (input.get('whRejected') === '1') params.set('whRejected','1');
}

export function stockURL(view = '', filters) {
  const params = new URLSearchParams();
  stockParams(new URLSearchParams(filters),params);
  return '/stock' + (stockViews.has(view) ? '/' + view : '') + (params.size ? '?' + params : '');
}
