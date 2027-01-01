import {date,fail,quantity,scale,txt} from './engine.mjs';
import {stockCustomFields,stockStandardValues} from './stock-custom-fields.mjs';
import {stockTradeFinance,snapshotTradeBill} from './stock-trade-finance.mjs';
import {openOrder,purchaseOrder,orderForNote} from '../public/stock-trade-orders.js';

const decimal=n=>String(n/1000);
const invalid=()=>fail('راجع الطرف والبند والسعر والمستودع والكمية في الأمر المرتبط.');
const inUse=()=>fail('اعكس الإشعارات المطابقة للفاتورة المباشرة أولًا.');
const notReceived=()=>fail('اختر كمية من إشعار واحد طابق هذه الفاتورة قبل تسجيل المرتجع.');

// Create an ordinary receivable/payable. Only this internal command can set
// the marker that suppresses a movement and links the invoice to an order.
export async function directBilling(data,order,previous,v,{actor,post,cancel}) {
  const ref=txt(v.ref,'المرجع',50);
  const purchase=order.kind===purchaseOrder;
  const existing=previous.directInvoices ?? [];
  if (v.action==='cancel-bill') {
    const doc=order.directInvoices.find(b=>b.ref===ref && !b.cancelled);
    const event=data.events.find(e=>e.ref===ref && !e.voided);
    const marker=event?.postedStockBilling;
    if (!doc || !marker?.direct || marker.kind!==order.kind || marker.code!==order.code) invalid();
    if (doc.lines.some(l=>quantity(l.matchedQty))) inUse();
    const reason=txt(v.reason,'سبب الإلغاء',500);
    await cancel([event],reason,order.code);
    return existing.map(b=>b.ref===ref?{...b,cancelled:true,reason,cancelledBy:actor}:b);
  }
  if (!openOrder(order) || !Array.isArray(v.lines) ||
      !v.lines.length || v.lines.length>50 || v.additional!==undefined ||
      v.party!==undefined && v.party!==order.party || !purchase && v.supplierBill) invalid();
  const day=date(v.date),entries=[],seen=new Set();
  const lines=v.lines.map(raw=>{
    const index=raw?.index;
    if (!Number.isSafeInteger(index) || !order.lines[index] || seen.has(index)) invalid();
    seen.add(index);
    const line=order.lines[index],n=quantity(raw.qty,'الكمية',false),qty=decimal(n);
    const master=data.items.find(i=>i.code===line.item);
    if (n>quantity(line.directAvailable) || !master || master.unit!==line.unit ||
        master.hasSerialNo && n%1000 || raw.item!==undefined && raw.item!==line.item ||
        raw.location!==undefined && raw.location!==line.location ||
        raw.price!==undefined && scale(raw.price,4,'سعر الوحدة',false)!==scale(line.price,4,'سعر الوحدة',false)) invalid();
    const tax=raw.taxRate!=null && raw.taxRate!==''?{taxRate:String(scale(raw.taxRate,2,'نسبة الضريبة')/100)}:{};
    entries.push({item:line.item,location:line.location,qty,price:line.price,...tax,...(!purchase && {product:'item'})});
    return {index,qty,price:line.price,...tax};
  });
  const type=purchase?'purchase':'sale';
  v=stockStandardValues(data,type,v,{sources:[order]});
  const details={ref,date:day,note:txt(v.note,'الملاحظة',500,true),
    ...stockTradeFinance(data,v,type,day,[order],true),...stockCustomFields(data,type,v,{sources:[order]})};
  if (purchase && v.supplierBill) details.supplierBill=txt(v.supplierBill,'رقم فاتورة المورد',80);
  const partyRef=order.partyRef && data.events.some(e=>!e.voided && e.ref===order.partyRef && e.party===order.party)?order.partyRef:undefined;
  const ledger=await post([{...details,type,party:order.party,...(partyRef && {partyRef}),lines:entries,
    postedStockBilling:{direct:true,kind:order.kind,code:order.code,orderLines:lines.map(l=>l.index)}}]);
  // Include automatic taxes and payment terms in the approval fingerprint.
  // A change to a default template while the reviewer is deciding must
  // invalidate the preview even if the original order prices are identical.
  const document={...details,actor,lines};
  snapshotTradeBill(data,ledger,[document]);
  return [...existing,document];
}

// Quantities on submitted notes consume invoice capacity in posting order.
// Persist each split, so a cancellation never changes another note's links.
export function matchOrderInvoices(order,index,amount) {
  const parts=[];
  for (const doc of order.directInvoices) {
    if (!amount) break;
    if (doc.cancelled) continue;
    const i=doc.lines.findIndex(l=>l.index===index);
    if (i<0) continue;
    const line=doc.lines[i];
    const take=Math.min(amount,quantity(line.qty)-quantity(line.matchedQty));
    if (take>0) {
      parts.push({ref:doc.ref,lineNo:i+1,qty:decimal(take)});
      amount-=take;
    }
  }
  return parts;
}

// A physical credit must consume a real receipt/delivery. Keep its exact
// reference even after a second receipt or a later reversal/reallocation.
export function directReturnSource(data,marker,event,raw) {
  const units=quantity(event.stockQty),lineNo=event.lineNo ?? 1;
  const used=new Map();
  for (const e of data.events) if (!e.voided && e.postedOrderSource && e.invoice===event.invoice && (e.lineNo ?? 1)===lineNo)
    used.set(e.postedOrderSource,(used.get(e.postedOrderSource) ?? 0)+quantity(e.stockQty ?? e.qty));
  const candidates=[];
  for (const note of data.professional) {
    if (note.cancelled || note.status==='draft' || note.date>event.date ||
        marker.kind!==orderForNote(note.kind) || marker.code!==note.order) continue;
    for (const line of note.lines) {
      const match=line.prebilled?.find(p=>p.ref===event.invoice && p.lineNo===lineNo);
      if (!match || units>quantity(match.qty)-(used.get(line.ref) ?? 0)) continue;
      if (raw.orderSource && line.ref!==raw.orderSource) continue;
      candidates.push(line.ref);
    }
  }
  if (!candidates.length) notReceived();
  const tracking=raw.tracking ?? [];
  const serials=tracking.flatMap(r=>Array.isArray(r.serials)?r.serials:(r.serials ?? '').split(/[,،\s]+/)).filter(Boolean);
  const batches=tracking.map(r=>r.batch).filter(Boolean);
  const source=candidates.find(ref=>{
    if (!serials.length && !batches.length) return true;
    const lots=data.professional.filter(b=>b.kind==='stock-bundle' && !b.cancelled && b.ref===ref);
    return batches.every(batch=>lots.some(b=>b.batch===batch)) && serials.every(s=>lots.some(b=>b.serials?.includes(s)));
  });
  if (!source) notReceived();
  return source;
}
