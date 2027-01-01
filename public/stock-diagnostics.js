import { movementKey, stockTrace, traceBalances } from './stock-trace.js';
import { stockReport } from './stock-reports.js';

const id = (...fields)=>JSON.stringify(fields);
function share(value,qty,total) {
  if (!total || !value || !qty) return 0;
  return Number((BigInt(value)*BigInt(qty)+BigInt(total)/2n)/BigInt(total));
}

// Reconstruct expected carrying values from receipts and issue quantities,
// never from the balance field being audited. Returns consume the original
// receipt first. A relocation forms a new layer at the receiving warehouse.
function layerBook(method) {
  const stores=new Map(), receipts=new Map();
  function store(row,location) {
    const key=id(row.item,location);
    if (!stores.has(key)) stores.set(key,{head:0,layers:[],qty:0});
    return stores.get(key);
  }
  function receive(row,location,qty,value) {
    const bin=store(row,location);
    const lot={qty,value,used:0};
    if (row.type==='purchase') receipts.set(id(row.ref,row.lineNo||1,location),lot);
    bin.layers.push(lot);
    bin.qty+=qty;
  }
  function issue(row,remaining) {
    const bin=store(row,row.location);
    let cost=0;
    function take(lot) {
      const qty=Math.min(remaining,lot.qty-lot.used);
      cost+=share(lot.value,lot.used+qty,lot.qty)-share(lot.value,lot.used,lot.qty);
      lot.used+=qty;
      remaining-=qty;
      bin.qty-=qty;
    }
    const original=row.invoice && receipts.get(id(row.invoice,row.lineNo||1,row.location));
    if (original) take(original);
    while (remaining && bin.head<bin.layers.length) {
      const lot=method==='LIFO'?bin.layers.at(-1):bin.layers[bin.head];
      take(lot);
      if (lot.used===lot.qty) {
        if (method==='LIFO') bin.layers.pop();
        else bin.head++;
      }
    }
    return {cost,short:remaining};
  }
  return {store,receive,issue};
}

function ledger(view,state,from) {
  const rows=[], totals=new Map();
  const cancelled=new Set(state.events?.filter(e=>e.voided).map(e=>e.ref));
  const method=state.valuationMethod ?? 'Moving Average';
  const average=method==='Moving Average';
  const book=layerBook(view==='fifo-comparison'?'FIFO':method);
  for (const move of state.materialMoves) {
    const total=totals.get(move.item) ?? {qty:0,value:0,expected:0};
    const transfer=move.type==='transfer';
    const outgoing=move.qty<0 || transfer;
    const qty=Math.abs(move.qty), delta=transfer ? 0 : move.qty;
    const {cost,short}=outgoing ? book.issue(move,qty) : {cost:0,short:0};
    const expectedIssue=average ? share(total.expected,qty,total.qty) : cost;
    const expectedValue=transfer ? 0 : outgoing ? -expectedIssue : move.value;
    if (transfer) book.receive(move,move.to,qty,expectedIssue);
    else if (!outgoing) book.receive(move,move.location,qty,expectedValue);
    total.qty+=delta;
    total.value+=move.value;
    total.expected+=expectedValue;
    totals.set(move.item,total);
    if (move.date<from) continue;
    const difference=move.balance-total.qty, variance=move.balanceValue-total.value;
    const row={...move,destination:move.to,expected:total.qty,expectedBalance:total.value,difference,variance};
    if (view==='cancelled-vouchers') {
      if (cancelled.has(move.ref)) rows.push(row);
    } else if (view==='balance-errors') {
      if (difference || move.balance<0) rows.push(row);
    } else if (view==='value-errors') {
      if (variance || move.balanceValue<0 || (!move.balance && move.balanceValue)) rows.push(row);
    } else if (view==='ledger-variance') {
      if (difference || variance) rows.push(row);
    } else if (view==='stock-valuation-comparison') {
      const value=transfer ? move.transferValue ?? expectedIssue : move.value;
      const expected=transfer ? expectedIssue : expectedValue;
      rows.push({...row,value,expectedValue:expected,variance:value-expected,expectedBalance:total.expected,
        status:value!==expected || total.expected!==move.balanceValue || difference ? 'mismatch':'matched'});
    } else if (view==='fifo-comparison') {
      const queue=book.store(move,move.location).qty;
      // The farm balance includes all warehouses. Compare it with the
      // sum of surviving layers, not just the bin used by this movement.
      total.queue=(total.queue??0)+delta+short;
      rows.push({...row,queue,expected:total.queue,difference:move.balance-total.queue});
    } else {
      const status=cancelled.has(move.ref)?'cancelled':short || total.qty<0?'negative':
        transfer && (!move.to || move.to===move.location || move.value)?'transfer':
        difference?'quantity':variance?'value':total.value<0 || (!total.qty && total.value)?'residual':
        move.value!==expectedValue || (transfer && !average && move.transferValue!==expectedIssue)?'cost':'matched';
      if (status!=='matched') rows.push({...row,status});
    }
  }
  return rows;
}

function compareCounts(view,state,to,trace) {
  const {bins}=stockReport(state,{to});
  const inventory=new Map(state.inventory.map(item=>[item.code,{...item,locations:Object.create(null)}]));
  for (const bin of bins) inventory.get(bin.item).locations[bin.location]=bin.qty;
  const batch=view==='batch-comparison';
  const tracked=new Set(trace.history.filter(link=>batch?link.batch:link.serials.length).map(link=>link.item));
  for (const item of state.items) if (batch ? item.hasBatchNo : item.hasSerialNo) tracked.add(item.code);
  const history=[...trace.history,...[...tracked].map(item=>({item}))];
  return traceBalances([...inventory.values()],{...trace,history}).filter(row=>tracked.has(row.item)).map(row=>{
    const counted=batch?row.batch:row.serials*1000;
    return {...row,counted,difference:row.qty-counted};
  });
}

function allocationChecks(view,state,from,trace) {
  const byLine=new Map(), balances=new Map(), rows=[];
  const tracked=new Set(state.items.filter(row=>row.hasSerialNo || row.hasBatchNo).map(row=>row.code));
  for (const row of state.stockRecords) {
    if (row.kind!=='stock-bundle' || row.cancelled) continue;
    tracked.add(row.item);
    const key=movementKey(row);
    if (!byLine.has(key)) byLine.set(key,[]);
    byLine.get(key).push(row);
  }
  for (const move of state.materialMoves) {
    const key=movementKey(move), links=byLine.get(key) ?? [];
    byLine.delete(key);
    if (!tracked.has(move.item) || !move.qty) continue;
    const qty=Math.abs(move.qty), allocated=links.reduce((n,link)=>n+link.qty,0);
    if (view==='bundle-errors') {
      const invalid=links.some(link=>trace.invalid===link.code);
      if (move.date>=from && (allocated!==qty || invalid))
        rows.push({...move,qty,allocated,difference:qty-allocated,status:invalid?'invalid':'quantity'});
      continue;
    }
    for (const link of links) {
      if (!link.batch) continue;
      const source=id(move.location,link.batch), target=id(move.to,link.batch);
      const delta=move.type==='transfer' || move.qty<0 ? -link.qty : link.qty;
      const balance=(balances.get(source)??0)+delta;
      balances.set(source,balance);
      if (move.type==='transfer') balances.set(target,(balances.get(target)??0)+link.qty);
      if (balance<0 && move.date>=from) rows.push({...move,batch:link.batch,qty:delta,balance});
    }
  }
  if (view==='bundle-errors') for (const links of byLine.values()) for (const link of links)
    if (link.date>=from) rows.push({...link,bundle:link.code,allocated:link.qty,qty:0,difference:-link.qty,status:'invalid'});
  return rows;
}

// Allocate each posted line's cost cumulatively so splitting one minor unit
// across several serial numbers cannot create extra cost by rounding.
function serialValuation(state,from,trace) {
  const moves=new Map(state.materialMoves.map(m=>[movementKey(m),m])), receipt=new Map(), rows=[];
  let last='', allocated=0;
  for (const link of trace.history) {
    const key=movementKey(link), move=moves.get(key);
    if (move.type==='transfer') continue;
    if (last!==key) { last=key; allocated=0; }
    const qty=Math.abs(move.qty), value=Math.abs(move.value);
    if (!link.serials.length) { allocated+=link.qty; continue; }
    for (const serial of link.serials) {
      const portion=share(value,allocated+1000,qty)-share(value,allocated,qty);
      allocated+=1000;
      if (move.qty>0) receipt.set(serial,portion);
      else {
        const expectedValue=receipt.get(serial);
        if (move.date>=from && expectedValue!==portion)
          rows.push({...move,serial,batch:link.batch,value:portion,expectedValue,variance:portion-expectedValue});
        receipt.delete(serial);
      }
    }
  }
  return rows;
}

export function stockDiagnostics(view,state,{from,to,financial}) {
  if (!financial) return {rows:[]};
  if (!['bundle-errors','negative-batches','batch-comparison','serial-comparison','serial-valuation'].includes(view))
    return {rows:ledger(view,state,from)};
  const trace=stockTrace(state.stockRecords,state.materialMoves);
  if (view==='bundle-errors' || view==='negative-batches') return {rows:allocationChecks(view,state,from,trace)};
  if (trace.invalid) return {rows:[],invalid:trace.invalid};
  return {rows:view==='serial-valuation'?serialValuation(state,from,trace):compareCounts(view,state,to,trace)};
}
