import { movementKey, stockTrace, traceBalances } from './stock-trace.js';
import { stockReport } from './stock-reports.js';
import { dimensionReplay } from './stock-inventory-dimensions.js';
import { contractReceiptCosts } from './stock-contract-rejections.js';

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
    if (row.type==='purchase' || row.type==='stock_receipt' && row.conversion?.purpose==='subcontract')
      receipts.set(id(row.ref,row.lineNo||1,location),lot);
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
    const original=row.invoice && receipts.get(id(row.originNote || row.invoice,row.originNote ? 1 : row.lineNo||1,row.location));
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
  function reset(row) {
    const bin=store(row,row.location);
    let before=0,qty=0,allocated=0;
    // Keep the receipt objects used by supplier returns and use their
    // original posting order for cumulative rounding under both policies.
    for (let i=bin.head;i<bin.layers.length;i++) {
      const lot=bin.layers[i];
      if (lot.qty===lot.used) continue;
      before+=lot.value-share(lot.value,lot.used,lot.qty);
      lot.qty-=lot.used;
      lot.used=0;
      qty+=lot.qty;
      const through=share(row.resetValue,qty,bin.qty);
      lot.value=through-allocated;
      allocated=through;
    }
    return allocated-before;
  }
  return {store,receive,issue,reset};
}

// Compute the expected adjustment from source lots and assignments. Keep
// this independent of the amounts posted to the journal, including when
// a policy starts or ends after an earlier issue.
function dimensionAudit(state) {
  const policies=state.stockRecords?.filter(p=>p.kind==='stock-dimension-posting') ?? [];
  if (!policies.length) return;
  const costs=new Map();
  for (const dimension of new Set(policies.map(p=>p.dimension))) {
    const periods=policies.filter(p=>p.dimension===dimension);
    let correction,received;
    const replay=dimensionReplay(state,{dimension,onEntry:(bin,delta,value)=>{
      correction+=delta;
      if (value>0) received+=value;
    }});
    for (const move of state.materialMoves) {
      const meta=move.dimensionPosting;
      if (meta?.boundary) {
        if (meta.dimension!==dimension) continue;
        let adjustment=0;
        for (const part of meta.parts) {
          const bin=replay.bins.get(id(move.item,part.location,part.tag,false));
          if (bin) adjustment+=meta.boundary==='stop'?bin.variance:-bin.variance;
        }
        costs.set(move,{correction:adjustment});
        continue;
      }
      correction=received=0;
      replay.add(move);
      if (periods.some(p=>p.date<=move.date && (!p.stopDate || move.date<p.stopDate)))
        costs.set(move,{correction,received});
    }
  }
  return costs;
}

function ledger(view,state,from) {
  const rows=[], totals=new Map();
  const cancelled=new Set(state.events?.filter(e=>e.voided).map(e=>e.ref));
  const method=state.valuationMethod ?? 'Moving Average';
  const average=method==='Moving Average';
  const standard=method==='Standard Cost';
  const book=layerBook(view==='fifo-comparison' || standard?'FIFO':method);
  const audit=dimensionAudit(state);
  const receiptCost=contractReceiptCosts();
  for (const move of state.materialMoves) {
    const total=totals.get(move.item) ?? {qty:0,value:0,expected:0,adjustment:0};
    const dimension=audit?.get(move);
    const boundary=move.dimensionPosting?.boundary;
    // Rejected stock belongs to the supplier. Check its physical balance
    // and its zero value, without diluting the cost of the owned stock.
    const owned=total.qty-(total.rejected ?? 0);
    const transfer=move.type==='transfer';
    const outgoing=move.qty<0 || transfer;
    const qty=Math.abs(move.qty), delta=transfer ? 0 : move.qty;
    const {cost,short}=outgoing ? book.issue(move,qty) : {cost:0,short:0};
    // Rebuild the standard pool from quantities and the effective rate,
    // independently of the posted value. Fractional issues release the
    // difference between rounded balances, not rounded issue amounts.
    const rated=standard && Number.isSafeInteger(move.standardRate) && move.standardRate>=0;
    const expectedIssue=move.rejected ? 0 : rated ? share(move.standardRate,qty,1000) :
      average ? receiptCost(move,owned,total.expected) ?? share(total.expected,qty,owned) :
      standard ? share(total.expected,qty,owned) : cost;
    const reset=move.valuationReset && !standard && move.type==='adjust' && qty===0 &&
      Number.isSafeInteger(move.resetValue) && move.resetValue>=0 &&
      (average?owned:book.store(move,move.location).qty)>0;
    const basisValue=boundary || move.rejected ? 0 : reset ? (average ? move.resetValue-total.expected : book.reset(move)) :
      transfer ? 0 : rated ?
      share(move.standardRate,owned+delta,1000)-total.expected :
      outgoing ? -expectedIssue : move.dimensionPosting?.value ?? move.value;
    const expectedValue=basisValue+(dimension?.correction ?? 0);
    const transferCost=dimension?.received ?? expectedIssue;
    const invalidRate=(move.valuationReset && !reset) ||
      standard && !boundary && !move.rejected && (!rated || (move.revaluation ? move.type!=='adjust' || qty!==0 :
      share(move.standardRate,owned,1000)!==total.expected));
    if (transfer) book.receive(move,move.to,qty,expectedIssue);
    else if (!outgoing && qty) book.receive(move,move.location,qty,basisValue);
    total.qty+=delta;
    if (move.rejected) total.rejected=(total.rejected ?? 0)+delta;
    total.value+=move.value;
    total.expected+=basisValue;
    total.adjustment+=dimension?.correction ?? 0;
    const expectedBalance=total.expected+total.adjustment;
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
      const expected=transfer ? transferCost : expectedValue;
      rows.push({...row,value,expectedValue:expected,variance:value-expected,expectedBalance,
        status:invalidRate || value!==expected || expectedBalance!==move.balanceValue || difference ||
          (transfer && move.value!==0) ? 'mismatch':'matched'});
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
        invalidRate || move.value!==expectedValue ||
        (transfer && (dimension || !average && (!standard || move.transferValue!=null)) &&
          (move.transferValue ?? (average?expectedIssue:undefined))!==transferCost)?'cost':'matched';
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
  const links=new Map(), receipt=new Map(), balances=new Map(), rows=[];
  const pooled=!state.valuationMethod || state.valuationMethod==='Moving Average';
  for (const link of trace.history) {
    const key=movementKey(link);
    if (!links.has(key)) links.set(key,[]);
    links.get(key).push(link);
  }
  for (const move of state.materialMoves) {
    const balanceKey=location=>pooled?move.item:id(move.item,location);
    const update=(location,delta)=>{
      const key=balanceKey(location);
      balances.set(key,(balances.get(key) ?? 0)+delta);
    };
    if (move.type==='transfer') {
      update(move.location,-move.qty);
      update(move.to,move.qty);
    } else update(move.location,move.qty);
    // A value-only count creates no tracking bundle. Apply its effect to
    // units still held in the adjusted pool before the next issue.
    if (move.valuationReset && move.resetValue!=null) {
      const total=balances.get(balanceKey(move.location));
      const units=[...receipt.values()].filter(r=>r.item===move.item && (pooled || r.location===move.location));
      units.forEach((r,i)=>{
        r.value=share(move.resetValue,(i+1)*1000,total)-share(move.resetValue,i*1000,total);
      });
      continue;
    }
    let allocated=0;
    const qty=Math.abs(move.qty), value=Math.abs(move.value);
    for (const link of links.get(movementKey(move)) ?? []) {
      if (!link.serials.length) { allocated+=link.qty; continue; }
      for (const serial of link.serials) {
        if (move.type==='transfer') {
          const prior=receipt.get(serial);
          if (prior) prior.location=move.to;
          continue;
        }
        const portion=share(value,allocated+1000,qty)-share(value,allocated,qty);
        allocated+=1000;
        if (move.qty>0) receipt.set(serial,{item:move.item,location:move.location,value:portion});
        else {
          const expectedValue=state.valuationMethod==='Standard Cost' && move.standardRate!=null?
            move.standardRate:receipt.get(serial)?.value;
          if (move.date>=from && expectedValue!==portion)
            rows.push({...move,serial,batch:link.batch,value:portion,expectedValue,variance:portion-expectedValue});
          receipt.delete(serial);
        }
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
