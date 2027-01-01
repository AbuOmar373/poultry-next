import { stockReport } from './stock-reports.js';
import { movementKey, stockTrace } from './stock-trace.js';
import { suggestTracking, trackingHolds } from './stock-tracking-suggest.js';

// Backdated plans can use only identities still available today. A serial
// transferred out and back is already committed, even if its location agrees.
// For fungible batches keep the lowest physical balance since the plan date.
function usableTrace(state,source,date) {
  const rejected=new Set(state.materialMoves.filter(m=>m.rejected).map(movementKey));
  const records=state.stockRecords.filter(r=>r.kind!=='stock-bundle' || !rejected.has(movementKey(r)));
  const trace=stockTrace(records,state.materialMoves.filter(m=>!m.rejected));
  if (trace.invalid) return;
  for (const [id,serial] of trace.serials) if (serial.date>date) trace.serials.delete(id);
  const balances=new Map();
  for (let i=trace.history.length-1;i>=0;i--) {
    const move=trace.history[i];
    if (move.date<=date || !move.batch) continue;
    const change=move.location===source?move.delta:move.type==='transfer' && move.to===source?move.qty:0;
    if (!change) continue;
    const bins=trace.batches.get(move.batch).bins;
    const minimum=bins.get(source) ?? 0;
    const before=(balances.get(move.batch) ?? minimum)-change;
    balances.set(move.batch,before);
    bins.set(source,Math.min(minimum,before));
  }
  return trace;
}

export function freeComponents(state,source,date,requiredBy=date) {
  const available=new Map(),tracking=new Map();
  if (!source || !date) return {available,tracking};
  const balances=to=>stockReport(state,{to,location:source,plan:true}).bins.filter(b=>b.location===source);
  const asOf=new Map(balances(date).map(b=>[b.item,b.available]));
  const items=new Map(state.items.map(i=>[i.code,i]));
  let trace;
  for (const bin of balances('9999-12-31')) {
    const product=items.get(bin.item);
    let qty=Math.min(asOf.get(bin.item) ?? 0,bin.available);
    if (!product || qty<=0) continue;
    if (product.wholeUnit || product.hasSerialNo) qty-=qty%1000;
    if (!qty) continue;
    if (product.hasBatchNo || product.hasSerialNo) {
      if (trace===undefined) trace=usableTrace(state,source,date) ?? null;
      if (!trace) continue;
      const holds=trackingHolds(state.stockRecords,bin.item,source);
      const pick=qty=>suggestTracking(trace,{product,location:source,day:requiredBy,type:'stock_issue',qty,
        method:product.hasBatchNo?'FEFO':'FIFO',holds,limit:Infinity});
      let result=pick(qty);
      // Expiry, blocked lots or later serial movements can reduce the
      // usable portion without invalidating the other lots of this item.
      if (result.error==='shortage' && result.missing<qty) {
        qty-=result.missing;
        result=pick(qty);
      }
      if (!result.rows) continue;
      tracking.set(bin.item,result.rows.map(({batch,qty,serials})=>({batch,qty,serials})));
    }
    available.set(bin.item,qty);
  }
  return {available,tracking};
}
