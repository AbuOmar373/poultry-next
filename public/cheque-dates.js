import {isChequeMode} from './cheque-mode.js';

// A Payment Entry can cover several invoices plus an advance. All its cash
// and wallet legs share the reference date, even when their amounts differ.
export function chequeDates(state) {
  const dates=new Map();
  const modes=new Set((state.setup ?? state.events ?? [])
    .filter(row=>row.type==='payment_mode' && !row.voided && isChequeMode(row)).map(row=>row.ref));
  for (const payment of [...(state.paymentEntries ?? []),...(state.journalEntries ?? [])]) {
    if (payment.voided || !payment.referenceDate || !modes.has(payment.paymentMode)) continue;
    for (const ref of payment.refs ?? [payment.ref]) dates.set(ref,payment.referenceDate);
  }
  // Legacy vouchers can have a separate dated instrument. That instrument
  // remains authoritative, including when the method name suggests a cheque.
  for (const cheque of state.banking?.cheques ?? [])
    if (!cheque.voided) dates.set(cheque.paymentRef,cheque.chequeDate);
  return dates;
}
