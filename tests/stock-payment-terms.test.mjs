import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, FarmError, normalizeEvent, TYPES } from '../lib/engine.mjs';
import { prepareProfessionalEvent } from '../lib/professional-accounting.mjs';
import { stockPaymentTerms } from '../lib/stock-payment-terms.mjs';
import { installmentRows, invoiceSchedule, overdueAmount, paymentDueDate } from '../public/stock-payment-terms.js';
import { paymentTermPayload } from '../app/accounts/_components/ledger/payment-terms.js';
import { partyDocuments } from '../app/accounts/_components/parties/statements.js';
import { suggestDueDate } from '../app/accounts/_components/ledger/forms.js';
import { exportSales, salesPreferences, salesRegister } from '../app/accounts/_components/invoices/sales-register.js';

const start = '2024-01-25';
const term = normalizeEvent(paymentTermPayload({date:start,ref:'END',name:'End',basis:'months',termCount:'2',
  creditDays1:'0',portion1:'40',creditDays2:'1',portion2:'60'}));
const setup = {events:[term],professional:[{kind:'policy',saleTerm:term.ref,purchaseTerm:term.ref}]};
const saleInvoice = {invoice:true,type:'sale'};
const purchaseInvoice = {invoice:true,type:'purchase'};

test('المهلة من تاريخ الفاتورة أو من نهاية الشهر وتشمل فبراير الكبيس ونهاية السنة',()=>{
  assert.deepEqual(normalizeEvent(term),term);
  assert.equal(paymentDueDate({days:10},start),'2024-02-04');
  assert.equal(paymentDueDate({basis:'month-end',days:10},start),'2024-02-10');
  assert.equal(paymentDueDate(term,start),'2024-02-29');
  assert.equal(paymentDueDate(term,'2025-01-30'),'2025-02-28');
  assert.equal(paymentDueDate(term,'2024-12-01'),'2025-01-31');
  assert.equal(paymentDueDate(term,'2024-02-30'),'');
  assert.equal(paymentDueDate(null,start),'');
  assert.deepEqual(installmentRows({date:start,balance:19},null),[]);
  assert.deepEqual(installmentRows({date:start,balance:19},{days:2}),[
    {date:'2024-01-27',percent:'100.00',paid:0,due:19,balance:19}]);
  for (const invalid of [{basis:'invalid'}, {basis:'months',days:121,installments:undefined}])
    assert.throws(()=>normalizeEvent({...term,...invalid}),FarmError);
  const form={dataset:{type:'purchase'},elements:{termRef:{value:'END'},date:{value:'2024-02-12'},
    billDate:{value:start},dueDate:{dataset:{}}}};
  suggestDueDate(form,{},[term]);
  assert.equal(form.elements.dueDate.value,'2024-02-29');
});

test('تحسب كل فاتورة مهلتها وتقبل المهلة اليدوية والإعفاء الصريح من سياسة المنشأة',()=>{
  const order = {date:start};
  const child = {date:'2024-02-03',termRef:'END'};
  assert.deepEqual(stockPaymentTerms(setup,order,{type:'sale'}),{termRef:'END',paymentDueDate:'2024-02-29'});
  assert.deepEqual(stockPaymentTerms(setup,{...order,termRef:''},{type:'sale'}),{});
  assert.equal(stockPaymentTerms(setup,child,saleInvoice).dueDate,'2024-03-31');
  const bill = {...child,billDate:start};
  assert.equal(stockPaymentTerms(setup,bill,purchaseInvoice).dueDate,'2024-02-29');
  const exempt = stockPaymentTerms(setup,{...bill,termRef:''},purchaseInvoice);
  assert.deepEqual(exempt,{dueDate:start});
  const raw = {type:'purchase',date:child.date,billDate:start};
  assert.equal(prepareProfessionalEvent({...raw,...exempt},setup).event.termRef,undefined);
  assert.equal(prepareProfessionalEvent(raw,setup).event.dueDate,'2024-02-29');
  assert.deepEqual(stockPaymentTerms(setup,{...order,dueDate:'2024-02-15'},saleInvoice),{dueDate:'2024-02-15'});
  for (const invalid of [{termRef:'UNKNOWN'}, {date:'2024-01-15'}, {dueDate:'2024-03-30'},
    {termRef:'',dueDate:'2023-12-31'}])
    assert.throws(()=>stockPaymentTerms(setup,{...child,...invalid},saleInvoice),FarmError);
  assert.throws(()=>stockPaymentTerms({events:[{...term,voided:true}]},child,saleInvoice),FarmError);
});

test('يُرتب المزج بين أيام الفاتورة ونهاية الشهر حسب التاريخ الفعلي ويرفض التكرار عند الترحيل',()=>{
  const mixed = normalizeEvent(paymentTermPayload({date:start,ref:'MIX',name:'Mix',termCount:3,
    creditDays1:'10',portion1:'30',creditDays2:'0',creditBasis2:'month-end',portion2:'25',
    creditDays3:'1',creditBasis3:'months',portion3:'45'}));
  assert.deepEqual(normalizeEvent(mixed),mixed);
  const rows = date=>installmentRows({date,balance:100},mixed).map(row=>[row.date,row.due]);
  assert.deepEqual(rows(start),[['2024-01-31',25],['2024-02-04',30],['2024-02-29',45]]);
  assert.deepEqual(rows('2024-02-01'),[['2024-02-11',30],['2024-02-29',25],['2024-03-31',45]]);
  const duplicate = {date:'2024-02-19',termRef:'MIX'};
  assert.deepEqual(rows(duplicate.date),[]);
  assert.throws(()=>stockPaymentTerms({events:[mixed]},duplicate,saleInvoice),FarmError);
  const invalid = [...mixed.installments,{days:0,basis:'invalid',percent:1}];
  assert.throws(()=>normalizeEvent({...mixed,installments:invalid}),FarmError);
});

const line = {item:'F',location:'MAIN',qty:3,price:'5',party:'A',date:'2024-02-01',termRef:'END'};
const events = [
  term,
  {type:'fx_account',ref:'FX',currency:'USD',precision:2,fxName:'USD',date:start},
  {type:'fx_rate',ref:'FXR',currency:'USD',purpose:'market',fxRate:'3.75',date:start},
  {...line,type:'purchase',ref:'P',dueDate:'2024-02-29',billDate:start},
  {...line,type:'sale',product:'item',ref:'S',dueDate:'2024-03-31',invoiceRateRef:'FXR'},
];
const receipt = {type:'receive',ref:'R',invoice:'S',amount:'2',date:'2024-02-21',settlementRateRef:'FXR'};
const credit = {type:'return_item',ref:'X',invoice:'S',qty:'1',date:'2024-02-22',note:'credit'};
const dunning = {type:'dunning',invoice:'S',ref:'D',date:'2024-03-01'};
function report(...extra) {
  const data={start,barns:[],locations:[{code:'MAIN'}],items:[{code:'F',group:'feed'}],events:[...events,...extra]};
  return {...data,...compute(data,'2024-03')};
}

test('يتبع جدول الذمم فاتورة المورد والمرتجع والسداد الأجنبي ولا تُطالب إلا بالأقساط المتأخرة',()=>{
  const state = report(receipt,credit,dunning);
  const [purchase,sale] = state.invoices;
  assert.deepEqual(purchase.paymentSchedule.map(p=>p.date),['2024-01-31','2024-02-29']);
  assert.deepEqual(sale.paymentSchedule.map(p=>[p.date,p.due,p.paid,p.balance,p.foreign.due,p.foreign.paid,p.foreign.balance]),
    [['2024-02-29',1500,750,750,400,200,200],['2024-03-31',2250,0,2250,600,0,600]]);
  assert.equal(overdueAmount(sale,'2024-02-29'),0);
  assert.equal(overdueAmount(sale,dunning.date),750);
  assert.equal(state.collections.reminders[0].amount,750);
  assert.equal(state.collections.reminders[0].dueDate,'2024-02-29');
  assert.throws(()=>report(receipt,credit,{...dunning,date:'2024-02-29'}),FarmError);
  assert.throws(()=>report({...receipt,amount:'4'},credit,dunning),FarmError);
  const row=partyDocuments({state,TYPE:TYPES,view:'sales-invoices'},dunning.date).byRef.get('S');
  assert.deepEqual([row.dueDate,row.nextDueDate,row.days,row.overdue],['2024-03-31','2024-02-29',1,750]);
  const paid = report({...receipt,amount:'4'},credit).invoices[1];
  assert.equal(paid.nextDueDate,'2024-03-31');
  assert.equal(overdueAmount(paid,dunning.date),0);
  const cancelled = report({...receipt,voided:true},{...credit,voided:true});
  assert.deepEqual(cancelled.invoices,report().invoices);
});

test('لا يترك التقريب رصيدًا متأخرًا بعد سداد قيمة القسط الأجنبي بالكامل',()=>{
  const invoice={date:start,paid:4,balance:3,foreign:{currency:'USD',precision:2,paid:1,balance:1}};
  const parts = invoiceSchedule(invoice,{term});
  assert.deepEqual(parts.map(p=>[p.due,p.paid,p.balance,p.foreign.balance]),[[4,4,0,0],[3,0,3,1]]);
  const writtenOff = invoiceSchedule({...invoice,balance:0,writtenOff:3,
    foreign:{...invoice.foreign,balance:0,writtenOff:1}},{term});
  assert.deepEqual(writtenOff.map(p=>[p.balance,p.writtenOff,p.foreign.writtenOff]),[[0,0,0],[0,3,1]]);
});

test('يشمل فلتر الاستحقاق كل قسط ويصدر الرصيد المتأخر ومرجع الشرط لكل فاتورة مرة واحدة',()=>{
  const state=report(receipt,credit);
  for (const purchase of [false,true]) {
    const ctx={state,TYPE:TYPES,view:purchase?'purchase-invoices':'sales-invoices',month:'2024-03',tr:String,
      today:()=>dunning.date,params:new URLSearchParams('status=overdue'),sales:salesPreferences(purchase),
      csv:(_,heads,rows)=>rows.map(row=>Object.fromEntries(heads.map((key,i)=>[key,row[i]])))};
    const due=purchase?'2024-01-31':'2024-02-29';
    ctx.sales.dueStart=ctx.sales.dueEnd=due;
    const register=salesRegister(ctx);
    assert.deepEqual(register.rows.map(row=>row.ref),[purchase?'P':'S']);
    const [invoice]=exportSales(ctx,register);
    assert.equal(invoice['شرط سداد'],'END');
    assert.equal(invoice['أقرب استحقاق مفتوح'],due);
    assert.equal(invoice['المبلغ المتأخر'],purchase?15:7.5);
    ctx.sales.dueStart=ctx.sales.dueEnd='2024-02-12';
    assert.equal(salesRegister(ctx).rows.length,0);
  }
});
