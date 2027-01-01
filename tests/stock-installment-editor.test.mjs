import test from 'node:test';
import assert from 'node:assert/strict';
import {distributePayment,installmentLimit,paymentSequence,quoteAllocation} from '../app/accounts/_components/payments/allocation.js';
import {addPaymentPart,fillOpenParts,fillPaymentLines,installmentOptions,installmentLabel,partSelections,paymentLine} from '../app/accounts/_components/payments/installments.js';
import {maxAdvanceAllocation} from '../public/invoice-currency.js';
import {invoiceSchedule} from '../public/stock-payment-terms.js';

const date='2025-03-01';
const term={installments:[
  {days:10,percent:40,discountType:'percentage',discount:'2',discountBasis:'invoice',discountValidity:5},
  {days:20,percent:60,discountType:'amount',discount:'3',discountBasis:'invoice',discountValidity:10},
]};
const base={side:'ap',ref:'INV',date,account:'211',total:10000,balance:10000,paid:0};
const invoice=(bill=base,template=term)=>({...bill,paymentSchedule:invoiceSchedule(bill,{term:template})});
const options={basePrecision:2,withholding:0,date:'2025-03-06'};
const first={...options,installments:new Map([['INV',1]])};
const second={...options,installments:new Map([['INV',2]])};

test('تجزئة مراجع السند تحفظ الترتيب والمبلغ وتمنع تكرار قسط أو جمعه بالتوزيع التلقائي',()=>{
  const bill=invoice();
  const source=paymentLine(bill,{amount:'70.00'});
  const rows=[source];
  assert(addPaymentPart(rows,0,2));
  assert.deepEqual(rows.map(r=>[r.installmentNo,r.entryAmount]),[[1,'40.00'],[2,'30.00']]);
  assert.equal(partSelections(rows).valid,true);
  assert.equal(partSelections([source,...rows]).valid,false);
  assert.equal(partSelections([rows[0],rows[0]]).valid,false);
  assert.equal(addPaymentPart(rows,0,2),false);
  const entries=distributePayment(rows,options,6400).entries;
  assert.deepEqual(entries.map(r=>[r.installmentNo,r.amount]),[[1,'40.00'],[2,'29.00']]);
  fillPaymentLines(rows,entries);
  assert.deepEqual(rows.map(r=>r.entryAmount),['40.00','29.00']);
  const all=fillOpenParts(rows,1,2);
  assert.deepEqual(all.map(r=>r.entryAmount),['40.00','60.00']);
  assert.equal(bill.balance,10000);
  assert.equal(bill.installmentNo,undefined);
});

test('التسعير المتتابع لعدة أقساط بعملة أجنبية يحافظ على آخر هللة من قيمة الفاتورة',()=>{
  const bill=invoice({...base,total:11,balance:11,foreign:{currency:'USD',precision:2,fxRate:'3.75',
    total:3,balance:3,paid:0}},{installments:[{days:1,percent:33},{days:2,percent:33},{days:3,percent:34}]});
  const terms={...options,settlement:3750000};
  const rows=fillOpenParts([paymentLine(bill)],0,2);
  const sequence=paymentSequence(terms);
  assert.deepEqual(rows.map(row=>sequence.quote(row,1).paymentAmount),[4,4,3]);
  const {entries,total}=distributePayment(rows,terms,11);
  assert.equal(total,11);
  assert.deepEqual(entries.map(r=>r.installmentNo),[1,2,3]);
  assert.equal(bill.foreign.balance,3);
  assert.equal(bill.balance,11);
});

test('توزيع المبلغ بعد خصم القسط المختار أو الأقساط الأقدم مع إبقاء الرصيد الإجمالي بعملة الفاتورة',()=>{
  const bill=invoice();
  assert.equal(installmentLimit(bill,2),6000);
  assert.equal(installmentLimit(bill,3),0);
  assert.deepEqual(distributePayment([bill],options),{entries:[{invoice:'INV',amount:'100.00'}],total:9500});
  assert.deepEqual(distributePayment([bill],first),{entries:[{invoice:'INV',amount:'40.00',installmentNo:1}],total:3800});
  assert.deepEqual(distributePayment([bill],second,1000),{entries:[{invoice:'INV',amount:'13.00',installmentNo:2}],total:1000});
  assert.equal(quoteAllocation(bill,6001,second),null);
  assert.equal(quoteAllocation(bill,300,second),null);
  assert.equal(quoteAllocation(bill,4000,{...first,date:'2025-02-28'}),null);
  assert.equal(quoteAllocation(bill,4000,{...first,date:'2025-03-07'}).paymentAmount,4000);
  assert.equal(quoteAllocation(bill,4000,{...first,withholding:500}).paymentTax,190);
  const close=invoice({...base,balance:4000,paid:6000,paymentAllocations:[{installmentNo:2,amount:6000,discounted:300}]});
  assert.deepEqual(distributePayment([close],second),{entries:[],total:0});
  const ctx={state:{baseCurrency:'SAR'},tr:x=>x,F:(n,p)=>n.toFixed(p)};
  assert.deepEqual(installmentOptions(ctx,close).map(([n])=>n),['1']);
  assert.match(installmentLabel(ctx,close,1),/2%.*2025-03-06/);
  assert.doesNotMatch(installmentLabel(ctx,close,1,true),/2%/);
});

test('توزيع جزئي حين يتجاوز الخصم الثابت نصف القسط',()=>{
  const bill=invoice(base,{days:10,discountType:'amount',discount:'80',discountBasis:'invoice',discountValidity:5});
  assert.deepEqual(distributePayment([bill],options,500),{entries:[{invoice:'INV',amount:'85.00'}],total:500});
});

test('تسعير قسط أجنبي بالعملة الأساسية وفي محفظة أخرى مع حد لمطابقة الدفعة المقدمة',()=>{
  const bill=invoice({...base,total:125000,balance:125000,foreign:{currency:'KWD',precision:3,fxRate:'12.5',
    total:100000,balance:100000,paid:0}});
  const cash={...second,settlement:12500000};
  const wallet={...cash,rate:3750000,wallet:{currency:'USD',precision:2}};
  assert.equal(installmentLimit(bill,2),60000);
  assert.equal(quoteAllocation(bill,60000,cash).paymentAmount,71250);
  const quote=quoteAllocation(bill,60000,wallet);
  assert.deepEqual([quote.discounted,quote.paymentAmount,quote.realized],[3000,19000,0]);
  assert.deepEqual(distributePayment([bill],wallet),{entries:[{invoice:'INV',amount:'60.000',installmentNo:2}],total:19000});
  const advance={date,side:'ap',balance:130000};
  const fx=[{currency:'KWD',ref:'KWD',date,purpose:'buy',fxRate:'12.5'}];
  const match=maxAdvanceAllocation(advance,bill,fx,date,{},'SAR',installmentLimit(bill,2));
  assert.deepEqual([match.amount,match.invoiceAmount],[75000,60000]);
  assert.equal(maxAdvanceAllocation(advance,bill,fx,date,{},'SAR',0),null);
});
