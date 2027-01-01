// All amounts are integer minor units of the invoice unless marked base.
// Both the browser and the ledger use this calculation. A payment settles
// the gross amount, while the wallet moves only the amount after discount.
const share=(amount,part,total)=>Number((BigInt(amount)*BigInt(part)+BigInt(total)/2n)/BigInt(total));
const positive=n=>Number.isSafeInteger(n) && n>0;

function dueDiscount(row,bill,date,precision) {
  if (!row.discount || !row.discountDate || date>row.discountDate || row.discounted) return 0;
  const [integer,fraction='']=String(row.discount).split('.');
  const thousandths=BigInt(integer)*1000n+BigInt(fraction.padEnd(3,'0'));
  if (row.discountType==='percentage') return share(bill.total,thousandths,100000);
  const divisor=10n**BigInt(3-precision);
  return Number((thousandths+divisor/2n)/divisor);
}

// ERPNext computes the percentage on the invoice grand total once per
// eligible term. The discount can never exceed that term's allocation.
export function installmentSettlement(bill,{date,amount,installmentNo,basePrecision=2,advance=false}) {
  const source=bill?.foreign ?? bill;
  if (!positive(amount) || !date || !source || amount>source.balance) return null;
  const rows=bill.paymentSchedule ?? [];
  const chosen=installmentNo!=null && installmentNo!=='';
  const index=chosen?Number(installmentNo)-1:-1;
  if (chosen && (!Number.isInteger(index) || index<0 || index>=rows.length)) return null;
  const allocations=[];
  let remaining=amount,discounted=0;
  for (const [i,row] of rows.entries()) {
    if (!remaining) break;
    if (chosen && i!==index) continue;
    const data=row.foreign ?? row;
    const used=Math.min(remaining,data.balance);
    if (used<=0) continue;
    const eligible=advance?0:dueDiscount(data,source,date,source.precision ?? basePrecision);
    const discount=Math.min(used,eligible);
    allocations.push({installmentNo:i+1,amount:used,discounted:discount});
    discounted+=discount;
    remaining-=used;
  }
  if (rows.length && remaining || discounted>=amount) return null;
  if (bill.foreign && discounted) {
    // Keep at least one book unit for an open FX invoice. Otherwise the
    // virtual net payment would hide a stranded foreign balance.
    const applied=share(bill.balance,amount,source.balance);
    const rebate=share(applied,discounted,amount);
    if (!rebate || rebate>=applied || (applied===bill.balance && amount<source.balance)) return null;
  }
  return {allocations,discounted,net:amount-discounted};
}

// Isolate the exact carrying portion of the net payment. This keeps the
// discount separate from exchange gains, including a final rounding unit.
export function discountedBill(bill,amount,discounted) {
  if (!discounted) return bill;
  if (!bill.foreign) return {...bill,balance:amount-discounted};
  const applied=share(bill.balance,amount,bill.foreign.balance);
  const balance=applied-share(applied,discounted,amount);
  return {...bill,balance,foreign:{...bill.foreign,balance:amount-discounted}};
}

export function discountPortion(bill,amount,discounted) {
  if (!discounted) return 0;
  if (!bill.foreign) return discounted;
  const applied=share(bill.balance,amount,bill.foreign.balance);
  return share(applied,discounted,amount);
}

// Credits and write-offs can resize a schedule after a payment. Honor the
// requested rows up to their new capacity and apply any residual oldest
// first. Never create an extra paid unit in either currency.
export function applyInstallmentAllocations(rows,invoice) {
  if (!invoice?.paymentAllocations?.length || !rows.length) return rows;
  let remaining=rows.reduce((n,r)=>n+r.paid,0);
  let relief=rows.reduce((n,r)=>n+(r.writtenOff ?? 0),0);
  const result=rows.map(row=>({...row,balance:row.due,paid:0}));
  let outstandingDiscount=0;
  for (const part of invoice.paymentAllocations) {
    const row=result[part.installmentNo-1];
    if (!row) continue;
    const paid=Math.min(row.balance,remaining,part.amount);
    if (part.discounted) {
      const used=Math.min(paid,part.discounted);
      row.discounted=(row.discounted ?? 0)+used;
      outstandingDiscount+=part.discounted-used;
    }
    row.paid+=paid;
    row.balance-=paid;
    remaining-=paid;
  }
  for (const row of result) {
    const paid=Math.min(remaining,row.balance);
    row.paid+=paid;
    row.balance-=paid;
    remaining-=paid;
    if (outstandingDiscount && row.paid>(row.discounted ?? 0)) {
      const used=Math.min(outstandingDiscount,row.paid-(row.discounted ?? 0));
      row.discounted=(row.discounted ?? 0)+used;
      outstandingDiscount-=used;
    }
    if (row.discounted) row.netPaid=row.paid-row.discounted;
    if (row.writtenOff!=null || relief) {
      row.writtenOff=Math.min(row.balance,relief);
      row.balance-=row.writtenOff;
      relief-=row.writtenOff;
    }
  }
  return result;
}

// A full credit cancels the remaining discount. Only actual funds can
// move back to cash. Partial returns keep the earned discount in place.
export function returnDiscount(source,total,refund) {
  return source.discounted && total===source.balance+source.paid &&
    refund===source.paid-source.discounted ? source.discounted : 0;
}
