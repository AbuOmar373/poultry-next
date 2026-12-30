import { calculateInvoiceCharges, validateSalesCharges } from './sales-charges.js';
import { minorUnits } from './invoice-currency.js';

function check(valid) {
  if (!valid) throw new RangeError('Invalid purchase charges');
}

// Magnitudes stay positive throughout pricing. Only the signed impact of
// a row on the supplier balance participates in the running invoice total.
function impact(row) {
  const { category = 'Total', addDeductTax = 'Add', allocateFullAmountToStockItems = false } = row;
  check(['Total','Valuation','Valuation and Total'].includes(category));
  check(addDeductTax === 'Add' || addDeductTax === 'Deduct');
  check(typeof allocateFullAmountToStockItems === 'boolean');
  if (allocateFullAmountToStockItems) check(row.chargeType === 'Actual' && category !== 'Total');
  if (category === 'Valuation') {
    check(addDeductTax === 'Add' && !row.includedInPrintRate && !row.includedInPaidAmount);
    return 0n;
  }
  return addDeductTax === 'Deduct' ? -1n : 1n;
}

export function validatePurchaseCharges(rows, precision = 2) {
  validateSalesCharges(rows, precision);
  rows.forEach(impact);
}

// ERPNext distributes the invoice charge over the taxable lines. Stock
// valuation is a separate allocation. With full allocation a service line
// keeps its supplier charge but none of the capitalized freight.
export function purchaseValuation(rows, items, lines) {
  const stock = items.map(({ isStockItem = true }) => {
    check(typeof isStockItem === 'boolean');
    return isStockItem;
  });
  const values = lines.map(() => 0n);
  const weights = lines.map((line, i) => stock[i] ? BigInt(line.net) : 0n);
  let basis = weights.reduce((sum, value) => sum + value, 0n);
  // With a stock-only invoice the posting already apportioned each row,
  // including its final base-currency rounding unit.
  const redistribute = !basis || stock.includes(false);
  if (!basis) {
    for (const [i, item] of items.entries()) if (stock[i]) {
      const qty = minorUnits(item.qty ?? 1, 6);
      check(qty !== null);
      weights[i] = BigInt(qty);
      basis += weights[i];
    }
  }
  for (const [j, row] of rows.entries()) {
    if (!row.category || row.category === 'Total') continue;
    const sign = row.addDeductTax === 'Deduct' ? -1n : 1n;
    const full = redistribute && row.chargeType === 'Actual' && row.allocateFullAmountToStockItems !== false;
    if (full && basis) {
      const amount = lines.reduce((sum, line) => sum + BigInt(line.charges[j]), 0n);
      let running = 0n, assigned = 0n;
      for (const [i, weight] of weights.entries()) {
        running += weight;
        const next = (running * amount + basis / 2n) / basis;
        values[i] += sign * (next - assigned);
        assigned = next;
      }
    } else if (!full) {
      for (const [i, line] of lines.entries()) if (stock[i]) values[i] += sign * BigInt(line.charges[j]);
    }
  }
  return values.map((value, i) => {
    const cost = lines[i].net + Number(value);
    check(Number.isSafeInteger(Number(value)) && Number.isSafeInteger(cost) && cost >= 0);
    return Number(value);
  });
}

// Items use integer minor units and decimal quantities. Each line and the
// invoice expose signed tax (payable impact) and valuation (stock impact).
export function calculatePurchaseCharges(rows, items, precision = 2, itemRows) {
  const quote = calculateInvoiceCharges(rows, items, precision, impact, itemRows);
  const values = purchaseValuation(rows, items, quote.items);
  quote.valuation = 0;
  for (const [i, value] of values.entries()) {
    quote.items[i].valuation = value;
    quote.valuation += value;
    check(Number.isSafeInteger(quote.valuation));
  }
  check(Number.isSafeInteger(quote.net + quote.valuation));
  return quote;
}
