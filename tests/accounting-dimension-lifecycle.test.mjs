import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { exportAccountingReport } from '../app/accounts/_components/reports/financial.js';

const date='2025-01-01',month='2025-01',kind='custom-dimension';
const definition=(state,code)=>state.professional.find(r=>r.kind===kind && r.code===code);
const entry=(ref,dimensions)=>({date,ref,type:'journal',note:'Revenue',dimensions,
  lines:[{account:'111',debit:'25'},{account:'406',credit:'25'}]});
const password='Temporary-owner-123';

async function session(tenant,role='owner') {
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  let cookie='';
  async function api(path,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','X-Farm-Language':'ar'},
    }));
    const data=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(data).slice(0,200));
    if (response.headers.has('set-cookie')) cookie=response.headers.get('set-cookie').split(';')[0];
    return data;
  }
  if (role==='owner') {
    await api('register',{tenant,username:'owner',name:'مالك',farmName:tenant,
      email:tenant+'@example.test',password},201);
    await api('settings',{start:date,name:'مزرعة بيّاض'});
  } else await api('login',{tenant,username:role,password});
  const state=()=>api('state?month='+month);
  const save=(code,values,version=0,status)=>api('accounting/professional',{kind,code,version,values},status);
  const company=(version,values,status)=>api('accounting/professional',{kind:'company',code:'company',version,values},status);
  const post=(event,status=201)=>api('event',{event},status);
  return {api,state,save,company,post};
}

test('دورة تعريف البعد المحاسبي وربطه بالأدلة والصلاحيات في المزرعة',async t=>{
  await isolate(t);

  await t.test('يقرأ المستودعات والأصناف الجديدة تلقائيًا ويعزلها عن المزارع الأخرى',async()=>{
    const {api,save,state,post}=await session('axes-sources');
    const other=await session('axes-other');
    const warehouse={name:'الفرع المخزني',documentType:'Warehouse'};
    await save('WH',warehouse);
    await other.save('WH',warehouse);
    await save('SKU',{name:'المنتج',documentType:'Item'});
    await api('locations',{code:'NORTH',name:'الشمال'},201);
    const item={code:'PACK',name:'طبق البيّاض',group:'packing',unit:'صندوق'};
    await api('master',{kind:'item',value:item},201);
    const updated=await state();
    assert(definition(updated,'WH').options.some(r=>r.code==='NORTH' && !r.disabled));
    assert(definition(updated,'SKU').options.some(r=>r.code==='PACK' && !r.disabled));
    assert(!definition(await other.state(),'WH').options.some(r=>r.code==='NORTH'));
    await other.post(entry('BAD',{WH:'NORTH'}),400);
    await save('OTHER',{...warehouse,name:'المخزن'},0,400);
    await save('WH',{...warehouse,documentType:'Barn'},1,400);
    await save('WH',{...warehouse,options:[{code:'FAKE',name:'X'}]},1,400);
    await post(entry('J1',{WH:'NORTH',SKU:'PACK'}));
    const product={name:'المنتج',documentType:'Item'};
    await save('SKU',{...product,defaultRef:'PACK'},1);
    const disableItem=status=>api('master',{kind:'item',originalCode:'PACK',value:{...item,disabled:true}},status);
    await disableItem(400);
    await save('SKU',{...product,defaultRef:''},2);
    await disableItem(200);
    await post(entry('J2',{WH:'NORTH',SKU:'PACK'}),400);
    const after=await state();
    assert(definition(after,'SKU').options.find(r=>r.code==='PACK').disabled);
    assert.deepEqual(after.journal.find(r=>r.ref==='J1').dimensions,{SKU:'PACK',WH:'NORTH'});
    assert(!after.events.some(e=>e.ref==='J2'));
    await save('SKU',{action:'delete'},3,400);
  });

  await t.test('يتقدم البعد الصريح على فرع الفاتورة مع حماية الافتراضي وإعادة إرسال الفاتورة',async()=>{
    const {save,company,post,state}=await session('axes-branches');
    await company(0,{name:'مزرعة',abbr:'F'});
    const branch=(code,fields={})=>({action:'saveBranch',code,name:code,...fields});
    await company(1,branch('WEST',{primary:true}));
    const rule={name:'فرع الفاتورة',documentType:'Branch',defaultRef:'WEST'};
    await save('BR',rule);
    await company(2,branch('EAST'));
    const buy={type:'purchase',date,party:'Supplier',item:'F01',location:'MAIN',price:'5',qty:'2'};
    const first={...buy,ref:'P1'};
    await post(first);
    await post({...buy,branch:'EAST',ref:'P2'});
    await post({...buy,branch:'EAST',ref:'P3',dimensions:{BR:'WEST'}});
    await company(3,branch('WEST',{original:'WEST',disabled:true}),400);
    await company(3,branch('EAST',{original:'EAST',primary:true}));
    assert.equal((await post(first)).alreadySaved,true);
    const before=await state();
    assert.deepEqual(['P1','P2','P3'].map(ref=>before.journal.find(r=>r.ref===ref).dimensions.BR),
      ['WEST','EAST','WEST']);
    await save('BR',{...rule,defaultRef:'EAST'},1);
    await company(4,branch('WEST',{original:'WEST',disabled:true}));
    await post({...buy,ref:'P4',dimensions:{BR:'WEST'}},400);
    assert.equal((await post(first)).alreadySaved,true);
    const after=await state();
    assert(definition(after,'BR').options.find(r=>r.code==='WEST').disabled);
    assert.deepEqual(after.journal,before.journal);
  });

  await t.test('يحرّر المحاسب ويقتصر الحذف على المالك وتظل الأبعاد المعطلة في تقارير الأستاذ',async()=>{
    const tenant='axes-roles';
    const {api,save,state,post}=await session(tenant);
    for (const role of ['accountant','warehouse']) await api('users',{role,username:role,password,name:role},201);
    const accountant=await session(tenant,'accountant'),worker=await session(tenant,'warehouse');
    const values={name:'جهة الإنتاج',options:[{code:'WEST',name:'غرب'}]};
    const disable={action:'toggle',disabled:true},remove={action:'delete'};
    await save('SECTION',values);
    await worker.save('SECTION',disable,1,403);
    await accountant.save('SECTION',{...values,name:'منطقة الإنتاج'},1);
    await post(entry('REV',{SECTION:'WEST'}));
    await save('SECTION',disable,1,409);
    await accountant.save('SECTION',disable,2);
    await post(entry('BAD',{SECTION:'WEST'}),400);
    const snapshot=await state();
    const record=definition(snapshot,'SECTION');
    assert(record.disabled && record.version===3);
    const report=exportAccountingReport('general-ledger',{state:snapshot,month,params:new URLSearchParams({'dimension-SECTION':'WEST'}),
      tr:String,csv:(_,heads,rows)=>({heads,rows})});
    assert(report.heads.includes('منطقة الإنتاج'));
    assert.deepEqual(report.rows.at(-1).slice(5,7),[25,25]);
    await save('SECTION',{action:'toggle',disabled:false},3);
    await save('SECTION',remove,4,400);
    await save('UNUSED',{...values,name:'unused'});
    await accountant.save('UNUSED',remove,1,403);
    await save('UNUSED',remove,1);
    assert.equal(definition(await state(),'UNUSED'),undefined);
  });
});
