import {code,compute,divRound,fail,moneyFor,quantity,txt} from './engine.mjs';
import {moneyScale} from '../public/base-currency.js';
import {unitIndex} from './units.mjs';
import {reserveTracking} from './stock-reserved-tracking.mjs';
import {productReturnPlan,remainingAccepted,remainingRejected,releasedRework} from '../public/stock-contract-rejections.js';
import {trackingSlice} from '../public/stock-trace.js';

const decimal=n=>String(n/1000);
const invalidRejection=()=>fail('راجع كمية المرفوضات ومستودعها ومرجع استلامها وبيانات التتبّع.');
const marker=(row,phase,source)=>({kind:row.kind,code:row.code,phase,...(source && {source})});

export function rejectProduct(data,row,v,operation,validate) {
  const qty=quantity(v.rejectedQty || '0');
  if (!qty) {
    if (v.rejectedTracking?.length || v.rejectedLocation || v.rejectionReason) invalidRejection();
    return;
  }
  if (row.kind!=='stock-subcontract-order' || operation.action!=='receive' || qty>quantity(operation.qty)) invalidRejection();
  validate(row.item,qty);
  const location=code(v.rejectedLocation);
  if ([row.source,row.target,row.wip].includes(location) || !data.locations.some(l=>l.code===location)) invalidRejection();
  const tracking=reserveTracking(row,row,v.rejectedTracking,qty,data);
  Object.assign(operation,{rejectedQty:decimal(qty),rejectedLocation:location,rejectedRef:operation.ref+'-R',
    rejectionReason:txt(v.rejectionReason,'الملاحظة',500,true),...(tracking && {rejectedTracking:tracking})});
  return {date:operation.date,note:operation.rejectionReason || operation.note || row.code,ref:operation.rejectedRef,
    type:'stock_receipt',item:row.item,qty:decimal(qty),location,amount:'0',tracking,postedStockNote:marker(row,'rejected')};
}

// A valid receipt must allow its entire rejected share to be returned.
// In particular a fraction of a serialized component cannot be recovered.
export function recoveredComponent(data,line,receipt,returned,qty,validate,invalid=invalidRejection) {
  const raw=quantity(line.qty),item=data.items.find(i=>i.code===line.item);
  const whole=item?.wholeUnit || item?.hasSerialNo || line.tracking?.some(l=>l.serials?.length) ||
    unitIndex(data.units)(item?.unit)?.wholeUnit;
  // Round the cumulative share in indivisible units, then take exactly the
  // new interval. Three serial numbers over two returns yield two, then one.
  const step=whole?1000:1;
  if (raw%step) invalid();
  const portion=n=>step*divRound(BigInt(raw/step)*BigInt(n),BigInt(quantity(receipt.qty)));
  const end=portion(returned+qty),amount=end-portion(returned);
  if (!amount) invalid();
  validate(line.item,amount);
  const tracking=line.tracking && trackingSlice(line.tracking,raw-end,amount);
  if (tracking && !tracking.length) invalid();
  return {item:line.item,qty:decimal(amount),...(tracking && {tracking})};
}

export function returnProducts(data,row,v,operation,validate) {
  const legacy=v.action==='return-rejected';
  function invalid() {
    if (legacy) invalidRejection();
    fail('راجع كميات المرتجع والمخرجات الثانوية ومرجع الاستلام وبيانات التتبّع.');
  }
  const receipt=row.operations.find(op=>op.action==='receive' && op.ref===v.ref && !op.cancelled);
  if (row.kind!=='stock-subcontract-order' || !receipt || v.extra!==undefined || v.supplierBill || v.lines ||
      v.lossQty || v.rejectedLocation || v.inventoryDimensions || v.toInventoryDimensions ||
      ['serviceCredit','supplierCredit','refundAmount','cashAccount','creditRef','invoice'].some(key=>v[key]!==undefined) ||
      legacy && (v.rejectedQty || v.rejectedTracking || v.secondary)) invalid();
  const accepted=legacy?0:quantity(v.qty ?? '0');
  const rejected=legacy?quantity(v.qty):quantity(v.rejectedQty ?? '0');
  const plan=productReturnPlan(row,receipt,accepted);
  const good=remainingAccepted(row,receipt),bad=remainingRejected(row,receipt);
  if (!plan || !bad || rejected>bad.available || !accepted && !rejected ||
      !legacy && (!accepted && v.tracking?.length || !rejected && v.rejectedTracking?.length)) invalid();
  const note=txt(v.reason,'السبب',500);
  const fields={date:operation.date,note};
  const events=[];
  const ref=operation.ref;
  Object.assign(operation,{receipt:receipt.ref,note});
  const released=releasedRework(row,receipt,accepted,rejected);
  if (released) operation.releasedReworkQty=decimal(released);
  if (!legacy) Object.assign(operation,{goodQty:decimal(accepted),rejectedQty:decimal(rejected),serviceCredit:plan.serviceCredit});

  // Explicit choices may only consume unreturned identities on this exact
  // row. When omitted use a deterministic slice from that same allocation.
  function send(product,amount,location,selection,reference,ref,isRejected=false) {
    const item=product===receipt?row.item:product.item;
    validate(item,amount);
    const remaining=tracking=>isRejected?remainingRejected(row,receipt,tracking):
      remainingAccepted(row,receipt,tracking,product);
    const left=remaining();
    if (!left || amount>left.available) invalid();
    const tracking=reserveTracking(row,{item},selection ?? trackingSlice(left.tracking,0,amount),amount,data);
    if (!!left.tracking.length!==!!tracking || !remaining(tracking)) invalid();
    const postedStockNote=marker(row,isRejected?'rejected-return':'contract-return',reference);
    if (product===receipt && !isRejected) postedStockNote.serviceCredit=plan.serviceCredit;
    events.push({...fields,ref,type:'stock_issue',item,qty:decimal(amount),location,tracking,postedStockNote});
    return tracking;
  }
  if (accepted) {
    const tracking=send(receipt,accepted,row.target,v.tracking,receipt.ref,ref);
    if (tracking) operation.tracking=tracking;
  }
  if (rejected) {
    operation.rejectedLocation=receipt.rejectedLocation;
    const tracking=send(receipt,rejected,receipt.rejectedLocation,legacy?v.tracking:v.rejectedTracking,
      receipt.rejectedRef,accepted?ref+'-R':ref,true);
    if (tracking) operation[legacy?'tracking':'rejectedTracking']=tracking;
  }
  const inputs=v.secondary ?? [];
  if (!Array.isArray(inputs) || inputs.length>plan.secondary.length) invalid();
  const supplied=new Map();
  for (const input of inputs) {
    const item=code(input?.item);
    if (supplied.has(item) || !plan.secondary.some(line=>line.item===item)) invalid();
    supplied.set(item,input);
  }
  if (plan.secondary.length) operation.secondary=plan.secondary.map(({item,qty,location},index)=>{
    const product=receipt.secondary.find(l=>l.item===item);
    const input=supplied.get(item);
    if (input?.qty!==undefined && quantity(input.qty)!==quantity(qty) ||
        input?.location!==undefined && input.location!==location) invalid();
    const source=product.ref,outputRef=ref+'-S'+String(index+1).padStart(2,'0');
    const tracking=send(product,quantity(qty),location,input?.tracking,source,outputRef);
    return {item,qty,goodQty:qty,lossQty:'0',location,ref:outputRef,source,type:product.type,
      ...(product.rate!==undefined && {rate:product.rate}),...(tracking && {tracking})};
  });

  const prior=good.returned+bad.returned;
  const rest=good.available+bad.available-accepted-rejected;
  const amount=accepted+rejected;
  operation.lines=receipt.lines.map((line,index)=>{
    const component=recoveredComponent(data,line,receipt,prior,amount,validate,invalid);
    if (rest) recoveredComponent(data,line,receipt,prior+amount,rest,validate,invalid);
    const suffix='-'+String(index+1).padStart(3,'0');
    events.push({...fields,...component,ref:ref+suffix,location:row.wip,type:'stock_receipt',amount:'0',
      postedStockNote:marker(row,accepted?'contract-restock':'contract-recovery',receipt.ref+suffix)});
    return component;
  });
  if (plan.serviceCredit!=='0') {
    if (!receipt.expenseRef) invalid();
    operation.creditRef=ref+'-CR';
    operation.invoice=receipt.expenseRef;
    // Freeze the paid portion as of this return. A later payment must not
    // finance an earlier refund or change the allocation seen by reviewers.
    const eventsToDate=data.events.filter(e=>e.date<=operation.date);
    const ledger=compute({...data,events:eventsToDate},operation.date.slice(0,7));
    const bill=ledger.invoices.find(i=>i.ref===receipt.expenseRef);
    if (!bill || bill.side!=='ap') invalid();
    const paid=Math.max(0,moneyFor(data)(plan.serviceCredit)-bill.balance);
    if (paid>bill.paid) fail('قيمة الإشعار تتجاوز المتبقي من البند أو رصيد الفاتورة.');
    operation.supplierCredit=String(paid/moneyScale(data));
    events.push({...fields,ref:operation.creditRef,type:'credit_note',invoice:receipt.expenseRef,amount:plan.serviceCredit,
      postedStockNote:{...marker(row,'contract-credit',receipt.ref),supplierCredit:operation.supplierCredit}});
  }
  operation.refs=events.map(e=>e.ref);
  return {operation,events};
}
