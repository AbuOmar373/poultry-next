import {installmentRows,invoiceSchedule} from '../../../../public/stock-payment-terms.js';

// ISO calendar dates are parsed at UTC midnight, independent of the viewer's
// time zone. Advances and journals may have no due date.
export function ageReceivable(row,{basis='due',asOf,ranges=[30,60,90,120]}) {
  const date=basis==='posting'?row.date:basis==='bill'?row.billDate || row.date:row.due || row.date;
  const age=(Date.parse(asOf)-Date.parse(date))/86400000;
  const buckets=Array(ranges.length+1).fill(0);
  if (age<0) return {...row,age,notDue:row.outstanding,buckets,totalDue:0};
  const index=ranges.findIndex(limit=>age<=limit);
  buckets[index<0?ranges.length:index]=row.outstanding;
  return {...row,age,notDue:0,buckets,totalDue:row.outstanding};
}

// Later receipts are informative only. Each reference can cover multiple
// installments and each installment can be covered by multiple receipts.
function allocateFuture(row,terms) {
  const payments=row.futurePayments ?? [];
  let available=row.future || 0;
  const rows=terms.map(term=>({...term,future:0,futurePayments:[],futureRefs:[],remaining:term.outstanding}));
  function apply(term,amount,payment) {
    const used=Math.max(0,Math.min(available,amount,term?.remaining ?? 0));
    if (!used) return 0;
    available-=used;
    term.future+=used;
    term.remaining-=used;
    if (payment) {
      const last=term.futurePayments.at(-1);
      if (last?.ref===payment.ref) last.amount+=used;
      else term.futurePayments.push({...payment,amount:used});
      if (!term.futureRefs.includes(payment.ref)) term.futureRefs.push(payment.ref);
    } else if (!term.futureRefs.length) term.futureRefs=row.futureRefs ?? [];
    return used;
  }
  for (const {installments,...payment} of payments) {
    let pending=payment.amount;
    for (const part of installments ?? [])
      pending-=apply(rows[part.installmentNo-1],Math.min(pending,part.amount),payment);
    for (const term of rows) {
      if (pending<=0) break;
      pending-=apply(term,pending,payment);
    }
  }
  for (const term of rows) if (available>0) apply(term,available);
  return rows;
}

export function receivableTerms(row,state) {
  const termRef=row.event?.termRef || row.termRef || '';
  const template=termRef && state.setup?.find(t=>t.type==='payment_term' && t.ref===termRef);
  const voucher={...row,termRef,term:template?.name || '',invoiceGrandTotal:row.invoiced};
  if ((!template?.installments?.length && !template?.discountType) || row.invoiced<=0) return allocateFuture(row,[voucher]);

  // The current invoice includes settlements posted after the report date.
  // Rebuild the schedule solely from the selected ledger slice. Split the
  // adjusted invoice before allocating payments, and apportion credits
  // separately to retain gross invoice and credit columns in the report.
  const date=row.event?.billDate || row.date;
  const adjustment=row.scheduleCredit || 0;
  const credits=adjustment ? installmentRows({date,balance:adjustment},template) : [];
  const invoice={
    date,paid:row.paid,writtenOff:row.credit-adjustment,balance:row.outstanding,
    paymentAllocations:row.paymentAllocations,
  };
  // Rebuild in invoice currency before distributing the ledger's actual
  // carrying amounts. Independent rounding can move a cent between buckets.
  if (row.scheduleForeign && !invoice.writtenOff && row.outstanding>=0) {
    const parts=row.paymentAllocations ?? [];
    const discounted=parts.reduce((sum,p)=>sum+(p.discounted ?? 0),0);
    const original=parts.reduce((sum,p)=>sum+(p.invoiceDiscounted ?? 0),0);
    if (discounted<=row.paid && original<=row.scheduleForeign.paid) {
      invoice.foreign={...row.scheduleForeign,discounted:original};
      invoice.discounted=discounted;
      invoice.paymentAllocations=parts.map(p=>({...p,amount:p.invoiceAmount,discounted:p.invoiceDiscounted}));
    }
  }
  const schedule=invoiceSchedule(invoice,{term:template});
  let paid=row.paid,credit=row.credit;
  const terms=schedule.map((part,i)=>{
    const adjustment=credits[i]?.due ?? 0;
    const appliedCredit=adjustment+(part.writtenOff || 0);
    paid-=part.paid;
    credit-=appliedCredit;
    return {...voucher,termIndex:i+1,percent:part.percent,due:part.date,
      ...(part.discountType && {discountType:part.discountType,discount:part.discount,discountDate:part.discountDate}),
      ...(part.discounted && {discounted:part.discounted,netPaid:part.netPaid}),
      invoiced:part.due+adjustment,paid:part.paid,credit:appliedCredit,outstanding:part.balance};
  });
  // A filtered ledger may contain more credits than the invoice share.
  // Keep the excess separate rather than losing it at the last installment.
  if (paid || credit) terms.push({...voucher,term:'',invoiced:0,paid,credit,outstanding:-paid-credit});
  return allocateFuture(row,terms);
}
