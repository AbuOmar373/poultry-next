import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { budgetMonths, fiscalPeriodAt } from '../public/budget-period.js';
import { budgetTemplates, budgetYears } from '../public/budget-document.js';
import { openMonths } from '../app/accounts/_components/ledger/professional-budget.js';
import { normalizeBudget } from '../lib/professional-budget.mjs';
import { normalizeBudgetDocument } from '../lib/budget-document.mjs';
import { FarmError } from '../lib/engine.mjs';

const start='2025-01-01', last='2025-02-14', first='2025-02-15', end='2025-12-31';
const fiscal=(code,startDate,endDate)=>({kind:'fiscal-year',code,name:code,isShortYear:true,
  startDate,endDate,from:startDate.slice(0,7),to:endDate.slice(0,7)});

test('يُطبّق التعطيل على يوم الترحيل والتعديل والإلغاء والكشف المصرفي عند اشتراك سنتين في شهر',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  let cookie='';
  async function api(path,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}));
    const data=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(data).slice(0,190));
    if (response.headers.has('set-cookie')) cookie=response.headers.get('set-cookie').split(';')[0];
    return data;
  }
  const post=(event,status=201)=>api('event',{event},status);
  const year=(code,startDate,endDate,disabled=false,version=0)=>api('accounting/professional',{
    kind:'fiscal-year',code,version,values:{name:code,startDate,endDate,isShortYear:true,disabled}});
  const state=()=>api('state?month=2025-02');
  await api('register',{tenant:'fiscal-split',username:'owner',name:'Owner',farmName:'Farm',
    email:'fiscal-split@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{start,name:'Farm'});
  await year('A',start,last);
  await year('B',first,end);
  const bill=(ref,date,supplierBill='001')=>({type:'purchase',party:'Supplier',supplierBill,ref,date,
    lines:[{item:'F01',qty:'1',location:'MAIN',price:'3'}]});
  await post(bill('P1',last));
  await post(bill('P2',first));
  await post(bill('P3','2025-02-13'),400);
  await post(bill('P4','2025-02-16'),400);
  const draft=(event,status=201)=>api('accounting/purchase-draft',{action:'save',event,version:0},status);
  await draft(bill('D1',last,'002'));
  await draft(bill('D2',first,'002'));
  await draft(bill('D3','2025-02-17','002'),400);
  const move={ref:'P2',changes:{date:last},reason:'تصحيح التاريخ',version:(await state()).documentEdits.P2.version};
  assert.match((await api('audit/edit',move,400)).error,/فاتورة المورد/);
  const capital=(ref,date,status)=>post({type:'capital',ref,date,amount:'1'},status);
  await capital('C1',last);
  await capital('C2',first);
  const bank={cashAccount:'111',currency:'SAR',precision:2};
  const add=(rows,status=201)=>api('accounting/bank-statement',{...bank,rows},status);
  await add([{reference:'OPEN',date:last,amount:100}]);
  const [prior]=(await state()).bankFeed.rows;
  await year('A',start,last,true,1);
  await capital('NO',last,400);
  await capital('YES',first);
  const view=await state();
  assert(!view.documentEdits.C1);
  assert(view.documentEdits.C2);
  assert.match((await api('audit/edit',move,400)).error,/السنة المالية معطّلة/);
  await api('void',{ref:'C1',reason:'تصحيح'},400);
  await api('void',{ref:'C2',reason:'تصحيح'});
  await api('accounting/bank-statement',{...bank,removeId:prior.id,reason:'تصحيح'},400);
  await api('accounting/bank-transaction',{...bank,id:prior.id,manual:true,date:last,version:0,
    amount:100,remainingAmount:100,reference:'NEW'},400);
  const balance={...bank,version:0,amount:100};
  await api('accounting/bank-balance',{...balance,date:last},400);
  await api('accounting/bank-balance',{...balance,date:first},201);
  const entries=[{reference:'NEW',date:first,amount:100},{reference:'CLOSED',date:last,amount:200}];
  await add(entries,400);
  assert.equal((await state()).bankFeed.rows.length,1);
  await add([entries[0]]);
  await api('accounting/budget',{month:'2025-02',version:0,targets:[{account:'406',amount:'5'}]},400);
  await year('A',start,last,false,2);
  await capital('REOPENED',last);
});

test('تراعي الفترة الاحتياطية بداية السنة ونهايتها داخل الشهر من دون تداخل أو تكرار الأشهر',()=>{
  const middle=fiscal('Mid','2024-02-29','2024-03-15');
  const data={professional:[middle],start:'2024-01-01',month:'2024-02'};
  assert.equal(fiscalPeriodAt(data,'2024-02-28').endDate,'2024-02-28');
  assert.equal(fiscalPeriodAt(data,'2024-02-29'),middle);
  assert.equal(fiscalPeriodAt(data,'2024-03-15'),middle);
  assert.equal(fiscalPeriodAt(data,'2024-03-16').startDate,'2024-03-16');
  assert.deepEqual(budgetYears(data).slice(0,3).map(y=>[y.from,y.to]),
    [['2024-01','2024-01'],['2024-02','2024-02'],['2024-03','2024-12']]);
});

test('يشمل التوزيع جميع أشهر السنة الطويلة وتحمي الميزانية حدود الأشهر غير المكتملة',()=>{
  const data={professional:[fiscal('Long',start,'2026-05-31')],start,closedThrough:'',events:[],budgets:[]};
  const months=budgetMonths('2025-01','2026-05');
  assert.equal(months.length,17);
  assert.equal(months.at(-1),'2026-05');
  const annual=(from,to)=>normalizeBudget({kind:'annual-budget',code:'A',values:{from,to,account:'406',
    amount:'100.01',versions:budgetMonths(from,to).map(()=>0)}},data);
  const plan=annual('2025-01','2026-05');
  assert.equal(plan.plans.length,17);
  assert.deepEqual(openMonths(data,'2026-05'),months);
  assert.equal(plan.fields.amounts.reduce((a,b)=>a+b,0),10001);
  const create=(from,to)=>normalizeBudgetDocument({code:'B',values:{action:'save',against:'project',
    target:'Farm',account:'406',amount:'100.01',from,to}},data);
  assert.equal(create('2025-01','2026-05').periods.length,17);
  data.professional=[fiscal('A',start,last),fiscal('B',first,end)];
  assert.throws(()=>annual('2025-02','2025-12'),FarmError);
  assert.throws(()=>annual('2025-01','2025-01'),FarmError);
  assert.equal(annual('2025-03','2025-12').plans.length,10);
  assert.deepEqual(openMonths(data,'2025-01'),[]);
  assert.deepEqual(openMonths(data,'2025-02'),budgetMonths('2025-03','2025-12'));
  assert.throws(()=>create('2025-01','2025-02'),FarmError);
  assert.throws(()=>create('2025-02','2025-12'),FarmError);
  assert.equal(create('2025-01','2025-12').periods.length,12);
  data.professional[0].disabled=true;
  assert.throws(()=>create('2025-01','2025-12'),FarmError);
});

test('يتطلب قالب التوزيع المقيّد تغطية جميع أيام الشهر الأول والأخير',()=>{
  const data={professional:[fiscal('A',start,last),fiscal('B',first,end),
    {kind:'distribution',code:'ALL'},{kind:'distribution',code:'FIRST',fiscalYear:'A'},
    {kind:'distribution',code:'SECOND',fiscalYear:'B'}]};
  const choices=(from,to)=>budgetTemplates(data,from,to).map(row=>row.code);
  assert.deepEqual(choices('2025-01','2025-01'),['ALL','FIRST']);
  assert.deepEqual(choices('2025-01','2025-02'),['ALL']);
  assert.deepEqual(choices('2025-02','2025-02'),['ALL']);
  assert.deepEqual(choices('2025-02','2025-12'),['ALL']);
  assert.deepEqual(choices('2025-03','2025-12'),['ALL','SECOND']);
});
