import {trackingSlice} from './stock-trace.js';
import {remainingAccepted} from './stock-contract-rejections.js';
import {minorUnits} from './invoice-currency.js';
import {tradeOrders,purchaseOrder} from './stock-trade-orders.js';

const units=value=>minorUnits(value,3) ?? 0;

export {trackingSlice};

// Codes are scoped to a document kind. A manual work order and a supplier
// order may have the same code without sharing any inventory.
export function productionIndex(records,trades=tradeOrders(records)) {
  const result=new Map();
  for (const [key,r] of trades) if (r.kind===purchaseOrder) result.set(key,r);
  for (const r of records) if (['stock-work-order','stock-subcontract-order','stock-request'].includes(r.kind))
    result.set(r.kind+':'+r.code,r);
  return result;
}

// Preserve the original allocation intervals even if a receipt is linked
// after another one with a later posting date. The cut-off only controls
// visibility, never which parent owns a serial.
function takeReceipts(rows,offset,remaining,through,receipts) {
  let received=0;
  const returns=rows?.filter(op=>op.action==='return-products' && !op.cancelled && (!through || op.date<=through));
  for (const o of rows ?? []) {
    if (!remaining) break;
    if (o.cancelled || o.action && o.action!=='receive') continue;
    const net=returns?.length && o.action==='receive' && remainingAccepted({operations:returns},o);
    const qty=net?net.available:units(o.goodQty ?? o.qty);
    if (offset>=qty) {offset-=qty;continue;}
    const take=Math.min(remaining,qty-offset);
    if (!o.pendingInspection && (!through || o.date<=through)) {
      receipts.push({date:o.date,qty:String(take/1000),...(o.tracking && {tracking:trackingSlice(net?.tracking ?? o.tracking,offset,take)})});
      received+=take;
    }
    remaining-=take;
    offset=0;
  }
  return String(received/1000);
}

// Only dated quantities and lot identities are copied into a warehouse hold.
// Supplier terms, source references and expected receipts stay in finance.
export function withAssemblyInputs(row,orders,through) {
  if (!orders || !row.lines.some(l=>l.childOrder || l.stockTracking || l.incoming)) return row;
  return {...row,lines:row.lines.map(line=>{
    if (!line.childOrder && !line.stockTracking && !line.incoming) return line;
    const receipts=[];
    if (line.fromStock) receipts.push({date:row.date,qty:line.fromStock,
      ...(line.stockTracking && {tracking:line.stockTracking})});
    if (line.supplement && (!through || line.supplement.date<=through)) receipts.push(line.supplement);
    const incoming=line.incoming?.map(part=>{
      const source=orders.get(part.kind+':'+part.code);
      const rows=source?.cancelled || source?.status==='cancelled'?[]:
        part.kind==='stock-request' || part.kind===purchaseOrder?source?.lines[part.index]?.links:source?.operations;
      const received=takeReceipts(rows,units(part.offset),units(part.qty),through,receipts);
      return {...part,received};
    });
    if (line.childOrder) {
      const child=orders.get((line.childOrderKind ?? 'stock-work-order')+':'+line.childOrder);
      let offset=0,remaining=units(line.qty)-units(line.fromStock);
      for (const part of child?.allocations ?? []) {
        if (part.parent===row.code) {remaining=units(part.qty);break;}
        offset+=units(part.qty);
      }
      takeReceipts(child?.operations,offset,remaining,through,receipts);
    }
    return {...line,receipts,...(incoming && {incoming})};
  })};
}

// Only units actually received can be reserved. The parent's transfer (or
// direct consumption) takes over that reservation at the next boundary.
export function assemblyStock(order,index,through) {
  const line=order.lines[index];
  if (!line.receipts) return;
  const lots=new Map();
  let ready=0,invalid=false;
  function move(source,sign) {
    ready+=sign*units(source.qty);
    for (const pack of source.tracking ?? []) {
      const lot=lots.get(pack.batch) ?? {batch:pack.batch,qty:0,serials:new Set()};
      lot.qty+=sign*units(pack.qty);
      for (const serial of pack.serials) {
        if (sign>0) lot.serials.add(serial);
        else if (!lot.serials.delete(serial)) invalid=true;
      }
      if (lot.qty<0) invalid=true;
      lots.set(pack.batch,lot);
    }
  }
  let needed=units(line.qty);
  for (const receipt of line.receipts) if (!through || receipt.date<=through) move(receipt,1);
  for (const op of order.operations ?? []) {
    if (op.cancelled || through && op.date>through || !order.skipTransfer && ['receive','return-rejected','return-products'].includes(op.action)) continue;
    const sign=op.action==='return'?1:-1;
    move(op.lines[index],sign);
    needed+=sign*units(op.lines[index].qty);
  }
  const qty=Math.max(0,Math.min(ready,needed)),tracking=[];
  let left=qty;
  for (const lot of lots.values()) {
    if (!left || !lot.qty) continue;
    const used=Math.min(left,lot.qty);
    tracking.push({batch:lot.batch,qty:String(used/1000),serials:[...lot.serials].slice(0,used/1000)});
    left-=used;
  }
  return {qty,tracking,invalid};
}
