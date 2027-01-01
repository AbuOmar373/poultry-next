import { fail, moneyFor, quantity } from './engine.mjs';
import { moneyScale } from '../public/base-currency.js';

const kind='stock-subcontract-purchase';

// One commitment per supplier in a plan. The contractual quantity and
// estimated fee are fixed on submission. Only a subcontract receipt posts
// the service expense and liability, including any actual fee adjustment.
export function servicePurchases(orders,records,estimate) {
  const groups=new Map();
  const leader=orders[0];
  for (const child of orders) {
    if (!child.parentOrder || child.kind!=='stock-subcontract-order') continue;
    const {supplier,currency,date}=child;
    if (!groups.has(supplier)) {
      const code=leader.code+'-PO'+String(groups.size+1).padStart(3,'0');
      if (records.some(r=>r.kind===kind && r.code===code)) fail('رقم مستند مكرر: {ref}',{ref:code});
      groups.set(supplier,{kind,code,date,supplier,currency,rootOrder:leader.code,version:1,
        updatedBy:leader.updatedBy,status:'submitted',plannedEnd:child.plannedEnd,lines:[]});
      (leader.servicePurchases ??= []).push(code);
    }
    const doc=groups.get(supplier);
    child.servicePurchase=doc.code;
    const {code:order,item,bom,qty,unit,target,wip,rate}=child;
    doc.lines.push({order,item,bom,qty,unit,target,wip,rate,amount:estimate(child)});
  }
  return [...groups.values()];
}

export async function saveServicePurchases(purchases,orders,write) {
  if (!purchases.length) return;
  const ends=new Map(orders.map(o=>[o.code,o.plannedEnd]));
  for (const purchase of purchases) {
    for (const line of purchase.lines) line.plannedEnd=ends.get(line.order);
    purchase.plannedEnd=purchase.lines.map(l=>l.plannedEnd).sort().at(-1);
    await write(purchase,'submit',true);
  }
}

export async function cancelServicePurchases(row,records,reason,actor,write) {
  for (const id of row.servicePurchases ?? []) {
    const purchase=records.find(r=>r.kind===kind && r.code===id && r.rootOrder===row.code);
    if (!purchase || purchase.cancelled) fail('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.');
    await write({...purchase,version:purchase.version+1,updatedBy:actor,status:'cancelled',cancelled:true,reason},'cancel',true);
  }
}

export function servicePurchaseAt(row,orders,end) {
  const money=moneyFor(row.currency),scale=moneyScale(row.currency);
  const lines=row.lines.map(line=>{
    const order=orders.get('stock-subcontract-order:'+line.order);
    const expenses=[];
    let received=0,processed=0,actual=0,pending=0,acceptedReturned=0,serviceCredit=0;
    if (order?.servicePurchase===row.code && !order.cancelled) for (const op of order.operations) {
      if (op.cancelled || op.date>end) continue;
      if (op.action==='return-rejected') {
        processed-=quantity(op.qty);
        pending-=quantity(op.qty);
      }
      if (op.action==='return-products') {
        processed-=quantity(op.qty);
        pending-=quantity(op.rejectedQty);
        received-=quantity(op.goodQty);
        acceptedReturned+=quantity(op.goodQty);
        if (op.creditRef) {
          const amount=money(op.serviceCredit);
          actual-=amount;
          serviceCredit+=amount;
          expenses.push({ref:op.creditRef,date:op.date,invoice:op.invoice,amount:String(-amount/scale),credit:true});
        }
      }
      if (op.action!=='receive') continue;
      pending+=quantity(op.rejectedQty ?? 0);
      received+=quantity(op.goodQty ?? op.qty);
      processed+=quantity(op.qty);
      if (!op.expenseRef) continue;
      actual+=money(op.extra);
      expenses.push({ref:op.expenseRef,date:op.date,...(op.supplierBill && {supplierBill:op.supplierBill}),amount:op.extra});
    }
    return {...line,...(acceptedReturned && {acceptedReturned:String(acceptedReturned/1000)}),
      ...(serviceCredit && {serviceCredit:String(serviceCredit/scale)}),...(pending && {pendingRejected:String(pending/1000)}),received:String(received/1000),processed:String((processed-pending)/1000),actual:String(actual/scale),expenses};
  });
  const status=row.cancelled?'cancelled':lines.every(l=>!l.pendingRejected && quantity(l.processed)===quantity(l.qty))?'completed':
    lines.some(l=>quantity(l.processed) || l.expenses.length)?'partial':'submitted';
  return {...row,lines,status};
}
