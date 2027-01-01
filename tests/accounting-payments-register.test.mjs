import assert from 'node:assert/strict';
import test from 'node:test';
import { farmRoute } from '../public/farm-routes.js';
import { paymentRegister, paymentPreferences, exportPayments } from '../app/accounts/_components/payments/register.js';

const date = '2026-05-04';
function fixture(query='') {
  const first = {ref:'A',type:'receive',date,invoice:'SI',cashAccount:'111',amount:'12.50'};
  const deposit = {ref:'A-2',type:'advance',direction:'ar',date,party:'عميل',cashAccount:'111',amount:'4.00'};
  const invoice = {ref:'SI',side:'ar',account:'113',party:'عميل',partyKey:'p1',paid:1250};
  const state = {
    accounts:{111:['Cash'],113:['Debtors'],119:['Bank']},chartOfAccounts:[{code:'111',cash:true},{code:'119',cash:true}],
    events:[first,deposit,{type:'pay',ref:'P',invoice:'PI',date:'2026-03-01',amount:'5.00',cashAccount:'111'}],
    invoices:[invoice,{ref:'PI',side:'ap',party:'عميل',partyKey:'p2',account:'211',paid:500}],
    records:[{ref:'A',value:1250},{ref:'A-2',value:400},{ref:'P',value:500}],
    journal:[{date,ref:'A',lines:[{account:'111',debit:1250,credit:0}]},
      {date,ref:'A-2',lines:[{account:'111',debit:400,credit:0}]}],
    clearances:[{ref:'C1',date,transactionRef:'A',cashAccount:'111',allocatedAmount:500}],
    paymentEntries:[{...first,party:'عميل',amount:'16.50',referenceNo:'BANK-177',entries:[{invoice:'SI',amount:'12.50'}],refs:['A','A-2']}],
    paymentDrafts:[{type:'transfer',date,ref:'D',amendedFrom:'VOID',entries:[]}],
    cancelledPayments:[{type:'transfer',date,ref:'VOID',cashAccount:'119',toAccount:'111',amount:'88.00'}],
    paymentOrganization:[{ref:'A',tags:'رئيسي',assignee:'user'}],
    collections:{advances:[{...deposit,side:'ar',key:'p1',total:400,balance:150}],withheld:[{ref:'P',tax:50}],
      allocations:[{ref:'R',source:'A-2',invoice:'NEXT'}]},
    professional:[{kind:'fiscal-year',from:'2026-04',to:'2027-03'}],
  };
  const {params} = farmRoute('/accounts/payments?desk=professional&'+query);
  return {state,params,month:'2026-05',today:()=>date,tr:x=>x,payments:paymentPreferences(),
    csv:(name,labels,rows)=>rows.map(values=>Object.fromEntries(labels.map((label,i)=>[label,values[i]])))};
}
test('تجميع السند مع دفعة مقدمة لا يكرر المقبوضات ويعرض الرصيد المتبقي بعد المطابقة',()=>{
  const ctx = fixture();
  const report = paymentRegister(ctx);
  assert.equal(report.rows.length,4);
  assert.deepEqual(report.totals,{ar:1650,ap:450,transfer:0,unallocated:150});
  const row = report.rows.find(r=>r.ref==='A');
  assert.equal(row.clearanceKey,'partial');
  assert.equal(row.canCancel,false);
  assert.equal(row.status,'unallocated');
  assert.equal(row.parts.length,2);
  assert.notEqual(report.names.get('p1'),report.names.get('p2'));
  assert.equal(report.rows.find(r=>r.ref==='VOID').successor,'D');
  assert.equal(exportPayments(ctx,report).find(r=>r['المرجع']==='D')['المبلغ المدفوع'],'');
  Object.assign(ctx.payments,{text:'bank-١٧٧',invoice:'NEXT',tag:'رئيسي',assignee:'user'});
  assert.deepEqual(paymentRegister(ctx).rows.map(r=>r.ref),['A']);
});
test('الحالة البنكية تتطلب اكتمال المطابقة لكل طرف نقدي من السند',()=>{
  const ctx = fixture('status=uncleared');
  const rows = ()=>paymentRegister(ctx).rows.map(r=>r.ref);
  assert.deepEqual(rows(),['A']);
  const match = ctx.state.clearances[0];
  ctx.state.clearances.push({...match,ref:'C2',allocatedAmount:750});
  assert.deepEqual(rows(),['A']);
  ctx.state.clearances.push({...match,transactionRef:'A-2',ref:'C3',allocatedAmount:400});
  assert.deepEqual(rows(),[]);
  ctx.params.set('status','cleared');
  assert.deepEqual(rows(),['A']);
  ctx.params.set('status','unallocated');
  ctx.state.collections.advances[0].balance = 0;
  assert.deepEqual(rows(),[]);
});
test('الفترة المالية تستبعد المدفوعات الأقدم، وتبقى التحويلات منفصلة عن صافي المدفوعات',()=>{
  const ctx = fixture('period=year&side=ap');
  assert.equal(paymentRegister(ctx).totals.ap,0);
  ctx.params.set('period','all');
  assert.equal(paymentRegister(ctx).totals.ap,450);
  const drafts = fixture('side=transfer&status=draft');
  assert.deepEqual(paymentRegister(drafts).rows.map(r=>r.ref),['D']);
  assert.equal(farmRoute('/accounts/customers?side=transfer&status=unallocated').params.size,0);
});
test('تتبع تدوينات المدفوعات سنة يوم التقرير عند انقسام الشهر',()=>{
  const ctx=fixture('period=year');
  ctx.state.professional=[{kind:'fiscal-year',from:'2026-05',to:'2026-05',startDate:date,endDate:'2026-05-06'}];
  ctx.state.paymentDrafts[0].date='2026-05-05';
  ctx.state.cancelledPayments[0].date='2026-05-03';
  assert.deepEqual(paymentRegister(ctx).rows.map(r=>r.ref),['A']);
  ctx.today=()=> '2026-05-07';
  assert.deepEqual(paymentRegister(ctx).rows,[]);
});

test('تبقى دقة العملة المحفوظة في السند الملغى بعد إزالة حساب العملة',()=>{
  const ctx = fixture('status=cancelled');
  ctx.state.cancelledPayments = [{type:'receive',ref:'OLD',date,party:'Buyer',amount:'3.125',
    paymentPrecision:3,paymentCurrency:'KWD',fxAccount:'KW-1'}];
  const report = paymentRegister(ctx);
  assert.equal(report.rows[0].amount,3125);
  assert.equal(report.rows[0].to,'KW-1 · KWD');
  assert.equal(exportPayments(ctx,report)[0]['المبلغ المدفوع'],'3.125');
});
