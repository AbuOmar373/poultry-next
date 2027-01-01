import { stockReport } from './stock-reports.js';
import { stockTrace } from './stock-trace.js';

// A left join keeps an item with no transaction in the selected period.
// Use only fields in the role-specific projection, never the price master.
export function simpleItemBalance(state,{to,location}) {
  const {bins}=stockReport(state,{to,location});
  const records=kind=>new Map(state.stockRecords.filter(r=>r.kind===kind).map(r=>[r.code,r]));
  const brands=records('stock-brand'),metadata=records('stock-item');
  const groups=new Map(state.itemGroups?.map(g=>[g.code,g.name]));
  const byItem=new Map();
  for (const bin of bins) {
    if (!byItem.has(bin.item)) byItem.set(bin.item,[]);
    byItem.get(bin.item).push(bin);
  }
  return {rows:state.items.flatMap(item=>{
    const group=item.itemGroup ?? item.group;
    const brand=brands.get(metadata.get(item.code)?.brand)?.name || item.brand;
    const fields={item:item.code,groupName:groups.get(group) || group,brand,
      description:item.description,unit:item.unit};
    const places=byItem.get(item.code) ?? [{location,qty:0}];
    return places.map(place=>({...fields,location:place.location,qty:place.qty}));
  })};
}

const key=(item,location)=>JSON.stringify([item,location]);
const sort=(a,b)=>a.localeCompare(b,'en',{numeric:true});
const share=(value,qty,total)=>!value || !qty || !total ? 0 :
  Number((BigInt(value)*BigInt(qty)+BigInt(total)/2n)/BigInt(total));

// Each warehouse line is the actual stock ledger balance. Indented batch
// lines break down that balance, so never add these two levels together.
export function serialBatchBalance(state,{from,to,financial}) {
  const {bins}=stockReport(state,{from,to});
  const trace=stockTrace(state.stockRecords.filter(r=>!r.date || r.date<=to),
    state.materialMoves.filter(m=>m.date<=to));
  if (trace.invalid) return {invalid:trace.invalid,rows:[]};
  const batches=new Map(),numbers=new Map();
  function post(record,location,qty) {
    if (!record.batch) return;
    const id=key(record.item,location);
    if (!batches.has(id)) batches.set(id,new Map());
    const group=batches.get(id);
    if (!group.has(record.batch))
      group.set(record.batch,{batch:record.batch,opening:0,incoming:0,outgoing:0,qty:0});
    const row=group.get(record.batch);
    row.qty+=qty;
    if (record.date<from) row.opening+=qty;
    else if (qty>0) row.incoming+=qty;
    else row.outgoing-=qty;
  }
  for (const record of trace.history) {
    post(record,record.location,record.delta);
    if (record.type==='transfer') post(record,record.to,-record.delta);
  }
  for (const serial of trace.serials.values()) {
    if (!serial.location) continue;
    const id=key(serial.item,serial.location);
    if (!numbers.has(id)) numbers.set(id,[]);
    numbers.get(id).push(serial.code);
    const batch=batches.get(id)?.get(serial.batch);
    if (batch) (batch.numbers ??= []).push(serial.code);
  }
  const rows=[];
  for (const bin of bins) {
    if (!bin.count && !bin.opening) continue;
    const {item,location,unit,opening,incoming,outgoing,qty}=bin;
    const id=key(item,location);
    rows.push({item,location,unit,opening,incoming,outgoing,qty,numbers:(numbers.get(id) ?? []).sort(sort),
      ...(financial && {openingValue:bin.openingValue,value:bin.value})});
    const children=[...(batches.get(id)?.values() ?? [])].sort((a,b)=>sort(a.batch,b.batch));
    let beginning=0,closing=0;
    // The valuation engine pools physical batch assignments at item level.
    // Round cumulative quantities so even the final minor unit reconciles.
    for (const child of children) {
      if (!child.opening && !child.incoming && !child.outgoing) continue;
      const openingValue=share(bin.openingValue,beginning+child.opening,opening)-share(bin.openingValue,beginning,opening);
      const value=share(bin.value,closing+child.qty,qty)-share(bin.value,closing,qty);
      rows.push({item,location,unit,...child,numbers:(child.numbers ?? []).sort(sort),
        ...(financial && {openingValue,value})});
      beginning+=child.opening;
      closing+=child.qty;
    }
  }
  return {rows};
}
