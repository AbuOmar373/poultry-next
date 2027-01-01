import {minorUnits} from './invoice-currency.js';

export const salesOrder='stock-sales-order',purchaseOrder='stock-purchase-order';
export const isTradeOrder=kind=>kind===salesOrder || kind===purchaseOrder;
export const orderForNote=kind=>kind==='stock-purchase-receipt'?purchaseOrder:kind==='stock-delivery-note'?salesOrder:null;
export const openOrder=row=>row && ['submitted','partial'].includes(row.status);
const units=n=>minorUnits(n,3) ?? 0;
const decimal=n=>String(n/1000);
const active=(rows,end)=>rows.filter(r=>!r.cancelled && r.date<=end);

// Purchase receipt lines each post a unique movement reference. The
// inspection hold and a production allocation must never own it together.
export function receiptChecks(records,end) {
  const checks=new Map();
  for (const row of records) {
    if (row.kind!=='stock-quality' || row.cancelled || row.date>end) continue;
    const totals=checks.get(row.ref) ?? {accepted:0,rejected:0};
    totals[row.result]+=row.qty;
    checks.set(row.ref,totals);
  }
  return checks;
}

export function awaitingInspection(check,qty,returned) {
  return qty>0 && (!check || check.accepted<qty || check.rejected>returned);
}

// Use posted bundle identities (not user-entered free text), so a later
// purchase return never supplies a reserved serial to a manufacturing plan.
function availableLots(bundles,ref,returns) {
  const lots=new Map();
  function apply(id,sign) {
    for (const line of bundles.get(id) ?? []) {
      const batch=line.batch || '';
      const lot=lots.get(batch) ?? {qty:0,serials:new Set()};
      lot.qty+=sign*line.qty;
      for (const code of line.serials ?? []) sign>0?lot.serials.add(code):lot.serials.delete(code);
      lots.set(batch,lot);
    }
  }
  apply(ref,1);
  for (const row of returns) apply(row.ref,-1);
  return [...lots].filter(([,r])=>r.qty>0).map(([batch,r])=>({batch,qty:decimal(r.qty),serials:[...r.serials]}));
}

// Physical execution and invoicing progress independently. A direct bill
// remains unmatched until a posted note consumes its specific invoice lines.
export function tradeOrders(records,end='9999-12-31') {
  if (!records.some(r=>isTradeOrder(r.kind))) return new Map();
  const result=new Map(),notes=[],bundles=new Map(),production=[],credits=new Map(),byInvoice=new Map();
  const checks=receiptChecks(records,end);
  for (const r of records) {
    if (isTradeOrder(r.kind) && r.date<=end) {
      const history=r.history.filter(event=>event.date<=end);
      const lines=r.lines.map(({item,location,qty,price,amount,baseAmount,postedPrice,priceRevision,inventoryDimensions,unit,dueDate,inheritedDue})=>({
        item,location,qty,price,unit,...(amount!==undefined && {amount,baseAmount}),...(postedPrice && {postedPrice}),
        ...(priceRevision && {priceRevision}),dueDate:dueDate ?? r.dueDate,...(inventoryDimensions && {inventoryDimensions}),
        ...(inheritedDue && dueDate===r.dueDate && {inheritedDue:true}),
        fulfilled:'0',billed:'0',awaitingQty:'0',returned:'0',rejectedQty:'0',plannedQty:'0',links:[],
      }));
      const directInvoices=(r.directInvoices ?? []).filter(b=>b.date<=end).map(b=>{
        const rows=b.lines.map(l=>{
          const line=lines[l.index];
          if (!b.cancelled) {
            line.billed=decimal(units(line.billed)+units(l.qty));
            line.awaitingQty=decimal(units(line.awaitingQty)+units(l.qty));
          }
          return {...l,matchedQty:'0'};
        });
        if (!b.cancelled) byInvoice.set(b.ref,rows);
        return {...b,lines:rows};
      });
      const last=history.at(-1);
      const future=history.length!==r.history.length;
      const {reason,cancelled,...source}=r;
      result.set(r.kind+':'+r.code,{...source,history,lines,directInvoices,reserve:last?.reserve ?? false,
        status:last?.status ?? 'draft',...(last?.reason && {reason:last.reason}),
        ...(last?.status==='cancelled' && {cancelled:true}),...(future && {futureActivity:true,version:0,modifiedBy:last?.actor})});
    } else if (!r.cancelled && orderForNote(r.kind) && r.order && r.status!=='draft') notes.push(r);
    else if (!r.cancelled && r.kind==='stock-work-order' && r.salesOrder && r.status!=='draft') production.push(r);
    else if (r.kind==='stock-trade-credit') {
      if (!credits.has(r.source)) credits.set(r.source,[]);
      credits.get(r.source).push(r);
    } else if (!r.cancelled && r.kind==='stock-bundle') {
      if (!bundles.has(r.ref)) bundles.set(r.ref,[]);
      bundles.get(r.ref).push(r);
    }
  }
  const restrict=row=>{row.futureActivity=true;row.version=0;};
  for (const note of notes.sort((a,b)=>a.orderSequence-b.orderSequence)) {
    const order=result.get(orderForNote(note.kind)+':'+note.order);
    if (!order) continue;
    if (note.date>end) { restrict(order); continue; }
    if (note.futureActivity || [...note.invoices,...note.returns].some(r=>!r.cancelled && r.date>end)) restrict(order);
    const invoices=active(note.invoices,end).flatMap(r=>r.lines);
    const returns=active(note.returns,end).flatMap(r=>r.lines);
    for (const [i,source] of note.lines.entries()) {
      const line=order.lines[source.orderLine];
      for (const part of source.prebilled ?? []) {
        const invoiced=byInvoice.get(part.ref)?.[part.lineNo-1];
        if (!invoiced) continue;
        invoiced.matchedQty=decimal(units(invoiced.matchedQty)+units(part.qty));
        line.awaitingQty=decimal(units(line.awaitingQty)-units(part.qty));
      }
      const total=rows=>rows.reduce((n,r)=>n+(r.index===i?units(r.qty):0),0);
      const creditRows=credits.get(source.ref) ?? [];
      if (creditRows.some(r=>r.date>end)) restrict(order);
      const credited=creditRows.filter(r=>r.date<=end);
      const credit=credited.reduce((n,r)=>n+units(r.qty),0);
      const accepted=returns.filter(r=>!r.rejected && r.index===i);
      const returned=total(accepted)+credit,net=units(source.qty)-returned;
      line.fulfilled=decimal(units(line.fulfilled)+net);
      line.billed=decimal(units(line.billed)+total(invoices)-credit);
      line.returned=decimal(units(line.returned)+returned);
      line.rejectedQty=decimal(units(line.rejectedQty)+units(source.rejectedQty)-total(returns.filter(r=>r.rejected)));
      if (net) {
        const tracking=availableLots(bundles,source.ref,[...accepted,...credited]);
        const pending=order.kind===purchaseOrder && source.inspectionRequired && awaitingInspection(checks.get(source.ref),net,returned);
        line.links.push({date:note.date,ref:source.ref,note:note.code,qty:decimal(net),
          ...(pending && {pendingInspection:true}),...(tracking.length && {tracking})});
      }
    }
  }
  for (const work of production) {
    const order=result.get(salesOrder+':'+work.salesOrder);
    if (!order) continue;
    if (work.date>end) { restrict(order); continue; }
    const line=order.lines[work.salesOrderLine];
    const made=active(work.operations,end).reduce((n,r)=>n+(r.action==='receive'?units(r.goodQty ?? r.qty):0),0);
    const finished=['closed','completed'].includes(work.status) && !work.operations.some(o=>!o.cancelled && o.date>end);
    const committed=finished?made:units(work.qty);
    line.committedQty=decimal(units(line.committedQty)+committed);
    if (!finished) line.plannedQty=decimal(units(line.plannedQty)+Math.max(0,committed-made));
  }
  for (const order of result.values()) {
    if (order.status==='submitted') {
      const done=order.lines.every(l=>units(l.qty)===units(l.fulfilled));
      order.status=done?(order.lines.every(l=>units(l.billed)===units(l.qty))?'completed':'to-bill'):
        order.lines.some(l=>units(l.fulfilled))?'partial':'submitted';
    }
    order.reserved=openOrder(order) && order.reserve;
    for (const line of order.lines) {
      line.remaining=decimal(units(line.qty)-units(line.fulfilled));
      line.directAvailable=decimal(units(line.remaining)-units(line.awaitingQty));
      line.reservedQty=order.reserved?line.remaining:'0';
      // An unshipped finished product is still part of the sales commitment.
      line.plannedQty=decimal(Math.max(units(line.plannedQty),units(line.committedQty)-units(line.fulfilled)));
    }
  }
  return result;
}

// Warehouse operators see demand and expected supply, never counterparties,
// unit prices or the original financial document references.
export function tradeHold(order) {
  if (!openOrder(order)) return;
  return {kind:'stock-trade-hold',purchase:order.kind===purchaseOrder,date:order.date,dueDate:order.dueDate,
    lines:order.lines.map(({item,location,remaining,reservedQty,dueDate})=>({item,location,remaining,reservedQty,dueDate}))};
}
