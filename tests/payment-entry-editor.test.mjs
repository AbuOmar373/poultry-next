import test from 'node:test';
import assert from 'node:assert/strict';
import { decimal, outstandingInvoices, distributePayment, quoteAllocation } from '../app/accounts/_components/payments/allocation.js';
import { paymentPayload } from '../app/accounts/_components/payments/editor.js';

const terms = {basePrecision:2,withholding:0};
const bill = {side:'ap',account:'211',date:'2025-02-01',balance:1000,party:'اسم مشترك',partyKey:'key-1'};
const buyer = {key:'key-1',side:'ap'};

test('يتقيّد جلب الفواتير بهوية الطرف وتاريخ السند والتعليق والعملة والتصفية',()=>{
  const state = {
    invoices:[
      {...bill,ref:'A',dueDate:'2025-02-09',balance:1500},
      {...bill,ref:'B',dueDate:'2025-02-05'},
      {...bill,ref:'PAID',balance:0},
      {...bill,ref:'OTHER',partyKey:'key-2'},
      {...bill,ref:'SIDE',side:'ar'},
      {...bill,ref:'HELD'},
      {...bill,ref:'FUTURE',date:'2025-02-23'},
      {...bill,ref:'USD',foreign:{balance:300,precision:2,currency:'USD'}},
    ],
    events:[{ref:'A',supplierBill:'INV-१२३',lines:[{center:'C'}]}],
    purchaseHolds:[{invoice:'HELD',releaseDate:'2025-02-15'}],
  };
  const refs = (filter,date='2025-02-12')=>outstandingInvoices(state,buyer,date,filter).map(row=>row.ref);
  assert.deepEqual(refs({currency:'SAR'}),['B','A']);
  assert.deepEqual(refs({currency:'SAR'},'2025-02-15'),['HELD','B','A']);
  assert.deepEqual(refs({dueFrom:'2025-02-06',center:'C'}),['A']);
  assert.deepEqual(refs({from:'2025-02-01',minimum:'5.95',maximum:'10'}),['B']);
  assert.deepEqual(refs({currency:'USD'}),['USD']);
  assert.deepEqual(refs({invoiceSearch:'inv-١٢٣'}),['A']);
  assert.deepEqual(refs({invoiceSearch:'usd'}),['USD']);
  assert.deepEqual(refs({to:'2025-01-31'}),[]);
});

test('يوزع المبلغ على أقدم الفواتير بدقة العملة ويترك الفائض دفعة مقدمة',()=>{
  const invoices = [{...bill,ref:'B'},{...bill,ref:'A'}];
  const {entries,total} = distributePayment(invoices,terms,1205);
  assert.deepEqual(entries,[{invoice:'B',amount:'10.00'},{invoice:'A',amount:'2.05'}]);
  assert.equal(total,1205);
  const excess = distributePayment(invoices,{...terms,basePrecision:3},2450);
  assert.equal(2450-excess.total,450);
  assert.equal(excess.entries[1].amount,'1.000');
  assert.equal(decimal(Number.MAX_SAFE_INTEGER,3),'9007199254740.991');
  assert.equal(distributePayment(invoices,terms,0).entries.length,0);
});

test('تسعير السداد والاستقطاع بنفس دقة الدفتر والفاتورة وحساب العملة',()=>{
  const invoice = {...bill,ref:'KW',balance:1500,foreign:{currency:'KWD',precision:3,balance:1200,fxRate:'12.5'}};
  const usd = {...terms,settlement:12500000,rate:3750000,wallet:{currency:'USD',precision:2}};
  const paid = distributePayment([invoice],usd,450);
  assert.equal(paid.total,400);
  assert.equal(paid.entries[0].amount,'1.200');
  const partial = distributePayment([invoice],usd,101);
  assert.equal(partial.total,101);
  const amount = Math.round(Number(partial.entries[0].amount)*1000);
  assert.ok(quoteAllocation(invoice,amount+1,usd).paymentAmount>101);
  const withheld = quoteAllocation(invoice,1200,{...usd,withholding:500});
  assert.equal(withheld.paymentNet,380);
  assert.equal(withheld.paymentTax,20);
  assert.equal(quoteAllocation(invoice,1200,{...terms,settlement:12500000}).paymentAmount,1500);
  assert.equal(quoteAllocation(bill,123,{...terms,withholding:500}).paymentTax,6);
  assert.equal(quoteAllocation({...bill,account:'212'},123,{...terms,withholding:500}),null);
});

test('تحتفظ المسودة برقم الإصدار والأبعاد والسعر المشترك دون بيانات الواجهة',()=>{
  const entries = [{invoice:'I',amount:'7.500'}];
  const form = {dataset:{savingDraft:'yes',originalRef:'OLD',version:'3',amendedFrom:'CANCELLED'},
    elements:{settlementRateRef:{value:'KWD-R'}},paymentAllocations:submit=>{ assert.equal(submit,false); return entries; }};
  const [path,body] = paymentPayload(form,{type:'receive',ref:'NEW',date:'2025-02-02',party:'عميل',partyRef:'I',
    amount:'7.500',fxAccount:'KWD-W',paymentRateRef:'KWD-R',allocate:'on',minimum:'10','dimension-BATCH':'A'});
  assert.equal(path,'accounting/payment-entry');
  assert.deepEqual(body,{action:'save',originalRef:'OLD',version:3,event:{amendedFrom:'CANCELLED',type:'receive',
    ref:'NEW',date:'2025-02-02',party:'عميل',partyRef:'I',amount:'7.500',fxAccount:'KWD-W',paymentRateRef:'KWD-R',
    settlementRateRef:'KWD-R',dimensions:{BATCH:'A'},entries}});
});
