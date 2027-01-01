import { dimensionReport } from './stock-inventory-dimensions.js';
import { currencyPrecision } from './base-currency.js';
import { ageRanges, stockAgeing } from './stock-ageing.js';
import { minorUnits, toHalalas } from './invoice-currency.js';
import { restrictedAccounts } from './account-types.js';
import { heldUnits } from './stock-reservations.js';
import { productionPlan } from './stock-production.js';
import {tradeOrders,purchaseOrder} from './stock-trade-orders.js';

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

// The same selection drives the item consumption totals and their ledger
// drill-down. A receipt restores stock, but only a customer return offsets
// delivery. General material issues include repack/disassembly inputs.
function matchesType(move, type) {
  if (type !== 'consumption') return !type || move.type === type;
  return move.type === 'consume' || move.type === 'stock_issue' || move.type === 'sale' ||
    (move.type === 'return_item' && move.qty > 0);
}

function demand(records, to, getBin) {
  for (const order of tradeOrders(records,to).values()) {
    if (!['submitted','partial'].includes(order.status)) continue;
    for (const line of order.lines) {
      const bin=getBin(line.item,line.location);
      if (!bin) continue;
      if (order.kind===purchaseOrder) bin.expected+=minorUnits(line.remaining,3);
      else {
        bin.required+=minorUnits(line.remaining,3);
        bin.reserved+=minorUnits(line.reservedQty,3);
      }
    }
  }
  for (const record of records) {
    if (record.deleted || record.disabled || record.date > to) continue;
    if (record.kind==='stock-trade-hold') {
      for (const line of record.lines) {
        const bin=getBin(line.item,line.location);
        if (!bin) continue;
        if (record.purchase) bin.expected+=minorUnits(line.remaining,3);
        else {
          bin.required+=minorUnits(line.remaining,3);
          bin.reserved+=minorUnits(line.reservedQty,3);
        }
      }
      continue;
    }
    if (record.kind === 'stock-reorder') {
      const bin = getBin(record.item, record.location);
      if (!bin) continue;
      bin.level = minorUnits(record.level, 3) ?? 0;
      bin.orderQty = minorUnits(record.orderQty, 3) ?? 0;
    }
    if (record.kind==='stock-inspection-hold') {
      for (const line of record.lines) {
        const bin=getBin(line.item,line.location);
        if (bin) bin.reserved+=line.qty;
      }
      continue;
    }
    const plan=productionPlan(record,to);
    if (plan) {
      for (const input of plan.inputs) {
        const bin=getBin(input.item,input.location);
        if (!bin) continue;
        bin.required+=input.required;
        bin.reserved+=input.reserved;
      }
      const target=plan.output && getBin(record.item,record.target);
      if (target) target.plannedOutput+=plan.output;
      for (const line of plan.secondary ?? []) {
        const bin=getBin(line.item,line.location);
        if (bin) bin.plannedOutput+=line.output;
      }
      continue;
    }
    if (record.kind !== 'stock-request' || !['submitted', 'partial'].includes(record.status)) continue;
    for (const line of record.lines) {
      const bin = getBin(line.item, line.location);
      if (!bin) continue;
      const remaining = Math.max(0, minorUnits(line.qty, 3) - (minorUnits(line.fulfilled, 3) ?? 0));
      if (record.purpose === 'purchase') bin.requested += remaining;
      else {
        bin.required += remaining;
        bin.reserved += heldUnits(record,line);
        if (record.purpose === 'transfer') getBin(line.item, line.to).expected += remaining;
      }
    }
  }
}

function projection(bin) {
  // A reservation is part of requested outflow. Never subtract it twice.
  const usable = bin.qty - (bin.rejected ?? 0);
  const available = usable - bin.reserved;
  const projected = usable + bin.requested + bin.expected + bin.plannedOutput - bin.required;
  const shortage = Math.max(0, bin.level - projected);
  // When one lot would still leave us at or below the trigger, cover the
  // deficit as well. The next run must not request a second lot for it.
  const reorder = projected > bin.level ? 0 : bin.orderQty + (bin.orderQty <= shortage ? shortage : 0);
  return { available, projected, shortage, reorder };
}

// Round cumulative warehouse shares once. A standard is already expressed
// per whole unit, so rounding an already-rounded pool proportionally can
// assign a cent to the wrong warehouse. Keep the actual posted balance if
// a legacy entry has no standard or an audit reveals a discrepancy.
function allocation(cost,total,rate) {
  if (rate!=null && share(rate,total,1000)===cost) return qty=>share(rate,qty,1000);
  return qty=>share(cost,qty,total);
}

function allocate(bins, field, rate) {
  const owned=bin=>bin[field]-(bin[field==='qty'?'rejected':'openingRejected'] ?? 0);
  const total = bins.reduce((sum, bin) => sum + owned(bin), 0);
  const value = field === 'qty' ? 'value' : 'openingValue';
  const cost = bins.reduce((sum, bin) => sum + bin[value], 0);
  const through=allocation(cost,total,rate);
  let used = 0, assigned = 0;
  for (const bin of bins) {
    used += owned(bin);
    const cumulative = through(used);
    bin[value] = cumulative - assigned;
    assigned = cumulative;
  }
}

export function stockReport(state, filters = {}) {
  const { from = state.start, item, group, location, type, ref, age, plan, ledger } = filters;
  const [year, month] = state.month.split('-');
  const to = filters.to ?? new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const ageing = age && stockAgeing(state,to,ageRanges(filters.ageRanges) ?? ageRanges(),share);
  const standard=state.valuationMethod==='Standard Cost';
  const pooled = standard || !state.valuationMethod || state.valuationMethod === 'Moving Average';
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
      value: 0, openingValue: 0, incomingValue: 0, outgoingValue: 0, last: '', count: 0,
      ...(standard && {revaluation:0}),
      ...(plan && { requested: 0, required: 0, reserved: 0, expected: 0, plannedOutput: 0, level: 0, orderQty: 0 }),
    });
    return stock.bins.get(warehouse);
  }
  const rows = [], bins = [];
  const visible = bin => !location || inGroup(bin.location, location, warehouses);
  function post(bin, move, qty, value) {
    bin.qty += qty;
    if (move.rejected) {
      bin.rejected=(bin.rejected ?? 0)+qty;
      if (move.date<from) bin.openingRejected=bin.rejected;
    }
    bin.value += value;
    bin.last = move.date;
    if (move.date < from) {
      bin.opening = bin.qty;
      bin.openingValue = bin.value;
    } else {
      bin.count++;
      if (qty > 0) bin.incoming += qty;
      else bin.outgoing -= qty;
      if ((standard && move.revaluation) || move.valuationReset || move.dimensionPosting?.boundary)
        bin.revaluation=(bin.revaluation ?? 0)+value;
      else if (value > 0) bin.incomingValue += value;
      else bin.outgoingValue -= value;
      if (ledger && visible(bin) && matchesType(move,type) &&
          (!ref || move.ref === ref || move.conversion?.voucher === ref || move.stockNote?.code === ref ||
            move.originNote === ref)) {
        rows.push({ ...move, qty, value, location: bin.location, balance: bin.qty, unit: bin.unit,
          warehouseValue: bin.value });
      }
    }
  }
  for (const move of state.materialMoves) {
    if (move.date > to) continue;
    const source = getBin(move.item, move.location);
    if (!source) continue;
    const stock=items.get(move.item);
    if (move.rejected) stock.rejected=(stock.rejected ?? 0)+move.qty;
    const owned=move.balance-(stock.rejected ?? 0);
    const oldRate=stock.rate;
    if (standard && move.standardRate!=null) {
      stock.rate=move.standardRate;
      if (move.date<from) stock.openingRate=stock.rate;
    }
    // A rate change is one farm-level posting, not a physical count at
    // its reference warehouse. Distribute the difference between the old
    // and new allocations *before* applying the report's warehouse filter.
    const resetPool=standard ? move.revaluation : pooled && move.valuationReset;
    if (resetPool && owned>0 && move.balanceValue!=null) {
      const before=allocation(move.balanceValue-move.value,owned,oldRate);
      const after=allocation(move.balanceValue,owned,stock.rate);
      let qty=0,assigned=0;
      const places=[...stock.bins.values()].filter(b=>b.qty>0 && !b.rejected).sort((a,b)=>a.location.localeCompare(b.location,'en'));
      for (const bin of places) {
        const prior=after(qty);
        qty+=bin.qty;
        const change=after(qty)-before(qty);
        const n=rows.length;
        post(bin,move,0,change-assigned);
        if (rows.length>n) rows[n].warehouseValue=after(qty)-prior;
        assigned=change;
      }
      continue;
    }
    const before=rows.length;
    if (move.dimensionPosting?.boundary) {
      const amounts=new Map();
      for (const {location,amount} of move.dimensionPosting.parts)
        amounts.set(location,(amounts.get(location) ?? 0)+amount);
      for (const [site,amount] of amounts) post(getBin(move.item,site),move,0,amount);
    } else if (move.type === 'transfer') {
      const target = getBin(move.item, move.to);
      const cost = move.transferValue ?? (standard && move.standardRate!=null?
        share(move.standardRate,move.qty,1000):share(move.balanceValue, move.qty, owned));
      post(source, move, -move.qty, -cost);
      post(target, move, move.qty, cost);
      if (age) ageing.post(move,source,target);
    } else {
      post(source, move, move.qty, move.value ?? 0);
      if (age && (move.qty || move.valuationReset)) ageing.post(move,source);
    }
    // Both transfer legs change the distribution of a shared pool. Apply
    // the same cumulative rounding as closing balances, after posting both,
    // even when only one leg is visible under the warehouse filter.
    if (pooled && move.balanceValue!=null) for (let i=before;i<rows.length;i++) {
      const row=rows[i];
      let first=0;
      for (const part of stock.bins.values())
        if (part.location.localeCompare(row.location,'en')<0) first+=part.qty-(part.rejected ?? 0);
      const through=allocation(move.balanceValue,owned,stock.rate);
      row.warehouseValue=move.rejected?0:through(first+row.balance)-through(first);
    }
  }
  // A dated valuation policy replaces the farm-wide proportional share
  // only for the dates it actually covers. Use the original basis replay
  // for the opening, including a policy starting mid-period.
  const policies=state.stockRecords?.filter(p=>p.kind==='stock-dimension-posting' && p.date<=to) ?? [];
  const dimensionBalances=new Map();
  const bySite=(policy,opening)=>{
    if (!policy) return;
    const values=new Map();
    const scope={dimension:policy.dimension,from,to};
    if (!dimensionBalances.has(policy.dimension))
      dimensionBalances.set(policy.dimension,dimensionReport(state,scope).rows);
    for (const r of dimensionBalances.get(policy.dimension)) {
      if (r.rejected) continue;
      const key=JSON.stringify([r.item,r.location]);
      values.set(key,(values.get(key) ?? 0)+(opening?r.openingValue:r.value));
    }
    return bin=>values.get(JSON.stringify([bin.item,bin.location])) ?? 0;
  };
  const openingCost=bySite(policies.find(p=>p.date<from && (!p.stopDate || p.stopDate>=from)),true);
  const closingCost=bySite(policies.find(p=>!p.stopDate || p.stopDate>to),false);
  if (ledger && policies.length) {
    const rowKey=r=>JSON.stringify([r.ref,r.lineNo ?? 0,r.item,r.location]);
    const index=new Map(rows.map(row=>[rowKey(row),row]));
    for (const dimension of new Set(policies.map(p=>p.dimension))) {
      const values=new Map(),periods=policies.filter(p=>p.dimension===dimension);
      for (const r of dimensionReport(state,{dimension,from:state.start,to}).entries) {
        const id=JSON.stringify([r.item,r.location]);
        const value=(values.get(id) ?? 0)+r.value;
        values.set(id,value);
        const row=index.get(rowKey(r));
        if (row && periods.some(p=>p.date<=r.date && (!p.stopDate || p.stopDate>r.date)))
          row.warehouseValue=r.rejected?0:value;
      }
    }
  }
  if (plan) demand(state.stockRecords ?? [], to, getBin);
  for (const [code, stock] of items) {
    if (item) for (const site of state.locations) {
      if (visible({ location: site.code })) getBin(code, site.code);
    }
    const parts = [...stock.bins.values()].sort((a, b) => a.location.localeCompare(b.location, 'en'));
    if (parts.length > 1 && pooled) {
      allocate(parts, 'opening',stock.openingRate);
      allocate(parts, 'qty',stock.rate);
    }
    for (const bin of parts) {
      if (!visible(bin)) continue;
      if (openingCost) bin.openingValue=openingCost(bin);
      if (closingCost) bin.value=closingCost(bin);
      if (standard && stock.rate!=null) {
        bin.standardRate=stock.rate;
        bin.openingRate=stock.openingRate;
      }
      bin.poolAdjustment=bin.value-bin.openingValue-bin.incomingValue+bin.outgoingValue-(bin.revaluation ?? 0);
      if (age) Object.assign(bin, ageing.summary(bin));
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
  return rows.filter(r => !r.rejected && !r.recoveredFrom && (r.type === 'purchase' || r.type==='stock_receipt')).map(row => {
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
    const value=row.acquisitionValue ?? row.value;
    return { ...row, value, freight, charges, landedCost, subtotal: value - freight - charges - landedCost };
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
    if (row.kind==='stock-subcontract-order' && !row.cancelled)
      for (const op of row.operations) if (op.expenseRef && !op.cancelled) available.delete(op.expenseRef);
    if (row.kind !== 'stock-landed-cost' || row.cancelled) continue;
    for (const charge of row.charges ?? [row]) {
      const expense = available.get(charge.expenseRef);
      if (expense) expense.remaining -= charge.amount;
    }
  }
  return available;
}
