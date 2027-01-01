import { currencyPrecision } from './base-currency.js';
import { minorUnits, toHalalas } from './invoice-currency.js';
import { restrictedAccounts } from './account-types.js';

// The farm ledger stores one transfer movement with neutral quantity/value
// effects on the farm. Location ledgers need both legs, in posting order.
const share = (value, qty, total) => !value || !qty || !total ? 0 :
  Number((BigInt(value) * BigInt(qty) + BigInt(total) / 2n) / BigInt(total));

function inGroup(code, group, parents) {
  for (let depth = 0; code && depth <= parents.size; depth++) {
    if (code === group) return true;
    code = parents.get(code);
  }
  return false;
}

// Physical ageing uses FIFO even when the financial method is LIFO. A
// transfer relocates the original receipt dates instead of resetting them.
function issueLots(bin, qty, target, returned) {
  // Reverse the supplier's receipt first. If part of it has already been
  // used, the remainder is issued from replacement stock in FIFO order.
  if (returned?.invoice) {
    for (let i = bin.head; qty && i < bin.lots.length; i++) {
      const lot = bin.lots[i];
      if (lot.ref !== returned.invoice || (lot.lineNo ?? 1) !== (returned.lineNo ?? 1)) continue;
      const taken = Math.min(qty, lot.qty);
      lot.qty -= taken;
      qty -= taken;
    }
  }
  while (qty && bin.head < bin.lots.length) {
    const lot = bin.lots[bin.head];
    const taken = Math.min(qty, lot.qty);
    if (target && taken) target.lots.push({ ...lot, qty: taken });
    lot.qty -= taken;
    qty -= taken;
    if (!lot.qty) bin.head++;
  }
  if (target) {
    target.lots = target.lots.slice(target.head).sort((a, b) => a.date.localeCompare(b.date));
    target.head = 0;
  }
}

function ageing(bin, to) {
  const buckets = [0, 0, 0, 0];
  let days = 0, oldest = 0, newest = 0;
  for (let i = bin.head; i < bin.lots.length; i++) {
    const lot = bin.lots[i];
    if (!lot.qty) continue;
    const age = (Date.parse(to) - Date.parse(lot.date)) / 86400000;
    oldest = Math.max(age, oldest);
    newest = age;
    days += age * lot.qty;
    buckets[age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : 3] += lot.qty;
  }
  return { buckets, oldest, newest, average: bin.qty ? days / bin.qty : 0 };
}

function demand(records, to, getBin) {
  for (const record of records) {
    if (record.deleted || record.disabled || record.date > to) continue;
    if (record.kind === 'stock-reorder') {
      const bin = getBin(record.item, record.location);
      if (!bin) continue;
      bin.level = minorUnits(record.level, 3) ?? 0;
      bin.orderQty = minorUnits(record.orderQty, 3) ?? 0;
    }
    if (record.kind !== 'stock-request' || !['submitted', 'partial'].includes(record.status)) continue;
    for (const line of record.lines) {
      const bin = getBin(line.item, line.location);
      if (!bin) continue;
      const remaining = Math.max(0, minorUnits(line.qty, 3) - (minorUnits(line.fulfilled, 3) ?? 0));
      if (record.purpose === 'purchase') bin.requested += remaining;
      else {
        bin.required += remaining;
        if (record.reserved) bin.reserved += remaining;
        if (record.purpose === 'transfer') getBin(line.item, line.to).expected += remaining;
      }
    }
  }
}

function projection(bin) {
  // A reservation is part of requested outflow. Never subtract it twice.
  const available = bin.qty - bin.reserved;
  const projected = bin.qty + bin.requested + bin.expected - bin.required;
  const shortage = Math.max(0, bin.level - projected);
  const reorder = projected <= bin.level ? Math.max(bin.orderQty, shortage) : 0;
  return { available, projected, shortage, reorder };
}

// Apportion a farm-wide moving-average carrying value in warehouse code
// order. Round cumulative shares so the last minor unit is never lost.
function allocate(bins, field) {
  const total = bins.reduce((sum, bin) => sum + bin[field], 0);
  const value = field === 'qty' ? 'value' : 'openingValue';
  const cost = bins.reduce((sum, bin) => sum + bin[value], 0);
  let used = 0, assigned = 0;
  for (const bin of bins) {
    used += bin[field];
    const cumulative = share(cost, used, total);
    bin[value] = cumulative - assigned;
    assigned = cumulative;
  }
}

export function stockReport(state, filters = {}) {
  const { from = state.start, item, group, location, type, ref, age, plan, ledger } = filters;
  const [year, month] = state.month.split('-');
  const to = filters.to ?? new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const parents = new Map(state.itemGroups?.map(g => [g.code, g.parent]));
  const warehouses = new Map(state.stockRecords?.filter(row => row.kind === 'stock-warehouse')
    .map(row => [row.code, row.parent]));
  const items = new Map(state.inventory
    .filter(i => (!item || i.code === item) && (!group || inGroup(i.itemGroup ?? i.group, group, parents)))
    .map(i => [i.code, { bins: new Map(), item: i }]));
  function getBin(code, warehouse) {
    const stock = items.get(code);
    if (!stock) return;
    if (!stock.bins.has(warehouse)) stock.bins.set(warehouse, {
      item: code, location: warehouse, unit: stock.item.unit, qty: 0, opening: 0, incoming: 0, outgoing: 0,
      value: 0, openingValue: 0, last: '', count: 0,
      ...(age && { lots: [], head: 0 }),
      ...(plan && { requested: 0, required: 0, reserved: 0, expected: 0, level: 0, orderQty: 0 }),
    });
    return stock.bins.get(warehouse);
  }
  const rows = [], bins = [];
  const visible = bin => !location || inGroup(bin.location, location, warehouses);
  function post(bin, move, qty, value) {
    bin.qty += qty;
    bin.value += value;
    bin.last = move.date;
    if (move.date < from) {
      bin.opening = bin.qty;
      bin.openingValue = bin.value;
    } else {
      bin.count++;
      if (qty > 0) bin.incoming += qty;
      else bin.outgoing -= qty;
      if (ledger && visible(bin) && (!type || move.type === type) && (!ref || move.ref === ref)) {
        rows.push({ ...move, qty, value, location: bin.location, balance: bin.qty, unit: bin.unit });
      }
    }
  }
  for (const move of state.materialMoves) {
    if (move.date > to) continue;
    const source = getBin(move.item, move.location);
    if (!source) continue;
    if (move.type === 'transfer') {
      const target = getBin(move.item, move.to);
      const cost = move.transferValue ?? share(move.balanceValue, move.qty, move.balance);
      post(source, move, -move.qty, -cost);
      post(target, move, move.qty, cost);
      if (age) issueLots(source, move.qty, target);
    } else {
      post(source, move, move.qty, move.value ?? 0);
      if (age && move.qty > 0) source.lots.push({ date: move.date, qty: move.qty, ref: move.ref, lineNo: move.lineNo });
      if (age && move.qty < 0) issueLots(source, -move.qty, null, move.type === 'return_item' ? move : null);
    }
  }
  if (plan) demand(state.stockRecords ?? [], to, getBin);
  for (const [code, stock] of items) {
    if (item) for (const site of state.locations) {
      if (visible({ location: site.code })) getBin(code, site.code);
    }
    const parts = [...stock.bins.values()].sort((a, b) => a.location.localeCompare(b.location, 'en'));
    if (parts.length > 1 && (!state.valuationMethod || state.valuationMethod === 'Moving Average')) {
      allocate(parts, 'opening');
      allocate(parts, 'qty');
    }
    for (const bin of parts) {
      if (!visible(bin)) continue;
      if (age) {
        Object.assign(bin, ageing(bin, to));
        delete bin.lots;
        delete bin.head;
      }
      if (plan) Object.assign(bin, projection(bin));
      bins.push(bin);
    }
  }
  return { bins, rows };
}

// Freight is in the document currency. Capitalized tax/charge adjustments
// and the receipt value are already in the company's base currency.
export function landedCosts(state, rows) {
  const invoices = new Map(state.invoices.map(i => [i.ref, i]));
  const purchases = new Map(state.events.filter(e => e.type === 'purchase').map(e => [e.ref, e]));
  const digits = currencyPrecision(state);
  return rows.filter(r => r.type === 'purchase').map(row => {
    const invoice = invoices.get(row.ref);
    const line = invoice?.lines?.[row.lineNo - 1] ?? invoice;
    const purchase = purchases.get(row.ref);
    const event = purchase?.lines?.[row.lineNo - 1] ?? purchase;
    const foreign = line?.foreign;
    const freight = foreign
      ? toHalalas(foreign.freight ?? 0, foreign.precision, minorUnits(foreign.fxRate, 6), digits)
      : minorUnits(event?.freight ?? 0, digits);
    const charges = line?.valuation ?? 0;
    const landedCost = row.landedCost ?? 0;
    return { ...row, freight, charges, landedCost, subtotal: row.value - freight - charges - landedCost };
  });
}

// Identical browser preview and authoritative server allocation. Rounding
// cumulative shares distributes the last minor unit without losing it.
export function landedShares(amount, method, lines) {
  if (!Number.isSafeInteger(amount) || amount <= 0 || !['value','qty','manual'].includes(method)) return null;
  const weights = lines.map(line => method === 'manual' ? line.amount : line[method]);
  if (weights.some(n => !Number.isSafeInteger(n) || n < 0)) return null;
  const total = weights.reduce((sum,n) => sum + BigInt(n),0n);
  if (method === 'manual') return total === BigInt(amount) ? weights : null;
  if (!total) return null;
  let through = 0n, allocated = 0;
  return weights.map(n => {
    through += BigInt(n);
    const target = Number((through * BigInt(amount) + total / 2n) / total);
    const part = target - allocated;
    allocated = target;
    return part;
  });
}

export function landedOffsets(chart) {
  const blocked = restrictedAccounts(chart);
  return chart.filter(a => a.manual && !a.isGroup && !blocked.has(a.code) &&
    (a.group === 'expense' || a.group === 'liability' && !a.builtIn) &&
    !['Stock','Payable','Receivable','Tax','Bank','Cash'].includes(a.accountType));
}

// The supplier liability already exists on a posted service expense. Clear
// the original expense account, never create a second payment obligation.
export function landedExpenses(events, ledger, vouchers) {
  const expenses = new Map(events.filter(e => e.type === 'expense' && !e.voided && e.admin === 'yes' &&
    e.wages !== 'yes' && !e.flock).map(e => [e.ref,e]));
  const available = new Map();
  for (const entry of ledger.journal) {
    const event = expenses.get(entry.ref);
    if (!event) continue;
    const debit = entry.lines.find(l => l.debit && ledger.accounts[l.account]?.[1] === 'expense');
    if (debit) available.set(event.ref,{ref:event.ref,date:event.date,party:event.party,category:event.category,
      account:debit.account,remaining:debit.debit});
  }
  for (const row of vouchers) {
    if (row.kind !== 'stock-landed-cost' || row.cancelled) continue;
    for (const charge of row.charges ?? [row]) {
      const expense = available.get(charge.expenseRef);
      if (expense) expense.remaining -= charge.amount;
    }
  }
  return available;
}
