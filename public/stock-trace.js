import {minorUnits} from './invoice-currency.js';

// All offsets are in thousandths, including quantities of serialized units.
// Only the serials belonging to the selected part of a lot may cross over.
export function trackingSlice(rows,offset,amount) {
  const result=[];
  for (const lot of rows) {
    if (!amount) break;
    const qty=minorUnits(lot.qty,3) ?? 0;
    if (qty<=offset) {offset-=qty;continue;}
    const take=Math.min(amount,qty-offset);
    if (lot.serials?.length && (offset%1000 || take%1000)) return [];
    result.push({batch:lot.batch,qty:String(take/1000),serials:lot.serials?.slice(offset/1000,(offset+take)/1000) ?? []});
    amount-=take;
    offset=0;
  }
  return result;
}

// Each allocation refers to one posted line. Replay in ledger order, including
// same-day transfers, even if the operator assigned the batches out of order.
export const movementKey = row => JSON.stringify([row.ref,row.lineNo ?? 0]);

// Movement quantities and bundle quantities are both in thousandths of a stock unit.
export function unassignedStock(records, moves) {
  const remaining = new Map(moves.filter(move=>move.qty).map(move=>[movementKey(move),Math.abs(move.qty)]));
  for (const row of records) {
    if (row.kind !== 'stock-bundle' || row.cancelled) continue;
    const key = movementKey(row);
    if (!remaining.has(key)) continue;
    const qty = remaining.get(key) - row.qty;
    if (qty > 0) remaining.set(key,qty);
    else remaining.delete(key);
  }
  return remaining;
}

export function batchStatus(row, day, expiryDays) {
  if (!row.expiry) return 'none';
  if (row.expiry < day) return 'expired';
  return Date.parse(row.expiry) - Date.parse(day) <= expiryDays * 86400000 ? 'soon' : 'valid';
}

// A serialized unit can also belong to a batch. Count it only once when
// reconciling physical stock, while showing both tracking methods.
export function traceBalances(inventory, {batches,serials,history}) {
  const byItem=new Map(inventory.map(item=>[item.code,item]));
  const bins=new Map();
  function bin(item,location) {
    const id=JSON.stringify([item,location]);
    const stock=byItem.get(item);
    if (!bins.has(id)) bins.set(id,{item,location,unit:stock?.unit,qty:stock?.locations[location] ?? 0,
      batch:0,serials:0,tracked:0});
    return bins.get(id);
  }
  const items=new Set(history.map(row=>row.item));
  for (const item of items) for (const [location,qty] of Object.entries(byItem.get(item)?.locations ?? {}))
    if (qty) bin(item,location);
  for (const batch of batches.values()) for (const [location,qty] of batch.bins) {
    if (!qty) continue;
    const row=bin(batch.item,location);
    row.batch+=qty;
    row.tracked+=qty;
  }
  for (const serial of serials.values()) {
    if (!serial.location) continue;
    const row=bin(serial.item,serial.location);
    row.serials++;
    if (!serial.batch) row.tracked+=1000;
  }
  return [...bins.values()].map(row=>({...row,difference:row.qty-row.tracked}));
}

export function stockTrace(records, moves) {
  const bundles = new Map(), batches = new Map(), serials = new Map(), history = [];
  for (const row of records) {
    if (row.cancelled) continue;
    if (row.kind === 'stock-batch') batches.set(row.code,{ ...row, bins:new Map(), qty:0 });
    if (row.kind !== 'stock-bundle') continue;
    const key = movementKey(row);
    if (!bundles.has(key)) bundles.set(key,[]);
    bundles.get(key).push(row);
  }
  function update(batch, location, delta) {
    if (!batch) return true;
    const next = (batch.bins.get(location) ?? 0) + delta;
    if (next < 0) return false;
    batch.bins.set(location,next);
    batch.qty += delta;
    return true;
  }
  for (const move of moves) {
    const key = movementKey(move), links = bundles.get(key);
    if (!links) continue;
    let remaining = Math.abs(move.qty);
    const outgoing = move.qty < 0 || move.type === 'transfer';
    const destination = move.type === 'transfer' ? move.to : outgoing ? '' : move.location;
    for (const row of links) {
      remaining -= row.qty;
      const batch = row.batch && batches.get(row.batch);
      if (batch) {
        if (batch.expiry && move.date > batch.expiry && ['consume', 'sale','stock_issue'].includes(move.type))
          return {invalid:row.code, reason:'expired'};
        // A batch cannot be partly serialized. Otherwise a batch-only issue
        // could leave its serial numbers available in the source warehouse.
        const serialized = row.serials.length > 0;
        if (batch.serialized !== undefined && batch.serialized !== serialized)
          return {invalid:row.code, reason:'serials'};
        batch.serialized = serialized;
      }
      if (remaining < 0 || move.item !== row.item || move.date !== row.date ||
          (row.direction && row.direction !== (outgoing ? 'out' : 'in')) ||
          (row.serials.length && row.serials.length * 1000 !== row.qty) ||
          (row.batch && (batch?.item !== row.item || batch.manufactured > row.date)) ||
          (outgoing && !update(batch,move.location,-row.qty)) ||
          (destination && !update(batch,destination,row.qty))) return {invalid:row.code};
      for (const code of row.serials) {
        const prior = serials.get(code);
        if (prior && (prior.item !== move.item || prior.batch !== row.batch)) return {invalid:row.code};
        const subcontract=move.stockNote?.kind==='stock-subcontract-order';
        const recovered=move.recoveredFrom && move.recoveredFrom===prior?.ref && prior.type==='stock_issue';
        const replacement=prior?.rejectedOrder && (subcontract && move.stockNote.phase==='rejected' &&
          move.stockNote.code===prior.rejectedOrder || move.conversion?.purpose==='subcontract' &&
          move.conversion.voucher?.slice(0,-7)==='SC-'+prior.rejectedOrder && /-\d{6}$/.test(move.conversion.voucher));
        if (outgoing ? prior?.location !== move.location : prior &&
            (prior.location || !(recovered || replacement || prior.type==='sale' && move.type==='return_item'))) return {invalid:row.code};
        // A return must reverse the correct invoice line, even for two sales
        // of the same item from the same warehouse and batch.
        if (move.type === 'return_item') {
          const source = outgoing ? prior?.receipt : prior;
          if (source?.ref !== (move.originNote || move.invoice) || (source?.lineNo ?? 1) !== (move.originNote ? 1 : move.lineNo ?? 1)) return {invalid:row.code};
        }
        serials.set(code,{code, item:move.item, location:destination, batch:row.batch, ref:move.ref,
          ...(subcontract && ['rejected-return','contract-return'].includes(move.stockNote.phase) && {rejectedOrder:move.stockNote.code}),
          lineNo:move.lineNo, receipt:(!replacement && prior?.receipt) || {ref:move.ref,lineNo:move.lineNo},
          first:prior?.first ?? move.date, date:move.date, type:move.type});
      }
      history.push({...row,location:move.location,to:move.to,type:move.type,delta:outgoing ? -row.qty : row.qty});
    }
    bundles.delete(key);
  }
  if (bundles.size) return {invalid:bundles.values().next().value[0].code};
  return {batches,serials,history};
}
