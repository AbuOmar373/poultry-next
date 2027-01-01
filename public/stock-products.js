import { minorUnits } from './invoice-currency.js';
import { movementKey, stockTrace, batchStatus } from './stock-trace.js';
import { stockReport } from './stock-reports.js';
import { heldUnits, pickedUnits } from './stock-reservations.js';
import { stockPriceCurrencies } from './stock-pricing.js';
import { productionPlan,productionTracking } from './stock-production.js';

const key = (a,b) => JSON.stringify([a,b]);
const units = value => minorUnits(value,3) ?? 0;
const days = (a,b) => (Date.parse(b)-Date.parse(a))/86400000;
const index = records => new Map(records.map(row=>[row.code,row]));
const byKind = (state,kind) => state.stockRecords.filter(row=>row.kind==='stock-'+kind && !row.cancelled);
const orderRoute=kind=>kind==='stock-work-order'?'work-order':kind==='stock-subcontract-order'?'subcontracting-order':undefined;

// Each line delivered before billing owns a separate physical reference.
// A later invoice can put that reference on any line, including a partial bill.
export const saleMovement = move => move.type==='sale' ||
  move.stockNote?.kind==='stock-delivery-note' && move.stockNote.phase==='delivery';

export function saleReturnSource(move) {
  if (move.qty<=0) return;
  if (move.originNote) return {ref:move.originNote,lineNo:0};
  if (move.type==='return_item') return {ref:move.invoice,lineNo:move.lineNo};
}

// The selected month may include fulfilments after the report date. Rebuild
// the open lines as at the reporting cut-off before calculating projections.
export function stockPeriod(state,to) {
  const stockRecords=[];
  for (const record of state.stockRecords ?? []) {
    if (record.date > to) continue;
    if (record.kind !== 'stock-request' || !record.lines.some(line=>line.links?.some(link=>link.date>to))) {
      stockRecords.push(record);
      continue;
    }
    const lines=record.lines.map(line=>{
      const links=line.links.filter(link=>link.date<=to);
      return {...line,links,fulfilled:String(links.reduce((n,l)=>n+units(l.qty),0)/1000)};
    });
    stockRecords.push({...record,lines,status:record.status==='stopped'?'stopped':lines.some(l=>l.links.length)?'partial':'submitted'});
  }
  return {...state,stockRecords,materialMoves:state.materialMoves.filter(row=>row.date<=to)};
}

function requests(view,state,to) {
  const rows=[];
  if (view==='reserved-stock') for (const record of state.stockRecords) {
    const plan=productionPlan(record,to);
    if (!plan) continue;
    const source=orderRoute(record.kind);
    for (const {item,location,reserved} of plan.inputs) if (reserved)
      rows.push({item,location,request:record.code,date:record.date,purpose:source || 'production',
        remaining:reserved,source,status:'reserved'});
  }
  for (const record of byKind(state,'request')) {
    if (!['submitted','partial'].includes(record.status)) continue;
    if (view==='reserved-stock' && !record.reserved) continue;
    if (view==='transfer-requests' && record.purpose!=='transfer') continue;
    if (view==='delayed-items' && (!record.requiredBy || record.requiredBy>=to)) continue;
    for (const line of record.lines) {
      const qty=units(line.qty), fulfilled=units(line.fulfilled);
      if (qty<=fulfilled) continue;
      const reserved=heldUnits(record,line),picked=pickedUnits(record,line);
      if (view==='reserved-stock' && !reserved) continue;
      rows.push({item:line.item,location:line.location,destination:line.to,qty,fulfilled,
        remaining:view==='reserved-stock'?reserved:qty-fulfilled,
        request:record.code,date:record.date,due:record.requiredBy,purpose:record.purpose,
        delay:Math.max(0,days(record.requiredBy,to)),status:reserved?(picked===reserved?'picked':'reserved'):record.status});
    }
  }
  return rows;
}

function products(view,state,bins,financial) {
  const stocks=new Map(bins.map(row=>[key(row.item,row.location),row]));
  const masters=index(state.items);
  const rows=[];
  for (const bundle of byKind(state,'product')) {
    if (bundle.disabled && (!financial || view!=='product-bundle')) continue;
    const product=bundle.code, name=bundle.name;
    const parts=bundle.lines.map(line=>({product,name,item:line.item,required:units(line.qty),unit:line.unit,
      status:bundle.disabled?'disabled':'active'}));
    if (view==='product-bundle') {
      rows.push(...parts);
      continue;
    }
    for (const {code:location} of state.locations) {
      const lines=parts.map(part=>{
        const stock=stocks.get(key(part.item,location));
        const available=stock?.available ?? 0;
        const blocked=masters.get(part.item)?.disabled;
        const possible=blocked ? 0 : Math.max(0,Math.floor(available/part.required));
        return {...part,location,qty:stock?.qty ?? 0,reserved:stock?.reserved ?? 0,available,possible};
      });
      // One bundle cannot borrow components from another warehouse.
      const bundles=Math.min(...lines.map(line=>line.possible));
      for (const line of lines) rows.push({...line,bundles});
    }
  }
  return rows;
}

function whereUsed(state,from) {
  const rows=[];
  for (const row of state.stockRecords) {
    if (row.disabled || row.cancelled || row.status==='cancelled') continue;
    if (row.kind==='stock-product') for (const line of row.lines)
      rows.push({item:line.item,product:row.code,source:'product-bundle',reference:row.code,qty:units(line.qty)});
    if (row.kind==='stock-request') for (const line of row.lines)
      rows.push({item:line.item,request:row.code,source:'material-request',reference:row.code,
        qty:units(line.qty),date:row.date,location:line.location,destination:line.to});
    const order=orderRoute(row.kind);
    if (order && row.status!=='draft') for (const line of row.lines)
      rows.push({item:line.item,source:order,reference:row.code,qty:units(line.qty),date:row.date,
        location:row.source,destination:row.wip});
    if (row.kind==='stock-alternative') for (const item of [row.item,row.alternative])
      rows.push({item,source:'item-alternative',reference:row.code});
    if (row.kind==='stock-reorder')
      rows.push({item:row.item,source:'reorder',reference:row.code,location:row.location,qty:units(row.level)});
    if (row.kind==='stock-batch')
      rows.push({item:row.item,source:'batch',reference:row.code});
  }
  for (const move of state.materialMoves) if (move.date>=from)
    rows.push({...move,source:'stock-ledger',reference:move.ref,destination:move.to});
  return rows;
}

function prices(view,state,bins,to,location) {
  const rates=byKind(state,'price').map(row=>({...row,price:row.code,
    status:row.disabled?'disabled':row.from>to?'future':row.to && row.to<to?'expired':'active'}));
  if (view==='price-list-rates') return rates;
  const masters=index(state.items), active=new Map(), currencies=stockPriceCurrencies(state,to);
  for (const price of rates) if (price.status==='active' && currencies.has(price.currency)) {
    if (!active.has(price.item)) active.set(price.item,[]);
    active.get(price.item).push(price);
  }
  const rows=[];
  const represented=new Set(bins.map(bin=>bin.item));
  for (const product of state.inventory) if (!represented.has(product.code))
    bins.push({item:product.code,unit:product.unit,location:location || '',qty:0,available:0});
  for (const bin of bins) {
    const item=masters.get(bin.item);
    const prices=active.get(bin.item) ?? [{rate:item?.standardRate,currency:state.baseCurrency}];
    for (const {rate,buying,list,currency,party} of prices)
      rows.push({...bin,rate,buying,list,currency,party});
  }
  const seen=new Set();
  for (const part of products('product-bundle-balance',state,bins,true)) {
    if (location && part.location!==location || !active.has(part.product)) continue;
    const id=key(part.product,part.location);
    if (seen.has(id)) continue;
    seen.add(id);
    for (const {rate,buying,list,currency,party} of active.get(part.product))
      rows.push({item:part.product,location:part.location,unit:'bundle',available:part.bundles*1000,
        rate,buying,list,currency,party});
  }
  return rows;
}

export function productRows(view,state,{from,to,location,financial}) {
  if (['transfer-requests','reserved-stock','delayed-items'].includes(view)) return requests(view,state,to);
  if (view==='item-where-used') return whereUsed(state,from);
  if (view==='product-bundle') return products(view,state,[],financial);
  if (view==='price-list-rates') return financial ? prices(view,state,[],to) : [];
  const {bins}=stockReport(state,{from,to,plan:true,age:view==='warehouse-item-age',location});
  if (view==='product-bundle-balance') return products(view,state,bins,financial);
  if (view==='item-price-stock') return financial ? prices(view,state,bins,to,location) : [];
  if (view==='items-to-request') return bins.filter(bin=>bin.reorder>0);
  if (view==='total-stock-summary') {
    const totals=new Map(state.inventory.map(row=>[row.code,{item:row.code,unit:row.unit,qty:0,reserved:0,available:0,value:0}]));
    for (const row of bins) for (const field of ['qty','reserved','available','value']) totals.get(row.item)[field]+=row[field];
    return [...totals.values()];
  }
  if (view!=='recommended-reorder') return bins;
  const masters=index(state.items), demand=new Map();
  for (const move of state.materialMoves) {
    if (move.date<from || move.date>to || move.qty>=0 || !['sale','consume','stock_issue'].includes(move.type)) continue;
    const id=key(move.item,move.location);
    demand.set(id,(demand.get(id)??0)-move.qty);
  }
  const period=days(from,to)+1;
  return bins.map(bin=>{
    const item=masters.get(bin.item), demandQty=demand.get(key(bin.item,bin.location)) ?? 0;
    const lead=Number(item?.leadTimeDays || 0), safety=units(item?.safetyStock);
    const suggested=safety+Math.ceil(demandQty*lead/period);
    return {...bin,demand:demandQty,daily:Math.round(demandQty/period),lead,safety,
      suggested:item?.wholeUnit?Math.ceil(suggested/1000)*1000:suggested};
  });
}

export function serialCoverage(serial,master,override) {
  if (override && (!override.service && !override.warranty || override.receipt!==serial.receipt.ref)) override=null;
  const warranty=master?.warrantyPeriod>0
    ? new Date(Date.parse(serial.first)+Number(master.warrantyPeriod)*86400000).toISOString().slice(0,10) : '';
  return {warranty:override?.warranty ?? warranty,service:override?.service ?? ''};
}

export function splitCandidates(records,moves) {
  const incoming=new Set(moves.filter(m=>m.qty>0 && ['purchase','open_stock','stock_receipt'].includes(m.type)).map(movementKey));
  return records.filter(row=>!row.cancelled && row.kind==='stock-bundle' && row.batch && incoming.has(movementKey(row)));
}

function splitTree(state,batches,root) {
  const links=byKind(state,'split'), children=new Map(), parents=new Set();
  for (const link of links) {
    if (!children.has(link.parent)) children.set(link.parent,[]);
    children.get(link.parent).push(link);
    parents.add(link.child);
  }
  const roots=root ? [root] : [...children.keys()].filter(id=>!parents.has(id));
  const stack=roots.map(batch=>({batch,depth:0})).reverse(), seen=new Set(), rows=[];
  while (stack.length) {
    const row=stack.pop(), batch=batches.get(row.batch);
    if (!batch || seen.has(batch.code)) continue;
    seen.add(batch.code);
    rows.push({...row,item:batch.item,qty:batch.qty,expiry:batch.expiry});
    for (const link of (children.get(batch.code) ?? []).slice().reverse())
      stack.push({batch:link.child,parent:link.parent,ref:link.ref,date:link.date,depth:row.depth+1,split:link.code,allocated:link.qty});
  }
  return rows;
}

export function traceRows(view,state,{from,to,batch}) {
  const trace=stockTrace(state.stockRecords,state.materialMoves);
  if (trace.invalid) return {invalid:trace.invalid,rows:[]};
  const {history,batches,serials}=trace;
  const horizon=byKind(state,'settings')[0]?.expiryDays ?? 30;
  if (view==='batch-split-tree') return {rows:splitTree(state,batches,batch)};
  const rows=[];
  if (view==='batch-history') {
    const bins=new Map();
    function post(entry,location,qty) {
      const id=key(entry.batch,location);
      if (!bins.has(id)) bins.set(id,{batch:entry.batch,item:entry.item,location,opening:0,incoming:0,outgoing:0,qty:0});
      const bin=bins.get(id);
      if (entry.date<from) bin.opening+=qty;
      else if (qty>0) bin.incoming+=qty;
      else bin.outgoing-=qty;
      bin.qty+=qty;
    }
    for (const entry of history) if (entry.batch) {
      post(entry,entry.location,entry.delta);
      if (entry.type==='transfer') post(entry,entry.to,entry.qty);
    }
    return {rows:[...bins.values()]};
  }
  const held=['available-batches','available-serials','serial-status'].includes(view) &&
    productionTracking(state.stockRecords,to);
  if (view==='available-batches') {
    for (const row of batches.values()) {
      const status=batchStatus(row,to,horizon);
      if (status==='expired') continue;
      for (const [location,balance] of row.bins) {
        const qty=balance-(held.batches.get(row.code)?.get(location) ?? 0);
        if (qty>0) rows.push({item:row.item,batch:row.code,location,qty,status,expiry:row.expiry,manufactured:row.manufactured});
      }
    }
    return {rows:rows.sort((a,b)=>(a.expiry || '9999').localeCompare(b.expiry || '9999'))};
  }
  if (view==='serial-batch-summary' || view==='serial-ledger') {
    const conversions=new Map(state.materialMoves.filter(m=>m.conversion).map(m=>[movementKey(m),m.conversion]));
    for (const entry of history) {
      if (entry.date<from) continue;
      const conversion=conversions.get(movementKey(entry));
      const movement={date:entry.date,item:entry.item,ref:entry.ref,batch:entry.batch,bundle:entry.code,
        location:entry.location,destination:entry.to,type:entry.type,...(conversion && {conversion})};
      if (view==='serial-ledger') {
        for (const serial of entry.serials) rows.push({...movement,serial,qty:Math.sign(entry.delta)*1000});
      } else rows.push({...movement,qty:entry.delta,serial:entry.serials.join(', '),serials:entry.serials.length});
    }
    return {rows};
  }
  const coverage=index(byKind(state,'coverage')), masters=index(state.items);
  const field=view==='serial-warranty'?'warranty':view==='serial-service'?'service':'';
  for (const serial of serials.values()) {
    const terms=serialCoverage(serial,masters.get(serial.item),coverage.get(serial.code));
    const expiry=terms[field], batchExpiry=batches.get(serial.batch)?.expiry;
    if (field && !expiry) continue;
    const reserved=held && held.serials.has(serial.code);
    if (view==='available-serials' && (!serial.location || reserved || batchExpiry && batchExpiry<to)) continue;
    const status=field ? batchStatus({expiry},to,horizon) : !serial.location ? 'issued' :
      batchExpiry && batchExpiry<to ? 'expired' : reserved?'reserved':'available';
    rows.push({...serial,...terms,serial:serial.code,expiry:field?expiry:batchExpiry,status,
      daysLeft:expiry?days(to,expiry):undefined});
  }
  if (field) rows.sort((a,b)=>a.expiry.localeCompare(b.expiry));
  return {rows};
}
