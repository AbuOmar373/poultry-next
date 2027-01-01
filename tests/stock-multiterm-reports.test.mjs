import test from 'node:test';
import assert from 'node:assert/strict';
import {compute,TYPES} from '../lib/engine.mjs';
import {ledgerPostings} from '../app/accounts/_components/reports/gl-report.js';
import {renderLedger} from '../app/accounts/_components/reports/gl-view.js';
import {renderBalanceAging} from '../app/accounts/_components/parties/balance-aging.js';
import {receivableVouchers} from '../app/accounts/_components/parties/receivable-ledger.js';
import {receivableTerms} from '../app/accounts/_components/parties/receivable-age.js';
import {invoicePrint} from '../app/accounts/_components/invoices/print.js';
import {render as performance} from '../app/accounts/_components/reports/performance.js';

const date='2025-01-01',day='2025-01-05',month='2025-02';
const term={type:'payment_term',ref:'T',name:'Terms',date,installments:[
  {days:10,percent:20,discountType:'amount',discount:3,discountValidity:5},
  {days:20,percent:30},
  {days:30,percent:50,discountType:'percentage',discount:2,discountValidity:7},
]};

// Reproduce the posted children of a payment entry in reverse due-date
// order. The middle installment has no payment, past or future.
function farm({payable=false,fx=false,unlink=false}={}) {
  const type=payable?'pay':'receive';
  const goods={date,item:'F',location:'MAIN',party:'A',qty:'10',price:'10'};
  const entries=[{invoice:'I',amount:'25',installmentNo:3},{invoice:'I',amount:'10',installmentNo:1}];
  const payment={type,date:day,ref:'V',refs:['V','V-2'],referenceNo:'BANK',referenceDate:day,entries};
  const events=[term,{type:'open_cash',date,ref:'C',amount:'2000'},
    ...(fx?[{type:'fx_account',date,ref:'USD',currency:'USD',precision:2,fxName:'USD'},
      {type:'fx_rate',date,ref:'Q',currency:'USD',purpose:'market',fxRate:'3.75'}]:[]),
    ...(payable?[]:[{...goods,type:'purchase',ref:'P'}]),
    {...goods,type:payable?'purchase':'sale',ref:'I',termRef:'T',dueDate:'2025-01-31',
      ...(!payable && {product:'item'}),...(fx && {invoiceRateRef:'Q'})},
    ...entries.map((row,i)=>({...row,date:day,type,ref:payment.refs[i]})),
    ...(unlink?[{type:'unlink_payment',ref:'U',invoice:'I',transactionRef:'V-2',date:'2025-01-07',note:'Reapply'}]:[])];
  const data={start:date,mode:'live',name:'Farm',events,barns:[],locations:[{code:'MAIN',name:'Store'}],
    items:[{code:'F',group:'feed',name:'Feed',unit:'kg'}]};
  return {...data,...compute(data,month),paymentEntries:[payment]};
}

function context(state,view='',query={}) {
  const params=new URLSearchParams({glFrom:date,glTo:'2025-02-28',glFlags:'allBooks',period:'all',...query});
  function csv(_,heads,rows) {
    return rows.map(row=>{
      assert.equal(row.length,heads.length);
      return Object.fromEntries(heads.map((key,i)=>[key,row[i]]));
    });
  }
  const tables=[];
  return {state,tr:String,TYPE:TYPES,view,month,today:()=> '2025-02-28',params,ledgerDetails:true,csv,tables,
    E:String,F:(v,d)=>Number(v).toFixed(d),M:v=>(v/100).toFixed(2),refText:String,list:String,
    table:(heads,rows)=>{tables.push(csv('',heads,rows));return '';},pill:String,btn:String,link:String,
    toast:message=>assert.fail(message)};
}

test('يظهر السند مرة في الدفعات المستقبلية وتُحفظ تسويتا القسطين وفك ارتباط إحداهما في تاريخ التقرير',()=>{
  for (const payable of [true,false]) for (const fx of [true,false]) for (const unlink of [true,false]) {
    const state=farm({payable,fx,unlink});
    const {postings}=ledgerPostings(context(state),month);
    function report(reportDate) {
      const invoices=receivableVouchers(state,postings.filter(p=>p.date<=reportDate),postings.filter(p=>p.date>reportDate),
        {reportDate,payable,partyCurrency:fx});
      const invoice=invoices.find(i=>i.ref==='I');
      return {invoice,terms:receivableTerms(invoice,state)};
    }
    const before=report(date);
    assert.equal(before.invoice.future,unlink?2500:3500);
    assert.deepEqual(before.invoice.futureRefs,['V']);
    assert.deepEqual(before.terms.map(p=>p.future),[unlink?0:1000,0,2500]);
    const paid=report(day);
    assert.deepEqual(paid.terms.map(p=>[p.termIndex,p.paid,p.outstanding,p.discounted ?? 0]),
      [[1,1000,1000,300],[2,0,3000,0],[3,2500,2500,200]]);
    assert.deepEqual(report('2025-01-07').terms.map(p=>p.paid),[unlink?0:1000,0,2500]);
  }
});

test('تتطابق أعمار الأرصدة التاريخية مع الأقساط المفتوحة في حساب العملاء والموردين بكلتا العملتين',()=>{
  for (const payable of [true,false]) for (const fx of [true,false]) {
    const state=farm({payable,fx,unlink:true});
    const account=payable?'211':'112';
    const view=payable?'payables':'receivables';
    const rows=renderBalanceAging(context(state,view,{account,glTo:day}),true);
    const k=fx?3.75:1;
    assert.deepEqual(rows.map(r=>[r['القسط'],r['تاريخ الاستحقاق'],r['الرصيد الختامي']]),
      [[1,'2025-01-11',10*k],[2,'2025-01-21',30*k],[3,'2025-01-31',25*k]]);
  }
});

test('تحافظ طباعة الفاتورة والأستاذ وتقرير مدة السداد على رقم السند مع كل مرجع وقسط ولا تُعد الخصومات نقدًا',()=>{
  const state=farm();
  const ctx=context(state,'general-ledger',{voucher:'V',groupBy:'consolidated'});
  const ledger=renderLedger(ctx,month,true).filter(r=>r['القسط']);
  assert.deepEqual([...new Set(ledger.map(r=>[r['رقم السند'],r['المرجع'],r['القسط']].join('/')))].sort(),
    ['V/V-2/1','V/V/3']);
  invoicePrint(ctx,'I');
  const payments=ctx.tables.find(rows=>rows[0]?.['رقم السند']);
  assert.deepEqual(payments.map(r=>[r['رقم السند'],r['القسط'],r['المبلغ'],r['الخصم المطبق'],r['المسدد بعد الخصم']]),
    [['V','3','25.00','2.00','23.00'],['V','1','10.00','3.00','7.00']]);
  const periods=performance(context(state,'payment-period'),true);
  assert.deepEqual(periods.map(r=>[r['رقم السند'],r['القسط'],r['تاريخ الاستحقاق'],r['المسدد'],r['الخصم المطبق'],
    r['النقدية المرتبطة']]),[['V','3','2025-01-31',25,2,23],['V','1','2025-01-11',10,3,7],['','','',35,5,30]]);
  const [summary]=performance(context(state,'sales-payment-summary'),true);
  assert.deepEqual([summary['الخصم المطبق'],summary['قبض مباشر'],summary['صافي التحصيل'],summary['الباقي']],[5,30,30,65]);
});
