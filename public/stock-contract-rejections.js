import {currencyPrecision,moneyScale} from './base-currency.js';
import {trackingSlice} from './stock-trace.js';
import {minorUnits} from './invoice-currency.js';

const units=value=>minorUnits(value,3) ?? 0;

// Quantities stay in thousandths until they go back into a document.
// Group lots by batch so splitting one batch across rows cannot overdraw it.
function balance(order,receipt,product,selection,rejected) {
  const lots=new Map();
  let returned=0;
  for (const row of (rejected?receipt.rejectedTracking:product.tracking) ?? []) {
    const lot=lots.get(row.batch) ?? {qty:0,serials:new Set()};
    lot.qty+=units(row.qty);
    for (const serial of row.serials) lot.serials.add(serial);
    lots.set(row.batch,lot);
  }
  const take=rows=>{
    for (const row of rows ?? []) {
      const lot=lots.get(row.batch);
      if (!lot || (lot.qty-=units(row.qty))<0 || !!lot.serials.size!==!!row.serials?.length) return false;
      for (const serial of row.serials ?? []) if (!lot.serials.delete(serial)) return false;
    }
    return true;
  };
  for (const op of order.operations) {
    if (op.cancelled || op.receipt!==receipt.ref) continue;
    if (rejected && op.action==='return-rejected') {
      returned+=units(op.qty);
      if (!take(op.tracking)) return;
    } else if (op.action==='return-products') {
      const part=product===receipt?op:op.secondary?.find(row=>row.item===product.item);
      if (!part) continue;
      returned+=units(rejected?part.rejectedQty:part.goodQty);
      if (!take(rejected?part.rejectedTracking:part.tracking)) return;
    }
  }
  if (!take(selection)) return;
  const tracking=[];
  for (const [batch,lot] of lots) if (lot.qty)
    tracking.push({batch,qty:String(lot.qty/1000),serials:[...lot.serials]});
  return {returned,available:units(rejected?receipt.rejectedQty:product.goodQty ?? product.qty)-returned,tracking};
}

export function remainingRejected(order,receipt,selection=[]) {
  return balance(order,receipt,receipt,selection,true);
}

export function remainingAccepted(order,receipt,selection=[],product=receipt) {
  return balance(order,receipt,product,selection,false);
}

const portion=(value,done,total)=>total?Number((BigInt(value)*BigInt(done)+BigInt(total)/2n)/BigInt(total)):0;

// An accepted subcontract return can release the original receipt value
// from a moving-average pool. Track cumulative fractions per output, even
// when earlier sales mean only a smaller pool value is still available.
export function contractReceiptCosts() {
  const receipts=new Map();
  return (move,available,balance)=>{
    if (move.conversion?.purpose==='subcontract' && move.type==='stock_receipt') {
      receipts.set(move.ref,{qty:move.qty,value:move.dimensionPosting?.value ?? move.value,returned:0});
    } else if (move.stockNote?.phase==='contract-return') {
      const source=receipts.get(move.invoice);
      if (!source) return;
      const before=portion(source.value,source.returned,source.qty);
      source.returned-=move.qty;
      const amount=portion(source.value,source.returned,source.qty)-before;
      if (-move.qty<available && amount<=balance) return amount;
    }
  };
}

// Allocate each receipt's original fees and actual output, never the current
// BOM or supplier rate. Cumulative shares absorb the last rounding residual.
export function productReturnPlan(order,receipt,accepted) {
  const left=remainingAccepted(order,receipt);
  if (!left || !Number.isSafeInteger(accepted) || accepted<0 || accepted>left.available) return;
  const total=left.available+left.returned;
  const share=value=>portion(value,left.returned+accepted,total)-portion(value,left.returned,total);
  const fee=minorUnits(receipt.extra ?? '0',currencyPrecision(order.currency)) ?? 0;
  const secondary=[];
  for (const product of receipt.secondary ?? []) {
    const whole=order.secondary?.find(l=>l.item===product.item)?.wholeUnit || product.tracking?.some(l=>l.serials?.length);
    const step=whole?1000:1;
    if (units(product.goodQty)%step) return;
    const amount=step*share(units(product.goodQty)/step);
    if (!amount) continue;
    const balance=remainingAccepted(order,receipt,[],product);
    if (!balance || amount>balance.available) return;
    secondary.push({item:product.item,qty:String(amount/1000),location:product.location,
      tracking:trackingSlice(balance.tracking,0,amount),availableTracking:balance.tracking});
  }
  return {serviceCredit:String(share(fee)/moneyScale(order.currency)),secondary};
}

// Previously charged rework need not be paid for again. A credit against
// the accepted units also reverses their share of the rejection charge.
export function releasedRework(row,receipt,accepted,rejected) {
  const a=remainingAccepted(row,receipt).returned;
  const r=remainingRejected(row,receipt).returned;
  const step=row.wholeUnit?1000:1;
  const credited=(good,bad)=>step*portion(bad,good,units(receipt.goodQty ?? receipt.qty)*step);
  return credited(a+accepted,r+rejected)-credited(a,r);
}

// Rework uses up previously billed units before incurring additional fees.
export function openRework(row,through) {
  let open=0;
  for (const op of row.operations ?? []) {
    if (op.cancelled || through && op.date>through) continue;
    if (op.action==='return-rejected') open+=units(op.qty);
    if (op.action==='return-products') open+=units(op.rejectedQty);
    if (op.releasedReworkQty) open-=units(op.releasedReworkQty);
    if (op.reworkQty) open-=units(op.reworkQty);
  }
  return Math.max(0,open);
}
