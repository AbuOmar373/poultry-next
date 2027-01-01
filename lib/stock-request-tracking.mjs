import { fail, quantity } from './engine.mjs';
import { trackingSlice } from '../public/stock-assembly-stock.js';

const invalid = ref => fail('راجع كميات التتبع والدفعة والأرقام التسلسلية للحركة {ref}.',{ref});

// Earlier links own *identities*, not positions in a mutable list. Removing
// another request or adding a manual bundle cannot move those identities.
function unclaimed(records,ref,item,lines,claims) {
  const serials=new Map(),batches=new Map();
  for (const lot of claims) {
    if (lot.serials.length) {
      for (const id of lot.serials) {
        if (serials.has(id)) invalid(ref);
        serials.set(id,lot.batch);
      }
    } else batches.set(lot.batch,(batches.get(lot.batch) ?? 0)+quantity(lot.qty));
  }
  const rows=records.filter(r=>r.kind==='stock-bundle' && !r.cancelled && r.ref===ref &&
    r.item===item && lines.has(r.lineNo ?? 0))
    .sort((a,b)=>(a.lineNo ?? 0)-(b.lineNo ?? 0) || a.code.localeCompare(b.code,'en'));
  const free=[];
  for (const row of rows) {
    const numbers=row.serials.filter(id=>{
      if (serials.get(id)!==row.batch) return true;
      serials.delete(id);
      return false;
    });
    const held=batches.get(row.batch) ?? 0;
    const consumed=row.serials.length?(row.serials.length-numbers.length)*1000:Math.min(held,row.qty);
    if (held) batches.set(row.batch,held-consumed);
    if (row.qty>consumed) free.push({batch:row.batch,qty:String((row.qty-consumed)/1000),serials:numbers});
  }
  if (serials.size || [...batches.values()].some(Boolean)) invalid(ref);
  return free;
}

export function requestTracking(records,ref,item,available,units) {
  const rows=unclaimed(records,ref,item,available.lines,available.claims);
  const tracked=rows.reduce((sum,row)=>sum+quantity(row.qty),0);
  // A prior untracked link can predate manual lot assignment. Account
  // for its share of newly tracked stock after removing known claims.
  const offset=Math.max(0,tracked-available.units);
  const take=Math.min(units,tracked-offset);
  if (!take) return;
  const result=trackingSlice(rows,offset,take);
  if (!result.length) invalid(ref);
  return result;
}

// Cancelling a manual bundle is safe only while every linked request
// retains its serials and batch quantities on the same movement.
export function checkRequestTracking(records,removed,moves) {
  const {ref,item}=removed;
  const related=moves.filter(m=>m.ref===ref && m.item===item && !m.rejected);
  const source=related.find(m=>(m.lineNo ?? 0)===(removed.lineNo ?? 0));
  if (!source) return;
  const matches=l=>l.location===source.location && (l.to || '')===(source.to || '');
  const claims=[];
  for (const r of records) {
    if (r.kind!=='stock-request' || r.status==='cancelled') continue;
    for (const line of r.lines) if (line.item===item && matches(line))
      for (const link of line.links) if (link.ref===ref && link.tracking) claims.push(...link.tracking);
  }
  if (claims.length) unclaimed(records,ref,item,new Set(related.filter(matches).map(m=>m.lineNo ?? 0)),claims);
}
