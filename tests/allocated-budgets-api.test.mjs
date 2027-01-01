import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {budgetUsage} from '../public/budget-controls.js';
import {splitEntry} from '../public/center-allocation.js';

test('يرفض الخادم تجاوز ميزانية المصدر أو أي مستفيد ولا يكرر المصروف في ميزانية المجموعة',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const start='2025-01-01',origin='http://localhost:3000';
  let cookie='';
  async function api(path,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',
      body:JSON.stringify(body),headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'}}));
    const result=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(result).slice(0,300));
    cookie ||= response.headers.get('set-cookie')?.split(';')[0] ?? '';
    return result;
  }
  const state=()=>api('state?month=2025-02');
  const post=(event,status=201)=>api('event',{event:{date:start,...event}},status);
  const save=(kind,values,{code='',version=0}={})=>api('accounting/professional',{kind,code,version,values});
  const controls=action=>({actual:{annual:action,period:action}});
  const budget=(target,amount)=>save('budget-document',{action:'submit',target,amount,against:'center',
    account:'513',from:'2025-01',to:'2025-12',frequency:'yearly',controls:controls('stop')});
  const expense=(amount,status)=>post({type:'expense',ref:'E',date:'2025-02-10',center:'MAIN',admin:'yes',
    costItemId:'electricity',party:'المورد',amount},status);
  await api('register',{tenant:'cca-budgets',username:'owner',name:'مالك',farmName:'بيّاض',
    email:'cca-budgets@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{start,name:'المزرعة'});
  await post({type:'cost_center',ref:'GROUP',name:'المنطقة',isGroup:true});
  for (const ref of ['MAIN','A','B']) await post({type:'cost_center',ref,name:ref,parentCenter:'GROUP'});
  await save('allocation',{action:'submit',source:'MAIN',from:'2025-02-01',
    targets:[{center:'A',percent:'35'},{center:'B',percent:'65'}]});
  const main=await budget('MAIN','100');
  assert((await expense('100.01',400)).error.includes(main.code));
  await save('budget-document',{action:'controls',controls:controls('ignore')},main);
  const a=await budget('A','35');
  assert((await expense('100.02',400)).error.includes(a.code));
  const b=await budget('B','65');
  assert((await expense('100.01',400)).error.includes(b.code));
  assert(!(await state()).events.some(e=>e.ref==='E'));
  const group=await budget('GROUP','100');
  await expense('100');
  const totals=data=>[main,a,b,group].map(doc=>budgetUsage(data,doc).actual);
  const approved=await state();
  assert.deepEqual(totals(approved),[10000,3500,6500,10000]);
  const entries=approved.journal.filter(e=>e.ref==='E').flatMap(splitEntry);
  assert.deepEqual(entries.map(e=>[e.center,e.lines.find(l=>l.account==='513').debit]),[['A',3500],['B',6500]]);
  await api('void',{ref:'E',reason:'تصحيح سند الصرف'});
  assert.deepEqual(totals(await state()),[0,0,0,0]);
});
