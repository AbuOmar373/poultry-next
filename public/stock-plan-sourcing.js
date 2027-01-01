import { minorUnits } from './invoice-currency.js';
import { assemblyPlan, expandBom } from './stock-bom-parts.js';
import { freeComponents } from './stock-assembly-available.js';
import { trackingSlice } from './stock-assembly-stock.js';
import { productionPlan } from './stock-production.js';
import { heldUnits } from './stock-reservations.js';
import {salesOrder,purchaseOrder,openOrder} from './stock-trade-orders.js';

const units=v=>minorUnits(v,3) ?? 0;
const order=r=>r.kind==='stock-work-order' || r.kind==='stock-subcontract-order';
const key=(row,index)=>JSON.stringify([row.kind,row.code,index]);
const amount=(map,item,n)=>map.set(item,(map.get(item) ?? 0)+n);

export function incomingReady(row) {
  return row.lines.every(l=>!l.incoming || l.incoming.every(s=>units(s.received)>=units(s.qty)));
}

export function contractorEnd(start,leadDays) {
  const date=new Date(start+'Z');
  if (!Number.isFinite(date.getTime())) return;
  date.setUTCDate(date.getUTCDate()+leadDays);
  return date.toISOString().slice(0,16);
}

// Each promise covers a fixed interval of actual receipts. Earlier deliveries
// and existing claims stay in their original positions when a plan is voided.
function promises(records,source,until,stock) {
  const claims=new Map(),demand=new Map(),sources=[];
  for (const row of records) {
    if (!order(row) || row.cancelled || row.status==='draft') continue;
    for (const line of row.lines) for (const part of line.incoming ?? []) {
      const id=key(part,part.index);
      if (!claims.has(id)) claims.set(id,[]);
      claims.get(id).push([units(part.offset),units(part.offset)+units(part.qty)]);
    }
  }
  function add(row,index,item,date,received,total) {
    if (!date || date>until || received>=total) return;
    const pending=(claims.get(key(row,index)) ?? []).sort(([a],[b])=>a-b);
    let offset=received;
    for (const [start,end] of [...pending,[total,total]]) {
      const qty=Math.min(start,total)-offset;
      if (qty>0) sources.push({kind:row.kind,code:row.code,index,item,date,qty,offset});
      offset=Math.max(end,offset);
    }
  }
  for (const row of records) {
    if (row.cancelled || row.date>until) continue;
    if ((row.kind===purchaseOrder || row.kind===salesOrder) && openOrder(row)) {
      row.lines.forEach((line,index)=>{
        const due=line.dueDate ?? row.dueDate;
        if (line.location!==source || due>until) return;
        if (row.kind===purchaseOrder) add(row,index,line.item,due,units(line.fulfilled),units(line.qty));
        else amount(demand,line.item,Math.max(0,units(line.remaining)-units(line.reservedQty)));
      });
    }
    if (row.kind==='stock-request' && ['submitted','partial'].includes(row.status) && row.requiredBy<=until) {
      row.lines.forEach((line,i)=>{
        const filled=units(line.fulfilled);
        if ((row.purpose==='purchase' && line.location===source) ||
            (row.purpose==='transfer' && line.to===source))
          add(row,i,line.item,row.requiredBy,filled,units(line.qty));
        if (row.purpose!=='purchase' && line.location===source)
          amount(demand,line.item,Math.max(0,units(line.qty)-filled-heldUnits(row,line)));
      });
    }
    if (!order(row) || !['submitted','in_progress'].includes(row.status)) continue;
    const plan=productionPlan(row,'9999-12-31');
    // Generated children already supply their own parent(s).
    if (!row.parentOrder && row.target===source && plan?.output>0) {
      const received=units(row.produced);
      add(row,0,row.item,row.plannedEnd,received,received+plan.output);
    }
    if (row.source!==source || row.plannedStart>until || row.reserve) continue;
    for (const line of row.lines) {
      const used=row.skipTransfer?units(line.consumed):units(line.transferred)-units(line.returned);
      // Only the received part of a dedicated supply can appear in free stock.
      const ready=line.receipts?line.receipts.reduce((n,r)=>n+units(r.qty),units(line.uncovered)):units(line.qty);
      amount(demand,line.item,Math.max(0,Math.min(ready,units(line.qty))-used));
    }
  }
  const byItem=new Map();
  sources.sort((a,b)=>a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) ||
    a.code.localeCompare(b.code,'en') || a.index-b.index || a.offset-b.offset);
  for (const promise of sources) {
    if (!byItem.has(promise.item)) byItem.set(promise.item,[]);
    byItem.get(promise.item).push(promise);
  }
  // Open demand that has no physical hold still counts against projection.
  for (const [item,n] of demand) {
    const free=stock.available.get(item) ?? 0;
    stock.available.set(item,Math.max(0,free-n));
    let left=n-free;
    for (const part of byItem.get(item) ?? []) {
      if (left<=0) break;
      const used=Math.min(part.qty,left);
      part.qty-=used;
      part.offset+=used;
      left-=used;
    }
  }
  return byItem;
}

function singleOrder(bills,bom,qty,multiLevel) {
  if (!bom || !Number.isSafeInteger(qty) || qty<=0) return null;
  const raw=multiLevel?expandBom(bills,bom,qty):null;
  if (multiLevel && !raw) return null;
  return [{bill:bom,index:0,product:{number:0,qty},qty,required:qty,depth:0,parents:[],children:[],covered:[],raw}];
}

// Server and preview use the same dated projection. First allocate all
// intermediate goods, then cover the ordinary raw inputs of surviving orders.
export function sourcingPlan(state,bills,bom,qty,settings) {
  const {source,date,plannedStart,includeIncoming,subcontractMode}=settings;
  const deduct=includeIncoming || settings.skipAvailable;
  const stock=deduct?freeComponents(state,source,date,plannedStart || date):{available:new Map(),tracking:new Map()};
  const supplies=includeIncoming?promises(state.stockRecords,source,plannedStart || date,stock):new Map();
  const available=new Map(stock.available);
  for (const [item,parts] of supplies) for (const p of parts) amount(available,item,p.qty);
  const separate=settings.subassemblies!==false;
  const nodes=separate?assemblyPlan(bills,bom,qty,state.items,{...settings,skipAvailable:deduct,available}):
    singleOrder(bills,bom,qty,settings.multiLevel);
  if (!nodes) return null;
  const defaults=new Map(state.stockRecords.filter(r=>r.kind==='stock-item').map(r=>[r.code,r]));
  const consumed=new Map();
  function allocate(node,item,required,raw) {
    const free=Math.min(required,stock.available.get(item) ?? 0);
    stock.available.set(item,(stock.available.get(item) ?? 0)-free);
    let left=required-free;
    for (const part of supplies.get(item) ?? []) {
      if (!left) break;
      const take=Math.min(left,part.qty);
      if (!take) continue;
      node.incoming.push({...part,qty:take});
      part.offset+=take;
      part.qty-=take;
      left-=take;
    }
    // Raw input shortfalls are ordinary stock requirements. A reservation
    // still requires on-hand coverage for every unit without a firm source.
    const n=consumed.get(item) ?? 0;
    consumed.set(item,n+free);
    if (left) node.shortfalls.push({item,qty:left});
    if (raw && left+free===required) return;
    if (free) {
      const tracking=stock.tracking.get(item);
      node.covered.push({item,qty:free,...(tracking && {tracking:trackingSlice(tracking,n,free)})});
    }
  }
  for (const node of nodes) {
    const config=defaults.get(node.bill.item);
    if (!node.product) {
      node.subcontractVersion=config?.version ?? 0;
      if (subcontractMode!=='internal') node.subcontract=config?.subcontract;
    }
    const covered=node.covered;
    node.covered=[];
    node.incoming=[];
    node.shortfalls=[];
    for (const {item,qty} of covered) allocate(node,item,qty,false);
  }
  if (includeIncoming) for (const node of nodes) {
    const lines=node.raw ?? node.bill.lines;
    for (const line of lines) {
      if (separate && line.child) continue;
      let need=line.qty;
      if (!node.raw) {
        const value=BigInt(units(line.qty))*BigInt(node.qty),basis=BigInt(units(node.bill.qty));
        if (!basis || value%basis) return null;
        need=Number(value/basis);
      }
      if (!Number.isSafeInteger(need) || need<=0) return null;
      allocate(node,line.item,need,true);
    }
  }
  return nodes;
}
