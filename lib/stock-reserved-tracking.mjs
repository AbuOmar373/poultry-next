import {fail,quantity} from './engine.mjs';
import {allocate} from './stock-tools.mjs';
import {trackingRows} from './stock-tracking.mjs';
import {stockTrace} from '../public/stock-trace.js';

const decimal=n=>String(n/1000);
const invalid=ref=>fail('راجع الدفعات والأرقام التسلسلية المحجوزة لطلب المواد {ref}.',{ref});

export function reserveTracking(request,line,values,units,data) {
  const rows=trackingRows(values);
  if (!rows.length) return;
  const item=data.items.find(i=>i.code===line.item);
  let left=units;
  const tracking=rows.map(r=>{
    const input={...r,qty:r.qty || (rows.length===1 ? decimal(units) : '')};
    const {batch,serials,qty}=allocate(input,{item:line.item,ref:request.code,qty:-units},data);
    if (r.item && r.item!==line.item || item?.hasBatchNo && !batch || item?.hasSerialNo && !serials.length)
      invalid(request.code);
    left-=qty;
    if (left<0) invalid(request.code);
    return {batch,serials,qty:decimal(qty)};
  });
  if (left) invalid(request.code);
  return tracking;
}

// The ordinary quantity guard still protects any unassigned reservations.
// These checks protect the identity of assigned units at the same location.
export function checkReservedTracking(held,records,moves) {
  if (!held.some(r=>r.lines.some(l=>l.tracking?.length))) return;
  const trace=stockTrace(records,moves);
  const taken=new Set();
  for (const request of held) for (const line of request.lines) {
    if (!line.tracking?.length) continue;
    if (trace.invalid) invalid(request.code);
    let left=quantity(line.reservedQty);
    for (const row of line.tracking) {
      const qty=quantity(row.qty);
      left-=qty;
      if (row.batch) {
        const batch=trace.batches.get(row.batch);
        const available=batch?.bins.get(line.location) ?? 0;
        if (!batch || batch.item!==line.item || available<qty ||
            batch.serialized!==!!row.serials.length ||
            request.purpose==='issue' && batch.expiry && batch.expiry<request.requiredBy) invalid(request.code);
        batch.bins.set(line.location,available-qty);
      }
      for (const id of row.serials) {
        const current=trace.serials.get(id);
        if (taken.has(id) || current?.item!==line.item || current.location!==line.location ||
            (current.batch || '')!==row.batch) invalid(request.code);
        taken.add(id);
      }
    }
    if (left) invalid(request.code);
  }
}

// A partial issue consumes the exact serials and batch quantities that left.
// Never release a different serial just because the quantities are equal.
export function consumeTracking(line,ref,units,records,request) {
  if (!line.tracking?.length) return line;
  const {tracking,...rest}=line;
  const available=tracking.map(r=>({...r,qty:quantity(r.qty),serials:new Set(r.serials)}));
  const used=records.filter(r=>r.kind==='stock-bundle' && !r.cancelled && r.ref===ref &&
    r.item===line.item && r.direction==='out');
  if (used.reduce((n,r)=>n+r.qty,0)!==units) invalid(request.code);
  for (const row of used) {
    let left=row.qty;
    for (const hold of available) {
      if (!left || !hold.qty || row.batch!==hold.batch) continue;
      if (row.serials.length) {
        for (const serial of row.serials) if (hold.serials.delete(serial)) {
          hold.qty-=1000;
          left-=1000;
        }
      } else if (!hold.serials.size) {
        const matched=Math.min(left,hold.qty);
        hold.qty-=matched;
        left-=matched;
      }
    }
    if (left) invalid(request.code);
  }
  const remaining=available.filter(r=>r.qty).map(r=>({batch:r.batch,qty:decimal(r.qty),serials:[...r.serials]}));
  return remaining.length ? {...rest,tracking:remaining} : rest;
}
