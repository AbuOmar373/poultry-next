import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { budgetVariancePath, needsBudgetVariance, varianceRange } from '../public/variance-range.js';
import { budgetVariance } from '../public/budget-variance.js';
import { loadFarmState } from '../app/dashboard/_api/state.js';

const path='/accounts/budget?desk=professional&section=budget-variance';
const month='2025-04', year={kind:'fiscal-year',code:'FY25',name:'الموسم',from:month,to:'2026-03'};
const state={month,start:'2025-01-01',professional:[year],lastPostingMonth:'2026-06'};
const query=budgetVariancePath(path);
const interval='&bvFrom=2025-04&bvTo=2026-03';

test('يطلب التقرير دفتر الفترة المالية وحده ولا يعيد تحميله عند تغيير دورية العرض',()=>{
  assert.equal(query,'budgetVariance=1');
  assert.equal(budgetVariancePath(path+interval+'&bvPeriod=monthly&bvTarget=ABC'),query+interval);
  assert.equal(budgetVariancePath(path.replace('budget-variance','budget-plan')),'');
  assert.equal(loadFarmState(url=>url,month,{},undefined,false,query+interval),'state?month='+month+'&'+query+interval);
  assert.equal(needsBudgetVariance(state,path),true);
  assert.equal(needsBudgetVariance(state,'/accounts'),false);
  const range=varianceRange(state,month,new URLSearchParams());
  assert.deepEqual(range,{from:month,to:year.to});
  const loaded={...state,budgetVariance:range};
  assert.equal(needsBudgetVariance(loaded,path+interval+'&bvPeriod=quarterly'),false);
  assert.equal(needsBudgetVariance(loaded,path+'&bvTo=2026-12'),true);
  const disabled={...state,professional:[{...year,disabled:true}]};
  assert.deepEqual(varianceRange(disabled,month,new URLSearchParams()),{from:'2026-04',to:'2026-12'});
  for (const bad of ['bvFrom=2025-05','bvTo=2026-02','bvFrom=2027-01&bvTo=2026-03','bvTo=invalid'])
    assert.equal(varianceRange(state,month,new URLSearchParams(bad)),undefined);
});

test('يضم انحراف الميزانية القيود اللاحقة داخل السنة فقط ويحفظ شهر المستخدم وصلاحياته',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000',tenant='variance-owner',username='owner',password='Temporary-owner-123';
  let cookie='';
  async function api(route,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+route,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const result=await response.json();
    assert.equal(response.status,status,route+' '+(result.error || ''));
    cookie ||= response.headers.get('set-cookie')?.split(';')[0] ?? '';
    return result;
  }
  const post=event=>api('event',{event},201);
  const register=tenant=>api('register',{tenant,username,password,email:tenant+'@example.test',name:'مالك',farmName:'البيض'},201);
  await register(tenant);
  await api('settings',{name:'الإنتاج',start:state.start});
  await api('accounting/professional',{kind:year.kind,code:year.code,version:0,
    values:{name:year.name,from:year.from,to:year.to}});
  await post({date:'2025-04-01',type:'cost_center',ref:'CC',name:'المركز',isGroup:true});
  await post({date:'2025-11-02',type:'cost_center',ref:'SUB',name:'إنتاج',parentCenter:'CC'});
  await api('accounting/professional',{kind:'budget-document',code:'PLAN',version:0,
    values:{action:'submit',against:'center',target:'CC',account:'513',from:month,to:year.to,amount:'1200'}});
  for (const [date,ref] of [['2025-12-01','LATE'],['2026-03-30','END'],['2026-04-01','OUT']])
    await post({type:'journal',ref,date,center:'SUB',note:'private details',
      lines:[{account:'513',debit:'12.50'},{account:'213',credit:'12.50'}]});
  const address='state?month='+month;
  const original=await api(address);
  assert.equal(original.budgetVariance,undefined);
  assert.equal((await api(address+'&'+query+'&bvTo=2025-09')).budgetVariance,undefined);
  const report=await api(address+'&'+query);
  assert.equal(report.month,month);
  for (const key of ['journal','setup','trial','balances','events']) assert.deepEqual(report[key],original[key]);
  const projection=report.budgetVariance;
  assert.deepEqual(projection.journal.map(e=>e.ref),['LATE','END']);
  assert(!JSON.stringify(projection).includes('private details'));
  assert.deepEqual(projection.setup.map(e=>e.ref),['CC','SUB']);
  assert.deepEqual(projection.journal[0].lines,[{account:'513',debit:1250,credit:0}]);
  const result=budgetVariance({...report,...projection},{years:[year],against:'center',targets:['CC'],period:'yearly'});
  assert.equal(result.rows[0].total.actual,2500);
  assert.deepEqual((await api(address+'&'+query+'&bvTo=2026-12')).budgetVariance.journal.map(e=>e.ref),
    ['LATE','END','OUT']);
  const date='2026-01-01';
  await post({date,type:'cost_center',ref:'SOURCE',name:'المصدر'});
  await post({date,type:'cost_center',ref:'SECOND',name:'قسم ثان',parentCenter:'CC'});
  await api('accounting/professional',{kind:'allocation',code:'SPLIT',version:0,
    values:{action:'submit',source:'SOURCE',from:date,targets:[{center:'SUB',percent:50},{center:'SECOND',percent:50}]}});
  await post({date,type:'journal',ref:'SPLIT-ENTRY',center:'SOURCE',note:'كسور',
    lines:[{account:'513',debit:'0.03'},{account:'213',credit:'0.03'}]});
  const projected=(await api(address+'&'+query)).budgetVariance;
  assert.deepEqual(projected.journal.filter(e=>e.ref==='SPLIT-ENTRY').map(e=>[e.center,e.lines[0].debit]),
    [['SUB',2],['SECOND',1]]);
  const prior=await api('state?month=2026-04&'+query+interval);
  assert.equal(prior.budgetVariance,undefined);
  const options={years:[year],period:'quarterly',against:'center',targets:['CC']};
  const past=budgetVariance(prior,options);
  assert.equal(past.rows[0].total.actual,2503);
  assert.deepEqual(budgetVariance({...report,...projected},options),past);
  await api('users',{role:'warehouse',name:'عامل',username:'warehouse',password},201);
  cookie='';
  await api('login',{tenant,username:'warehouse',password});
  assert.equal((await api(address+'&'+query)).budgetVariance,undefined);
  cookie='';
  await register('variance-other');
  await api('settings',{name:'أخرى',start:state.start});
  assert.equal((await api(address+'&'+query)).budgetVariance,undefined);
});
