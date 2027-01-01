import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes} from 'node:crypto';
import {runMigrations} from '../lib/database.mjs';
import {runFrappeSchedules} from '../lib/stock-frappe-sync.mjs';
import {isolate} from './fixtures/isolate.mjs';
import {stockFixture} from './fixtures/stock-api.mjs';

const path='inventory/frappe-sync',kind='stock-custom-fields',code='sale';
const config={version:0,action:'preview',url:'http://127.0.0.1:8080',targets:[code],intervalMinutes:5,
  apiKey:'integration-key',apiSecret:'private-secret',accountantRole:'Accounts User'};
const field={name:'Sales Invoice-custom_batch',dt:'Sales Invoice',fieldname:'custom_batch',label:'Lot',fieldtype:'Data'};
const definition=state=>state.stockRecords.find(r=>r.kind===kind && r.code===code);
const tick=status=>runFrappeSchedules(undefined,new Date(Date.parse(status.nextRun)+10));
const clean=value=>assert.doesNotMatch(JSON.stringify(value),/integration-key|private-secret|"sealed"|"baseline"/);

async function setup(t,tenant) {
  const transact=await isolate(t);
  await runMigrations();
  process.env.FARM_FRAPPE_KEY=randomBytes(32).toString('base64');
  process.env.FARM_FRAPPE_ORIGINS=config.url;
  const {api,state,staff,command}=await stockFixture(tenant);
  const remote={fields:[field],calls:0};
  t.mock.method(globalThis,'fetch',async(input,options)=>{
    remote.calls++;
    assert.equal(options.method,'GET');
    assert.equal(options.headers.Authorization,'token '+config.apiKey+':'+config.apiSecret);
    const type=decodeURIComponent(new URL(input).pathname.split('/')[3]);
    if (remote.failure || remote.denied && type==='Custom DocPerm') return new Response(null,{status:403});
    if (type==='Custom Field') await remote.beforeRead?.();
    const data={'Custom Field':remote.fields,'Property Setter':[],
      'Custom DocPerm':[{name:'permission',parent:field.dt,role:'Accounts User',permlevel:0,read:1,write:1}]}[type];
    assert.ok(data);
    return Response.json({data});
  });
  const sync=(body,status=201,as)=>api(path,body,status,as);
  const connect=async()=>sync({...config,action:'connect',token:(await sync(config)).token});
  return {remote,api,state,staff,sync,connect,command,transact};
}

test('معاينة المالك تربط الاعتماد المشفر بالمزرعة وبنسخة المصدر، وتمنع إعادة استخدامه لموقع آخر',async t=>{
  const {remote,api,state,staff,sync,transact}=await setup(t,'sync-a');
  await staff('accountant');
  await sync(config,403,'accountant');
  assert.equal((await state('accountant')).frappeSync,undefined);
  for (const patch of [{url:'http://127.0.0.1:9000'},{targets:[code,code]},{intervalMinutes:1},
    {accountantRole:config.apiKey},{accountantRole:[]},{apiKey:''}]) await sync({...config,...patch},400);
  assert.equal(remote.calls,0);
  const preview=await sync(config);
  assert.deepEqual(preview.changes[0].added,['fields.custom_batch']);
  clean(preview);
  assert.equal(definition(await state()),undefined);
  remote.fields=[{...field,label:'Batch'}];
  await sync({...config,action:'connect',token:preview.token},409);
  const fresh=await sync(config);
  const linked=await sync({...config,action:'connect',token:fresh.token});
  assert.equal(linked.report.updates,1);
  assert.equal(definition(await state()).fields[0].label,'Batch');
  clean(linked);
  clean(await state());
  clean(await api('backup'));
  const saved=await transact(db=>db.manager.getRepository('masters').findOneBy({tenant_id:'sync-a',kind:'frappeSync'}),false);
  assert.ok(JSON.parse(saved.payload).sealed);
  assert.doesNotMatch(saved.payload,/integration-key|private-secret/);
  await sync(config,409);
  const other=await stockFixture('sync-b');
  assert.equal((await other.state()).frappeSync.hasCredentials,false);
  assert.equal(definition(await other.state()),undefined);
  const reuse={...config,apiKey:'',apiSecret:'',version:linked.version};
  process.env.FARM_FRAPPE_ORIGINS+=',https://other.example';
  await sync({...reuse,url:'https://other.example'},400);
  assert.equal((await sync(reuse)).changes[0].state,'same');
  const disabled=await sync({action:'disable',version:linked.version});
  assert.ok(disabled.hasCredentials && !disabled.enabled);
  const before=remote.calls;
  await tick(linked);
  assert.equal(remote.calls,before);
  const removed=await sync({action:'disconnect',version:disabled.version});
  assert.equal(removed.hasCredentials,false);
  assert.equal(definition(await state()).fields[0].label,'Batch');
  await sync({...reuse,version:removed.version},400);
});

test('العامل يحدّث تعريفات النماذج ولا يتجاوز التعديلات المحلية أو يحذف حقلًا دون تأكيد',async t=>{
  const {remote,sync,state,connect,command}=await setup(t,'sync-c');
  const linked=await connect();
  const before=remote.calls;
  await runFrappeSchedules(undefined,new Date(Date.parse(linked.nextRun)-100));
  assert.equal(remote.calls,before);
  remote.fields=[{...field,label:'Batch',fieldtype:'Data'}];
  await tick(linked);
  const updated=await state();
  assert.equal(definition(updated).fields[0].label,'Batch');
  assert.equal(updated.frappeSync.report.updates,1);
  await tick(updated.frappeSync);
  assert.equal((await state()).frappeSync.version,updated.frappeSync.version);
  await command(kind,code,2,{fields:[{fieldname:field.fieldname,label:'Manual',fieldtype:'Data'}]});
  let s=(await state()).frappeSync;
  for (let i=0;i<2;i++) {
    s=await sync({action:'sync',version:s.version});
    assert.equal(s.report.changes[0].state,'conflict');
    assert.equal(definition(await state()).fields[0].label,'Manual');
  }
  remote.fields=[];
  await tick(s);
  s=(await state()).frappeSync;
  assert.equal(s.report.changes[0].state,'removed');
  const settings={...config,version:s.version};
  const preview=await sync(settings);
  assert.equal(preview.requiresReplace,true);
  const body={...settings,action:'connect',token:preview.token};
  await sync(body,409);
  assert.equal(definition(await state()).fields[0].label,'Manual');
  await sync({...body,replace:true});
  assert.deepEqual(definition(await state()).fields,[]);
});

test('تعذر الوصول أو قراءة الصلاحيات يحفظ آخر تعريف ويعيد المحاولة عند عودة الاتصال',async t=>{
  const {remote,state,connect}=await setup(t,'sync-d');
  const linked=await connect();
  remote.failure=true;
  await tick(linked);
  const first=(await state()).frappeSync;
  assert.equal(first.failed,true);
  assert.equal(first.lastSuccess,linked.lastSuccess);
  remote.failure=false;
  remote.denied=true;
  await tick(first);
  const second=(await state()).frappeSync;
  assert.equal(second.failed,true);
  assert.equal(second.lastSuccess,linked.lastSuccess);
  assert.equal(second.report.changes[0].reason,'permissions');
  assert.equal(definition(await state()).version,1);
  remote.denied=false;
  await tick(second);
  assert.equal((await state()).frappeSync.failed,false);
});

test('لا يحجز الاتصال معاملة المزرعة ولا يعيد عامل متأخر تفعيل ربط فُصل أثناء القراءة',async t=>{
  const {remote,state,sync,connect}=await setup(t,'sync-lease');
  const linked=await connect();
  const started=Promise.withResolvers(),resume=Promise.withResolvers();
  remote.fields=[{...field,label:'Too late'}];
  remote.beforeRead=async()=>{started.resolve();await resume.promise;};
  const pending=tick(linked);
  await started.promise;
  try {
    const calls=remote.calls;
    await tick(linked);
    assert.equal(remote.calls,calls);
    await sync({action:'disconnect',version:linked.version});
  } finally {
    resume.resolve();
    await pending;
  }
  const after=await state();
  assert.equal(after.frappeSync.hasCredentials,false);
  assert.equal(definition(after).fields[0].label,'Lot');
});

test('عند فقد مفتاح التشفير يتوقف الاتصال وتحفظ التعريفات ويمكن استبدال الاعتماد',async t=>{
  const {remote,state,sync,connect}=await setup(t,'sync-key');
  const linked=await connect();
  const before=remote.calls;
  process.env.FARM_FRAPPE_KEY=randomBytes(32).toString('base64');
  await tick(linked);
  const failed=(await state()).frappeSync;
  assert.equal(failed.failed,true);
  await sync({action:'sync',version:failed.version},400);
  assert.equal(remote.calls,before);
  const preview=await sync({...config,version:failed.version});
  const updated=await sync({...config,action:'connect',version:failed.version,token:preview.token});
  assert.equal(updated.failed,false);
  clean(updated);
});
