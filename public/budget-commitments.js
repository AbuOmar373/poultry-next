import { splitEntry } from './center-allocation.js';
import { baseCurrency, currencyPrecision } from './base-currency.js';
import { minorUnits, priceForeignInvoice } from './invoice-currency.js';

// Quantity is in the purchase unit. Applying a stock conversion factor here
// would count a box at the price of each item inside it.
export function commitmentPrice(state,{amount,qty='1',rateRef='',date}) {
  const basePrecision=currencyPrecision(state);
  const quote=rateRef && state.fx?.rates.find(r=>r.ref===rateRef && r.date<=date && ['buy','market'].includes(r.purpose));
  const precision=rateRef ? state.fx?.accounts.find(a=>a.currency===quote?.currency && a.date<=date)?.precision : basePrecision;
  if (!Number.isInteger(precision) || (rateRef && !quote)) return null;
  const price=minorUnits(amount,4),quantity=minorUnits(qty,3),rate=minorUnits(quote ? quote.fxRate : 1,6);
  if (!price || !quantity || !rate) return null;
  const result=priceForeignInvoice({quantity,price,freight:0,vat:0,rate,precision,basePrecision});
  if (!result?.bookNet) return null;
  return {amount:result.bookNet,qty:String(qty),price:String(amount),currency:quote?.currency || baseCurrency(state),
    ...(quote && {rateRef,fxRate:quote.fxRate,originalAmount:result.net,precision})};
}

// A centre and each parent can have a separate budget. Resolve the chain once
// per centre even when many postings reach the same branch.
export function centerTree(state) {
  const parents=new Map(), cache=new Map();
  for (const row of state.setup ?? state.events ?? []) {
    if (row.type==='cost_center' && !row.voided && (row.mergedInto || row.parentCenter))
      parents.set(row.ref,row.mergedInto || row.parentCenter);
  }
  return center=>{
    if (!cache.has(center)) {
      const chain=new Set();
      for (let key=center; key && !chain.has(key); key=parents.get(key)) chain.add(key);
      cache.set(center,chain);
    }
    return cache.get(center);
  };
}

// Budget usage and fulfilment must see the same ledger scope and rounding.
// Split first: the share of an account depends on the preceding lines.
export function* budgetPostings(state,accounts,references) {
  for (const entry of state.journal ?? []) {
    if (entry.periodClosing || entry.voided || (references && !references.has(entry.ref)) ||
        !entry.lines.some(line=>accounts.has(line.account))) continue;
    for (const part of splitEntry(entry)) for (const line of part.lines) {
      if (!accounts.has(line.account)) continue;
      const project=line.project || line.dimensions?.PROJECT || part.project || part.dimensions?.PROJECT;
      yield {date:entry.date,ref:entry.ref,account:line.account,center:part.center,allocationSource:part.allocationSource,project,
        dimensions:part.dimensions,amount:(line.debit ?? 0)-(line.credit ?? 0)};
    }
  }
}

const latest='2099-12-31';
const applies=(record,date)=>record.row.date<=date && date<=record.until;

function consume(record,date,value) {
  const used=Math.min(value,record.remaining);
  if (used>0) {
    record.remaining-=used;
    record.fulfilled+=used;
    record.changes.push({date,amount:-used});
    return used;
  }
  return 0;
}

// Use posted amounts in company currency. A purchase can contain several
// expense accounts, stock or tax lines, and signed adjustments to one account.
// Only the net booked amount for the matching scope discharges the order.
function billOrders(state,orders,parents,through) {
  if (!orders.length) return;
  const byOrder=new Map(), byVoucher=new Map(), accounts=new Set();
  for (const record of orders) {
    const key=record.row.reference || record.row.code;
    if (!byOrder.has(key)) byOrder.set(key,[]);
    byOrder.get(key).push(record);
    accounts.add(record.row.account);
  }
  for (const event of state.events ?? []) {
    if (event.voided || event.date>through || !['purchase','expense'].includes(event.type)) continue;
    const selected=byOrder.get(event.purchaseOrder || event.ref);
    if (selected) byVoucher.set(event.ref,selected);
  }
  if (!byVoucher.size) return;
  const byMatch=new Map();
  for (const line of budgetPostings(state,accounts,byVoucher)) {
    if (line.date>through) continue;
    const matches=byVoucher.get(line.ref).filter(record=>{
      const row=record.row;
      if (row.account!==line.account || !applies(record,line.date)) return false;
      if (row.against==='center') return parents(line.center).has(row.target) ||
        (line.allocationSource && parents(line.allocationSource).has(row.target));
      if (row.against==='project') return line.project===row.target;
      return line.dimensions?.[row.dimension]===row.target;
    });
    if (!matches.length) continue;
    const key=JSON.stringify([line.ref,line.date,...matches.map(r=>r.row.code)]);
    if (!byMatch.has(key)) byMatch.set(key,{date:line.date,matches,amount:0});
    byMatch.get(key).amount+=line.amount;
  }
  for (const item of [...byMatch.values()].sort((a,b)=>a.date.localeCompare(b.date))) {
    let left=item.amount;
    for (const record of item.matches) {
      if (left<=0) break;
      left-=consume(record,item.date,left);
    }
  }
}

// Movements are dated separately so a subsequent purchase, conversion to a
// purchase order or closure cannot change a historical month's commitments.
export function commitmentSchedule(state,through=latest) {
  if (through.length===7) through+='-31';
  const records=[], requests=new Map(), orders=[];
  for (const row of state.professional ?? []) {
    if (row.kind!=='budget-commitment' || row.deleted || row.voided || row.date>through ||
        !['request','order'].includes(row.type)) continue;
    const record={row,until:row.closed ? row.closedDate || row.date : latest,
      fulfilled:0,remaining:row.amount,changes:[{date:row.date,amount:row.amount}]};
    if (row.type==='request') requests.set(row.code,record);
    else orders.push(record);
    records.push(record);
  }
  if (!records.length) return records;
  const parents=centerTree(state);
  orders.sort((a,b)=>a.row.date.localeCompare(b.row.date));
  for (const {row} of orders) {
    const request=requests.get(row.request);
    if (!request || !applies(request,row.date)) continue;
    const source=request.row;
    if (source.against!==row.against || source.account!==row.account) continue;
    if (source.against==='center' ? !parents(row.target).has(source.target) :
        source.target!==row.target || (source.against==='dimension' && source.dimension!==row.dimension)) continue;
    consume(request,row.date,row.amount);
  }
  billOrders(state,orders,parents,through);
  for (const record of records) {
    if (record.row.closed && record.until<=through && record.remaining) {
      record.changes.push({date:record.until,amount:-record.remaining});
      record.remaining=0;
    }
  }
  return records;
}

export function projectedCommitments(state,month=state.month) {
  const schedule=new Map(commitmentSchedule(state,month).map(record=>[record.row,record]));
  return (state.professional ?? []).map(row=>{
    if (row.kind!=='budget-commitment') return row;
    const {fulfilled=0,remaining=0}=schedule.get(row) ?? {};
    return {...row,fulfilled,remaining};
  });
}
