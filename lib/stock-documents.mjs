import { stockCustomDefinition } from './stock-custom-fields.mjs';
import { dimensionPostingRecord } from './stock-dimension-posting.mjs';
import {tradeOrders,tradeHold,isTradeOrder} from '../public/stock-trade-orders.js';
import { publicApproval,publicPolicy } from './stock-approvals.mjs';
import { inventoryDimensionRecord } from './stock-inventory-dimensions.mjs';
import { servicePurchaseAt } from './stock-contract-purchases.mjs';
import { stockRepostingRecord } from './stock-reposting.mjs';
import { standardCostRecord } from './stock-standard-cost.mjs';
import { voucherAt } from '../public/stock-voucher.js';
import { productionAt,productionRefs,productionHolds,productionHoldAt } from './stock-production.mjs';
import { shopFloorAt } from './stock-shop-floor.mjs';
import { creditsByMovement,fulfilmentAt,fulfilmentRefs,inspectionHolds } from './stock-fulfilment.mjs';
import { reserveTracking,checkReservedTracking,consumeTracking } from './stock-reserved-tracking.mjs';
import { supplyRecord } from './stock-supply.mjs';
import { code, date, fail, quantity, today, txt } from './engine.mjs';
import { checkItemMovement } from './items.mjs';
import { validateInvoiceDate } from './sales-bulk.mjs';
import { stockWarehouseRecord, stockPutawayRecord } from './stock-warehouse.mjs';
import { stockAlternativeRecord } from './stock-alternatives.mjs';
import { stockSetupKinds, stockSetupRecord } from './stock-setup.mjs';
import { stockProductRecord } from './stock-products.mjs';
import { stockLandedCostRecord, landedCostAt } from './stock-landed-cost.mjs';
import { checkTracking } from './stock-tracking.mjs';
import { stockToolRecord } from './stock-tools.mjs';
import { shippingAt, stockShippingRecord } from './stock-shipping.mjs';
import { heldUnits, pickedUnits, matchesRequestMovement } from '../public/stock-reservations.js';
import { protectSupply } from './stock-subassemblies.mjs';
import { productionIndex } from '../public/stock-assembly-stock.js';
import { requestTracking } from './stock-request-tracking.mjs';
import { stockReport } from '../public/stock-reports.js';

const movementType = { purchase: 'purchase', transfer: 'transfer', issue: 'consume' };
const decimal = units => String(units / 1000);
const lineKey = row => [row.item, row.location, row.to || ''].join(':');
const openRequest = row => row.status === 'submitted' || row.status === 'partial';

function locationOf(data, value) {
  const id = code(value, 'المستودع');
  if (!data.locations.some(row => row.code === id))
    fail('{label} غير موجود: {key}', { label: 'المستودع', key: id });
  return id;
}

function stockQuantity(data, item, day, type, value, allowZero = false) {
  const qty = decimal(quantity(value, 'الكمية', allowZero));
  // Reuse the same unit and item restrictions as the eventual stock posting.
  checkItemMovement({ type, date: day, item, qty }, data, {});
  return qty;
}

function reorderRule(values, data, previous) {
  const item = code(values.item, 'الصنف');
  const location = locationOf(data, values.location);
  const disabled = values.disabled ?? false;
  if (typeof disabled !== 'boolean') fail('تعريف غير صالح');
  if (disabled && previous) return { ...previous, disabled };
  if (!disabled && data.professional.some(row => row.kind === 'stock-reorder' && !row.disabled &&
      row.code !== previous?.code && row.item === item && row.location === location))
    fail('يوجد حد إعادة طلب نشط لهذا الصنف في المستودع.');
  const day = today();
  const source=values.source ? locationOf(data,values.source) : '';
  if (source===location) fail('اختر موقعين مختلفين');
  const type=source?'transfer':'purchase';
  return {
    item, location, disabled, ...(source && {source}),
    level: stockQuantity(data, item, day, type, values.level, true),
    orderQty: stockQuantity(data, item, day, type, values.orderQty),
  };
}

function newRequest(values, data) {
  const { purpose, lines, action } = values;
  if (typeof purpose !== 'string' || !Object.hasOwn(movementType, purpose) ||
      !Array.isArray(lines) || !lines.length || lines.length > 100)
    fail('اختر غرض الطلب وأدخل من بند واحد إلى 100 بند.');
  const day = date(values.date);
  validateInvoiceDate(data, day);
  const requiredBy = values.requiredBy ? date(values.requiredBy) : day;
  if (requiredBy < day) fail('لا يمكن أن يسبق الاستحقاق تاريخ المستند.');
  const note = txt(values.note, 'الملاحظة', 500, true);
  if (note.includes('\0')) fail('طلب غير صالح');
  const seen = new Set();
  const rows = lines.map(line => {
    const item = code(line?.item, 'الصنف');
    const location = locationOf(data, line.location);
    const to = purpose === 'transfer' ? locationOf(data, line.to) : '';
    if (location === to) fail('اختر موقعين مختلفين');
    const qty = stockQuantity(data, item, requiredBy, movementType[purpose], line.qty);
    const key = lineKey({ item, location, to });
    if (seen.has(key)) fail('اجمع كميات الصنف المتكررة للمستودع نفسه في بند واحد.');
    seen.add(key);
    return { item, location, to, qty, fulfilled: '0', links: [] };
  });
  return {
    date: day, requiredBy, note, purpose, lines: rows, reserved: false, picked: false,
    status: action === 'draft' ? 'draft' : 'submitted',
  };
}

// Recalculate under the farm's write transaction. Another operator may
// have ordered, moved stock or changed a rule since the preview was opened.
function reorderRequest(values,data,ledger) {
  const {rules,purpose}=values;
  const stale=()=>fail('تغيّرت مقترحات إعادة الطلب. حدّث القائمة وأعد اختيار البنود.');
  if (!Array.isArray(rules) || !rules.length || rules.length>100) stale();
  const day=date(values.date);
  validateInvoiceDate(data,day);
  const {inventory,materialMoves}=ledger();
  const {bins}=stockReport({start:data.start,month:day.slice(0,7),inventory,materialMoves,
    stockRecords:stockProjection(data.professional,day,true)},{plan:true,to:day});
  const quantities=new Map(bins.map(bin=>[lineKey(bin),bin.reorder]));
  const available=new Map(data.professional.filter(r=>r.kind==='stock-reorder' && !r.disabled).map(r=>[r.code,r]));
  const lines=rules.map(entry=>{
    const rule=available.get(entry?.code);
    if (!rule || rule.version!==entry.version || purpose!==(rule.source?'transfer':'purchase')) stale();
    const units=quantities.get(lineKey(rule));
    if (!units || units!==quantity(entry.qty)) stale();
    available.delete(entry.code);
    return {item:rule.item,location:rule.source || rule.location,to:rule.source && rule.location,qty:decimal(units)};
  });
  const request=newRequest({...values,lines},data);
  return {...request,lines:request.lines.map((line,i)=>({...line,rule:rules[i].code,ruleVersion:rules[i].version}))};
}

function release(request) {
  const lines=request.lines.map(({reservedQty,pickedQty,tracking,...line})=>line);
  return {...request,lines,reserved:false,picked:false};
}

function allocated(request,lines) {
  const reserved=lines.some(line=>quantity(line.reservedQty)>0);
  if (!reserved) return release({...request,lines});
  const picked=lines.every(line=>line.reservedQty===line.pickedQty);
  return {...request,lines,reserved,picked};
}

function allocate(request,values,data) {
  const {index}=values;
  if (!Number.isSafeInteger(index) || !request.lines[index]) fail('طلب غير صالح');
  const line=request.lines[index];
  const outstanding=quantity(line.qty)-quantity(line.fulfilled);
  const reserved=quantity(values.reservedQty),picked=quantity(values.pickedQty);
  if (!outstanding || reserved>outstanding || picked>reserved)
    fail('لا يمكن أن يتجاوز الحجز المتبقي من الطلب أو يتجاوز الانتقاء الكمية المحجوزة.');
  for (const units of [reserved,picked]) if (units)
    stockQuantity(data,line.item,request.requiredBy,movementType[request.purpose],decimal(units));
  const tracking=reserveTracking(request,line,values.tracking,reserved,data);
  return allocated(request,request.lines.map((l,i)=>{
    if (i!==index) return {...l,reservedQty:decimal(heldUnits(request,l)),pickedQty:decimal(pickedUnits(request,l))};
    const {tracking:old,...fields}=l;
    return {...fields,reservedQty:decimal(reserved),pickedQty:decimal(picked),...(tracking && {tracking})};
  }));
}

function withLinks(line, links) {
  const filled = links.reduce((sum, link) => sum + quantity(link.qty), 0);
  return { ...line, links, fulfilled: decimal(filled) };
}

function updateProgress(request, lines) {
  const status = lines.every(line => quantity(line.fulfilled) === quantity(line.qty)) ? 'completed'
    : lines.some(line => line.links.length) ? 'partial' : 'submitted';
  if (request.status==='stopped') return {...request,lines};
  if (request.reserved && request.lines.some(line=>line.reservedQty!==undefined)) {
    // Use picked stock first. Removing a link never creates a new hold.
    return allocated({...request,status},lines.map((line,index)=>{
      const before=request.lines[index];
      const used=Math.max(0,quantity(line.fulfilled)-quantity(before.fulfilled));
      return {...line,reservedQty:decimal(Math.max(0,heldUnits(request,before)-used)),
        pickedQty:decimal(Math.max(0,pickedUnits(request,before)-used))};
    }));
  }
  // Picking confirms the exact outstanding lines. Linking or unlinking a
  // voucher changes those quantities, even when part of the hold remains.
  return { ...request, lines, status, reserved: status !== 'completed' && request.reserved, picked: false };
}

// Matching an existing voucher is a planning operation. Each line consumes
// only unallocated stock units, even when a receipt repeats an item or uses
// purchase packs. A request never creates another movement or journal entry.
function linkMovement(data, request, ref, ledger) {
  const remaining = new Map();
  for (const move of ledger().materialMoves) {
    if (move.ref !== ref || move.rejected || move.date < request.date || !matchesRequestMovement(movementType[request.purpose],move)) continue;
    const key = lineKey(move);
    const entry=remaining.get(key) ?? {date:move.date,units:0,claims:[],lines:new Set()};
    entry.units+=Math.abs(move.qty);
    entry.lines.add(move.lineNo ?? 0);
    remaining.set(key,entry);
  }
  for (const other of data.professional) {
    if (other.kind !== 'stock-request' || other.status === 'cancelled') continue;
    for (const line of other.lines) {
      const available = remaining.get(lineKey(line));
      if (!available) continue;
      const link = line.links.find(entry => entry.ref === ref);
      if (link) {
        available.units-=quantity(link.qty);
        if (link.tracking) available.claims.push(...link.tracking);
      }
    }
  }
  let changed = false;
  const lines = request.lines.map(line => {
    const available = remaining.get(lineKey(line));
    if (!available || available.units <= 0 || line.links.some(link => link.ref === ref)) return line;
    const units = Math.min(available.units, quantity(line.qty) - quantity(line.fulfilled));
    if (!units) return line;
    changed = true;
    const remainingLine=consumeTracking(line,ref,units,data.professional,request);
    const link={ref,date:available.date,qty:decimal(units)};
    // Retain actual lot identities for dated production claims. Dividing a
    // single movement among requests must never duplicate its serials.
    if (request.purpose!=='issue') {
      const tracking=requestTracking(data.professional,ref,line.item,available,units);
      if (tracking) link.tracking=tracking;
    }
    return withLinks(remainingLine,[...line.links,link]);
  });
  if (!changed) fail('اختر حركة مطابقة للطلب لها كمية متبقية للربط.');
  return updateProgress(request, lines);
}

function materialRequest(values, data, previous, ledger) {
  const { action } = values;
  if (!previous && action==='reorder') return reorderRequest(values,data,ledger);
  if (action === 'draft' || action === 'submit') {
    if (!previous || previous.status === 'draft') return newRequest(values, data);
  } else if (previous && previous.status !== 'cancelled') {
    if (action === 'cancel') {
      if (previous.lines.some(line => line.links.length)) fail('افصل الحركات المرتبطة قبل إلغاء طلب المواد.');
      return {...release(previous),status:'cancelled'};
    }
    if (action==='resume' && previous.status==='stopped') {
      for (const line of previous.lines) if (quantity(line.qty)>quantity(line.fulfilled))
        stockQuantity(data,line.item,previous.requiredBy,movementType[previous.purpose],line.qty);
      return updateProgress({...previous,status:'submitted'},previous.lines);
    }
    if (action === 'unlink' && previous.status!=='stopped') {
      const ref = txt(values.ref, 'رقم المستند', 80);
      if (previous.lines.some(line => line.links.some(link => link.ref === ref)))
        return updateProgress(previous, previous.lines.map(line =>
          withLinks(line, line.links.filter(link => link.ref !== ref))));
    }
    if (openRequest(previous)) {
      if (action==='stop') return {...release(previous),status:'stopped'};
      if (action === 'fulfill') return linkMovement(data, previous, txt(values.ref, 'رقم المستند', 80), ledger);
      if (previous.purpose !== 'purchase') {
        if (action==='allocate') return allocate(previous,values,data);
        if (action === 'reserve' && !previous.reserved) return { ...previous, reserved: true, picked: false };
        if (previous.reserved) {
          if (action === 'release') return release(previous);
          if ((action === 'pick' && !previous.picked) || (action === 'unpick' && previous.picked)) {
            const picked=action==='pick';
            return {...previous,picked,lines:previous.lines.map(line=>line.reservedQty===undefined?
              line:{...line,pickedQty:picked?line.reservedQty:'0'})};
          }
        }
      }
    }
  }
  fail('هذه العملية غير متاحة في حالة طلب المواد الحالية.');
}

// Called under the tenant write lock, both when a reservation changes and
// after a ledger replay (including backdated entries, corrections and voids).
export function checkStockReservations(records, inventory, moves) {
  const orders=productionIndex(records);
  const held = records.filter(row => row.kind === 'stock-request' && row.reserved);
  for (const order of tradeOrders(records).values()) {
    if (order.lines.some(l=>Number(l.remaining)<0 || Number(l.directAvailable)<0 || Number(l.awaitingQty)<0 ||
        Number(l.billed)<0 || Number(l.billed)>Number(l.qty)))
      fail('راجع الطرف والبند والسعر والمستودع والكمية في الأمر المرتبط.');
    if (order.reserved) held.push(order);
  }
  for (const hold of inspectionHolds(records))
    held.push({...hold,purpose:'transfer',production:true});
  for (const record of records) if (['stock-work-order','stock-subcontract-order'].includes(record.kind) && !record.cancelled) {
    const lines=productionHolds(record,orders);
    if (lines.length) held.push({code:record.code,purpose:'transfer',production:true,lines});
  }
  if (!held.length) return;
  checkReservedTracking(held,records,moves);
  const balances = new Map(inventory.map(row => [row.code, row.rejected
    ? Object.fromEntries(Object.entries(row.locations).map(([loc,q])=>[loc,q-(row.rejected[loc] || 0)]))
    : row.locations]));
  const remaining = new Map();
  for (const request of held) for (const line of request.lines) {
    const key = line.item + ':' + line.location;
    const available = remaining.get(key) ?? balances.get(line.item)?.[line.location] ?? 0;
    const needed = request.production ? line.qty : heldUnits(request,line);
    if (needed > available && request.kind==='stock-inspection-hold')
      fail('أكمل فحص الجودة للبضاعة المستلمة في {ref} قبل صرفها.',{ref:request.code});
    if (needed > available)
      fail('رصيد {item} في {loc} لا يغطي الحجوزات. راجع طلب المواد {ref}.',
        { item: line.item, loc: line.location, ref: request.code });
    remaining.set(key, available - needed);
  }
}

export function stockDocumentLinks(records, cancelling = false) {
  const links = new Map();
  for (const row of records) {
    if (!cancelling && !row.cancelled) {
      if (['stock-work-order','stock-subcontract-order'].includes(row.kind))
        for (const ref of productionRefs(row)) links.set(ref,row.code);
      if (['stock-purchase-receipt','stock-delivery-note'].includes(row.kind))
        for (const ref of fulfilmentRefs(row)) links.set(ref,row.code);
    }
    // The voucher owns both legs. Group cancellation is validated by
    // checkVoucherCancellation, while audit edits must never split a voucher.
    if (!cancelling && row.kind==='stock-voucher' && !row.cancelled) {
      for (const line of row.lines) {
        if (line.ref) links.set(line.ref,row.code);
        if (line.receipt) links.set(line.receipt,row.code);
      }
    }
    if (row.kind==='stock-split' && !row.cancelled && row.ref) links.set(row.ref,row.code);
    if (row.kind === 'stock-landed-cost' && !row.cancelled) {
      for (const line of row.lines) links.set(line.ref,row.code);
      for (const charge of row.charges ?? [row]) if (charge.expenseRef) links.set(charge.expenseRef,row.code);
    } else if (row.kind === 'stock-request') {
      for (const line of row.lines) for (const link of line.links) links.set(link.ref, row.code);
    } else if (!row.cancelled && row.ref && ['stock-bundle', 'stock-quality', 'stock-packing', 'stock-inventory-allocation'].includes(row.kind)) {
      if (!cancelling || !row.posted) links.set(row.ref, row.code);
    }
  }
  return links;
}

export function stockItemInUse(records, item, { quantitiesOnly = false } = {}) {
  return records.some(row => {
    if (!row.cancelled && ['stock-bom','stock-voucher','stock-supplier-quote','stock-work-order','stock-subcontract-order',
        'stock-purchase-receipt','stock-delivery-note'].includes(row.kind))
      return row.item===item || row.lines.some(l=>l.item===item) || !!row.secondary?.some(l=>l.item===item);
    if (row.kind === 'stock-request')
      return row.status !== 'cancelled' && row.lines.some(line => line.item === item);
    if (row.kind === 'stock-alternative') return !row.disabled && (row.item === item || row.alternative === item);
    if (row.kind === 'stock-product') return !row.disabled && row.lines.some(line=>line.item===item);
    if (row.item !== item || row.disabled || row.cancelled) return false;
    if (['stock-reorder','stock-putaway','stock-price','stock-standard-cost'].includes(row.kind)) return true;
    // Classifications and unposted batches require a stock item but store
    // no unit-dependent quantity. A cleared classification only retains its version.
    if (row.kind==='stock-item' && row.subcontract) return true;
    if (quantitiesOnly) return false;
    return ['stock-batch','stock-item-manufacturer','stock-quality-inspection-template'].includes(row.kind) ||
      (row.kind === 'stock-item' && !!(row.brand || row.attribute || row.tariff));
  });
}

const privateStockKinds = new Set(['stock-custom-fields','stock-trade-credit','stock-packing','stock-price','stock-shipping-rule','stock-shipment-parcel-template',
  'stock-work-order','stock-subcontract-order','stock-purchase-receipt','stock-delivery-note','stock-workstation','stock-job-card','stock-routing','stock-employee','stock-payroll','stock-subcontract-purchase','stock-approval','stock-approval-rule','stock-dimension-posting',
  'stock-delivery-settings','stock-manufacturer','stock-item-manufacturer','stock-customs-tariff-number',
  'stock-closing','stock-repost','stock-reposting-settings','stock-standard-cost','stock-supplier-quote']);
export function stockProjection(records, end, financial, owner=false) {
  const result = [];
  const trades=tradeOrders(records,end);
  const credits=creditsByMovement(records,end);
  const orders=productionIndex(records,trades);
  for (const row of records) {
    if (row.kind==='stock-landed-cost') {
      const voucher=financial && landedCostAt(row,end);
      if (voucher) result.push(voucher);
      continue;
    }
    if (!row.kind.startsWith('stock-') || row.date > end) continue;
    if (isTradeOrder(row.kind)) {
      const order=trades.get(row.kind+':'+row.code);
      const visible=financial?order:tradeHold(order);
      if (visible) result.push(visible);
      continue;
    }
    if (!financial && ['stock-work-order','stock-subcontract-order'].includes(row.kind)) {
      const hold=productionHoldAt(row,end,orders);
      if (hold) result.push(hold);
      continue;
    }
    if (!financial && privateStockKinds.has(row.kind)) continue;
    if (row.kind==='stock-dimension-posting' && row.stopDate>end) {
      const {stopDate,stoppedBy,reason,...active}=row;
      result.push({...active,futureActivity:true,version:0});
      continue;
    }
    if (row.kind==='stock-approval') { result.push(publicApproval(row)); continue; }
    if (row.kind==='stock-approval-rule' && !owner) { result.push(publicPolicy(row)); continue; }
    if (['stock-work-order','stock-subcontract-order'].includes(row.kind)) {
      result.push(productionAt(row,end,orders));
    } else if (row.kind==='stock-subcontract-purchase') {
      result.push(servicePurchaseAt(row,orders,end));
    } else if (row.kind==='stock-job-card' || row.kind==='stock-routing') {
      result.push(shopFloorAt(row,end));
    } else if (!financial && row.kind==='stock-bom' && row.secondary) {
      result.push({...row,secondary:row.secondary.map(({item,qty,type,lossPercent})=>({item,qty,type,lossPercent}))});
    } else if (['stock-purchase-receipt','stock-delivery-note'].includes(row.kind)) {
      result.push(fulfilmentAt(row,end,credits));
    } else if (row.kind === 'stock-voucher') {
      result.push(voucherAt(row,end,financial));
    } else if (!financial && row.kind==='stock-inventory-allocation') {
      // Warehouse operators need the physical tags but no private order
      // links, user identities or cancellation notes from the source.
      const {kind,code,ref,lineNo,date,item,location,inventoryDimensions,toInventoryDimensions}=row;
      if (!row.cancelled) result.push({kind,code,ref,lineNo,date,item,location,inventoryDimensions,toInventoryDimensions});
    } else if (row.kind === 'stock-shipment' || row.kind === 'stock-trip') {
      if (financial) result.push(shippingAt(row,end));
    } else if (row.kind === 'stock-request' && row.lines.some(line => line.links.some(link => link.date > end))) {
      result.push(updateProgress(row, row.lines.map(line => withLinks(line, line.links.filter(link => link.date <= end)))));
    } else if (!financial && row.kind === 'stock-item') {
      const {tariff,subcontract,...fields}=row;
      result.push(fields);
    } else if (!financial && row.kind === 'stock-warehouse') {
      const { phone, email, ...publicFields } = row;
      result.push(publicFields);
    } else result.push(row);
  }
  // A planning hold has no independent document identity. Avoid shadowing
  // the receipt or publishing the financial document number in other roles.
  for (const {kind,date,lines} of inspectionHolds(records,end)) result.push({kind,date,lines});
  return result;
}

export function stockDocument(body, data, context, ledger) {
  const { kind, values, version } = body ?? {};
  const financial = ['owner', 'accountant'].includes(context.role);
  if (typeof kind !== 'string' || !kind.startsWith('stock-') || !Number.isSafeInteger(version) ||
      version < 0 || !values || typeof values !== 'object' || Array.isArray(values)) fail('تعريف غير صالح');
  if (!financial && (context.role !== 'warehouse' || !['stock-request', 'stock-bundle', 'stock-quality', 'stock-batch'].includes(kind)))
    fail('ليست لديك صلاحية لهذه العملية');
  const id = code(body.code);
  const previous = data.professional.find(row => row.kind === kind && row.code === id);
  if (version !== (previous?.version ?? 0)) return null;
  let fields;
  switch (kind) {
    case 'stock-custom-fields':
      fields=stockCustomDefinition({code:id,values},context,previous);
      break;
    case 'stock-dimension-posting':
      fields=dimensionPostingRecord({...body,code:id},data,previous,context,ledger);
      break;
    case 'stock-inventory-dimension':
    case 'stock-inventory-allocation':
      fields=inventoryDimensionRecord({...body,code:id},data,previous,ledger);
      break;
    case 'stock-subcontract-purchase':
      fail('تُلغى أوامر التجميعات الفرعية من أمر التصنيع الرئيسي.');
      break;
    case 'stock-bom':
    case 'stock-supplier-quote':
      fields=supplyRecord(body,data,previous);
      break;
    case 'stock-standard-cost':
      fields = standardCostRecord({...body,code:id},data,previous,ledger,context);
      break;
    case 'stock-repost':
    case 'stock-closing':
    case 'stock-reposting-settings':
      fields = stockRepostingRecord({...body,code:id},data,previous,ledger,context);
      break;
    case 'stock-landed-cost':
      fields = stockLandedCostRecord(body,data,previous,ledger,context);
      break;
    case 'stock-product':
    case 'stock-price':
    case 'stock-coverage':
    case 'stock-split':
      fields = stockProductRecord(body,data,previous,ledger,context);
      break;
    case 'stock-shipment':
    case 'stock-trip':
      fields = stockShippingRecord(body,data,previous,ledger);
      break;
    case 'stock-alternative':
      fields = stockAlternativeRecord(body, data, previous);
      break;
    case 'stock-putaway':
      fields = stockPutawayRecord(body, data, previous, ledger);
      break;
    case 'stock-request':
      protectSupply(data.professional,previous,values.action,values.ref);
      if (values.action==='cancel' && data.professional.some(r=>r.kind==='stock-supplier-quote' &&
          !r.cancelled && r.request===id)) fail('ألغِ عروض الموردين المرتبطة بالطلب أولًا.');
      fields = materialRequest(values, data, previous, ledger);
      break;
    case 'stock-reorder':
      fields = reorderRule(values, data, previous);
      break;
    case 'stock-warehouse':
    case 'stock-warehouse-type':
      fields = stockWarehouseRecord(body, data, previous, context);
      break;
    default:
      if (kind==='stock-bundle' && previous && data.professional.some(row=>row.kind==='stock-split' &&
          !row.cancelled && [row.parentBundle,row.childBundle].includes(id)))
        fail('المستند مرتبط بمستند المخزون {ref}. افصل الارتباط أولًا.',{ref:id});
      if (previous?.posted && kind==='stock-bundle') fail('ألغِ الحركة الأصلية لإلغاء حزم التتبع المرتبطة بها.');
      fields = stockSetupKinds.has(kind) ? stockSetupRecord(body,data,previous,ledger,context)
        : stockToolRecord({ ...body, code: id }, data, previous, context, ledger);
  }
  const record = { ...fields, kind, code: id, version: version + 1 };
  if (kind==='stock-bundle' && record.cancelled)
    checkTracking(data.items,data.professional.filter(row=>row!==previous),ledger().materialMoves);
  if (kind === 'stock-request' && (record.reserved || values.action==='fulfill') || kind==='stock-quality' ||
      ['stock-bundle','stock-batch'].includes(kind) && data.professional.some(r=>
        r.kind==='stock-request' && r.reserved || ['stock-work-order','stock-subcontract-order'].includes(r.kind)))
    checkStockReservations([...data.professional.filter(row => row !== previous), record],
      ledger().inventory,ledger().materialMoves);
  return record;
}
