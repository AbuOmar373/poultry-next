import {minorUnits} from '../../../../public/invoice-currency.js';
import {isTradeOrder,orderForNote} from '../../../../public/stock-trade-orders.js';
import {stockURL} from '../../../../public/stock-routes.js';

const units=n=>minorUnits(n,3) ?? 0;

// The existing accounting delivery document is a separate administrative
// record. Route stock-backed invoices to the actual order and movement(s).
export function stockBillingIndex(state) {
  const index=new Map();
  for (const row of state.stockRecords ?? []) {
    if (!isTradeOrder(row.kind)) continue;
    for (const bill of row.directInvoices ?? []) if (!bill.cancelled) {
      index.set(bill.ref,{order:row.code,notes:[],complete:bill.lines.every(l=>units(l.matchedQty)===units(l.qty))});
    }
  }
  for (const row of state.stockRecords ?? []) {
    if (!orderForNote(row.kind) || row.cancelled || row.status==='draft') continue;
    for (const bill of row.invoices ?? []) if (!bill.cancelled) {
      if (!index.has(bill.ref)) index.set(bill.ref,{notes:[],complete:true});
      index.get(bill.ref).notes.push(row.code);
    }
    const refs=new Set(row.lines.flatMap(l=>(l.prebilled ?? []).map(p=>p.ref)));
    for (const ref of refs) index.get(ref)?.notes.push(row.code);
  }
  return index;
}

export function stockBillLinks({tr,E,month,state},row,detail=false) {
  const purchase=row.type==='purchase';
  const link=(path,ref,label)=>'<a class="btn small" href="'+E(stockURL(path,{ref})+'&month='+(month ?? state.month))+'">'+E(label)+'</a>';
  const {order,notes}=row.stockBill;
  const title=purchase?tr('أمر الشراء'):tr('أمر البيع');
  const movement=purchase?tr('إشعار الاستلام'):tr('إشعار التسليم');
  const origin=order && (detail || !notes.length)?link(purchase?'purchase-order':'sales-order',order,title+' · '+order):'';
  return origin+notes.map(code=>link(purchase?'purchase-receipt':'delivery-note',code,detail?movement+' · '+code:code)).join('');
}

// Direct invoices carry no physical quantities until a receipt/delivery
// consumes them. An invoice line can span several notes, and one movement
// can cover several invoices. Credits belong to the exact pair.
export function matchedOrderReturns(state,through='9999-12-31') {
  const closed=new Set(),available=new Map(),sources=new Map();
  for (const row of state.stockRecords ?? []) {
    if (isTradeOrder(row.kind) && (row.cancelled || row.status==='closed')) closed.add(row.kind+':'+row.code);
    const kind=orderForNote(row.kind);
    if (!kind || !row.order || row.cancelled || row.status==='draft' || row.date>through) continue;
    for (const line of row.lines) for (const match of line.prebilled ?? []) {
      if (!available.has(match.ref)) available.set(match.ref,new Map());
      const byLine=available.get(match.ref);
      if (!byLine.has(match.lineNo)) byLine.set(match.lineNo,[]);
      const source={order:kind+':'+row.order,ref:line.ref,code:row.code,date:row.date,qty:units(match.qty)};
      byLine.get(match.lineNo).push(source);
      if (!sources.has(line.ref)) sources.set(line.ref,new Map());
      sources.get(line.ref).set(match.ref,source);
    }
  }
  for (const event of state.events) {
    if (!event.postedOrderSource || event.voided || event.type!=='return_item') continue;
    const source=sources.get(event.postedOrderSource)?.get(event.invoice);
    if (source) source.qty-=units(event.stockQty ?? event.qty);
  }
  for (const lines of available.values()) for (const [lineNo,items] of lines) {
    lines.set(lineNo,items.filter(s=>s.qty>0 && !closed.has(s.order)));
  }
  return available;
}
