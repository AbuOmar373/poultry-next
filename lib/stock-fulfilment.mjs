import {code,date,fail,quantity,scale,txt} from './engine.mjs';
import {checkItemMovement} from './items.mjs';
import {trackingRows} from './stock-tracking.mjs';
import {inventoryTags} from './stock-inventory-dimensions.mjs';
import {checkInspections} from './stock-tools.mjs';
import {consumeTracking} from './stock-reserved-tracking.mjs';
import {validateInvoiceDate} from './sales-bulk.mjs';
import {stockCustomFields,stockStandardValues} from './stock-custom-fields.mjs';
import {stockTradeFinance,tradeAmounts,snapshotTradeBill} from './stock-trade-finance.mjs';
import {prepareStockPrices} from './stock-pricing.mjs';
import {orderNote,guardOrderNote} from './stock-trade-orders.mjs';
import {awaitingInspection,receiptChecks} from '../public/stock-trade-orders.js';

const invalid=()=>fail('راجع حركة الاستلام أو التسليم وبنودها والكمية المتبقية.');
const invalidGroup=()=>fail('اختر إشعارات معتمدة للطرف نفسه وحدّد بنودًا متاحة من كل إشعار.');
const decimal=units=>String(units/1000);
const active=rows=>rows.filter(r=>!r.cancelled);
const positive=v=>quantity(v,'الكمية',false);
const unitRate=v=>String(scale(v,4,'سعر الوحدة',false)/10000);
const reference=(prefix,id,index)=>prefix+'-'+id+'-'+String(index+1).padStart(3,'0');
const noteText=value=>txt(value,'الملاحظة',500,true);
const reason=v=>txt(v.reason,'سبب الإلغاء',500);
const location=(data,value)=>{
  const id=code(value,'المستودع');
  if (!data.locations.some(r=>r.code===id)) invalid();
  return id;
};

export function fulfilmentRefs(row) {
  return [...row.lines.flatMap(l=>[l.ref,l.rejectedRef]).filter(Boolean),
    ...active(row.invoices).map(b=>b.ref),...active(row.returns).flatMap(r=>r.lines.map(l=>l.ref))];
}

// Rebuild counters from the affected lines only. Reading a past month must
// not leak a later invoice or classify a still-open delivery as fully billed.
export function fulfilmentAt(row,end='9999-12-31',credits) {
  const invoices=row.invoices.filter(b=>b.date<=end), returns=row.returns.filter(b=>b.date<=end);
  const lines=row.lines.map(l=>({...l,...(credits?.has(l.ref) && {creditedQty:decimal(creditQty(credits,l.ref))}),
    billed:decimal((l.prebilled ?? []).reduce((n,p)=>n+quantity(p.qty),0)),
    returned:'0',rejectedReturned:'0'}));
  for (const doc of active(invoices)) for (const l of doc.lines) {
    const target=lines[l.index];
    target.billed=decimal(quantity(target.billed)+quantity(l.qty));
  }
  for (const doc of active(returns)) for (const l of doc.lines) {
    const target=lines[l.index],key=l.rejected?'rejectedReturned':'returned';
    target[key]=decimal(quantity(target[key])+quantity(l.qty));
  }
  const complete=lines.every(l=>quantity(l.billed)+quantity(l.returned)===quantity(l.qty));
  const rejectedOnly=lines.every(l=>l.qty==='0') && lines.some(l=>quantity(l.rejectedQty)>quantity(l.rejectedReturned));
  const billed=lines.some(l=>quantity(l.billed)>0);
  const status=row.cancelled?'cancelled':row.status==='draft'?'draft':
    rejectedOnly?'rejected':complete?(billed?'billed':'returned'):billed?'partial':'unbilled';
  const futureActivity=invoices.length!==row.invoices.length || returns.length!==row.returns.length;
  return {...row,lines,invoices,returns,status,...(futureActivity && {futureActivity,version:0})};
}

function create(body,day,data,purchase,id,role,previous,sources) {
  const draft=body.values.action==='draft';
  const v=stockStandardValues(data,body.kind,body.values,{previous,sources,draft});
  if (!Array.isArray(v.lines) || !v.lines.length || v.lines.length>50) invalid();
  const party=txt(v.party,purchase?'المورد':'العميل'), note=noteText(v.note);
  const type=purchase?'purchase':'sale';
  const finance=stockTradeFinance(data,v,type,day,sources);
  const priceList=txt(v.priceList,'قائمة الأسعار',120,true);
  if (sources.length && priceList) invalid();
  const custom=stockCustomFields(data,body.kind,v,{previous,sources,draft});
  const events=[];
  const lines=v.lines.map((raw,index)=>{
    const item=code(raw?.item,'الصنف'),site=location(data,raw.location);
    const rejected=quantity(raw.rejectedQty || '0');
    const qty=decimal(purchase && rejected ? quantity(raw.qty) : positive(raw.qty));
    const accepted=qty!=='0';
    const input={date:day,type,party,product:'item',item,location:site,qty,price:raw.price,
      invoiceRateRef:finance.invoiceRateRef,priceList:raw.priceList || v.priceList,priceRevision:raw.priceRevision};
    if (accepted) checkItemMovement(input,data,{});
    const priced=accepted?prepareStockPrices(input,data,null,role):undefined;
    const price=accepted?unitRate(priced.event.price):'0';
    const priceRevision=priced?.snapshots?.[0]?.revision ?? (raw.priceRevision==='manual'?'manual':null);
    const tracking=trackingRows(raw.tracking);
    if (!accepted && tracking.length) invalid();
    const master=data.items.find(m=>m.code===item);
    const inspectionRequired=accepted && !!master?.[purchase?'inspectionBeforePurchase':'inspectionBeforeDelivery'];
    const tags=inventoryTags(raw,data,false,false);
    const line={item,location:site,qty,price,tracking,inspectionRequired,...tags,...(priceRevision && {priceRevision}),
      ...(priced?.snapshots?.[0] && {postedPrice:priced.snapshots[0]})};
    const push=(phase,ref,location,qty,tracking)=>{
      if (draft) return;
      events.push({type:purchase?'stock_receipt':'stock_issue',ref,date:day,item,location,qty,...tags,
        note,tracking,postedStockNote:{code:id,kind:body.kind,phase,index}});
    };
    if (accepted) {
      const ref=reference(purchase?'PR':'DN',id,index);
      if (!draft) line.ref=ref;
      push(purchase?'receipt':'delivery',ref,site,qty,tracking);
    }
    if (rejected) {
      if (!purchase) invalid();
      const bin=location(data,raw.rejectedLocation);
      if (bin===site) fail('اختر مستودعًا مستقلًا للمرفوضات.');
      const rejectedQty=decimal(rejected),rejectedTracking=trackingRows(raw.rejectedTracking);
      const rejectedRef=reference('RJ',id,index);
      checkItemMovement({...input,location:bin,qty:rejectedQty},data,{});
      Object.assign(line,{rejectedQty,rejectedLocation:bin,rejectedTracking,...(!draft && {rejectedRef})});
      push('rejected',rejectedRef,bin,rejectedQty,rejectedTracking);
    } else if (raw.rejectedTracking?.length) invalid();
    return line;
  });
  const totals=tradeAmounts(data,finance,lines);
  for (const e of events) {
    e.postedStockNote.amount=e.postedStockNote.phase==='rejected'?'0':lines[e.postedStockNote.index].baseAmount;
    if (purchase) e.amount=e.postedStockNote.amount;
  }
  return {record:{date:day,party,note,lines,...finance,...custom,...totals,...(priceList && {priceList}),status:draft?'draft':'unbilled',invoices:[],returns:[]},events};
}

export function creditsByMovement(records,end) {
  const credits=new Map();
  for (const row of records) if (row.kind==='stock-trade-credit' && row.date<=end) {
    if (!credits.has(row.source)) credits.set(row.source,[]);
    credits.get(row.source).push(row);
  }
  return credits;
}
const creditQty=(credits,ref)=>(credits.get(ref) ?? []).reduce((n,r)=>n+quantity(r.qty),0);

// Hold the physical receipt (including its exact lots and serials) until
// quality has accepted the goods that remain after supplier returns.
export function inspectionHolds(records,end='9999-12-31') {
  const checks=receiptChecks(records,end),bundles=new Map(),holds=[];
  const credits=creditsByMovement(records,end);
  for (const row of records) {
    if (row.cancelled || row.date>end) continue;
    if (row.kind==='stock-bundle') {
      if (!bundles.has(row.ref)) bundles.set(row.ref,[]);
      bundles.get(row.ref).push(row);
    }
  }
  for (const row of records) {
    if (row.kind!=='stock-purchase-receipt' || row.cancelled || row.status==='draft' || row.date>end) continue;
    const lines=[];
    for (const [index,line] of row.lines.entries()) {
      if (!line.inspectionRequired || !line.ref) continue;
      const returns=row.returns.filter(r=>!r.cancelled && r.date<=end)
        .flatMap(r=>r.lines.filter(l=>l.index===index && !l.rejected));
      returns.push(...(credits.get(line.ref) ?? []));
      const returned=returns.reduce((n,l)=>n+quantity(l.qty),0);
      const qty=quantity(line.qty)-returned;
      const check=checks.get(line.ref);
      if (!awaitingInspection(check,qty,returned)) continue;
      const tracking=(bundles.get(line.ref) ?? []).map(b=>({batch:b.batch,serials:b.serials,qty:decimal(b.qty)}));
      let held={item:line.item,location:line.location,qty,reservedQty:decimal(qty),tracking,
        ...(line.inventoryDimensions && {inventoryDimensions:line.inventoryDimensions})};
      for (const r of returns) held=consumeTracking(held,r.ref,quantity(r.qty),bundles.get(r.ref) ?? [],row);
      lines.push(held);
    }
    if (lines.length) holds.push({kind:'stock-inspection-hold',code:row.code,date:row.date,lines});
  }
  return holds;
}

function groupSources(data,primary,additional) {
  const sources=[primary];
  if (additional===undefined) return sources;
  if (!Array.isArray(additional) || !additional.length || additional.length>49) invalidGroup();
  const all=new Map(data.professional.filter(r=>r.kind===primary.kind).map(r=>[r.code,r]));
  const seen=new Set([primary.code]);
  for (const item of additional) {
    const id=code(item?.code);
    const row=all.get(id);
    if (!row || seen.has(id) || row.cancelled || row.status==='draft' || row.party!==primary.party ||
        item.kind!==undefined && item.kind!==primary.kind || !Number.isSafeInteger(item.version)) invalidGroup();
    if (item.version!==row.version) return null;
    sources.push(row);
    seen.add(id);
  }
  return sources;
}

function remaining(line,rejected,units,index) {
  const available=rejected?quantity(line.rejectedQty)-quantity(line.rejectedReturned):
    quantity(line.qty)-quantity(line.billed)-quantity(line.returned);
  if (units>available) fail('تتجاوز الكمية المتبقي غير المفوتر أو القابل للإرجاع في البند {row}.',{row:index+1});
}

// Keep every invoice line aligned with its original physical movement.
// The same SKU may have different valuation, tax or tracking on each note.
async function issueBill(data,notes,v,ref,day,actor,post) {
  const credits=creditsByMovement(data.professional,day);
  const [first]=notes,purchase=first.kind==='stock-purchase-receipt';
  const sources=[],sourceCodes=[],entries=[];
  const grouped=notes.length>1;
  const type=purchase?'purchase':'sale';
  v=stockStandardValues(data,type,v,{sources:notes});
  const fields={...stockTradeFinance(data,v,type,day,notes,true),...stockCustomFields(data,type,v,{sources:notes})};
  const shared={date:day,ref,actor,...fields,...(v.note && {note:noteText(v.note)}),...(grouped && {notes:notes.map(r=>r.code)})};
  if (purchase && v.supplierBill) shared.supplierBill=txt(v.supplierBill,'رقم فاتورة المورد',80);
  const updates=notes.map((note,n)=>{
    const selected=n?v.additional[n-1].lines:v.lines;
    if (day<note.date || !Array.isArray(selected) || !selected.length) invalidGroup();
    if (entries.length+selected.length>50) fail('لا يمكن أن تتجاوز الفاتورة 50 بندًا.');
    if ([...note.invoices,...note.returns].some(d=>d.ref===ref)) fail('رقم مستند مكرر: {ref}',{ref});
    const seen=new Set();
    const lines=selected.map(raw=>{
      const index=raw?.index;
      if (!Number.isSafeInteger(index) || seen.has(index) || raw.rejected || !note.lines[index]?.ref) invalid();
      seen.add(index);
      const line=note.lines[index],units=positive(raw.qty),qty=decimal(units);
      remaining(line,false,units,index);
      const price=unitRate(raw.price ?? line.price);
      if (note.order && price!==line.price) fail('راجع الطرف والبند والسعر والمستودع والكمية في الأمر المرتبط.');
      const tax=raw.taxRate!=null && raw.taxRate!=='' ? {taxRate:String(scale(raw.taxRate,2,'نسبة الضريبة')/100)} : {};
      entries.push({item:line.item,location:line.location,qty,price,...tax,...(!purchase && {product:'item'})});
      sources.push(line.ref);
      sourceCodes.push(note.code);
      return {index,qty,price,...tax,...(grouped && {lineNo:entries.length})};
    });
    const inspection=lines.map(l=>note.lines[l.index]).filter(l=>l.inspectionRequired)
      .map(l=>{
        const returned=quantity(l.returned)+creditQty(credits,l.ref);
        return {ref:l.ref,lineNo:0,qty:quantity(l.qty)-returned,returned};
      });
    checkInspections(data.professional,inspection);
    const doc={...shared,lines,...(inspection.length && {inspectedLines:inspection})};
    return {...note,invoices:[...note.invoices,doc]};
  });
  const partyRef=notes.map(n=>n.partyRef).find(r=>r && data.events.some(e=>e.ref===r && !e.voided && e.party===first.party));
  const ledger=await post([{date:day,ref,type,...fields,party:first.party,lines:entries,note:noteText(v.note),
    ...(partyRef && {partyRef}),...(shared.supplierBill && {supplierBill:shared.supplierBill}),
    postedStockBilling:{kind:first.kind,code:first.code,sources,...(grouped && {sourceCodes})}}]);
  snapshotTradeBill(data,ledger,updates.map(row=>row.invoices.at(-1)));
  return updates;
}

export async function saveFulfilment(body,data,{role,actor,post,cancel,write,partySource}) {
  if (!['owner','accountant'].includes(role)) fail('ليست لديك صلاحية لهذه العملية');
  const {kind,version,values:v}=body,id=code(body.code);
  const purchase=kind==='stock-purchase-receipt';
  if (!v || !Number.isSafeInteger(version) || version<0) invalid();
  const prev=data.professional.find(r=>r.kind===kind && r.code===id);
  if (version!==(prev?.version ?? 0)) return null;
  if (prev?.cancelled) invalid();
  if (v.additional!==undefined && !['bill','cancel-bill'].includes(v.action)) invalidGroup();
  const save=async (row,...others)=>{
    guardOrderNote(data,prev,row,v.action);
    const records=[row,...others].map((r,i)=>fulfilmentAt({...r,kind,code:i?r.code:id,
      version:(i?r.version:version)+1,modifiedBy:actor}));
    for (const [index,result] of records.entries()) await write(result,v.action,index<records.length-1);
    return records[0];
  };
  const undo=async (refs,why,codes)=>{
    const selected=new Set(refs);
    const targets=data.events.filter(e=>!e.voided && selected.has(e.ref));
    if (targets.length!==refs.length || !refs.length) invalid();
    await cancel(targets,why,id,codes);
  };
  if (v.action==='cancel') {
    if (!prev) invalid();
    if (active(prev.invoices).length || active(prev.returns).length)
      fail('ألغِ الفواتير والمرتجعات المرتبطة أولًا.');
    const why=reason(v);
    if (prev.status!=='draft') await undo(fulfilmentRefs(prev),why);
    return save({...prev,cancelled:true,reason:why});
  }
  if (['submit','draft'].includes(v.action)) {
    if (prev && prev.status!=='draft') invalid();
    const day=date(v.date);
    validateInvoiceDate(data,day);
    const party=v.partyRef?partySource(data,purchase?'purchase':'sale',v,v.partyRef).party:v.party;
    const linked=orderNote(body,data,prev,party);
    if (!linked) return null;
    const {record,events}=create({...body,values:linked.values},day,data,purchase,id,role,prev,linked.order?[linked.order]:[]);
    if (linked.values.partyRef) record.partyRef=linked.values.partyRef;
    if (linked.source) {
      Object.assign(record,linked.source);
      record.lines.forEach((line,i)=>{
        line.orderLine=linked.values.lines[i].orderLine;
        const parts=linked.allocations[i];
        if (!parts.length) return;
        line.prebilled=parts;
        const event=events.find(e=>e.ref===line.ref);
        Object.assign(event.postedStockNote,{order:record.order,orderLine:line.orderLine,prebilled:parts});
      });
    }
    if (events.length) await post(events);
    return save(record);
  }
  if (!prev || prev.status==='draft') invalid();
  const ref=txt(v.ref,'المرجع',50);
  if (v.action==='cancel-bill') {
    const notes=groupSources(data,prev,v.additional);
    if (!notes) return null;
    const codes=notes.map(r=>r.code),why=reason(v);
    // The additional versions provide optimistic locking only. Derive the
    // cancellation scope from the persisted invoice and each owning note.
    const invoice=data.events.find(e=>e.ref===ref && !e.voided)?.postedStockBilling;
    if (!invoice || invoice.kind!==kind) invalid();
    const actual=[...new Set(invoice.sourceCodes ?? [invoice.code])];
    if (actual.length!==codes.length || actual.some(c=>!codes.includes(c))) invalidGroup();
    const updates=notes.map(row=>{
      const doc=row.invoices.find(d=>d.ref===ref && !d.cancelled);
      if (!doc || JSON.stringify(doc.notes ?? [row.code])!==JSON.stringify(actual)) invalidGroup();
      return {...row,invoices:row.invoices.map(d=>d===doc?{...d,cancelled:true,reason:why}:d)};
    });
    await undo([ref],why,actual);
    return save(...updates);
  }
  if (v.action==='cancel-return') {
    const doc=prev.returns.find(d=>d.ref===ref && !d.cancelled);
    if (!doc) invalid();
    const why=reason(v);
    await undo(doc.lines.map(l=>l.ref),why);
    return save({...prev,returns:prev.returns.map(d=>d===doc?{...doc,cancelled:true,reason:why}:d)});
  }
  const day=date(v.date);
  validateInvoiceDate(data,day);
  if (v.action==='bill') {
    const notes=groupSources(data,prev,v.additional);
    if (!notes) return null;
    return save(...await issueBill(data,notes,v,ref,day,actor,post));
  }
  if (v.action!=='return' || day<prev.date || !Array.isArray(v.lines) ||
      !v.lines.length || v.lines.length>100) invalid();
  if ([...prev.invoices,...prev.returns].some(d=>d.ref===ref)) fail('رقم مستند مكرر: {ref}',{ref});
  const seen=new Set(),events=[];
  const lines=v.lines.map((raw,i)=>{
    const index=raw?.index;
    if (!Number.isSafeInteger(index) || !prev.lines[index]) invalid();
    // A physical return follows the original note's allocation on replay.
    if (raw.inventoryDimensions!==undefined || raw.toInventoryDimensions!==undefined) invalid();
    const line=prev.lines[index],rejected=raw.rejected===true;
    const key=index+':'+rejected;
    if (seen.has(key) || rejected && !line.rejectedQty) invalid();
    seen.add(key);
    const units=positive(raw.qty),qty=decimal(units);
    remaining(line,rejected,units,index);
    const item=line.item,location=rejected?line.rejectedLocation:line.location;
    const movement=reference(purchase?'PRET':'DRET',code(ref),i);
    const source=rejected?line.rejectedRef:line.ref;
    events.push({type:purchase?'stock_issue':'stock_receipt',date:day,ref:movement,item,location,qty,
      ...(!purchase && {amount:'0'}),tracking:trackingRows(raw.tracking),note:noteText(v.note),
      postedStockNote:{kind,code:id,index,source,phase:rejected?'rejected-return':purchase?'purchase-return':'delivery-return'}});
    return {index,qty,rejected,ref:movement};
  });
  const doc={date:day,ref,lines,actor};
  await post(events);
  return save({...prev,returns:[...prev.returns,doc]});
}
