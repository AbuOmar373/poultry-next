import {code,date,fail,quantity,scale,txt} from './engine.mjs';
import {checkItemMovement} from './items.mjs';
import {prepareStockPrices} from './stock-pricing.mjs';
import {inventoryTags} from './stock-inventory-dimensions.mjs';
import {protectSupply} from './stock-subassemblies.mjs';
import {directBilling,directReturnSource,matchOrderInvoices} from './stock-order-invoices.mjs';
import {validateInvoiceDate} from './sales-bulk.mjs';
import {stockCustomFields,stockStandardValues} from './stock-custom-fields.mjs';
import {stockTradeFinance,tradeAmounts,orderSchedule} from './stock-trade-finance.mjs';
import {tradeOrders,openOrder,salesOrder,purchaseOrder,orderForNote} from '../public/stock-trade-orders.js';

const invalid=()=>fail('راجع حالة أمر البيع أو الشراء وتاريخه وبنوده والكميات المتبقية.');
const mismatch=()=>fail('راجع الطرف والبند والسعر والمستودع والكمية في الأمر المرتبط.');
const decimal=n=>String(n/1000);
const rate=v=>scale(v,4,'سعر الوحدة',false);
const sameTags=(a={},b={})=>Object.keys(a).length===Object.keys(b).length && Object.keys(a).every(k=>a[k]===b[k]);
const linked=(records,order)=>records.filter(r=>r.order===order.code && orderForNote(r.kind)===order.kind && !r.cancelled);
const productions=(records,order)=>order.kind!==salesOrder?[]:
  records.filter(r=>r.kind==='stock-work-order' && r.salesOrder===order.code && !r.cancelled);
const view=(data,kind,id)=>tradeOrders(data.professional).get(kind+':'+id);

// The invoice can combine notes and reorder their lines. Its immutable
// sources are the only correct join for a physical post-billing return.
// These projections are never saved as independent stock documents.
export function tradeCredits(records,events) {
  if (!records.some(r=>r.order && orderForNote(r.kind))) return [];
  const invoices=new Map(events.filter(e=>e.postedStockBilling && !e.voided).map(e=>[e.ref,e.postedStockBilling]));
  const rows=[];
  for (const event of events) if (!event.voided && event.type==='return_item') {
    const billing=invoices.get(event.invoice);
    const source=billing?.direct?event.postedOrderSource:billing?.sources[(event.lineNo ?? 1)-1];
    if (source) rows.push({kind:'stock-trade-credit',ref:event.ref,date:event.date,source,qty:event.stockQty ?? event.qty});
  }
  return rows;
}

export function protectTradeReturn(data,event,raw) {
  if (event.type!=='return_item') return;
  const posted=data.events.find(e=>e.ref===event.invoice)?.postedStockBilling;
  if (!posted) return;
  if (posted.direct) event.postedOrderSource=directReturnSource(data,posted,event,raw);
  const source=event.postedOrderSource ?? posted.sources[(event.lineNo ?? 1)-1];
  const note=data.professional.find(r=>r.order && (posted.direct?orderForNote(r.kind)===posted.kind:r.kind===posted.kind) &&
    r.lines.some(l=>l.ref===source));
  if (!note) return;
  const order=view(data,orderForNote(note.kind),note.order);
  if (order.status==='closed') invalid();
  if (order.kind===purchaseOrder) protectSupply(data.professional,order,'unlink',source);
}

function create(v,data,day,purchase,role,partySource) {
  if (!Array.isArray(v.lines) || v.lines.length<1 || v.lines.length>50 ||
      v.reserve!==undefined && typeof v.reserve!=='boolean' || purchase && v.reserve) invalid();
  const type=purchase?'purchase':'sale',defaultDue=v.dueDate?date(v.dueDate):null;
  if (defaultDue && defaultDue<day) invalid();
  const party=v.partyRef?partySource(data,type,v,v.partyRef).party:txt(v.party,purchase?'المورد':'العميل');
  const note=txt(v.note,'الملاحظة',500,true);
  const finance=stockTradeFinance(data,v,type,day);
  const priceList=txt(v.priceList,'قائمة الأسعار',120,true);
  let dueDate=day;
  const lines=v.lines.map(line=>{
    const item=code(line?.item,'الصنف'),location=code(line.location,'المستودع');
    const inherited=line.dueDate==null || line.dueDate==='';
    const due=inherited?defaultDue:date(line.dueDate);
    if (!due || due<day) invalid();
    if (due>dueDate) dueDate=due;
    if (!data.locations.some(l=>l.code===location) || data.professional.some(w=>
      w.kind==='stock-warehouse' && w.code===location && (w.isGroup || w.isRejected || w.disabled))) invalid();
    const units=quantity(line.qty,'الكمية',false),qty=decimal(units);
    const event={date:day,type,party,item,location,qty,product:'item',price:line.price,
      invoiceRateRef:finance.invoiceRateRef,priceRevision:line.priceRevision,priceList:line.priceList || v.priceList};
    checkItemMovement(event,data,{});
    const master=data.items.find(m=>m.code===item);
    if (master.hasSerialNo && units%1000) invalid();
    const priced=prepareStockPrices(event,data,null,role);
    const price=rate(priced.event.price);
    const priceRevision=priced.snapshots?.[0]?.revision ?? (line.priceRevision==='manual'?'manual':null);
    return {item,location,qty,price:String(price/10000),unit:master.unit,dueDate:due,
      ...(priceRevision && {priceRevision}),...(priced.snapshots?.[0] && {postedPrice:priced.snapshots[0]}),
      ...(inherited && v.action==='draft' && {inheritedDue:true}),
      ...inventoryTags(line,data,false,v.action==='submit')};
  });
  return {date:day,dueDate,party,...(v.partyRef && {partyRef:v.partyRef}),note,
    ...finance,...(priceList && {priceList}),...tradeAmounts(data,finance,lines),status:v.action==='draft'?'draft':'submitted',lines,reserve:!!v.reserve};
}

export async function saveTradeOrder(body,data,context) {
  const {role,actor,partySource,write}=context;
  if (!['owner','accountant'].includes(role)) fail('ليست لديك صلاحية لهذه العملية');
  const {kind,values:v,version}=body,id=code(body.code);
  const previous=data.professional.find(r=>r.kind===kind && r.code===id);
  if ((previous?.version ?? 0)!==version) return null;
  const purchase=kind===purchaseOrder,day=date(v.date);
  validateInvoiceDate(data,day);
  const {action}=v;
  let fields;
  if (action==='draft' || action==='submit') {
    if (previous && previous.status!=='draft') invalid();
    const options={previous,draft:action==='draft'};
    const input=stockStandardValues(data,kind,v,options);
    fields={...create(input,data,day,purchase,role,partySource),
      ...stockCustomFields(data,kind,input,options)};
    Object.assign(fields,orderSchedule(data,fields));
  } else {
    if (!previous || previous.cancelled || previous.status==='closed' || day<previous.history.at(-1).date) invalid();
    const order=view(data,kind,id);
    const notes=linked(data.professional,order),work=productions(data.professional,order);
    if (notes.some(n=>n.date>day || [...n.invoices,...n.returns].some(x=>!x.cancelled && x.date>day))) invalid();
    if (['stop','cancel','close'].includes(action)) {
      if (work.some(w=>action==='cancel' || !['closed','completed'].includes(w.status)))
        fail('أكمل أو ألغِ أوامر التصنيع المرتبطة بأمر البيع أولًا.');
      if (purchase) protectSupply(data.professional,order,action);
    }
    const reason=txt(v.reason,'السبب',500,!['stop','close','cancel','cancel-bill'].includes(action));
    fields={...previous,reason};
    if (action==='bill' || action==='cancel-bill') {
      if (tradeOrders(data.professional,day).get(kind+':'+id)?.futureActivity) invalid();
      fields.directInvoices=await directBilling(data,order,previous,v,context);
    } else if (action==='cancel') {
      if (order.directInvoices.some(d=>!d.cancelled)) fail('ألغِ الفواتير والمرتجعات المرتبطة أولًا.');
      if (notes.length) fail('ألغِ إشعارات الأمر ومسوداتها أولًا.');
      Object.assign(fields,{status:'cancelled',cancelled:true,reserve:false});
    } else if (action==='stop' && openOrder(order)) {
      Object.assign(fields,{status:'stopped',reserve:false});
    } else if (action==='resume' && order.status==='stopped') fields.status='submitted';
    else if (action==='close' && (openOrder(order) || order.status==='stopped')) {
      if (notes.some(r=>r.status==='draft') || !order.lines.some(l=>quantity(l.fulfilled)) ||
          order.lines.some(l=>quantity(l.awaitingQty))) invalid();
      Object.assign(fields,{status:'closed',reserve:false});
    } else if (!purchase && openOrder(order) && ['reserve','release'].includes(action)) {
      if (fields.reserve===(action==='reserve')) invalid();
      fields.reserve=action==='reserve';
    } else invalid();
  }
  const {reserve,status,reason}=fields;
  const history=[...(previous?.history ?? []),{action,date:day,actor,status,reserve,...(reason && {reason}),
    ...(['bill','cancel-bill'].includes(action) && {ref:v.ref.trim()})}];
  const record={...fields,kind,code:id,version:version+1,history,modifiedBy:actor};
  await write(record,action);
  return view({professional:[...data.professional.filter(r=>r!==previous),record]},kind,id);
}

// Resolve the full contract again while holding the tenant write lock.
// Drafts quote the order but consume no quantities until submission.
export function orderNote(body,data,previous,party) {
  const v=body.values,kind=orderForNote(body.kind);
  if (!v.order) {
    if (previous?.order || v.orderVersion!==undefined || Array.isArray(v.lines) && v.lines.some(l=>l?.orderLine!==undefined)) mismatch();
    return {values:{...v,party}};
  }
  const order=view(data,kind,code(v.order));
  if (!order || !openOrder(order) || previous && previous.order!==order.code || party!==order.party ||
      v.date<order.history.at(-1).date || v.partyRef && v.partyRef!==order.partyRef ||
      !Array.isArray(v.lines)) mismatch();
  if (v.orderVersion!==order.version) return null;
  const seen=new Set();
  const atDate=tradeOrders(data.professional,v.date).get(kind+':'+order.code);
  const lines=v.lines.map(raw=>{
    const i=raw?.orderLine;
    if (!Number.isSafeInteger(i) || !order.lines[i] || seen.has(i)) mismatch();
    seen.add(i);
    const line=order.lines[i];
    if (raw.item!==line.item || raw.location!==line.location ||
        data.items.find(m=>m.code===line.item)?.unit!==line.unit ||
        raw.price!==undefined && raw.price!=='' && quantity(raw.qty) && rate(raw.price)!==rate(line.price) ||
        raw.inventoryDimensions && !sameTags(raw.inventoryDimensions,line.inventoryDimensions) ||
        quantity(raw.qty)+quantity(raw.rejectedQty ?? 0)>Math.min(quantity(line.remaining),quantity(atDate.lines[i].remaining))) mismatch();
    return {...raw,price:line.price,inventoryDimensions:line.inventoryDimensions};
  });
  const orders=linked(data.professional,order);
  const orderSequence=1+orders.reduce((n,r)=>Math.max(n,r.orderSequence ?? 0),0);
  const allocations=lines.map(l=>v.action==='draft'?[]:matchOrderInvoices(order,l.orderLine,quantity(l.qty)));
  return {values:{...v,party,lines,partyRef:order.partyRef},allocations,order,
    source:{order:order.code,orderVersion:order.version,orderSequence}};
}

export function guardOrderNote(data,before,after,action) {
  if (!after.order || !before || before.status==='draft') return;
  const kind=orderForNote(after.kind);
  const prior=view(data,kind,after.order);
  const records=data.professional.map(r=>r===before?after:r);
  const updated=tradeOrders(records).get(kind+':'+after.order);
  if (!prior || !updated || updated.cancelled) mismatch();
  if (action==='cancel-return' || action==='return' || action==='cancel') {
    if (prior.status==='closed') invalid();
    for (const [i,line] of updated.lines.entries()) {
      if (Number(line.directAvailable)<0 || quantity(line.billed)>quantity(line.fulfilled)+quantity(line.awaitingQty)) mismatch();
      if (kind===purchaseOrder && line.fulfilled!==prior.lines[i].fulfilled)
        protectSupply(data.professional,prior,'unlink',before.lines.find(l=>l.orderLine===i)?.ref);
    }
  }
}

export function linkSalesOrder(fields,values,data) {
  if (!values.salesOrder) {
    if (values.salesOrderLine!==undefined || values.salesOrderVersion!==undefined) mismatch();
    return;
  }
  const order=view(data,salesOrder,code(values.salesOrder)),i=values.salesOrderLine;
  const line=order?.lines[i];
  if (!openOrder(order) || !Number.isSafeInteger(i) || !line || values.salesOrderVersion!==order.version ||
      fields.date<order.history.at(-1).date || fields.item!==line.item || fields.target!==line.location ||
      fields.unit!==line.unit || quantity(fields.qty)+quantity(line.plannedQty)>quantity(line.remaining) ||
      line.inventoryDimensions && !sameTags({...fields.inventoryDimensions,...fields.toInventoryDimensions},line.inventoryDimensions)) mismatch();
  Object.assign(fields,{salesOrder:order.code,salesOrderLine:i,salesOrderVersion:order.version});
}
