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
    const { notApplicable = false } = row;
    check(typeof notApplicable === 'boolean');
    const value = type === 'Actual' ? decimal(row.amount, precision) : decimal(row.rate, 6);
    charges.push({ type, index:rowId - 1, value, included, paid, notApplicable, sign:impact ? impact(row) : 1n });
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
  for (const { type, index, value, included, sign, notApplicable } of rows) {
    const base = included ? net : roundedNet;
    let amount = 0n;
    if (type === 'Actual') {
      if (share) amount = value * share(amounts.length);
    } else if (!notApplicable && (included || share)) {
      if (type === 'On Item Quantity') amount = quantity * value * unit / (million * million);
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

export function calculateSalesCharges(rows, items, precision = 2, itemRows) {
  return calculateInvoiceCharges(rows, items, precision, undefined, itemRows);
}

// A merge may change the tax rate or exempt an item from a row. Its
// references, posting accounts and invoice-wide fixed amounts stay put.
function itemCharges(rows, charges, variant, precision, impact) {
  if (variant === rows) return charges;
  const result = prepare(variant, precision, impact);
  check(result.length === charges.length);
  for (const [j, row] of result.entries()) {
    const base = charges[j];
    check(row.type === base.type && row.index === base.index && row.sign === base.sign &&
      row.included === base.included && row.paid === base.paid && variant[j].account === rows[j].account);
    if (row.type === 'Actual') check(row.value === base.value);
    if (impact) {
      check((variant[j].category ?? 'Total') === (rows[j].category ?? 'Total'));
      check((variant[j].allocateFullAmountToStockItems !== false) === (rows[j].allocateFullAmountToStockItems !== false));
    }
  }
  return result;
}

function lcm(a, b) {
  let x = a, y = b;
  while (y) [x, y] = [y, x % y];
  return (a / x) * b;
}

// A purchase row can add to the supplier balance, reduce it, or affect only
// inventory. Sales always use the default positive sign.
export function calculateInvoiceCharges(rows, items, precision, impact, itemRows) {
  const charges = prepare(rows, precision, impact);
  check(Array.isArray(items) && items.length && items.length <= 50);
  check(itemRows === undefined || (Array.isArray(itemRows) && itemRows.length === items.length));
  const currency = 10n ** BigInt(precision);
  // Each percentage consumes at most eight decimal places and the product
  // of a quantity and a unit charge consumes twelve. This denominator keeps
  // all five operations exact, even through chains of percentage references.
  const scale = 10n ** BigInt(12 + 8 * charges.length);
  // Carry inclusive rounding only between items with the same tax map.
  // This prevents an exempt item inheriting a taxable item's residual.
  const groups = new Map(), lines = [];
  let net = 0n, denominator = 1n;
  for (const [i, item] of items.entries()) {
    check(item && Number.isSafeInteger(item.net) && item.net >= 0);
    const variant = itemRows === undefined ? charges : itemCharges(rows, charges, itemRows[i], precision, impact);
    const key = variant.map(row => row.notApplicable ? '-' : row.value).join(',');
    let group = groups.get(key);
    if (!group) {
      // Included price = net × multiplier + quantity × unit charge.
      const multiplier = evaluate(variant, scale, 0n, scale).total;
      check(multiplier > 0n);
      const perUnit = evaluate(variant, 0n, currency * million, scale).total;
      group = { variant, multiplier, perUnit, rawNet:0n, net:0n, carry:charges.map(() => 0n) };
      groups.set(key, group);
      denominator = lcm(denominator, multiplier);
    }
    const price = BigInt(item.net);
    const qty = decimal(item.qty === undefined ? 1 : item.qty, 6);
    const raw = price * scale - group.perUnit * qty / million;
    check(raw >= 0n);
    group.rawNet += raw;
    const next = round(group.rawNet, group.multiplier);
    lines.push({ price, qty, raw, net:next - group.net, group });
    net += next - group.net;
    group.net = next;
  }

  // Each Actual has its own taxable base. Zero-rated items still participate.
  // With no taxable value ERPNext uses the last eligible item, or the final
  // item when every item is exempt, retaining the fixed invoice amount.
  const distributions = charges.map(({ type }, j) => {
    if (type !== 'Actual') return;
    let basis = 0n, last = lines.length - 1;
    for (const [i, line] of lines.entries()) if (!line.group.variant[j].notApplicable) {
      basis += line.net;
      last = i;
    }
    if (basis) denominator = lcm(denominator, basis);
    return { basis, last };
  });
  // One exact denominator lets dependent rows combine different Actual
  // bases and lets excluded taxes round cumulatively across item rates.
  const unit = denominator * scale;
  const carry = charges.map(() => 0n);
  const sums = charges.map(() => 0n);
  const bases = charges.map(() => 0n);
  const results = lines.map((line, i) => {
    const { variant, multiplier, carry:inclusiveCarry } = line.group;
    const share = j => {
      const { basis, last } = distributions[j];
      if (!basis) return i === last ? unit : 0n;
      return variant[j].notApplicable ? 0n : line.net * (unit / basis);
    };
    const { amounts } = evaluate(variant, line.raw * (unit / multiplier), line.qty * currency, unit, share, line.net * unit);
    // Diffuse rounding across items. Included charges must also fit the
    // exact printed price of every item, including sub-cent tax mixtures.
    const added = { due:0n, running:0n, assigned:0n };
    const deducted = { due:0n, running:0n, assigned:0n };
    let outstanding = 0n;
    for (const [j, amount] of amounts.entries()) {
      check(amount >= 0n);
      if (charges[j].included) {
        inclusiveCarry[j] += amount;
        const pool = charges[j].sign < 0n ? deducted : added;
        outstanding += inclusiveCarry[j];
        if (inclusiveCarry[j] > 0n) pool.due += inclusiveCarry[j];
      } else carry[j] += amount;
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
    const parts = [], totals = [];
    for (const [j, { included, sign, type, index, notApplicable }] of variant.entries()) {
      let amount;
      if (included) {
        const pool = sign < 0n ? deducted : added;
        const weight = pool.current ? amounts[j] : inclusiveCarry[j];
        if (weight > 0n) pool.running += weight;
        const next = pool.budget ? round(pool.running * pool.budget, pool.due) : 0n;
        amount = next - pool.assigned;
        pool.assigned = next;
        inclusiveCarry[j] -= amount * unit;
      } else {
        amount = round(carry[j], unit);
        carry[j] -= amount * unit;
      }
      if (!notApplicable) {
        bases[j] += type === 'On Previous Row Amount' ? BigInt(parts[index]) :
          type === 'On Previous Row Total' ? totals[index] : type === 'On Item Quantity' ? 0n : line.net;
      }
      sums[j] += amount;
      tax += sign * amount;
      parts.push(integer(amount));
      totals.push(line.net + tax);
    }
    return { net:integer(line.net), tax:integer(tax,true), total:integer(line.net + tax), charges:parts };
  });

  let total = net;
  const breakdown = [];
  for (const [i, { sign }] of charges.entries()) {
    total += sign * sums[i];
    breakdown.push({ net:integer(bases[i]), amount:integer(sums[i]), total:integer(total) });
  }
  return { net:integer(net), tax:integer(total - net,true), total:integer(total), charges:breakdown, items:results };
}
