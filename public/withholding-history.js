import { withholdingQuote, withholdingRate } from './withholding-categories.js';
import { taxCategoryKey } from './sales-tax-templates.js';

// Totals are held in integer company-currency units, even when invoices,
// receipts and remittances use different currencies.
export function withholdingHistory(state,category,{date,group='',party,side,ref}) {
  const rate=withholdingRate(category,date,group);
  let prior=0,priorTax=0;
  if (!rate || !party) return {prior,priorTax};
  const events=state.events ?? [];
  const reversed=new Set(events.filter(e=>!e.voided && e.type==='reverse_journal' && e.date<=date).map(e=>e.journalRef));
  const key=taxCategoryKey(party);
  const scope=taxCategoryKey(group);
  for (const e of events) {
    const w=e.postedWithholding;
    if (e.voided || !w || e.ref===ref || reversed.has(e.ref) || w.category!==category.code ||
        e.date<rate.fromDate || e.date>date || w.side!==side || taxCategoryKey(w.group)!==scope ||
        taxCategoryKey(w.party)!==key) continue;
    prior+=w.base;
    priorTax+=w.tax;
  }
  return {prior,priorTax};
}

export function withholdingPortion(amount,part,whole) {
  if (![amount,part,whole].every(n=>Number.isSafeInteger(n) && n>=0) || !whole) return;
  const value=Number((BigInt(amount)*BigInt(part)+BigInt(whole)/2n)/BigInt(whole));
  if (Number.isSafeInteger(value)) return value;
}

export function paymentWithholding(category,context,bill,gross) {
  if (!bill || bill.side!=='ap' || bill.withholding) return;
  const net=bill.net==null ? gross : withholdingPortion(gross,bill.net,bill.net+(bill.tax ?? 0));
  return withholdingQuote(category,{...context,gross,net});
}

export function invoiceWithholding(category,context,amounts) {
  const {net,gross,originalTotal,side}=amounts;
  const quote=withholdingQuote(category,{...context,gross,net});
  if (!quote || !gross) return;
  const originalTax=withholdingPortion(originalTotal,quote.tax,gross);
  const sign=side==='supplier'?-1:1;
  const total=originalTotal+sign*originalTax;
  const bookTotal=gross+sign*quote.tax;
  if (quote.tax && !originalTax || ![total,bookTotal].every(n=>Number.isSafeInteger(n) && n>0)) return;
  return {...quote,originalTax,total,bookTotal};
}

// Stock quick entry and the multi-line editor must preview the same
// payable, including the amount used for an immediate payment.
export function previewInvoiceWithholding(state,form,totals,tr) {
  const f=form.elements;
  const control=f.withholdingCategory;
  if (!control) return;
  control.setCustomValidity('');
  if (!control.value || !totals) return;
  const category=state.professional.find(r=>r.kind==='tax-withholding-category' && r.code===control.value);
  const context={date:f.date.value,group:f.withholdingGroup.value,party:f.party.value,ref:f.ref.value,
    side:form.dataset.type==='purchase'?'supplier':'customer',digits:state.basePrecision ?? 2};
  const quote=invoiceWithholding(category,{...context,...withholdingHistory(state,category,context)},
    {net:totals.bookNet,gross:totals.bookNet+totals.bookTax,originalTotal:totals.total,side:context.side});
  if (!quote) {
    const error=tr('لا توجد نسبة استقطاع سارية لهذا التاريخ والمجموعة.');
    control.setCustomValidity(error);
    return {error};
  }
  return {...quote,delta:quote.total-totals.total};
}
