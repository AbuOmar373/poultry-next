import {invoiceSchedule} from '../public/stock-payment-terms.js';
import {discountPortion,installmentSettlement} from '../public/installment-settlement.js';

const invalid=fail=>fail('راجع القسط المحدد ورصيده والمبلغ بعد خصم السداد المبكر.');
const share=(amount,part,total)=>total?Number((BigInt(amount)*BigInt(part)+BigInt(total)/2n)/BigInt(total)):0;

// Derive eligibility from the state immediately BEFORE posting this voucher.
// An advance already moved cash, so matching it never creates a new discount.
export function installmentPlan(context,e,bill,amount,{advance=false}={}) {
  const {paymentTerms,basePrecision,fail}=context;
  const definition=paymentTerms.get(bill.ref);
  if (!definition) {
    if (e.installmentNo) invalid(fail);
    return;
  }
  const date=e.paymentReferenceDate ?? e.date;
  const paymentSchedule=invoiceSchedule(bill,definition);
  const hasDiscount=paymentSchedule.some(row=>row.discountType);
  if (!e.installmentNo && !hasDiscount && !bill.paymentAllocations) return;
  if (hasDiscount && !advance && date<bill.date) invalid(fail);
  const plan=installmentSettlement({...bill,paymentSchedule},{date,amount,installmentNo:e.installmentNo,
    basePrecision,advance});
  if (!plan) invalid(fail);
  const {discounted}=plan;
  const baseDiscount=discountPortion(bill,amount,discounted);
  if (discounted && !baseDiscount) invalid(fail);
  return {...plan,amount,baseDiscount,freeze:!!(e.installmentNo || hasDiscount),
    ...(discounted && {discountAccount:e.postedCompanyAccounts?.defaultDiscountAccount || (bill.side==='ar'?'519':'406')})};
}

export function recordInstallmentPayment(e,bill,plan,applied) {
  if (!plan) return {};
  const {allocations,amount,baseDiscount,discounted,discountAccount}=plan;
  let net=0,rebate=0,bookNet=0,bookRebate=0;
  const portions=allocations.map(part=>{
    net+=part.amount-part.discounted;
    rebate+=part.discounted;
    const nextNet=share(applied-baseDiscount,net,plan.net);
    const nextDiscount=share(baseDiscount,rebate,discounted);
    const baseDiscounted=nextDiscount-bookRebate;
    const entry={ref:e.ref,date:e.date,...part,baseAmount:nextNet-bookNet+baseDiscounted,baseDiscounted,
      ...(baseDiscounted && {discountAccount})};
    bookNet=nextNet;
    bookRebate=nextDiscount;
    return entry;
  });
  (bill.paymentAllocations ??=[]).push(...portions);
  if (discounted) {
    bill.discounted=(bill.discounted ?? 0)+baseDiscount;
    if (bill.foreign) bill.foreign.discounted=(bill.foreign.discounted ?? 0)+discounted;
  }
  return {installmentAllocations:portions,...(e.installmentNo && {installmentNo:e.installmentNo}),
    ...(discounted && {discounted,baseDiscount,discountAccount}),amount};
}

export function releaseInstallments(bill,payment,ref,fail) {
  if (bill.paymentAllocations) {
    bill.paymentAllocations=bill.paymentAllocations.filter(row=>row.ref!==ref);
    if (!bill.paymentAllocations.length) delete bill.paymentAllocations;
  }
  const {baseDiscount,discounted,discountAccount}=payment;
  if (!baseDiscount) return [];
  const release=(invoice,n)=>{
    if (invoice.discounted<n) invalid(fail);
    invoice.discounted-=n;
    if (!invoice.discounted) delete invoice.discounted;
  };
  release(bill,baseDiscount);
  if (bill.foreign) release(bill.foreign,discounted);
  return [bill.side==='ar'?[discountAccount,0,baseDiscount]:[discountAccount,baseDiscount,0]];
}
