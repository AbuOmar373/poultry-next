import { minorUnits } from './invoice-currency.js';
import { openRework } from './stock-contract-rejections.js';
import { assemblyStock } from './stock-assembly-stock.js';

const units=value=>minorUnits(value,3) ?? 0;
export const processed=row=>units(row.processed ?? row.produced);
export const secondaryTypes=['co-product','by-product','scrap','additional'];
export const valuationModes=['percent','manual','rate'];

// Work order quantities measure gross throughput. Done stock and process
// loss are two disjoint parts of that throughput. Round at batch boundaries.
export function outputSplit(row,line,qty,done) {
  if (line!==row && done===undefined) {
    const credit=openRework(row);
    done=processed(row)+credit;
    qty-=Math.min(qty,credit);
  }
  done ??= processed(row);
  const basis=BigInt(units(row.qty)),scale=BigInt(units(line.qty));
  const gross=n=>Number((BigInt(n)*scale+basis/2n)/basis);
  const pct=BigInt(units(line.lossPercent));
  const step=line.wholeUnit?1000n:1n;
  const loss=n=>Number((BigInt(gross(n))*pct+50000n*step)/(100000n*step)*step);
  const amount=gross(done+qty)-gross(done);
  const lost=loss(done+qty)-loss(done);
  return {qty:amount,loss:lost,good:amount-lost};
}

// Keep the cumulative split for planned quantities. An operator changing
// actual throughput gets a loss estimate based on the new amount instead.
export function estimatedLoss(line,split,gross) {
  const step=line.wholeUnit?1000n:1n;
  return gross===split.qty?split.loss:Number((BigInt(gross)*BigInt(units(line.lossPercent))+50000n*step)/(100000n*step)*step);
}
export const isProduction=row=>row.kind==='stock-work-order' || row.kind==='stock-subcontract-order' ||
  row.kind==='stock-production-hold';

// Round the total material quantity at each boundary. Three receipts of a
// third each then consume exactly the original BOM, including the last unit.
export function splitQuantity(row,line,action,qty) {
  const basis=BigInt(units(row.qty)),amount=BigInt(units(line.qty));
  const before=action==='receive'?processed(row):units(row.transferred)-units(row.returned);
  const after=action==='return'?before-qty:before+qty;
  const total=n=>(amount*BigInt(n)+basis/2n)/basis;
  // Original per-receipt recovery can round a thousandth differently
  // from the planned total. Reconcile against actual WIP at the boundary.
  if ((units(row.rejectedReturned) || units(row.goodReturned)) && action!=='transfer') {
    const consumed=units(line.consumed);
    if (action==='receive') return Math.max(0,Number(total(after))-consumed);
    if (after===processed(row)) return units(line.transferred)-units(line.returned)-consumed;
  }
  return Number(total(Math.max(before,after))-total(Math.min(before,after)));
}

// For an earlier cut-off within a month, reconstruct balances from the
// operations that had posted by then, including materials later returned.
export function productionPlan(row,to) {
  if (!isProduction(row) || row.cancelled || row.date>to || ['draft','cancelled'].includes(row.status)) return;
  let active=['submitted','in_progress'].includes(row.status);
  let output=units(row.qty)-processed(row);
  const parts=row.lines.map(line=>({item:line.item,qty:units(line.qty),
    sent:units(line.transferred)-units(line.returned),used:units(line.consumed)}));
  for (const op of row.operations ?? []) {
    if (op.cancelled || op.date<=to) continue;
    active=true;
    if (op.action==='receive') output+=units(op.qty);
    if (['return-rejected','return-products'].includes(op.action)) output-=units(op.qty);
    op.lines.forEach((line,index)=>{
      const qty=units(line.qty);
      if (op.action==='receive') parts[index].used-=qty;
      else if (['return-rejected','return-products'].includes(op.action)) parts[index].used+=qty;
      else parts[index].sent+=op.action==='return'?qty:-qty;
    });
  }
  if (!active && row.status!=='stopped') return;
  const inputs=[];
  for (const [index,{item,qty,sent,used}] of parts.entries()) {
    const outstanding=qty-(row.skipTransfer?used:sent);
    if (active && outstanding>0) inputs.push({item,location:row.source,required:outstanding,
      reserved:row.reserve?(assemblyStock(row,index,to)?.qty ?? outstanding):0});
    if (!row.skipTransfer && sent>used) inputs.push({item,location:row.wip,required:sent-used,reserved:sent-used});
  }
  const credit=openRework(row,to);
  const remaining=line=>{
    const pending=line===row?output:Math.max(0,output-credit);
    return active?outputSplit(row,line,pending,units(row.qty)-pending).good:0;
  };
  const secondary=row.secondary?.map(line=>({item:line.item,location:row.target,output:remaining(line)}));
  return {inputs,output:remaining(row),...(secondary?.length && {secondary})};
}

// The selected day can precede a later issue, even on a completed order.
// Replay identity changes only for those older snapshots.
export function productionTracking(records,to) {
  const batches=new Map(),serials=new Set();
  for (const row of records) {
    if (!isProduction(row) || row.date>to || row.cancelled ||
        ['draft','cancelled'].includes(row.status)) continue;
    const assigned=new Set();
    const apply=(lines,sign,location=row.wip)=>{
      for (const line of lines) for (const lot of line.tracking ?? []) {
        if (lot.batch) {
          if (!batches.has(lot.batch)) batches.set(lot.batch,new Map());
          const places=batches.get(lot.batch);
          places.set(location,(places.get(location) ?? 0)+sign*units(lot.qty));
        }
        for (const number of lot.serials ?? []) {
          if (sign>0) assigned.add(number);
          else assigned.delete(number);
        }
      }
    };
    const future=row.operations?.some(op=>!op.cancelled && op.date>to);
    // Replay movements into and out of WIP before adding the separate
    // reservation in the source. A return releases WIP, not the source.
    if (!row.skipTransfer && future) {
      for (const op of row.operations)
        if (!op.cancelled && op.date<=to) apply(op.lines,['transfer','return-rejected','return-products'].includes(op.action)?1:-1);
    } else if (!row.skipTransfer && ['submitted','in_progress','stopped'].includes(row.status)) apply(row.lines,1);
    if (row.reserve && (future || ['submitted','in_progress'].includes(row.status))) {
      for (let i=0;i<row.lines.length;i++) {
        const stock=assemblyStock(row,i,to);
        if (stock) apply([stock],1,row.source);
      }
    }
    for (const serial of assigned) serials.add(serial);
  }
  return {batches,serials};
}
