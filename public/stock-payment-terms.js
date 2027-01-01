import { applyInstallmentAllocations } from './installment-settlement.js';

// UTC calendar arithmetic keeps the browser, posting and replay in agreement.
// The legacy "days" field is an offset in months for the months basis only.
function deadline(originDate, basis, offset) {
  if (!originDate || offset == null || offset === '' || !Number.isInteger(Number(offset)) || Number(offset)<0) return '';
  const date = new Date(originDate + 'T00:00:00Z');
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0,10) !== originDate) return '';
  const months = basis === 'months';
  if (months || basis === 'month-end') date.setUTCMonth(date.getUTCMonth() + 1 + (months ? Number(offset) : 0), 0);
  if (!months) date.setUTCDate(date.getUTCDate() + Number(offset));
  return Number.isFinite(date.valueOf()) ? date.toISOString().slice(0,10) : '';
}

// Mixed offsets may change order between months. Sort the actual deadlines,
// retaining their shares, and reject collisions on the document date.
function deadlines(term, origin) {
  if (!term) return [];
  const parts = term.installments ?? [{...term,percent:'100.00'}];
  const rows = parts.map(({days,basis,percent,discountType,discount,discountBasis,discountValidity})=>({
    date:deadline(origin,basis ?? term.basis,days),percent,
    ...(discountType && {discountType,discount,discountDate:deadline(origin,discountBasis,discountValidity)}),
  }))
    .sort((a,b)=>a.date<b.date ? -1 : a.date>b.date ? 1 : 0);
  return rows.some((row,i)=>!row.date || row.date === rows[i-1]?.date ||
    (row.discountType && (!row.discountDate || row.discountDate > row.date))) ? [] : rows;
}

export function paymentDueDate(term, originDate) {
  return deadlines(term,originDate).at(-1)?.date ?? '';
}

// Net credits reduce the amount to split. Cumulative rounding preserves each
// minor unit. Apply payments first, then write-offs, oldest installment first.
function split(amounts, term, origin, invoice) {
  let remaining = amounts.paid ?? 0;
  let relief = amounts.writtenOff ?? 0;
  const total = BigInt(amounts.balance) + BigInt(remaining) + BigInt(relief);
  let previous = 0, cumulative = 0;
  const rows = deadlines(term,origin).map(part => {
    const {percent} = part;
    cumulative += Math.round(Number(percent) * 100);
    const through = Number((total * BigInt(cumulative) + 5000n) / 10000n);
    const due = through - previous;
    previous = through;
    const paid = Math.min(remaining, due);
    remaining -= paid;
    const writtenOff = Math.min(relief,due-paid);
    relief -= writtenOff;
    return { ...part, due, paid, ...(amounts.writtenOff && {writtenOff}), balance:due - paid - writtenOff };
  });
  return applyInstallmentAllocations(rows,invoice);
}

export function installmentRows(invoice, term) {
  if (invoice.paymentSchedule && term?.ref && invoice.termRef === term.ref)
    return invoice.paymentSchedule.map(row => row.foreign ? {...row,...row.foreign} : {...row});
  return term ? split(invoice.foreign ?? invoice,term,invoice.billDate || invoice.date,invoice) : [];
}

export function paymentTermIndex(events) {
  const terms = new Map();
  for (const event of events) if (event.type === 'payment_term') terms.set(event.ref,event);
  const index = new Map();
  if (!terms.size) return index;
  for (const event of events) {
    const term = terms.get(event.termRef);
    if (term) index.set(event.ref,{term,billDate:event.billDate});
  }
  return index;
}

// Allocate each actual carrying amount over the matching foreign installments.
// Splitting the base independently could leave a fully paid FX installment
// overdue by a rounding unit, or shift the receipt into the next month.
export function invoiceSchedule(invoice, {term,billDate}) {
  const origin = billDate || invoice.billDate || invoice.date;
  if (!invoice.foreign) return split(invoice,term,origin,invoice);
  const {currency,precision} = invoice.foreign;
  const rows = split(invoice.foreign,term,origin,invoice).map(({date,percent,...amounts}) => {
    const {discountType,discount,discountDate} = amounts;
    return {date,percent,...(discountType && {discountType,discount,discountDate}),
      due:0,foreign:{currency,precision,...amounts}};
  });
  const discounted = !!invoice.foreign.discounted;
  const components = ['balance',...(discounted ? ['netPaid','discounted'] : ['paid']),...(invoice.writtenOff ? ['writtenOff'] : [])];
  for (const key of components) {
    const value = key==='netPaid' ? invoice.paid-(invoice.discounted ?? 0) : invoice[key] ?? 0;
    const original = key==='netPaid' ? invoice.foreign.paid-invoice.foreign.discounted : invoice.foreign[key] ?? 0;
    const total = BigInt(original);
    let cumulative = 0n, previous = 0;
    for (const row of rows) {
      cumulative += BigInt(key==='netPaid' ? row.foreign.paid-(row.foreign.discounted ?? 0) : row.foreign[key] ?? 0);
      const through = total ? Number((cumulative * BigInt(value) + total/2n) / total) : 0;
      row[key] = through - previous;
      row.due += row[key];
      previous = through;
    }
  }
  if (discounted) for (const row of rows) row.paid = row.netPaid + row.discounted;
  return rows;
}

// Derived only after all postings. Voids, credits, and settlement reversals
// therefore rebuild both currency schedules without a second source of truth.
export function projectPaymentSchedules(index,invoices) {
  for (const [ref,{term,billDate}] of index) {
    const invoice = invoices.get(ref);
    if (!invoice) continue;
    const rows = invoiceSchedule(invoice,{term,billDate});
    invoice.termRef = term.ref;
    if (billDate) invoice.billDate = billDate;
    invoice.paymentSchedule = rows;
    const next = rows.find(row => row.balance > 0 || row.foreign?.balance > 0);
    if (next) invoice.nextDueDate = next.date;
  }
}

export function openInstallments(invoice) {
  return invoice.paymentSchedule?.filter(row => row.balance > 0) ??
    [{date:invoice.dueDate || invoice.date,balance:invoice.balance}];
}

export function overdueAmount(invoice,cutoff) {
  return openInstallments(invoice).reduce((sum,row) => sum + (row.date < cutoff ? row.balance : 0),0);
}
