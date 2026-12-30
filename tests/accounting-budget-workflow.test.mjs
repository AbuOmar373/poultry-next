import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {budgetUsage} from '../public/budget-controls.js';

test('رابط الميزانيات والفلاتر يحافظان على المكتب الاحترافي والمسار السابق',()=>{
  const route=farmRoute('/accounts/budgets?bdStatus=submitted&bdAccount=513&bdYear=2025-01&bdAgainst=project&bdTerm=بيت');
  assert.deepEqual(['desk','bdStatus','bdAccount','bdYear','bdAgainst','bdTerm'].map(k=>route.params.get(k)),
    ['professional','submitted','513','2025-01','project','بيت']);
  assert.equal(farmRoute('/accounts/budget?desk=professional&section=budget-plan').params.get('section'),'budget-plan');
});

test('ترقيم الميزانية ومراجعتها وتفعيل الرقابة عند الترحيل',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000', start='2025-01-01';
  let cookie='',warning;
  async function api(path,body,status=200,language='ar') {
    const response=await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json','X-Farm-Language':language},
    }));
    const result=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(result).slice(0,300));
    cookie ||= response.headers.get('set-cookie')?.split(';')[0] ?? '';
    warning=decodeURIComponent(response.headers.get('X-Farm-Budget') ?? '');
    return result;
  }
  const state=()=>api('state?month=2025-06');
  const post=(event,status=201,lang)=>api('event',{event:{date:start,...event}},status,lang);
  const save=(values,prior={},status=200,kind='budget-document')=>api('accounting/professional',
    {kind,values,code:prior.code ?? '',version:prior.version ?? 0},status);
  const policy=(exceptionRole,version,status=200)=>save({exceptionRole},{code:'budget-policy',version},status,'budget-policy');
  const controls={actual:{annual:'stop',period:'warn'}};
  const plan={action:'submit',against:'center',target:'CC',from:'2025-01',to:'2025-12',account:'513',amount:'1200',controls};
  const expense=(ref,amount,extra={})=>({type:'expense',admin:'yes',party:'الفني',costItemId:'electricity',center:'CC',ref,amount,...extra});
  await api('register',{tenant:'budget-docs',username:'owner',name:'مالك',farmName:'بيّاض',
    email:'budget-docs@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{start,name:'المزرعة'});
  await post({type:'cost_center',ref:'CC',name:'الإدارة'});
  const draft=await save({...plan,action:'save'});
  assert.match(draft.code,/^BUDGET-\d{8}$/);
  await save(plan,{},400);
  await save({...plan,status:'submitted'},draft,400);
  await api('void',{ref:'CC',reason:'تجربة'},400);
  await save({name:'سنة',from:'2025-04',to:'2026-03'},{code:'FY25'},400,'fiscal-year');
  const doc=await save(plan,draft);
  await save(plan,draft,409);
  await save({...plan,amount:'2100'},doc,400);
  await save({action:'delete'},doc,400);
  await post(expense('ONE','100'));
  assert.equal(warning,'');
  await post(expense('TWO','0.01'),201,'en');
  assert.match(warning,/Budget .*100\.01/);
  const error=await post(expense('BLOCK','1100'),400);
  assert.match(error.error,/1200\.01/);
  const posted=await state();
  assert(!posted.events.some(r=>r.ref==='BLOCK'));
  const edit={ref:'ONE',reason:'تسوية الفاتورة',version:posted.documentEdits.ONE.version};
  const denied=await api('audit/edit',{...edit,changes:{amount:'1200'}},400);
  assert.match(denied.error,/1200\.01/);
  await api('audit/edit',{...edit,changes:{amount:'99.99'}});
  assert.equal(warning,'');
  await api('audit/edit',{...edit,version:(await state()).documentEdits.ONE.version,changes:{amount:'100'}});
  assert.match(warning,/100\.01/);
  const strict=await save({action:'controls',controls:{actual:{annual:'stop',period:'stop'}}},doc);
  await post(expense('BLOCK','0.01'),400);
  await policy('invalid',0,400);
  await policy('owner',0);
  await post(expense('OVERRIDE','1200'));
  assert.match(warning,/1300\.01/);
  await policy('',1);
  const revised=await save({action:'revise'},strict);
  assert.equal(revised.revisionOf,doc.code);
  assert.equal(revised.status,'draft');
  assert.deepEqual(revised.periods,doc.periods);
  assert.equal((await state()).professional.find(row=>row.code===doc.code).status,'cancelled');
  await save(plan,revised,400);
  await save({...plan,amount:'2400',frequency:'yearly'},revised,400);
  const approved=await save({...plan,amount:'2400'},revised);
  await api('void',{ref:'OVERRIDE',reason:'تصحيح'});
  assert.equal(budgetUsage(await state(),approved).actual,10001);
  const cancelled=await save({action:'cancel'},approved);
  await save({...plan,amount:'100'},{},400);
  const amended=await save({action:'amend'},cancelled);
  assert.equal(amended.amendedFrom,approved.code);
  await save({action:'amend'},cancelled,409);
  const removed=await save({action:'delete'},amended);
  await save(plan,removed,400);

  const project=await save({...plan,against:'project',target:'P01',amount:'100',frequency:'yearly'});
  await post(expense('PROJ','100',{project:'P01'}));
  await post(expense('MORE','0.01',{project:'P01'}),400);
  await post(expense('NONSCOPE','10'));
  assert.equal(budgetUsage(await state(),project).actual,10000);

  const dimension=await save({name:'فريق',options:[{code:'A',name:'الإنتاج'}]},{code:'TEAM'},200,'custom-dimension');
  await save({...plan,against:'dimension',dimension:'TEAM',target:'A',amount:'10',frequency:'yearly'});
  await save({name:'فريق',options:dimension.options,disabled:true},dimension,400,'custom-dimension');
  await post(expense('TEAM','10.01',{dimensions:{TEAM:'A'}}),400);
  const staffPassword='Temporary-staff-123';
  const owner=cookie;
  for (const role of ['accountant','warehouse']) {
    cookie=owner;
    await api('users',{username:role,role,name:role,password:staffPassword},201);
    cookie='';
    await api('login',{tenant:'budget-docs',username:role,password:staffPassword});
    await policy(role,2,403);
    if (role==='warehouse') {
      const snapshot=await state();
      assert.equal(snapshot.professional,undefined);
      assert(snapshot.events.every(e=>!e.project));
      await save(plan,{},403);
      await post({type:'purchase',ref:'WAREHOUSE',qty:'2',price:'10',location:'MAIN',item:'F01',
        party:'مورد',project:'P01'},403);
    } else {
      const denied=await post(expense('ACCT','0.01',{project:'P01'}),400);
      assert.match(denied.error,/100\.01/);
    }
  }
});
