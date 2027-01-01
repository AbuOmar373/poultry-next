import { code, date, fail, quantity, scale, today, txt } from './engine.mjs';
import { isStockItem } from './items.mjs';
import { unitIndex } from './units.mjs';
import { movementKey, stockTrace } from '../public/stock-trace.js';
import { saleMovement } from '../public/stock-products.js';
import { checkNewPacking, checkShipmentLink } from './stock-shipping.mjs';
import { inspectionResult, itemChoices, itemClassification } from './stock-setup.mjs';
import { checkRequestTracking } from './stock-request-tracking.mjs';

const trackingError = 'راجع كميات التتبع والدفعة والأرقام التسلسلية للحركة {ref}.';
const invalid = () => fail('تعريف غير صالح');
function string(value, optional = false, max = 160) {
  const text = txt(value,'البيان',max,optional);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text)) invalid();
  return text;
}

function trackedQuantity(data,move,raw) {
  const qty=quantity(raw,'الكمية',false);
  const item=data.items.find(row=>row.code===move.item);
  if (qty % 1000 && (item?.wholeUnit || unitIndex(data.units)(item?.unit)?.wholeUnit))
    fail(trackingError,{ref:move.ref});
  return qty;
}

// Snapshot inspection requirements at the time a receipt or delivery note
// is issued. A later item setting must not change existing documents.
export function inspectStockNote(data,record,purchase,ledger) {
  const flag=purchase?'inspectionBeforePurchase':'inspectionBeforeDelivery';
  const required=new Set(data.items.filter(item=>item[flag]).map(item=>item.code));
  if (!required.size) return;
  const invoices=new Set(record.invoices);
  const lines=ledger().materialMoves.filter(m=>!m.packaging && invoices.has(m.ref) && required.has(m.item))
    .map(m=>({ref:m.ref,lineNo:m.lineNo ?? 0,qty:Math.abs(m.qty)}));
  if (!lines.length) return;
  checkInspections(data.professional,lines);
  record.inspectedLines=lines;
}

export function checkInspections(records,lines) {
  if (!lines.length) return;
  const checks=new Map();
  for (const row of records) {
    if (row.kind!=='stock-quality' || row.cancelled) continue;
    const key=movementKey(row);
    const check=checks.get(key) ?? {qty:0};
    if (row.result==='rejected') check.rejected=(check.rejected ?? 0)+row.qty;
    else check.qty+=row.qty;
    checks.set(key,check);
  }
  for (const line of lines) {
    const check=checks.get(movementKey(line));
    if (!check || (check.rejected ?? 0)>(line.returned ?? 0) || check.qty < line.qty)
      fail('أكمل فحص الجودة لكامل الكمية قبل اعتماد إشعار الفاتورة {ref}.',{ref:line.ref});
  }
}

export function assertStockTools(data, moves) {
  const records = data.professional ?? [];
  const checks = records.filter(row => !row.cancelled && ['stock-quality','stock-packing'].includes(row.kind));
  if (checks.length) checkPacking(checks, moves);
  // An inspection of a particular lot or serial must continue to refer to
  // the same allocation even when an old movement is edited or reversed.
  if (checks.some(r=>r.sampleBundle)) {
    const batches=new Map(records.filter(r=>r.kind==='stock-bundle' && !r.cancelled).map(r=>[r.code,r]));
    const totals=new Map(),inspected=new Set();
    for (const row of checks) if (row.sampleBundle) {
      const bundle=batches.get(row.sampleBundle);
      if (!bundle || movementKey(bundle)!==movementKey(row) || bundle.item!==row.item ||
          row.qty>bundle.qty || row.batch!==bundle.batch || (row.serial && !bundle.serials.includes(row.serial)))
        fail('المستند مرتبط بمستند المخزون {ref}. افصل الارتباط أولًا.',{ref:row.code});
      if (row.result==='accepted') {
        const qty=(totals.get(bundle.code) ?? 0)+row.qty;
        const serial=JSON.stringify([bundle.code,row.serial]);
        if (qty>bundle.qty || row.serial && inspected.has(serial)) fail(trackingError,{ref:row.ref});
        totals.set(bundle.code,qty);
        if (row.serial) inspected.add(serial);
      }
    }
  }
  if (!records.some(row => row.kind === 'stock-bundle' && !row.cancelled)) return;
  const result = stockTrace(records,moves);
  if (result.reason === 'expired') fail('لا يمكن بيع الدفعة أو استهلاكها بعد تاريخ انتهائها.');
  if (result.reason === 'serials') fail('يجب أن تتطابق طريقة استخدام الأرقام التسلسلية لكل حركات الدفعة.');
  if (result.invalid) fail(trackingError,{ref:result.invalid});
}

// Master rows are sorted by code. Use quantities per posted line so ordering
// the inspection codes differently cannot bypass a rejection. Each packing
// slip keeps its original inspection requirement across later policy changes.
function checkPacking(records, moves) {
  const byLine = new Map(moves.map(move => [movementKey(move), move]));
  const totals = new Map();
  for (const row of records) {
    const key = movementKey(row);
    const move = byLine.get(key);
    if (!move || move.item !== row.item || move.date !== row.date || row.qty > Math.abs(move.qty))
      fail(trackingError, {ref:row.ref});
    const total = totals.get(key) ?? {accepted:0, rejected:false, packed:0, required:0};
    if (row.kind === 'stock-packing') {
      if (!saleMovement(move)) invalid();
      total.packed += row.qty;
      if (row.inspectionRequired) total.required += row.qty;
    } else if (row.result === 'rejected') total.rejected = true;
    else total.accepted += row.qty;
    if (total.packed > Math.abs(move.qty) || total.accepted > Math.abs(move.qty))
      fail(trackingError, {ref:row.ref});
    totals.set(key, total);
  }
  for (const {required, accepted, rejected} of totals.values())
    if (required && (rejected || required > accepted)) fail('اعتمد فحص الجودة قبل التعبئة.');
}

export function allocate(values, move, data) {
  const qty = trackedQuantity(data,move,values.qty);
  const batch = values.batch ? code(values.batch) : '';
  const serials = string(values.serials,true,16000).split(/[\s,،]+/u).filter(Boolean).map(s => code(s));
  if ((!batch && !serials.length) || serials.length > 500 ||
      (serials.length && (serials.length * 1000 !== qty || new Set(serials).size !== serials.length)))
    fail(trackingError,{ref:move.ref});
  return {qty, batch, serials, direction:move.type === 'transfer' || move.qty < 0 ? 'out' : 'in'};
}

function setup(kind, id, values, data, previous) {
  if (kind === 'stock-settings') {
    if (id !== 'settings' || ![undefined, 'yes', 'no', true, false].includes(values.requireInspection)) invalid();
    const location = values.location ? code(values.location) : '';
    if (location && !data.locations.some(row => row.code === location)) invalid();
    const policy={};
    for (const key of ['allowReceiptRateChange','purchaseInvoiceDateRate']) {
      const value=values[key] ?? previous?.[key];
      if (![undefined,'yes','no',true,false].includes(value)) invalid();
      if (value===true || value==='yes') policy[key]=true;
    }
    return {location,...policy, expiryDays:scale(values.expiryDays,0,'عدد الأيام',true,3650),
      requireInspection:values.requireInspection === 'yes' || values.requireInspection === true};
  }
  if (kind === 'stock-attribute' || kind === 'stock-brand') {
    const name = string(values.name);
    if (data.professional.some(row => row.kind === kind && row.code !== id && row.name === name)) invalid();
    if (kind === 'stock-brand') return {name, description:string(values.description,true,500)};
    const options = [...new Set(string(values.options,false,1000).split(/[,،\n]/).map(v=>v.trim()).filter(Boolean))];
    if (!options.length || options.length > 100) invalid();
    if (data.professional.some(row => row.kind === 'stock-item' &&
        itemChoices(row).some(choice => choice.attribute === id && !options.includes(choice.option))))
      fail('قيمة السمة مستخدمة في تصنيف صنف.');
    return {name,options};
  }
  if (kind === 'stock-item') return itemClassification(data,id,values);
  invalid();
}

function sampleDetails(data,move,values,qty,actor) {
  const sampleSize=values.sampleSize==null || values.sampleSize===''?qty:trackedQuantity(data,move,values.sampleSize);
  const inspectionType=move.type==='transfer'?'process':move.qty>0?'incoming':'outgoing';
  if (sampleSize>qty) fail('لا يمكن أن يتجاوز حجم العينة الكمية المفحوصة.');
  const details={sampleSize,inspectionType,inspectedBy:actor,inspectedOn:today()};
  if (!values.sampleBundle && !values.serial) return details;
  const sampleBundle=code(values.sampleBundle);
  const bundle=data.professional.find(r=>r.kind==='stock-bundle' && !r.cancelled && r.code===sampleBundle);
  const serial=values.serial?code(values.serial):'';
  if (!bundle || movementKey(bundle)!==movementKey(move) || bundle.item!==move.item ||
      qty>bundle.qty || serial && (sampleSize!==1000 || !bundle.serials.includes(serial)))
    fail('اختر حزمة من بند الحركة وحدّد وحدة واحدة عند فحص رقم تسلسلي.');
  return {...details,sampleBundle,batch:bundle.batch,...(serial && {serial})};
}

export function stockToolRecord({kind, code:id, values}, data, previous, {role,actor}, ledger) {
  const records = data.professional;
  if (kind === 'stock-batch') {
    const item = code(values.item,'الصنف');
    if (!data.items.some(row => row.code === item && isStockItem(row) && !row.disabled) ||
        (previous && item !== previous.item)) invalid();
    const manufactured = date(values.manufactured);
    const expiry = values.expiry ? date(values.expiry) : '';
    if (expiry && expiry < manufactured) fail('لا يمكن أن يسبق الاستحقاق تاريخ المستند.');
    const record = {item,manufactured,expiry,note:string(values.note,true,500)};
    if (previous && (manufactured !== previous.manufactured || expiry !== previous.expiry))
      assertStockTools({professional:records.map(row => row === previous ? {...row,...record} : row)}, ledger().materialMoves);
    return record;
  }
  if (!['stock-bundle','stock-quality','stock-packing'].includes(kind)) {
    if (!['owner','accountant'].includes(role)) fail('ليست لديك صلاحية لهذه العملية');
    return setup(kind,id,values,data,previous);
  }
  if (kind === 'stock-packing' && role === 'warehouse') fail('ليست لديك صلاحية لهذه العملية');
  const checkedLines=kind==='stock-quality' ? [...data.purchaseReceipts,...data.salesDeliveries,
    ...records.filter(r=>['stock-delivery-note','stock-purchase-receipt'].includes(r.kind)).flatMap(r=>r.invoices)]
    .filter(note=>!note.cancelled).flatMap(note=>note.inspectedLines ?? []) : [];
  if (previous) {
    if (values.action !== 'cancel' || previous.cancelled) invalid();
    if (kind === 'stock-packing') checkShipmentLink(records,id);
    const others=records.filter(r=>r!==previous);
    if (kind==='stock-bundle') checkRequestTracking(others,previous,ledger().materialMoves);
    checkInspections(others,checkedLines);
    assertStockTools({professional:others},ledger().materialMoves);
    return {...previous,cancelled:true,reason:string(values.reason,false,500)};
  }
  if (values.action === 'cancel') invalid();
  const ref = string(values.ref,false,80);
  const lineNo = scale(values.lineNo ?? 0,0,'الرقم',true,10000);
  const key = movementKey({ref,lineNo});
  const moves = ledger().materialMoves;
  const move = moves.find(row => movementKey(row) === key);
  if (!move || !move.qty) invalid();
  const fields = {ref,lineNo,item:move.item,date:move.date,note:string(values.note,true,500)};
  if (kind === 'stock-bundle') {
    const allocation = allocate(values,move,data);
    const record = {...fields,...allocation};
    assertStockTools({professional:[...records,{kind,code:id,...record}]},moves);
    return record;
  }
  const qty = trackedQuantity(data,move,values.qty);
  let record;
  if (kind === 'stock-quality') {
    record = {...fields,qty,...sampleDetails(data,move,values,qty,actor),...inspectionResult(data,values,move.item)};
  } else {
    record = {...fields,qty,packages:scale(values.packages,0,'الكمية',false,1000000),carrier:string(values.carrier,true),
      inspectionRequired:records.some(row=>row.kind==='stock-settings' && row.requireInspection) ||
        data.items.some(i=>i.code===move.item && i.inspectionBeforeDelivery)};
    checkNewPacking(records,moves,record);
  }
  const all=[...records,{kind,code:id,...record}];
  checkInspections(all,checkedLines);
  assertStockTools({professional:all},moves);
  return record;
}
