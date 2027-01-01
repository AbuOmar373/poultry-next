import {code,date,divRound,fail,moneyFor,quantity,scale,today,txt} from './engine.mjs';
import {checkMovementItem} from './items.mjs';
import {linkSalesOrder} from './stock-trade-orders.mjs';
import {checkMovementUnits} from './units.mjs';
import {validateInvoiceDate} from './sales-bulk.mjs';
import {inventoryTags} from './stock-inventory-dimensions.mjs';
import {rejectProduct,returnProducts,recoveredComponent} from './stock-contract-rejections.mjs';
import {openRework} from '../public/stock-contract-rejections.js';
import {servicePurchases,saveServicePurchases,cancelServicePurchases} from './stock-contract-purchases.mjs';
import {reserveTracking} from './stock-reserved-tracking.mjs';
import {baseCurrency,moneyScale} from '../public/base-currency.js';
import {splitQuantity,processed} from '../public/stock-production.js';
import {outputPlan,receiveOutputs} from './stock-outputs.mjs';
import {shopCost,correctiveCost,checkShopAction,saveShopFloor} from './stock-shop-floor.mjs';
import {freeComponents} from '../public/stock-assembly-available.js';
import {sourcingPlan,contractorEnd} from '../public/stock-plan-sourcing.js';
import {expandBom,assemblySequence} from '../public/stock-bom-parts.js';
import {assertSubassemblies,protectChild,cancellationTree,protectSupply} from './stock-subassemblies.mjs';
import {assemblyStock,withAssemblyInputs,productionIndex,trackingSlice} from '../public/stock-assembly-stock.js';

const work='stock-work-order',subcontract='stock-subcontract-order';
const isOrder=row=>row.kind===work || row.kind===subcontract;
const active=row=>['submitted','in_progress'].includes(row.status);
const decimal=n=>String(n/1000);
const units=x=>quantity(x,'الكمية',false);
const invalid=()=>fail('راجع بيانات أمر التصنيع أو التعاقد وقائمة المواد والمستودعات.');
const unavailable=()=>fail('هذه العملية غير متاحة في الحالة الحالية للأمر.');
const mismatch=()=>fail('استهلك أو أعد الدفعات والأرقام التسلسلية المحوّلة لهذا الأمر فقط.');
const exceeding=()=>fail('تجاوزت الكمية المتبقي من الأمر أو المواد المتاحة تحت التشغيل.');
const imprecise=()=>fail('كمية الإنتاج تعطي جزءًا من المادة يقل عن دقة وحدة المخزون. عدّل الكمية.');
const note=value=>txt(value,'الملاحظة',500,true);

// Use an exact BOM total on approval. On execution splitQuantity rounds
// cumulative shares, assigning the last thousandth exactly once.
function proportion(material,output,basis) {
  const amount=BigInt(material)*BigInt(output);
  if (amount%BigInt(basis)) imprecise();
  const qty=Number(amount/BigInt(basis));
  if (!Number.isSafeInteger(qty)) invalid();
  return units(decimal(qty));
}

function validateItem(data,item,qty,day) {
  const event={type:'stock_receipt',item,qty:decimal(qty),stockQty:decimal(qty),date:day};
  const master=checkMovementItem(event,data);
  if (master.wholeUnit && qty%1000) fail('يجب أن تكون الكمية بالوحدة الأساسية عددًا صحيحًا.');
  checkMovementUnits(event,master,data.units);
  return master.unit;
}

function plan(data,kind,v) {
  const day=date(v.date);
  validateInvoiceDate(data,day);
  const start=v.plannedStart?date(v.plannedStart):day;
  const end=v.plannedEnd?date(v.plannedEnd):start;
  if (start<day || end<start) fail('راجع تاريخ البدء ونهاية الإنتاج المخطط له.');
  const bomCode=code(v.bom);
  const bills=data.professional.filter(r=>r.kind==='stock-bom' && !r.cancelled);
  const bom=bills.find(r=>r.code===bomCode);
  if (!bom || bom.date>day || v.bomVersion!==undefined && v.bomVersion!==bom.version) invalid();
  const routing=kind===work && v.routing===undefined?bom.routing:v.routing;
  const route=routing && data.professional.find(r=>r.kind==='stock-routing' && r.code===code(routing));
  if (routing && (kind!==work || !route || route.disabled ||
      v.routingVersion!==undefined && v.routingVersion!==route.version)) invalid();
  const {skipTransfer=false,multiLevel=false,reserve=false,subassemblies=false}=v;
  if ([skipTransfer,multiLevel,reserve,subassemblies].some(flag=>typeof flag!=='boolean') ||
      kind!==work && (skipTransfer || multiLevel || subassemblies) ||
      subassemblies && (multiLevel || !bom.lines.some(l=>l.child))) invalid();
  const source=code(v.source),wip=skipTransfer?'':code(v.wip),target=code(v.target);
  if (wip===source || wip===target || [source,wip,target].some(id=>id && !data.locations.some(r=>r.code===id))) invalid();
  const qty=units(v.qty);
  const unit=validateItem(data,bom.item,qty,end);
  const parts=multiLevel ? expandBom(bills,bom,qty) :
    bom.lines.map(l=>({...l,qty:proportion(units(l.qty),qty,units(bom.qty))}));
  if (!parts?.length) imprecise();
  const lines=parts.map(l=>({item:l.item,qty:decimal(l.qty),unit:validateItem(data,l.item,l.qty,end),
    ...(l.child && {child:l.child})}));
  const rate=scale(v.rate==null || v.rate===''?'0':v.rate,4,'سعر الوحدة');
  const outputs=outputPlan(bom,qty,(item,amount)=>validateItem(data,item,amount,end),proportion);
  if (outputs.secondary?.some(product=>lines.some(l=>l.item===product.item))) invalid();
  return {...inventoryTags(v,data,true,v.action!=='draft'),date:day,plannedStart:start,plannedEnd:end,source,wip,target,bom:bom.code,bomVersion:bom.version,
    ...(subassemblies && {subassemblies}),...(data.items.find(i=>i.code===bom.item)?.wholeUnit && {wholeUnit:true}),
    ...outputs,...(route && {routing:route.code,routingVersion:route.version}),
    item:bom.item,unit,qty:decimal(qty),lines,note:note(v.note),rate:String(rate/10000),currency:baseCurrency(data),
    ...(kind===subcontract && {supplier:txt(v.supplier,'المورد',160)}),
    reserve,skipTransfer,multiLevel,status:v.action==='draft'?'draft':'submitted',operations:[]};
}

// The pool belongs to an order, even if several orders use the same WIP or
// supplier warehouse. A return/receipt cannot take another order's serials.
function updatePool(pool,rows,incoming) {
  for (const {batch,qty,serials} of rows ?? []) {
    let lot=pool.get(batch);
    if (!lot) {
      lot={batch,qty:0,serials:new Set()};
      pool.set(batch,lot);
    }
    lot.qty+=incoming?units(qty):-units(qty);
    if (lot.qty<0) mismatch();
    for (const serial of serials) {
      if (incoming) {
        if (lot.serials.has(serial)) mismatch();
        lot.serials.add(serial);
      } else if (!lot.serials.delete(serial)) mismatch();
    }
    if (lot.serials.size && lot.serials.size*1000!==lot.qty) mismatch();
  }
}

function progress(row) {
  let transferred=0,produced=0,returned=0,loss=0,rejected=0,rejectedReturned=0,goodReturned=0;
  const other=row.secondary?.map(()=>({produced:0,loss:0}));
  const totals=row.lines.map(()=>({transferred:0,consumed:0,returned:0,pool:new Map()}));
  for (const op of row.operations) {
    if (op.cancelled) continue;
    const incoming=op.action==='transfer',receipt=op.action==='receive';
    const recovery=['return-rejected','return-products'].includes(op.action);
    const key=incoming?'transferred':receipt || recovery?'consumed':'returned';
    if (incoming) transferred+=units(op.qty);
    else if (recovery) {
      const accepted=quantity(op.goodQty ?? 0);
      produced-=accepted;
      goodReturned+=accepted;
      rejectedReturned+=units(op.qty)-accepted;
      for (const product of op.secondary ?? []) {
        const index=row.secondary.findIndex(l=>l.item===product.item);
        other[index].produced-=quantity(product.goodQty);
      }
    }
    else if (receipt) {
      rejected+=quantity(op.rejectedQty ?? '0');
      produced+=quantity(op.goodQty ?? op.qty);
      loss+=quantity(op.lossQty ?? '0');
      op.secondary?.forEach((product,index)=>{
        other[index].produced+=quantity(product.goodQty);
        other[index].loss+=quantity(product.lossQty);
      });
    }
    else returned+=units(op.qty);
    op.lines.forEach((line,i)=>{
      const tally=totals[i];
      tally[key]+=(recovery?-1:1)*units(line.qty);
      if (!row.skipTransfer) updatePool(tally.pool,line.tracking,incoming || recovery);
    });
  }
  const lines=row.lines.map(({tracking:prior,...line},i)=>{
    const {transferred,consumed,returned,pool}=totals[i];
    const tracking=[...pool.values()].filter(r=>r.qty).map(r=>({batch:r.batch,serials:[...r.serials],qty:decimal(r.qty)}));
    if (tracking.length && tracking.reduce((n,r)=>n+units(r.qty),0)!==transferred-consumed-returned) mismatch();
    return {...line,transferred:decimal(transferred),consumed:decimal(consumed),returned:decimal(returned),
      ...(tracking.length && {tracking})};
  });
  const pending=rejected-rejectedReturned;
  const status=!pending && produced+loss===units(row.qty)?'completed':transferred || produced || loss?'in_progress':'submitted';
  return {...row,lines,status:row.status==='draft'?'draft':status,
    processed:decimal(produced+loss+pending),lossQty:decimal(loss),
    ...(row.kind===subcontract && {goodReturned:decimal(goodReturned),rejectedQty:decimal(rejected),rejectedReturned:decimal(rejectedReturned),pendingRejected:decimal(pending)}),
    ...(other && {secondary:row.secondary.map((l,i)=>({...l,produced:decimal(other[i].produced),lossQty:decimal(other[i].loss)}))}),
    transferred:decimal(transferred),produced:decimal(produced),returned:decimal(returned)};
}

export function productionAt(row,end,orders) {
  if (row.date>end) return;
  row=withAssemblyInputs(row,orders,end);
  const operations=row.operations.filter(op=>op.date<=end);
  if (operations.length===row.operations.length) return row;
  // A partial snapshot must not authorize actions against hidden operations.
  const {reason,...visible}=row;
  return {...progress({...visible,operations}),version:0,futureActivity:true,...(row.cancelled && {status:'cancelled'})};
}

// Warehouse users can plan with held materials, but must never receive an
// order, supplier, fee, invoice, reference, user name or free-text field.
export function productionHoldAt(row,end,orders) {
  if (!isOrder(row) || row.cancelled || row.status==='draft') return;
  const snapshot=productionAt(row,end,orders);
  if (!snapshot) return;
  const {date,source,wip,target,item,qty,status,reserve,produced,lines,operations,skipTransfer}=snapshot;
  return {kind:'stock-production-hold',date,source,wip,target,item,qty,status,reserve,produced,skipTransfer,
    processed:snapshot.processed,lossPercent:snapshot.lossPercent,wholeUnit:row.wholeUnit,
    ...(row.secondary && {secondary:row.secondary.map(({item,qty,lossPercent,wholeUnit})=>({item,qty,lossPercent,wholeUnit}))}),
    lines:lines.map(({item,qty,transferred,consumed,returned,tracking,receipts})=>({item,qty,transferred,consumed,returned,tracking,receipts})),
    operations:operations.filter(op=>!op.cancelled).map(({date,action,qty,lines,reworkQty,rejectedQty,releasedReworkQty})=>({
      date,action,qty,...(reworkQty && {reworkQty}),...(rejectedQty && {rejectedQty}),
      ...(releasedReworkQty && {releasedReworkQty}),lines:lines.map(({qty,tracking})=>({qty,...(tracking && {tracking})})),
    }))};
}

export function productionRefs(row) {
  if (!isOrder(row) || row.cancelled) return [];
  return row.operations.flatMap(op=>op.cancelled?[]:op.refs);
}

export function productionHolds(row,orders) {
  if (!isOrder(row) || !(active(row) || row.status==='stopped')) return [];
  const held=[];
  row=withAssemblyInputs(row,orders);
  for (const [index,line] of row.lines.entries()) {
    const sent=row.skipTransfer?quantity(line.consumed):quantity(line.transferred)-quantity(line.returned);
    const pending=quantity(line.qty)-sent;
    const balance=sent-quantity(line.consumed);
    if (balance>0) held.push({item:line.item,location:row.wip,qty:balance,reservedQty:decimal(balance),tracking:line.tracking});
    if (row.reserve && pending>0 && active(row)) {
      const supply=assemblyStock(row,index);
      const qty=supply?.qty ?? pending;
      if (qty) held.push({item:line.item,location:row.source,qty,reservedQty:decimal(qty),
        ...(supply?.tracking.length && {tracking:supply.tracking})});
    }
  }
  return held;
}

function conversionCost(data,row,v,qty) {
  const company=data.professional.find(r=>r.kind==='company');
  const expenseAccount=company?.serviceExpenseAccount || company?.defaultExpenseAccount || '513';
  const unitRate=BigInt(scale(row.rate,4,'سعر الوحدة'));
  const currency=moneyScale(data);
  const total=q=>divRound(BigInt(q)*unitRate*BigInt(currency),10000000n);
  const credit=openRework(row);
  const done=processed(row)+credit;
  qty-=Math.min(credit,qty);
  // Round the cumulative fee, so splitting a run cannot lose a minor unit.
  const cost=v.extra==null || v.extra==='' ? total(done+qty)-total(done) : moneyFor(data)(v.extra);
  const extra=String(cost/currency);
  moneyFor(data)(extra);
  return {extra,expenseAccount};
}

function buildOperation(data,row,v,actor) {
  const day=date(v.date);
  validateInvoiceDate(data,day);
  const last=row.operations.findLast(op=>!op.cancelled);
  if (day<(last?.date ?? row.date)) fail('تاريخ الحركة يسبق الأمر أو آخر عملية معتمدة له.');
  if (row.currency!==baseCurrency(data) && row.rate!=='0') invalid();
  const qty=v.action==='return-products'?quantity(v.qty ?? '0')+quantity(v.rejectedQty ?? '0'):units(v.qty);
  const external=row.kind===subcontract;
  const ref=(external?'SC-':'WO-')+row.code+'-'+String(row.operations.length+1).padStart(6,'0');
  const operation={action:v.action,date:day,qty:decimal(qty),ref,actor,note:note(v.note)};
  const validate=(item,n)=>validateItem(data,item,n,day);
  validate(row.item,qty);
  if (['return-rejected','return-products'].includes(v.action)) return returnProducts(data,row,v,operation,validate);
  const rejection=rejectProduct(data,row,v,operation,validate);
  const planned=units(row.qty);
  const staged=quantity(row.transferred)-quantity(row.returned);
  const produced=processed(row);
  const incoming=v.action==='transfer',receipt=v.action==='receive';
  if (row.skipTransfer && !receipt) unavailable();
  const available=row.skipTransfer?planned-produced:incoming?planned-staged:staged-produced;
  if (qty>available) exceeding();
  const allocations=new Map();
  if (v.lines!==undefined) {
    if (!Array.isArray(v.lines) || v.lines.length>row.lines.length) invalid();
    for (const l of v.lines) {
      const item=code(l?.item);
      if (allocations.has(item) || !row.lines.some(line=>line.item===item)) invalid();
      allocations.set(item,l);
    }
  }
  const fields={date:day,note:operation.note || row.code};
  const conversion={voucher:ref,purpose:external?'subcontract':'manufacture'};
  const events=[];
  operation.lines=row.lines.map((line,i)=>{
    const amount=splitQuantity(row,line,v.action,qty);
    const sent=quantity(line.transferred)-quantity(line.returned);
    const left=incoming?units(line.qty)-sent:(row.skipTransfer?units(line.qty):sent)-quantity(line.consumed);
    // Don't post a partial kit that leaves zero of a component for the final receipt.
    if (!amount || amount>left || (qty<available && amount===left)) imprecise();
    const selected=allocations.get(line.item);
    if (selected?.qty!==undefined && units(selected.qty)!==amount) invalid();
    const tracking=reserveTracking(row,line,selected?.tracking,amount,data);
    const component={item:line.item,qty:decimal(amount),...(tracking && {tracking})};
    const refLine=ref+'-'+String(i+1).padStart(3,'0');
    events.push({...fields,...component,ref:refLine,location:incoming || row.skipTransfer?row.source:row.wip,
      ...(receipt?{type:'stock_issue',conversion}:{type:'transfer',postedProductionTransfer:true,to:incoming?row.wip:row.source})});
    return component;
  });
  if (receipt) {
    const rework=Math.min(openRework(row),qty);
    if (rework) operation.reworkQty=decimal(rework);
    const output=receiveOutputs(data,row,v,qty,operation,validate);
    if (rejection && output.some(o=>o.location===rejection.location)) invalid();
    const {extra:base,expenseAccount}=conversionCost(data,row,v,qty);
    const costs=external?null:shopCost(data,row,day,qty);
    let extra=base;
    if (costs!==null) {
      const money=moneyFor(data);
      operation.shopCost=costs;
      const correction=correctiveCost(data,row,day,qty);
      if (correction!==null) operation.correctiveCost=correction;
      operation.additionalCost=base;
      extra=String((money(costs)+money(base))/moneyScale(data));
      money(extra);
    }
    operation.extra=extra;
    for (const {allocation,...product} of output)
      events.push({...fields,...product,type:'stock_receipt',conversion:{...conversion,allocation}});
    if (quantity(operation.goodQty)) {
      events.push({...fields,ref,type:'stock_receipt',item:row.item,qty:operation.goodQty,location:row.target,
        ...(operation.tracking && {tracking:operation.tracking}),conversion:{...conversion,share:100000,
          ...(output.length && {balance:true}),...(extra!=='0' && {extra,expenseAccount})}});
    } else {
      // No fictitious receipt on total loss. The unallocated material cost
      // remains in the stock adjustment account and actual expenses stand.
      events.at(-1).conversion={...events.at(-1).conversion,closeLoss:true};
    }
    if (rejection) {
      for (const line of operation.lines) recoveredComponent(data,line,operation,0,quantity(operation.rejectedQty),validate);
      events.push(rejection);
    }
    if (external && extra!=='0') {
      operation.expenseRef=ref+'-FEE';
      operation.supplierBill=txt(v.supplierBill,'رقم فاتورة المورد',80,true);
      events.push({...fields,ref:operation.expenseRef,type:'expense',admin:'yes',costItemId:'services',
        amount:extra,party:row.supplier,supplierBill:operation.supplierBill});
    } else if (v.supplierBill) invalid();
  } else if (v.supplierBill || v.tracking?.length || v.extra && Number(v.extra)!==0 || v.secondary || v.lossQty) invalid();
  // Transfers, returns of unused materials and WIP issues retain the
  // component dimensions. Only finished goods change to the output values.
  if (row.inventoryDimensions || row.toInventoryDimensions) {
    const output={...row.inventoryDimensions,...row.toInventoryDimensions};
    for (const event of events) {
      if (event.type==='stock_receipt') event.inventoryDimensions=output;
      else if (event.type==='stock_issue' || event.type==='transfer') event.inventoryDimensions=row.inventoryDimensions;
    }
  }
  operation.refs=events.map(e=>e.ref);
  return {events,operation};
}

// One transaction owns the whole order tree. Work from the leaves up so
// every scheduled parent sees its children's slots, including shared routes.
async function submitOrders(fields,id,kind,version,data,{role,actor,write,productionStock,subcontractVersions}) {
  const bills=data.professional.filter(r=>r.kind==='stock-bom' && !r.cancelled);
  const bom=bills.find(r=>r.code===fields.bom);
  const state=fields.skipAvailable || fields.includeIncoming?productionStock(fields.date):
    {items:data.items,stockRecords:data.professional};
  const nodes=fields.subassemblies || fields.includeIncoming?
    sourcingPlan(state,bills,bom,units(fields.qty),{...fields,subassemblies:!!fields.subassemblies}):
    [{index:0,bill:bom,depth:0,children:[],covered:[],incoming:[]}];
  if (!nodes) fail('راجع كميات القوائم الفرعية وتسلسلها. لا يمكن إنشاء أكثر من 100 أمر فرعي دفعة واحدة.');
  let childNumber=0,contractNumber=0;
  const codes=nodes.map(({index,product,subcontract:vendor})=>{
    if (!index) return id;
    const number=product?product.number:vendor?++contractNumber:++childNumber;
    return id.slice(0,34)+(product?'-F':vendor?'-C':'-S')+String(number).padStart(3,'0');
  });
  const taken=new Set(data.professional.filter(isOrder).map(r=>r.code));
  const planOrders=nodes.filter(n=>n.product?.number).map(n=>codes[n.index]);
  const orders=nodes.map(({bill,index,product,parents,depth,qty,required,children,covered,incoming,
    shortfalls=[],subcontract:vendor,subcontractVersion})=>{
    const code=codes[index];
    if (index && (taken.has(code) || code===id)) fail('رقم مستند مكرر: {ref}',{ref:code});
    if (index && !product && subcontractVersions && subcontractVersions[bill.item]!==subcontractVersion)
      fail('تغيّرت إعدادات المقاول. حدّث الخطة وراجع الإسناد قبل الاعتماد.');
    if (vendor && (Number(vendor.rate) && vendor.currency!==fields.currency ||
        data.professional.some(r=>r.kind==='stock-warehouse' && r.code===vendor.warehouse && (r.isRejected || r.isGroup)) ||
        vendor.warehouse===fields.source))
      fail('راجع اسم المقاول ومستودع العهدة وعملة الأجرة.');
    const type=index?(vendor?subcontract:work):kind;
    const child=index && progress(plan(data,type,{action:'submit',date:fields.date,plannedStart:fields.plannedStart,
      inventoryDimensions:fields.inventoryDimensions,toInventoryDimensions:product?fields.toInventoryDimensions:undefined,
      source:fields.source,wip:vendor?.warehouse ?? fields.wip,target:product?.target ?? fields.source,
      skipTransfer:vendor?false:fields.skipTransfer,supplier:vendor?.supplier,reserve:fields.reserve,
      bom:bill.code,qty:decimal(qty),rate:vendor?.rate ?? product?.rate,subassemblies:!vendor && !!children.length}));
    const order={...(child || fields),kind:type,code,version:index?1:version+1,updatedBy:actor};
    if (index) {
      order.rootOrder=id;
      if (product) order.planLeader=id;
      else {
        order.allocations=parents.map(p=>({parent:codes[p.index],qty:decimal(p.qty)}));
        order.parentOrders=order.allocations.map(a=>a.parent);
        order.parentOrder=order.parentOrders[0];
        order.requiredQty=decimal(required);
        order.depth=depth;
        if (vendor) {
          order.leadDays=vendor.leadDays;
          order.subcontractVersion=subcontractVersion;
        }
      }
    } else if (planOrders.length) order.planOrders=planOrders;
    for (const {item,qty} of shortfalls) {
      if (order.reserve) exceeding();
      const line=order.lines.find(l=>l.item===item);
      if (!line) invalid();
      if (incoming.some(i=>i.item===item)) line.uncovered=decimal(qty);
    }
    for (const {item,qty,tracking} of covered) {
      const line=order.lines.find(l=>l.item===item);
      if (!line) invalid();
      line.fromStock=decimal(qty);
      if (tracking) {
        if (tracking.reduce((sum,t)=>sum+units(t.qty),0)!==qty) invalid();
        line.stockTracking=tracking;
      }
    }
    for (const {item,kind,code,index,date,offset,qty} of incoming) {
      const line=order.lines.find(l=>l.item===item);
      if (!line) invalid();
      (line.incoming ??= []).push({kind,code,index,date,offset:decimal(offset),qty:decimal(qty)});
      order.includeIncoming=true;
    }
    if (children.length) {
      order.childOrders=children.map(i=>codes[i]);
      for (const i of children) {
        const line=order.lines.find(l=>l.child===nodes[i].bill.code);
        if (!line) invalid();
        line.childOrder=codes[i];
        if (nodes[i].subcontract) line.childOrderKind=subcontract;
      }
    }
    return order;
  });
  const purchases=servicePurchases(orders,data.professional,child=>conversionCost(data,child,{},units(child.qty)).extra);
  const professional=data.professional.filter(r=>r.kind!==kind || r.code!==id);
  const ends=[];
  for (const {index:i} of assemblySequence(nodes)) {
    const order=orders[i];
    const after=nodes[i].children.map(n=>ends[n]).filter(Boolean).sort().at(-1);
    if (after) {
      order.dependencyEnd=after;
      order.plannedStart=after.slice(0,10);
      if (order.plannedEnd<order.plannedStart) order.plannedEnd=order.plannedStart;
    }
    professional.push(order);
    if (nodes[i].subcontract) {
      ends[i]=contractorEnd(after || order.plannedStart+'T00:00',order.leadDays);
      if (!ends[i]) invalid();
      order.plannedEnd=date(ends[i].slice(0,10));
    } else if (order.routing) {
      const route=professional.find(r=>r.kind==='stock-routing' && r.code===order.routing);
      order.routingVersion=route.version;
      const routing=await saveShopFloor({kind:'stock-routing',code:route.code,version:route.version,
        values:{action:'schedule',order:order.code,prefix:order.code,start:after || order.plannedStart+'T00:00',auto:true}},
        {...data,professional},{role,actor,write:async(record,action)=>{
          if (record.kind==='stock-routing') professional[professional.indexOf(route)]=record;
          else professional.push(record);
          await write(record,action,true);
        }});
      if (!routing) unavailable();
      const run=routing.runs.at(-1);
      order.plannedStart=run.start.slice(0,10);
      order.plannedEnd=run.end.slice(0,10);
      ends[i]=run.end;
    } else ends[i]=after;
    if (i) await write(order,'submit',true);
  }
  await saveServicePurchases(purchases,orders,write);
  return orders[0];
}

export async function saveProduction(body,data,{role,actor,post,cancel,write,productionStock}) {
  if (!['owner','accountant'].includes(role)) fail('ليست لديك صلاحية لهذه العملية');
  const {kind,version,values:v}=body;
  const id=code(body.code);
  if (!isOrder(body) || !v || typeof v!=='object' || Array.isArray(v) || id.length>39 ||
      !Number.isSafeInteger(version) || version<0) invalid();
  const row=data.professional.find(r=>r.kind===kind && r.code===id);
  if (version!==(row?.version ?? 0)) return null;
  if (row?.cancelled || row?.status==='closed') unavailable();
  const save=async fields=>{
    const record={...fields,code:id,kind,version:version+1,updatedBy:actor};
    await write(record,v.action);
    return record;
  };
  if (['draft','submit'].includes(v.action)) {
    if (row && row.status!=='draft') unavailable();
    const fields=progress(plan(data,kind,v));
    if (kind===work) linkSalesOrder(fields,v,data);
    else if (v.salesOrder!==undefined) invalid();
    const {combineSubassemblies=true,skipAvailable=false,includeIncoming=false,additionalProducts=[],
      subcontractMode='auto',subcontractVersions}=v;
    if (typeof includeIncoming!=='boolean' || !['auto','internal'].includes(subcontractMode) ||
        !fields.subassemblies && (v.subcontractMode!==undefined || subcontractVersions!==undefined) ||
        subcontractVersions!==undefined && (!subcontractVersions || typeof subcontractVersions!=='object' ||
          Array.isArray(subcontractVersions))) invalid();
    if (includeIncoming) fields.includeIncoming=true;
    if (typeof combineSubassemblies!=='boolean' || typeof skipAvailable!=='boolean' ||
        !Array.isArray(additionalProducts) || additionalProducts.length>20 ||
        !fields.subassemblies && (v.combineSubassemblies!==undefined || skipAvailable && !includeIncoming || additionalProducts.length)) invalid();
    if (fields.subassemblies) {
      const finished=new Set([fields.item]);
      fields.combineSubassemblies=combineSubassemblies;
      fields.skipAvailable=skipAvailable || includeIncoming;
      fields.subcontractMode=subcontractMode;
      fields.additionalProducts=additionalProducts.map(p=>{
        if (!p || typeof p!=='object' || Array.isArray(p)) invalid();
        const next=plan(data,work,{action:v.action,date:fields.date,plannedStart:fields.plannedStart,
          inventoryDimensions:fields.inventoryDimensions,toInventoryDimensions:fields.toInventoryDimensions,
          source:fields.source,wip:fields.wip,target:p.target,skipTransfer:fields.skipTransfer,
          bom:p.bom,bomVersion:p.bomVersion,qty:p.qty,rate:p.rate});
        if (finished.has(next.item)) invalid();
        finished.add(next.item);
        const {bom,bomVersion,qty,target,rate}=next;
        return {bom,bomVersion,qty,target,rate};
      });
    }
    if (v.action==='submit' && (fields.routing || fields.subassemblies || includeIncoming))
      return save(await submitOrders(fields,id,kind,version,data,{role,actor,write,productionStock,subcontractVersions}));
    return save(fields);
  }
  if (!row) unavailable();
  protectSupply(data.professional,row,v.action);
  protectChild(data,row,v.action);
  if (kind===work) checkShopAction(data,row,v.action);
  const last=row.operations.findLast(op=>!op.cancelled);
  if (v.action==='cancel') {
    if (last) fail('اعكس حركات التنفيذ بالترتيب من الأحدث قبل إلغاء الأمر.');
    const reason=txt(v.reason,'سبب الإلغاء',500);
    for (const child of cancellationTree(data,row)) {
      protectSupply(data.professional,child,'cancel');
      checkShopAction(data,child,'cancel');
      await write({...child,status:'cancelled',cancelled:true,reason,version:child.version+1,updatedBy:actor},'cancel',true);
    }
    await cancelServicePurchases(row,data.professional,reason,actor,write);
    return save({...row,status:'cancelled',cancelled:true,reason});
  }
  if (v.action==='stop' && active(row)) return save({...row,status:'stopped'});
  if (v.action==='resume' && row.status==='stopped') return save(progress(row));
  if (active(row) && ['reserve','release'].includes(v.action)) {
    const reserve=v.action==='reserve';
    if (reserve===row.reserve || quantity(row.transferred)-quantity(row.returned)>=quantity(row.qty)) unavailable();
    if (reserve && row.lines.some(line=>line.uncovered)) {
      // Pending supply is never counted as on hand. When reserving later,
      // exclude this order's already allocated lots before filling the gap.
      const day=today(),state=productionStock(day);
      state.stockRecords=state.stockRecords.map(r=>r.kind===kind && r.code===id?{...r,reserve:true}:r);
      const stock=freeComponents(state,row.source,day,day>row.plannedStart?day:row.plannedStart);
      const lines=row.lines.map(line=>{
        if (!line.uncovered) return line;
        const {uncovered,...rest}=line;
        const qty=quantity(uncovered);
        if ((stock.available.get(line.item) ?? 0)<qty) exceeding();
        const selection=stock.tracking.get(line.item);
        const arrival=state.materialMoves.reduce((latest,m)=>m.item===line.item &&
          (m.location===row.source || m.to===row.source) && m.date>latest && m.date<=day?m.date:latest,row.date);
        return {...rest,supplement:{date:arrival,qty:uncovered,
          ...(selection && {tracking:trackingSlice(selection,0,qty)})}};
      });
      return save({...row,reserve,lines});
    }
    return save({...row,reserve});
  }
  if (v.action==='close' && ['in_progress','stopped'].includes(row.status)) {
    if (quantity(row.pendingRejected ?? 0) || !processed(row) || !row.skipTransfer && quantity(row.transferred)!==processed(row)+quantity(row.returned))
      fail('أكمل إنتاج جزء من الأمر وأعد المواد غير المستهلكة قبل الإقفال.');
    return save({...row,status:'closed'});
  }
  if (v.action==='reverse') {
    if (!last || last.ref!==v.ref || row.status==='stopped')
      fail('اعكس آخر حركة معتمدة أولًا بعد استئناف الأمر.');
    validateInvoiceDate(data,last.date);
    const reason=txt(v.reason,'سبب الإلغاء',500);
    const refs=new Set(last.refs);
    const targets=data.events.filter(e=>!e.voided && refs.has(e.ref));
    if (targets.length!==refs.size) invalid();
    await cancel(targets,reason,id);
    const operations=row.operations.map(o=>o===last?{...o,cancelled:true,reason,cancelledBy:actor}:o);
    return save(progress({...row,operations}));
  }
  if (v.action==='return-products') {
    if (kind!==subcontract || !active(row) && row.status!=='completed') unavailable();
    if (quantity(v.qty ?? 0)) {
      protectChild(data,row,'reverse');
      // A receipt already promised to another plan cannot be withdrawn
      // under its outstanding allocations.
      protectSupply(data.professional,row,'cancel');
    }
  } else if (!active(row) || !['transfer','receive','return','return-rejected'].includes(v.action)) unavailable();
  if (!['return','return-rejected','return-products'].includes(v.action)) assertSubassemblies(data,row,date(v.date));
  const {events,operation}=buildOperation(data,row,v,actor);
  const next=progress({...row,currency:baseCurrency(data),operations:[...row.operations,operation]});
  if (row.reserve && next.lines.some(l=>l.childOrder || l.stockTracking || l.incoming)) {
    const orders=productionIndex(data.professional);
    const view=withAssemblyInputs(next,orders);
    if (view.lines.some((line,i)=>assemblyStock(view,i)?.invalid))
      fail('استخدم دفعات التجميعة الفرعية وأرقامها المحجوزة لهذا الأمر.');
  }
  await post(events);
  return save(next);
}
