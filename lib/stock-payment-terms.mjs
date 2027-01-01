import { date, fail, txt } from './engine.mjs';
import { paymentDueDate } from '../public/stock-payment-terms.js';

// Order deadlines are forecasts. Recalculate the schedule for each invoice
// from its own date (the supplier's bill date when supplied).
export function stockPaymentTerms(data, raw, {invoice = false, type} = {}) {
  const manual = invoice && raw.dueDate ? date(raw.dueDate, 'تاريخ الاستحقاق') : '';
  const origin = date(invoice && type === 'purchase' && raw.billDate ? raw.billDate : raw.date);
  const useDefault = raw.termRef === undefined && !manual;
  const ref = useDefault ? data.professional?.find(row => row.kind === 'policy')?.[type + 'Term'] : raw.termRef;
  if (ref !== undefined && ref !== '') {
    const termRef = txt(ref,'المرجع',80);
    const term = data.events.find(row => row.type === 'payment_term' && row.ref === termRef &&
      !row.voided && row.date <= raw.date);
    if (term) {
      const dueDate = paymentDueDate(term,origin);
      if (!dueDate || (manual && manual !== dueDate)) fail('تاريخ الاستحقاق لا يطابق شرط السداد.');
      date(dueDate,'تاريخ الاستحقاق');
      return {termRef, paymentDueDate:dueDate, ...(invoice && {dueDate})};
    }
    if (!useDefault) fail('التعريف غير متاح بتاريخ المستند.');
  }
  if (manual && manual < origin) fail('لا يمكن أن يسبق الاستحقاق تاريخ المستند.');
  // Preserve an explicit opt-out through the general invoice policy pass.
  if (manual || (invoice && raw.termRef === '')) return {dueDate:manual || origin};
  return {};
}
