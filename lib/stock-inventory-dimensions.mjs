import { randomUUID } from 'node:crypto';
import {tradeOrders,isTradeOrder} from '../public/stock-trade-orders.js';
import { code, fail, txt, quantity } from './engine.mjs';
import { validateInvoiceDate } from './sales-bulk.mjs';
import { productionHolds } from './stock-production.mjs';
import { inspectionHolds } from './stock-fulfilment.mjs';
import { productionIndex } from '../public/stock-assembly-stock.js';
import { movementKey } from '../public/stock-trace.js';
import { assignableDimensionMove, dimensionAssignments, dimensionTag, hasDimensionQuantity } from '../public/stock-inventory-dimensions.js';

const definition='stock-inventory-dimension',allocation='stock-inventory-allocation';
const invalid=()=>fail('راجع أبعاد المخزون وقيمها المختارة لكل بند.');
const axes=data=>data.professional.filter(r=>r.kind===definition && !r.disabled);
const direct=new Set(['consume','waste','transfer','adjust','open_stock','stock_issue','stock_receipt']);
const tagged=line=>line?.inventoryDimensions!==undefined || line?.toInventoryDimensions!==undefined;
const order=row=>row.kind==='stock-work-order' || row.kind==='stock-subcontract-order';

function checkRequired(dimensions,tags) {
  for (const axis of dimensions) if (axis.mandatory && !dimensionTag(tags,axis.code))
    fail('اختر قيمة لبُعد المخزون {name}.',{name:axis.name});
}

export function inventoryTags(line,data,transfer,required) {
  if (!line || typeof line!=='object' || Array.isArray(line)) invalid();
  const dimensions=axes(data);
  const read=values=>{
    if (values===undefined) return;
    if (!values || typeof values!=='object' || Array.isArray(values)) invalid();
    const entries=Object.entries(values).sort(([a],[b])=>a<b?-1:a>b?1:0);
    for (const [key,value] of entries) {
      const axis=dimensions.find(r=>r.code===key);
      if (!axis?.options.some(o=>o.code===value)) invalid();
    }
    if (entries.length) return Object.fromEntries(entries);
  };
  const inventoryDimensions=read(line.inventoryDimensions);
  const toInventoryDimensions=read(line.toInventoryDimensions);
  if (toInventoryDimensions && !transfer) invalid();
  const tags={...(inventoryDimensions && {inventoryDimensions}),...(toInventoryDimensions && {toInventoryDimensions})};
  if (required) checkRequired(dimensions,tags);
  return tags;
}

function definitionFields({code:id,values},data,previous) {
  const all=data.professional.filter(r=>r.kind===definition);
  const name=txt(values.name,'الاسم',100);
  if (values.action!=='save' || ['constructor','__proto__','prototype'].includes(id) ||
      !previous && all.length>=20 || all.some(r=>r.code!==id && r.name===name) ||
      !Array.isArray(values.options) || !values.options.length || values.options.length>100) invalid();
  const options=values.options.map(o=>({code:code(o?.code),name:txt(o?.name,'الاسم',100)}));
  if (new Set(options.map(o=>o.code)).size!==options.length) invalid();
  for (const key of ['mandatory','validateNegative','disabled'])
    if (values[key]!==undefined && typeof values[key]!=='boolean') invalid();
  const disabled=values.disabled ?? previous?.disabled ?? false;
  if (data.professional.some(p=>p.kind==='stock-dimension-posting' && p.dimension===id && !p.stopDate) &&
      (disabled || values.validateNegative===false))
    fail('أوقف الترحيل التلقائي لهذا البُعد قبل تعطيله أو السماح بالرصيد السالب.');
  // Drafts must remain readable too. Renaming a label is safe because the
  // permanent identity on each movement is the value code, not the label.
  if (previous) for (const row of data.professional) {
    if (row.cancelled) continue;
    const lines=isTradeOrder(row.kind) || ['stock-voucher','stock-purchase-receipt','stock-delivery-note'].includes(row.kind)?
      row.lines:row.kind===allocation || order(row)?[row]:[];
    for (const line of lines) for (const to of [false,true]) {
      const tag=dimensionTag(line,id,to);
      if (tag && (disabled || !options.some(o=>o.code===tag)))
        fail('لا يمكن تعطيل بُعد مخزون مستخدم أو حذف قيمة مرتبطة بحركة.');
    }
  }
  return {name,options,disabled,mandatory:values.mandatory ?? previous?.mandatory ?? false,
    validateNegative:values.validateNegative ?? previous?.validateNegative ?? true};
}

function movementFields(move,tags) {
  const {ref,item,date,location,lineNo=0}=move;
  return {ref,item,date,location,lineNo,...tags};
}

function allocationFields({values},data,previous,moves) {
  if (previous?.cancelled || previous?.document) invalid();
  const cancel=values.action==='cancel';
  if (cancel && (!previous || previous.posted) || !cancel && values.action!=='save') invalid();
  const key=movementKey(cancel?previous:values);
  const move=moves.find(m=>movementKey(m)===key);
  if (!move || !assignableDimensionMove(move) || previous && movementKey(previous)!==key) invalid();
  validateInvoiceDate(data,move.date);
  const closing=data.professional.find(row=>row.kind==='stock-closing' && !row.cancelled && row.date>=move.date);
  if (closing) fail('لا يمكن تغيير حركات المخزون حتى تاريخ الإقفال {date}.',{date:closing.date});
  if (cancel) return {...previous,cancelled:true,reason:txt(values.reason,'سبب الإلغاء',500)};
  if (!previous && dimensionAssignments(data.professional).has(key))
    fail('للحركة توزيع أبعاد قائم. عدّل التوزيع الأصلي.');
  const tags=inventoryTags(values,data,move.type==='transfer',true);
  if (!tagged(tags)) invalid();
  return {...movementFields(move,tags),...(previous?.posted && {posted:true})};
}

export function inventoryDimensionRecord(body,data,previous,ledger) {
  const fields=body.kind===definition?definitionFields(body,data,previous):
    allocationFields(body,data,previous,ledger().materialMoves);
  const professional=data.professional.filter(r=>r!==previous);
  professional.push({kind:body.kind,code:body.code,...fields});
  checkInventoryDimensions({professional},ledger().materialMoves);
  return fields;
}

// The quick entry API has no stock voucher. Derive the individual targets
// after conversion, including each component of a sold product bundle.
export function eventDimensionLines(raw,data,stockBatch=false) {
  const type=typeof raw?.type==='string'?raw.type.trim():'';
  const invoiceLines=Array.isArray(raw?.lines);
  const lines=invoiceLines?raw.lines:[raw];
  if (invoiceLines && tagged(raw)) invalid();
  const supplied=lines.some(tagged);
  if (!supplied && (stockBatch || !direct.has(type) || !axes(data).some(axis=>axis.mandatory))) return;
  if (invoiceLines && !['purchase','sale'].includes(type)) invalid();
  if (!direct.has(type) && !['purchase','sale','return_item'].includes(type)) invalid();
  return lines.map(line=>inventoryTags(line,data,type==='transfer',false));
}

export function eventDimensionRecords(data,moves,event,lines,document) {
  const dimensions=axes(data);
  const targets=moves.filter(m=>m.ref===event.ref && assignableDimensionMove(m));
  const rows=[];
  for (const [index,tags] of lines.entries()) {
    const matches=targets.filter(m=>!event.lines || (m.saleLineNo ?? m.lineNo)===index+1);
    if (!matches.length) {
      if (tagged(tags) && event.type!=='adjust') invalid();
      continue;
    }
    if (!tagged(tags) && !direct.has(event.type)) continue;
    checkRequired(dimensions,tags);
    if (tagged(tags)) for (const move of matches)
      rows.push({kind:allocation,code:'DIM-'+randomUUID(),version:1,posted:true,...document,...movementFields(move,tags)});
  }
  return rows;
}

// Check every prefix, not only the closing totals. A transfer takes from its
// source first. Multiple protected dimensions form a tuple, so quantities
// present separately under two tags cannot fund a nonexistent combination.
export function checkInventoryDimensions(data,moves,releasing) {
  const strict=axes(data).filter(axis=>axis.validateNegative);
  const unverified=new Map(data.professional.filter(r=>r.kind===allocation && !r.cancelled)
    .map(row=>[movementKey(row),row]));
  if (!strict.length && !unverified.size) return;
  const assignments=dimensionAssignments(data.professional,moves);
  const balances=new Map();
  const bin=(item,location,rejected,tags,to=false)=>JSON.stringify([item,location,!!rejected,
    strict.map(axis=>dimensionTag(tags,axis.code,to))]);
  for (const move of moves) {
    if (!hasDimensionQuantity(move)) continue;
    const id=movementKey(move);
    const assigned=unverified.get(id);
    if (assigned) {
      if (move.item!==assigned.item || move.date!==assigned.date || move.location!==assigned.location) invalid();
      unverified.delete(id);
    }
    if (!strict.length) continue;
    const tags=assignments.get(id);
    const add=(location,qty,to=false)=>{
      const key=bin(move.item,location,move.rejected,tags,to);
      const total=(balances.get(key) ?? 0)+qty;
      if (total<0) fail('رصيد أبعاد الصنف {item} في {location} غير كافٍ للحركة {ref} في {date}.',
        {item:move.item,location,ref:move.ref,date:move.date});
      balances.set(key,total);
    };
    if (move.type==='transfer') {
      add(move.location,-move.qty);
      add(move.to,move.qty,true);
    } else add(move.location,move.qty);
  }
  if (unverified.size) invalid();
  if (!strict.length) return;
  // The warehouse total may cover an order while its assigned rack does
  // not. Protect both outstanding source reservations and goods in WIP.
  const records=releasing?data.professional.filter(row=>row.kind!==releasing.kind || row.code!==releasing.code):
    data.professional;
  const orders=productionIndex(records);
  for (const order of tradeOrders(records).values()) if (order.reserved) for (const line of order.lines) {
    const key=bin(line.item,line.location,false,line);
    const left=(balances.get(key) ?? 0)-quantity(line.reservedQty);
    if (left<0) fail('رصيد البُعد لا يغطي الكمية المحجوزة لأمر البيع.');
    balances.set(key,left);
  }
  for (const hold of inspectionHolds(records)) for (const line of hold.lines) {
    if (!line.inventoryDimensions) continue;
    const key=bin(line.item,line.location,false,line);
    const left=(balances.get(key) ?? 0)-line.qty;
    if (left<0) fail('أكمل فحص الجودة للبضاعة المستلمة في {ref} قبل صرفها.',{ref:hold.code});
    balances.set(key,left);
  }
  for (const row of records) {
    if (!order(row) || row.cancelled || !tagged(row)) continue;
    for (const line of productionHolds(row,orders)) {
      const key=bin(line.item,line.location,false,row);
      const left=(balances.get(key) ?? 0)-line.qty;
      if (left<0) fail('رصيد {item} في {loc} لا يغطي الحجوزات. راجع طلب المواد {ref}.',
        {item:line.item,loc:line.location,ref:row.code});
      balances.set(key,left);
    }
  }
}
