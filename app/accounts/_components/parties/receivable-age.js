import {installmentRows} from '../ledger/payment-terms.js';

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
  let available=row.future || 0,index=0,used=0;
  return terms.map(term=>{
    const future=Math.max(0,Math.min(available,term.outstanding));
    available-=future;
    let pending=future;
    const futurePayments=[];
    while (pending>0 && index<payments.length) {
      const payment=payments[index];
      const amount=Math.min(pending,payment.amount-used);
      if (amount>0) {
        futurePayments.push({...payment,amount});
        used+=amount;
        pending-=amount;
      }
      if (!(amount>0) || used>=payment.amount) {
        index++;
        used=0;
      }
    }
    const futureRefs=futurePayments.length?[...new Set(futurePayments.map(p=>p.ref))]:
      future?(row.futureRefs ?? []):[];
    return {...term,future,futurePayments,futureRefs,remaining:term.outstanding-future};
  });
}

export function receivableTerms(row,state) {
  const termRef=row.event?.termRef || row.termRef || '';
  const template=termRef && state.setup?.find(t=>t.type==='payment_term' && t.ref===termRef);
  const voucher={...row,termRef,term:template?.name || '',invoiceGrandTotal:row.invoiced};
  if (!template?.installments?.length || row.invoiced<=0) return allocateFuture(row,[voucher]);

  // The current invoice includes settlements posted after the report date.
  // Rebuild the schedule solely from the selected ledger slice. Credits are
  // applied after payments, using the same FIFO and cumulative rounding as
  // the invoice printout, in whichever currency the ledger selected.
  const schedule=installmentRows({
    date:row.event?.billDate || row.date,paid:row.paid,writtenOff:row.credit,balance:row.outstanding,
  },template);
  let paid=row.paid,credit=row.credit;
  const terms=schedule.map((part,i)=>{
    paid-=part.paid;
    credit-=part.writtenOff || 0;
    return {...voucher,termIndex:i+1,percent:part.percent,due:part.date,
      invoiced:part.due,paid:part.paid,credit:part.writtenOff || 0,outstanding:part.balance};
  });
  // A filtered ledger may contain more credits than the invoice share.
  // Keep the excess separate rather than losing it at the last installment.
  if (paid || credit) terms.push({...voucher,term:'',invoiced:0,paid,credit,outstanding:-paid-credit});
  return allocateFuture(row,terms);
}
