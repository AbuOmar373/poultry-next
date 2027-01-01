import {movementKey} from './stock-trace.js';
import {contractReceiptCosts} from './stock-contract-rejections.js';

// Amount-only entries revalue the bins already on hand. A rejected return
// or a recovery of components follows its source, including later edits.
export const hasDimensionQuantity = move => !!move.qty && !move.valuationReset && !move.revaluation;
export const assignableDimensionMove = move =>
  hasDimensionQuantity(move) && !(move.rejected && move.qty<0) && !move.recoveredFrom &&
  !(move.type==='return_item' && (move.stockNote || move.originNote));

// Physical notes and recovered components have a dedicated reference per
// row. Multi-line invoice returns preserve the original line number.
const sourceKey=move=>movementKey({ref:move.recoveredFrom || move.originNote || move.invoice,
  lineNo:move.originNote || move.recoveredFrom?0:move.lineNo});

export function dimensionAssignments(records,moves=[]) {
  const result=new Map();
  for (const record of records) {
    if (record.cancelled || record.status==='draft') continue;
    if (record.kind==='stock-inventory-allocation') {
      const {inventoryDimensions,toInventoryDimensions}=record;
      result.set(movementKey(record),{inventoryDimensions,toInventoryDimensions,allocation:record.code});
    } else if (record.kind==='stock-voucher') {
      for (const line of record.lines) {
        const {inventoryDimensions,toInventoryDimensions}=line;
        const tags={inventoryDimensions,toInventoryDimensions,voucher:record.code};
        // The source tag stays with stock in transit until the receiving
        // warehouse accepts it. A partial receipt may cross a month boundary.
        result.set(movementKey(line),record.transit?{...tags,toInventoryDimensions:inventoryDimensions}:tags);
        if (line.receipt) result.set(movementKey({ref:line.receipt}),tags);
      }
    }
  }
  for (const move of moves) inherit(result,move);
  return result;
}

function inherit(result,move) {
  const ref=move.recoveredFrom || move.type==='return_item' && (move.originNote || move.invoice);
  if (!ref || result.has(movementKey(move))) return;
  const source=result.get(sourceKey(move));
  if (source?.inventoryDimensions)
    result.set(movementKey(move),{inventoryDimensions:source.inventoryDimensions,inherited:ref});
}

export function dimensionTag(assignment,dimension,destination=false) {
  const get=map=>map && Object.hasOwn(map,dimension)?map[dimension]:'';
  return destination && get(assignment?.toInventoryDimensions) || get(assignment?.inventoryDimensions);
}

// Values are signed minor currency units and quantities are thousandths.
// Use cumulative rounding for split lots and distributed revaluations.
function share(value,qty,total) {
  if (!value || !qty || !total) return 0;
  return Math.sign(value)*Math.sign(qty)*
    Number((BigInt(Math.abs(value))*BigInt(Math.abs(qty))+BigInt(total)/2n)/BigInt(total));
}

function release(bin,move,qty,posted,method) {
  const available=Math.min(Math.max(0,bin.qty),qty);
  // A dimension without negative-stock validation may have an uncovered
  // issue. Value only its uncovered portion at the posted rate.
  let value=share(posted,qty-available,qty);
  if (!available) return value;
  if (method==='Standard Cost' && move.standardRate!=null)
    return value+bin.value-share(move.standardRate,bin.qty-available,1000);
  if (!bin.lots) return value+share(bin.value,available,bin.qty);
  const fifo=method==='FIFO';
  let left=available;
  function consume(lot) {
    const amount=Math.min(left,lot.qty-lot.used);
    left-=amount;
    lot.used+=amount;
    const part=share(lot.value,lot.used,lot.qty);
    value+=part-lot.released;
    lot.released=part;
  }
  if (move.type==='return_item' && move.invoice) {
    const receipt=bin.lots.find(lot=>lot.ref===(move.originNote || move.invoice) &&
      (move.originNote || lot.lineNo===move.lineNo) && lot.used<lot.qty);
    if (receipt) consume(receipt);
  }
  while (left) {
    const lot=fifo?bin.lots[bin.head]:bin.lots.at(-1);
    consume(lot);
    if (lot.used===lot.qty) {
      if (fifo) bin.head++;
      else bin.lots.pop();
    }
  }
  return value;
}

function resetLots(bin,target) {
  let assigned=0,units=0;
  for (let i=bin.head;i<bin.lots.length;i++) {
    const lot=bin.lots[i];
    const qty=lot.qty-lot.used;
    if (!qty) continue;
    units+=qty;
    const through=share(target,units,bin.qty);
    Object.assign(lot,{qty,value:through-assigned,used:0,released:0});
    assigned=through;
  }
}

// Rebuild one valuation pool per item, warehouse and chosen dimension value.
// The posting engine and the read-only comparison share one replay. Feed
// the engine the unadjusted basis, never a previously computed correction.
export function dimensionReplay(state,{dimension,from=state.start,accounted=false,onEntry}={}) {
  const assignments=dimensionAssignments(state.stockRecords ?? []);
  const method=state.valuationMethod ?? 'Moving Average';
  const layered=method==='FIFO' || method==='LIFO';
  const standard=method==='Standard Cost';
  const receiptCost=contractReceiptCosts();
  const bins=new Map(),rejected=new Map(),sales=new Map(),entries=[];
  function get(item,location,tag,rejected=false) {
    const key=JSON.stringify([item,location,tag,rejected]);
    if (!bins.has(key)) bins.set(key,{item,location,tag,rejected,opening:0,openingValue:0,openingPosted:0,
      incoming:0,outgoing:0,qty:0,value:0,posted:0,variance:0,...(layered && !rejected && {lots:[],head:0})});
    return bins.get(key);
  }
  function post(move,bin,qty,value,posted) {
    const correction=accounted && move.dimensionPosting?.dimension===dimension ?
      move.dimensionPosting.parts.find(p=>p.location===bin.location && p.tag===bin.tag)?.amount ?? 0 : 0;
    posted+=correction;
    if (qty>0 && !bin.rejected) {
      if (standard && move.standardRate!=null)
        value=share(move.standardRate,bin.qty+qty,1000)-bin.value;
      else if (bin.qty<0) {
        // First clear provisional costs on uncovered issues. Only the
        // surplus becomes a new receipt at the incoming rate.
        const rest=bin.qty+qty;
        value=(rest>0?share(value,rest,qty):share(bin.value,-rest,-bin.qty))-bin.value;
      }
    }
    if (bin.lots && qty>0 && bin.qty+qty>0) {
      const received=Math.min(qty,bin.qty+qty);
      bin.lots.push({ref:move.ref,lineNo:move.lineNo,qty:received,value:bin.qty<0?bin.value+value:value,used:0,released:0});
    }
    bin.qty+=qty;
    bin.value+=value;
    bin.posted+=posted;
    bin.variance=bin.posted-bin.value;
    if (onEntry) {
      onEntry(bin,value-posted,value);
      return;
    }
    if (move.date<from) {
      bin.opening=bin.qty;
      bin.openingValue=bin.value;
      bin.openingPosted=bin.posted;
    } else {
      if (qty>0) bin.incoming+=qty;
      if (qty<0) bin.outgoing-=qty;
      entries.push({ref:move.ref,lineNo:move.lineNo ?? 0,item:move.item,date:move.date,type:move.type,
        location:bin.location,tag:bin.tag,rejected:bin.rejected,qty,value,posted,variance:posted-value,
        ...(correction && {correction}),
        balance:bin.qty,balanceValue:bin.value,balancePosted:bin.posted,balanceVariance:bin.variance});
    }
  }
  function add(sourceMove) {
    const meta=sourceMove.dimensionPosting;
    if (meta?.boundary) {
      if (accounted && meta.dimension===dimension) for (const p of meta.parts)
        post(sourceMove,get(sourceMove.item,p.location,p.tag),0,0,0);
      return;
    }
    const move=meta?{...sourceMove,value:meta.value,balanceValue:meta.balanceValue,transferValue:meta.transferValue}:sourceMove;
    inherit(assignments,move);
    const {item,location,qty}=move;
    const tags=assignments.get(movementKey(move));
    const tag=dimensionTag(tags,dimension);
    if (move.rejected) {
      rejected.set(item,(rejected.get(item) ?? 0)+qty);
      post(move,get(item,location,tag,true),qty,0,0);
      return;
    }
    if (move.revaluation || move.valuationReset) {
      const affected=[...bins.values()].filter(bin=>bin.item===item && bin.qty>0 && !bin.rejected &&
        (!layered || location===bin.location));
      const total=affected.reduce((sum,bin)=>sum+bin.qty,0);
      let units=0,assigned=0,posted=0;
      for (const bin of affected) {
        units+=bin.qty;
        const through=share(move.resetValue ?? move.balanceValue,units,total);
        const actual=share(move.value,units,total);
        const target=through-assigned;
        if (layered) resetLots(bin,target);
        post(move,bin,0,target-bin.value,actual-posted);
        assigned=through;
        posted=actual;
      }
      return;
    }
    if (!hasDimensionQuantity(move)) return;
    const source=get(item,location,tag);
    if (move.type==='transfer') {
      const owned=move.balance-(rejected.get(item) ?? 0);
      const posted=move.transferValue ?? share(move.balanceValue,qty,owned);
      const value=release(source,move,qty,posted,method);
      post(move,source,-qty,-value,-posted);
      const target=get(item,move.to,dimensionTag(tags,dimension,true));
      post(move,target,qty,value,posted);
    } else {
      const posted=move.value ?? 0;
      const specific=!standard && !layered?receiptCost(move,source.qty,source.value):undefined;
      let value=qty<0?-(specific ?? release(source,move,-qty,-posted,method)):posted;
      if (move.type==='sale' && qty<0)
        sales.set(movementKey(move),{qty:-qty,value:-value,returned:0,restored:0});
      if (move.type==='return_item' && qty>0) {
        const sale=sales.get(sourceKey(move));
        if (sale) {
          // Reverse the original dimension cost even when the farm average
          // has changed since delivery, including split invoice credits.
          sale.returned+=qty;
          const total=share(sale.value,sale.returned,sale.qty);
          value=total-sale.restored;
          sale.restored=total;
        }
      }
      post(move,source,qty,value,posted);
    }
  }
  return {add,bins,entries};
}

export function dimensionReport(state,{dimension,from=state.start,to='9999-12-31',basis=false}={}) {
  const {add,bins,entries}=dimensionReplay(state,{dimension,from,accounted:!basis});
  for (const move of state.materialMoves) if (move.date<=to) add(move);
  const rows=[...bins.values()].filter(bin=>bin.opening || bin.incoming || bin.outgoing ||
    bin.openingPosted || bin.openingValue || bin.variance).map(({lots,head,...row})=>row);
  return {rows,entries};
}

// Show both the opening and the subsequent effect through the displayed
// period. Ending a policy reverses its opening balance and removes the
// adjustments on movements that would otherwise be covered from that day.
export function dimensionPreview(state,{dimension,date,through,stop=false}) {
  const {rows,entries}=dimensionReport(state,{dimension,from:date,to:through,basis:true});
  const result={through,debit:0,credit:0,opening:0};
  const sign=stop?1:-1;
  function include(delta) {
    if (delta>0) result.debit+=delta;
    if (delta<0) result.credit-=delta;
  }
  for (const bin of rows) include(sign*(bin.openingPosted-bin.openingValue));
  result.opening=result.debit-result.credit;
  for (const row of entries) include(sign*row.variance);
  return result;
}
