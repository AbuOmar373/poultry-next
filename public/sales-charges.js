// Shared by tax template previews and invoice posting. Monetary inputs
// and results use invoice minor units. Rates and quantities are decimals.
const million = 1_000_000n;
const types = ['Actual', 'On Net Total', 'On Previous Row Amount', 'On Previous Row Total', 'On Item Quantity'];
const round = (n, d) => (n + d / 2n) / d;
function check(valid) {
  if (!valid) throw new RangeError('Invalid invoice charges');
}

function integer(n, signed = false) {
  const result = Number(n);
  check(Number.isSafeInteger(result) && (signed || result >= 0));
  return result;
}

function decimal(value, digits) {
  check(typeof value === 'string' || typeof value === 'number');
  const text = String(value);
  check(text.length <= 50 && /^\d+(?:\.\d+)?$/.test(text));
  const [whole, fraction = ''] = text.split('.');
  // A fixed 1.230 may be used in a two-place invoice, but 1.231 may not.
  check(!/[1-9]/.test(fraction.slice(digits)));
  return BigInt(whole + fraction.slice(0, digits).padEnd(digits, '0'));
}

function prepare(rows, precision, impact) {
  check(Array.isArray(rows) && rows.length <= 50);
  check(Number.isInteger(precision) && precision >= 0 && precision <= 3);
  const charges = [];
  for (const row of rows) {
    check(row && types.includes(row.chargeType));
    const { chargeType:type, rowId = 0, includedInPrintRate:included = false, includedInPaidAmount:paid = false } = row;
    const previous = type === 'On Previous Row Amount' || type === 'On Previous Row Total';
    check(previous ? Number.isInteger(rowId) && rowId > 0 && rowId <= charges.length : rowId === 0);
    for (const [key, flag] of [['included', included], ['paid', paid]]) {
      check(typeof flag === 'boolean');
      if (!flag) continue;
      check(type !== 'Actual');
      if (type === 'On Previous Row Amount') check(charges[rowId - 1][key]);
      if (type === 'On Previous Row Total') check(charges.slice(0, rowId).every(r => r[key]));
    }
    const value = type === 'Actual' ? decimal(row.amount, precision) : decimal(row.rate, 6);
    charges.push({ type, index:rowId - 1, value, included, paid, sign:impact ? impact(row) : 1n });
  }
  return charges;
}

export function validateSalesCharges(rows, precision = 2) {
  prepare(rows, precision);
}

// Keep each reference unrounded until all dependent rows have been evaluated.
// During inclusive price extraction only the included rows participate.
function evaluate(rows, net, quantity, unit, share, roundedNet = net) {
  const amounts = [], totals = [];
  let sum = 0n;
  for (const { type, index, value, included, sign } of rows) {
    const base = included ? net : roundedNet;
    let amount = 0n;
    if (included || share !== undefined) {
      if (type === 'Actual') amount = value * share;
      else if (type === 'On Item Quantity') amount = quantity * value * unit / (million * million);
      else {
        const taxable = type === 'On Previous Row Amount' ? amounts[index] :
          type === 'On Previous Row Total' ? base + totals[index] : base;
        amount = taxable * value / (100n * million);
      }
    }
    amounts.push(amount);
    // Previous Row Amount references the magnitude. Previous Row Total
    // references the payable after deductions and excludes valuation only.
    sum += sign * amount;
    totals.push(sum);
  }
  return { amounts, total:net + sum };
}

export function calculateSalesCharges(rows, items, precision = 2) {
  return calculateInvoiceCharges(rows, items, precision);
}

// A purchase row can add to the supplier balance, reduce it, or affect only
// inventory. Sales always use the default positive sign.
export function calculateInvoiceCharges(rows, items, precision, impact) {
  const charges = prepare(rows, precision, impact);
  check(Array.isArray(items) && items.length && items.length <= 50);
  const currency = 10n ** BigInt(precision);
  // Each percentage consumes at most eight decimal places and the product
  // of a quantity and a unit charge consumes twelve. This denominator keeps
  // all five operations exact, even through chains of percentage references.
  const scale = 10n ** BigInt(12 + 8 * charges.length);
  // Included price = net × multiplier + quantity × unit charge. Evaluate
  // the two coefficients separately so a tax on a quantity fee also works.
  const multiplier = evaluate(charges, scale, 0n, scale).total;
  check(multiplier > 0n);
  const perUnit = evaluate(charges, 0n, currency * million, scale).total;
  let rawNet = 0n, net = 0n;
  const lines = [];
  for (const item of items) {
    check(item && Number.isSafeInteger(item.net) && item.net >= 0);
    const price = BigInt(item.net);
    const qty = decimal(item.qty === undefined ? 1 : item.qty, 6);
    const raw = price * scale - perUnit * qty / million;
    check(raw >= 0n);
    rawNet += raw;
    const next = round(rawNet, multiplier);
    lines.push({ price, qty, raw, net:next - net });
    net = next;
  }

  // Retain both denominators: unrounded inclusive net, and the proportional
  // share of each fixed charge. If all lines are free the last gets the fee.
  const weight = net || 1n;
  const unit = multiplier * weight * scale;
  const carry = charges.map(() => 0n);
  const sums = charges.map(() => 0n);
  const results = lines.map((line, i) => {
    const share = net ? line.net * multiplier * scale : i === lines.length - 1 ? unit : 0n;
    const { amounts } = evaluate(charges, line.raw * weight * scale, line.qty * currency, unit, share, line.net * unit);
    // Diffuse rounding across items. Included charges must also fit the
    // exact printed price of every item, including sub-cent tax mixtures.
    const added = { due:0n, running:0n, assigned:0n };
    const deducted = { due:0n, running:0n, assigned:0n };
    let outstanding = 0n;
    for (const [j, amount] of amounts.entries()) {
      check(amount >= 0n);
      carry[j] += amount;
      if (charges[j].included) {
        const pool = charges[j].sign < 0n ? deducted : added;
        outstanding += carry[j];
        if (carry[j] > 0n) pool.due += carry[j];
      }
    }
    let tax = 0n;
    const budget = line.price - line.net;
    // Include both sides even if they cancel out. The difference between
    // their rounded totals must exactly equal the printed price minus net.
    const excess = outstanding - (budget < 0n ? -budget : budget) * unit;
    const offset = added.due && deducted.due && excess > 0n ? round(excess, 2n * unit) : 0n;
    added.budget = offset + (budget > 0n ? budget : 0n);
    deducted.budget = offset + (budget < 0n ? -budget : 0n);
    // A prior item may already have rounded both sides up. If the current
    // printed price needs another cent, apportion it by this item's weights.
    if ((added.budget && !added.due) || (deducted.budget && !deducted.due)) {
      const pool = added.budget && !added.due ? added : deducted;
      pool.current = true;
      for (const [j,row] of charges.entries()) {
        if (row.included && (row.sign < 0n ? deducted : added) === pool) pool.due += amounts[j];
      }
      check(pool.due);
    }
    const parts = charges.map(({ included, sign }, j) => {
      let amount;
      if (included) {
        const pool = sign < 0n ? deducted : added;
        const weight = pool.current ? amounts[j] : carry[j];
        if (weight > 0n) pool.running += weight;
        const next = pool.budget ? round(pool.running * pool.budget, pool.due) : 0n;
        amount = next - pool.assigned;
        pool.assigned = next;
      } else amount = round(carry[j], unit);
      carry[j] -= amount * unit;
      sums[j] += amount;
      tax += sign * amount;
      return integer(amount);
    });
    return { net:integer(line.net), tax:integer(tax,true), total:integer(line.net + tax), charges:parts };
  });

  let total = net;
  const breakdown = [];
  for (const [i, { type, index, sign }] of charges.entries()) {
    total += sign * sums[i];
    const basis = type === 'On Previous Row Amount' ? breakdown[index].amount :
      type === 'On Previous Row Total' ? breakdown[index].total :
      type === 'On Item Quantity' ? 0 : integer(net);
    breakdown.push({ net:basis, amount:integer(sums[i]), total:integer(total) });
  }
  return { net:integer(net), tax:integer(total - net,true), total:integer(total), charges:breakdown, items:results };
}
