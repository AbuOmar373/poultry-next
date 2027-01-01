import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

const kind='account-category';
const remove={action:'delete'};
const merge=(target,targetVersion)=>({action:'merge',target,targetVersion});
const fromERP=rows=>({action:'import',rows});

async function farm(tenant) {
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000', sessions=new Map();
  async function api(path,body,status=200,role='owner') {
    const response=await handle(new Request(origin+'/api/'+path,{
      method:body===undefined?'GET':'POST',body:JSON.stringify(body),
      headers:{Origin:origin,Cookie:sessions.get(role) ?? '','Content-Type':'application/json'},
    }));
    const result=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(result).slice(0,180));
    if (response.headers.has('set-cookie')) sessions.set(role,response.headers.get('set-cookie').split(';')[0]);
    return result;
  }
  const password='Temporary-category-123';
  await api('register',{tenant,username:'owner',password,name:'المالك',farmName:'المزرعة',email:tenant+'@example.test'},201);
  await api('settings',{name:'مزرعة بيّاض',start:'2025-01-01'});
  async function staff(role) {
    await api('users',{username:role,role,password,name:role},201);
    await api('login',{tenant,username:role,password},200,role);
  }
  const save=(code,version,values,status,role)=>api('accounting/professional',{kind,code,version,values},status,role);
  const state=()=>api('state?month=2025-01');
  const categories=async()=>(await state()).professional.filter(r=>r.kind===kind);
  const get=async code=>(await categories()).find(row=>row.code===code);
  return {api,save,state,categories,get,staff};
}

test('دورة تصنيفات الحسابات في واجهة المحاسبة',async t=>{
  await isolate(t);

  await t.test('يستقر الرمز بعد إعادة التسمية وتنعزل التصنيفات المتماثلة بين المزارع',async()=>{
    const first=await farm('categories-first'), other=await farm('categories-other');
    const name='Trade Receivables',code='Trade_Receivables';
    const created=await first.save('',0,{name,group:'asset',accounts:['111'],description:'سطر أول\nسطر ثان'});
    assert.equal(created.code,code);
    assert.ok(created.createdAt);
    await other.save('',0,{name,group:'income',accounts:['406']});
    await first.save('DUPLICATE',0,{name:name.toUpperCase()},400);
    await first.save(code,1,{name:'حسابات العملاء'});
    await first.save(code,1,{name:'تعديل قديم'},409);
    const current=await first.get(code);
    assert.equal(current.version,2);
    assert.equal(current.name,'حسابات العملاء');
    assert.equal(current.createdAt,created.createdAt);
    assert.equal(current.description,created.description);
    assert.deepEqual(current.accounts,['111']);
    const untouched=await other.get(code);
    assert.equal(untouched.name,name);
    assert.deepEqual(untouched.accounts,['406']);
    assert.equal(untouched.version,1);
  });

  await t.test('يقبل التصنيف العام حسابات من جذور مختلفة ويحدّث طرفي النقل من الشجرة معًا',async()=>{
    const {api,state,save,get}=await farm('categories-chart');
    await save('ALL',0,{name:'عام',accounts:['111']});
    await save('COST',0,{name:'تكاليف النقل',group:'expense'});
    await save('ASSET',0,{name:'الأصول الأخرى',group:'asset'});
    const account=await api('master',{kind:'account',value:{
      number:'595',name:'نقل',group:'expense',category:'ALL',
    }},201);
    const edit=(current,category,status=200)=>api('master',{kind:'account',originalCode:current.code,
      value:{version:current.version,category}},status);
    const general=await get('ALL');
    assert.equal(general.group,'');
    assert.deepEqual(general.accounts,['111','595']);
    await save('ALL',general.version,{group:'asset'},400);
    await edit(account,'ASSET',400);
    assert.deepEqual(await get('ALL'),general);
    assert.equal((await state()).chartOfAccounts.find(a=>a.code===account.code).version,account.version);
    const moved=await edit(account,'COST');
    assert.deepEqual((await get('ALL')).accounts,['111']);
    assert.deepEqual((await get('COST')).accounts,['595']);
    const returned=await edit(moved,'ALL');
    assert.deepEqual((await get('ALL')).accounts,['111','595']);
    assert.deepEqual((await get('COST')).accounts,[]);
    await edit(returned,'');
    assert.deepEqual((await get('ALL')).accounts,['111']);
  });

  await t.test('يقيّد الدمج والحذف والاستيراد بالمالك ويرفض تعارض إصداري الدمج ويحفظ الأسماء البديلة',async()=>{
    const {staff,save,get}=await farm('categories-access');
    for (const role of ['accountant','warehouse']) await staff(role);
    const source={name:'صناديق',group:'asset',accounts:['111']};
    await save('CASH',0,source,403,'warehouse');
    await save('CASH',0,source,200,'accountant');
    await save('TOTAL',0,{name:'إجمالي',accounts:['406']});
    await save('FREE',0,{name:'غير مستخدم'});
    await save('FREE',1,{action:'toggle',disabled:true},200,'accountant');
    assert.equal((await get('FREE')).disabled,true);
    await save('FREE',2,remove,403,'accountant');
    await save('CASH',1,merge('TOTAL',1),403,'accountant');
    await save('import',0,fromERP([{account_category_name:'Forbidden'}]),403,'accountant');
    await save('CASH',1,remove,400);
    await save('TOTAL',1,{name:'الحسابات الرئيسية'});
    await save('CASH',1,merge('TOTAL',1),409);
    await save('CASH',0,merge('TOTAL',2),409);
    assert.deepEqual((await get('CASH')).accounts,['111']);
    assert.deepEqual((await get('TOTAL')).accounts,['406']);
    const merged=await save('CASH',1,merge('TOTAL',2));
    assert.equal(merged.mergedInto,'TOTAL');
    assert.equal(await get('CASH'),undefined);
    const result=await get('TOTAL');
    assert.equal(result.version,3);
    assert.deepEqual(result.accounts,['406','111']);
    assert.ok(result.aliases.includes('CASH'));
    assert.ok(result.previousNames.includes(source.name));
    await save('CASH',0,{name:'إعادة استعمال الرمز'},400);
    await save('FREE',2,remove);
    assert.equal(await get('FREE'),undefined);
  });

  await t.test('يستورد ملف ERPNext مرة واحدة ويتراجع عن جميع الصفوف عند خطأ النوع',async()=>{
    const {save,get,categories}=await farm('categories-import');
    await save('ORIGINAL',0,{name:'رصيد سابق',group:'asset'});
    const rows=[
      {account_category_name:'رصيد سابق',root_type:'Equity'},
      {account_category_name:'Operating Expenses',root_type:'Expense',description:'وصف المصروفات'},
      {account_category_name:'operating expenses',root_type:'Asset'},
      {account_category_name:'General'},{account_category_name:''},
    ];
    await save('import',0,fromERP([...rows,{account_category_name:'Invalid',root_type:'Other'}]),400);
    assert.deepEqual((await categories()).map(r=>r.code),['ORIGINAL']);
    assert.deepEqual(await save('import',0,fromERP(rows)),{kind,imported:2,skipped:3});
    const before=await categories();
    assert.equal(before.length,3);
    assert.equal((await get('ORIGINAL')).group,'asset');
    assert.equal((await get('Operating_Expenses')).group,'expense');
    assert.equal((await get('Operating_Expenses')).description,'وصف المصروفات');
    assert.equal((await get('General')).group,'');
    assert.deepEqual(await save('import',0,fromERP(rows)),{kind,imported:0,skipped:5});
    assert.deepEqual(await categories(),before);
  });
});
