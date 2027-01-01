import test from 'node:test';
import assert from 'node:assert/strict';
import {compute} from '../lib/engine.mjs';
import {ledgerSource} from '../app/accounts/_components/reports/gl-source.js';

const start='2025-03-01',date='2025-03-02',party='طرف الاختبار';
const base=[
  {type:'open_cash',date:start,ref:'CAP',amount:2000},
  {type:'fx_account',date:start,ref:'UNIT',fxName:'دولار',currency:'USD',precision:2},
  {type:'fx_rate',date:start,ref:'BOOK',currency:'USD',purpose:'market',fxRate:'3.75'},
  {type:'fx_rate',date,ref:'NEW',currency:'USD',purpose:'market',fxRate:'4'},
  {type:'payment_term',date:start,ref:'D',name:'أقساط',installments:[
    {days:10,percent:40,discountType:'percentage',discount:2,discountValidity:5},
    {days:20,percent:60,discountType:'amount',discount:3,discountValidity:10},
  ]},
];
const purchase={type:'purchase',date:start,ref:'PI',party,item:'X',location:'MAIN',qty:10,price:10,
  termRef:'D',dueDate:'2025-03-21',invoiceRateRef:'BOOK'};
const sale={...purchase,type:'sale',product:'item',ref:'SI'};
const collect={type:'receive',ref:'R',date,invoice:'SI',installmentNo:2,amount:60,settlementRateRef:'NEW'};
const pay={type:'pay',ref:'P',date,invoice:'PI',installmentNo:2,amount:60,settlementRateRef:'NEW'};
const refund={type:'return_item',date:'2025-03-06',ref:'RET',invoice:'SI',qty:10,refundAmount:57,cashAccount:'111',note:'إرجاع'};
const unlink={type:'unlink_payment',date:'2025-03-04',ref:'U',invoice:'SI',transactionRef:'R',note:'تصحيح'};

function ledger(...events) {
  const data={start,mode:'live',events:[...base,...events],barns:[],locations:[{code:'MAIN'}],
    items:[{code:'X',group:'feed',name:'علف',unit:'kg'}]};
  const state={...data,...compute(data,'2025-03')};
  const source=ledgerSource(state);
  return (ref,account)=>{
    const entry=state.journal.find(row=>row.ref===ref && row.lines.some(l=>l.account===account));
    assert(entry,ref+' · '+account);
    const index=entry.lines.findIndex(l=>l.account===account);
    const row=source(entry,entry.lines[index],index);
    return [row.transactionCurrency,row.transactionDebit-row.transactionCredit];
  };
}

test('تقتصر الذمة في مرتجع النقد الأجنبي على غير المسدد بعد استبعاد الخصم المعكوس',()=>{
  const list=ledger(purchase,sale,collect,refund);
  assert.deepEqual(list('R','112'),['USD',-6000]);
  assert.deepEqual(list('R','111'),['SAR',22800]);
  assert.deepEqual(list('RET','112'),['USD',-4000]);
  assert.deepEqual(list('RET','111'),['USD',-5700]);
  const supplier=ledger(purchase,pay,{...refund,invoice:'PI'});
  assert.deepEqual(supplier('P','211'),['USD',6000]);
  assert.deepEqual(supplier('P','111'),['SAR',-22800]);
  assert.deepEqual(supplier('RET','211'),['USD',4000]);
  assert.deepEqual(supplier('RET','111'),['USD',5700]);
});

test('فك سند بخصم يعكس إجمالي الذمة ويحوّل صافي النقد فقط إلى رصيد مقدم',()=>{
  const list=ledger(purchase,sale,{...collect,fxAccount:'UNIT'},unlink,
    {type:'allocate_advance',date:'2025-03-05',invoice:'SI',ref:'M',transactionRef:'U',amount:25});
  assert.deepEqual(list('R','FX1'),['USD',5700]);
  assert.deepEqual(list('R','112'),['USD',-6000]);
  assert.deepEqual(list('U','112'),['USD',6000]);
  assert.deepEqual(list('U','AD2'),['USD',-5700]);
  assert.deepEqual(list('M','AD2'),['USD',2500]);
  const supplier=ledger(purchase,pay,{...unlink,transactionRef:'P',invoice:'PI'});
  assert.deepEqual(supplier('U','211'),['USD',-6000]);
  assert.deepEqual(supplier('U','AD1'),['USD',5700]);
});
