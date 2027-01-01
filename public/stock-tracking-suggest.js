import { minorUnits } from './invoice-currency.js';
import { isProduction } from './stock-production.js';
import { assemblyStock } from './stock-assembly-stock.js';

// An allocation can reuse its own stock. A second destination on the same
// request is still a separate hold, even for the same item and source.
export function trackingHolds(records,item,location,request,index,order) {
  const batches=new Map(),serials=new Set();
  // Receipts/returns can draw only the lots and serials sent to this order.
  let pool=order?.wip===location?{batches:new Map(),serials:new Set()}:undefined;
  for (const row of records ?? []) {
    const production=isProduction(row);
    const own=production && order && row.kind===order.kind && row.code===order.code;
    const source=production && row.reserve && row.source===location && row.status!=='stopped';
    if (production) {
      if (row.cancelled || !source && row.wip!==location || !['submitted','in_progress','stopped'].includes(row.status)) continue;
    } else if (row.kind!=='stock-inspection-hold' &&
        (row.kind!=='stock-request' || !row.reserved || !['submitted','partial'].includes(row.status))) continue;
    for (const [i,line] of row.lines.entries()) {
      if (line.item!==item || (!production && (line.location!==location || row.code===request && i===index))) continue;
      const assigned=source?assemblyStock(row,i):line;
      if (!assigned) continue;
      if (own && !pool) pool={batches:new Map(),serials:new Set()};
      const lots=own?pool.batches:batches,numbers=own?pool.serials:serials;
      for (const hold of assigned.tracking ?? []) {
        if (hold.batch) lots.set(hold.batch,(lots.get(hold.batch) ?? 0)+minorUnits(hold.qty,3));
        for (const code of hold.serials ?? []) numbers.add(code);
      }
    }
  }
  return {batches,serials,...(pool && {pool})};
}

export function availableBatch(holds,batch,physical) {
  const free=physical-(holds?.batches.get(batch) ?? 0);
  return Math.max(0,holds?.pool?Math.min(free,holds.pool.batches.get(batch) ?? 0):free);
}

export function availableSerial(holds,serial) {
  return !holds?.serials.has(serial) && (!holds?.pool || holds.pool.serials.has(serial));
}

// The trace is already limited to the document date. FIFO/LIFO use the
// earliest receipt of each lot or serial, independent of the costing method.
export function suggestTracking(trace,{product,location,day,type,qty,method,current=[],others=[],limit=100,holds}) {
  const {code,hasBatchNo,hasSerialNo}=product;
  if (!trace.batches || !trace.serials || !day || !location || !Number.isSafeInteger(qty) || qty<0 ||
      (!hasBatchNo && !hasSerialNo) || !['FIFO','LIFO','FEFO'].includes(method)) return {error:'input'};
  if (!['sale','consume','transfer','adjust','waste','stock_issue'].includes(type)) return {error:'input'};
  const issued=['sale','consume','stock_issue'].includes(type);
  const lots=new Map(),first=new Map();
  for (const move of trace.history) if (move.item===code && move.batch && move.delta>0 && !first.has(move.batch))
    first.set(move.batch,move.date);
  let balance=0;
  for (const batch of trace.batches.values()) {
    if (batch.item!==code) continue;
    const physical=batch.bins.get(location) ?? 0;
    balance+=physical;
    const available=availableBatch(holds,batch.code,physical);
    if (available<=0) continue;
    if (batch.disabled || batch.manufactured>day || (issued && batch.expiry && batch.expiry<day) ||
        (batch.serialized && !hasSerialNo)) continue;
    lots.set(batch.code,{batch:batch.code,expiry:batch.expiry,first:first.get(batch.code) ?? batch.manufactured,available});
  }
  const serials=new Map();
  if (hasSerialNo) for (const s of trace.serials.values()) {
    if (s.item!==code || s.location!==location) continue;
    if (!hasBatchNo) balance+=1000;
    if (!availableSerial(holds,s.code)) continue;
    if (hasBatchNo ? !lots.has(s.batch) : !!s.batch) continue;
    serials.set(s.code,{...s,expiry:lots.get(s.batch)?.expiry});
  }
  const required=type==='adjust'?balance-qty:qty;
  if (required<=0 || (hasSerialNo || product.wholeUnit) && required%1000) return {error:'input'};
  let left=required;
  // Other invoice rows consume availability but do not count toward this
  // line's target. Never replace an incomplete or conflicting manual entry.
  for (const group of [others,current]) for (const row of group) {
    const lot=lots.get(row.batch);
    const count=minorUnits(row.qty,3);
    const numbers=Array.isArray(row.serials)?row.serials:String(row.serials || '').split(/[\s,،]+/u).filter(Boolean);
    if (!count || (hasBatchNo && (!lot || lot.available<count)) || hasSerialNo && count!==numbers.length*1000)
      return {error:'manual'};
    if (lot) lot.available-=count;
    for (const id of numbers) {
      if (!serials.has(id) || (hasBatchNo && serials.get(id).batch!==row.batch)) return {error:'manual'};
      serials.delete(id);
    }
    if (group===current) left-=count;
  }
  if (left<0) return {error:'manual'};
  if (!left) return {error:'complete'};
  const compare=(a,b)=>{
    if (method==='FEFO') {
      const expiry=(a.expiry || '9999-12-31').localeCompare(b.expiry || '9999-12-31');
      if (expiry) return expiry;
    }
    const age=String(a.first).localeCompare(String(b.first));
    return (method==='LIFO'?-age:age) || (a.code || a.batch).localeCompare(b.code || b.batch,'en',{numeric:true});
  };
  const rows=[];
  if (hasSerialNo) {
    const lastByBatch=new Map();
    for (const serial of [...serials.values()].sort(compare)) {
      if (!left) break;
      const batch=serial.batch || '';
      let row=lastByBatch.get(batch);
      if (!row || row.serials.length>=500 || row.length+serial.code.length+1>16000) {
        row={batch,serials:[],length:0,units:0};
        lastByBatch.set(batch,row);
        rows.push(row);
      }
      row.serials.push(serial.code);
      row.length+=serial.code.length+1;
      row.units+=1000;
      left-=1000;
    }
  } else for (const lot of [...lots.values()].sort(compare)) {
    if (!left) break;
    const units=Math.min(left,lot.available);
    if (units>0) rows.push({batch:lot.batch,serials:[],units});
    left-=units;
  }
  if (rows.length>limit) return {error:'limit'};
  if (left) return {error:'shortage',missing:left};
  return {rows:rows.map(({batch,serials,units})=>({item:code,batch,serials,qty:String(units/1000)}))};
}
