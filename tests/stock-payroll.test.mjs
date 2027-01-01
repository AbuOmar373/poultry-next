import test from 'node:test';
import assert from 'node:assert/strict';
import {isolate} from './fixtures/isolate.mjs';
import {stockFixture,feed,start} from './fixtures/stock-api.mjs';
import {runMigrations} from '../lib/database.mjs';
import {payrollConnection} from '../lib/stock-payroll-provider.mjs';
import {payrollPreview} from '../public/stock-payroll.js';

const month='2025-01';
const stamp=time=>month+'-05T'+time;
const plan={action:'submit',order:'W',station:'WS',operation:'خلط',sequence:1,minutes:60,
  start:stamp('08:00'),employeeCodes:['A','B']};
const log={action:'log',start:stamp('08:00'),end:stamp('09:00'),qty:4};
const undo={action:'undo',reason:'تصحيح'};
const person={action:'save',name:'أحمد',department:'التغذية',payrollId:'EMP-001'};
const other={action:'save',name:'علي',payrollId:'EMP-002'};
const prepare={action:'prepare',month,version:0,provider:'csv',code:'PAY'};
const send={action:'send',version:1,code:'PAY',confirm:true};
const json={provider:'json',environment:'test',mode:'live',url:'https://payroll.example.test/import',
  company:'المزرعة',token:'test-payroll-token'};
const erp={provider:'erpnext',environment:'test',mode:'live',url:'https://erp.example.test',company:'المزرعة',
  apiKey:'test-api-key',apiSecret:'test-api-secret',activityType:'Assembly',correctiveActivityType:'Rework'};

function configure(t,...connections) {
  const previous=process.env.FARM_PAYROLL_CONNECTIONS;
  process.env.FARM_PAYROLL_CONNECTIONS=JSON.stringify(connections);
  t.after(()=>{
    if (previous===undefined) delete process.env.FARM_PAYROLL_CONNECTIONS;
    else process.env.FARM_PAYROLL_CONNECTIONS=previous;
  });
}
async function setup(t,tenant,connection) {
  await isolate(t);
  configure(t,...(connection?[{...connection,tenant}]:[]));
  await runMigrations();
  const fixture=await stockFixture(tenant);
  const {command,state,api}=fixture;
  const item=(await state()).inventory.find(i=>i.code!==feed.item).code;
  await command('stock-bom','B',0,{date:start,action:'submit',item,qty:1,lines:[{item:feed.item,qty:1}]});
  await command('stock-work-order','W',0,{action:'submit',date:start,bom:'B',qty:7,source:'MAIN',target:'SILO',
    skipTransfer:true});
  await command('stock-workstation','WS',0,{action:'save',name:'خط الإنتاج',capacity:2,rate:12,
    days:[0,1,2,3,4,5,6],shifts:[{start:'08:00',end:'18:00'}]});
  const card=(...args)=>command('stock-job-card',...args);
  const operator=(...args)=>command('stock-employee',...args);
  const payroll=(body,status=201,role)=>api('inventory/payroll',body,status,role);
  await operator('A',0,person);
  await operator('B',0,other);
  await card('JC',0,plan);
  await card('JC',1,log);
  return {...fixture,card,operator,payroll};
}

test('يعزل اتصال الرواتب ويقصر الاختبار المحلي على خادم ERPNext المحدد',t=>{
  const tenant='payroll-setting';
  const settings={...erp,tenant,url:'http://127.0.0.1:8080'};
  configure(t,settings);
  assert.equal(payrollConnection(tenant,'live').details.provider,'erpnext');
  assert.equal(payrollConnection('other','live'),undefined);
  assert.equal(payrollConnection(tenant,'demo'),undefined);
  for (const entries of [[settings,settings],[settings,{...settings,tenant:'other'}],
    [{...settings,environment:'production'}],[{...json,tenant,url:settings.url}],
    [{...settings,url:'https://user:pass@example.test'}],[{...settings,url:'https://example.test/?token=abc'}],
    [{...settings,url:'http://127.0.0.1:3333'}],[{...settings,apiSecret:'test\nsecret'}]]) {
    process.env.FARM_PAYROLL_CONNECTIONS=JSON.stringify(entries);
    assert.equal(payrollConnection(tenant,'live'),undefined);
  }
});

test('تستبعد المعاينة الأوقات المفتوحة وغير المرتبطة والملغاة وتحسب كل عضو على حدة',()=>{
  const records=[{kind:'stock-employee',code:'A',...person},{kind:'stock-employee',code:'B',...other},
    {kind:'stock-job-card',code:'JC',logs:[{...log,employeeCodes:['A','B']},
      {...log,start:stamp('11:00'),end:stamp('12:00'),employee:'خالد'},
      {start:stamp('12:00'),employeeCode:'A'}]},
    {kind:'stock-job-card',code:'OLD',cancelled:true,logs:[{...log,employeeCode:'A'}]}];
  const preview=payrollPreview(records,month);
  assert.deepEqual(preview.lines.map(l=>l.employeeCode),['A','B']);
  assert.deepEqual(preview.unlinked,[{card:'JC',start:stamp('11:00')}]);
  assert.deepEqual(preview.running,[{card:'JC',start:stamp('12:00')}]);
  assert.deepEqual(payrollPreview(records,'2025-02'),{lines:[],running:[],unlinked:[]});
});

test('يحجز دفعات الموظفين ويمنع عكس الساعات وإعادة التصدير ويحجب بيانات الرواتب عن المخازن',async t=>{
  const {api,payroll,operator,staff,state,card,command}=await setup(t,'payroll-register');
  await staff('warehouse');
  await staff('accountant');
  await payroll(prepare,403,'warehouse');
  await api('backup',undefined,403,'warehouse');
  await api('backup',undefined,403,'accountant');
  await api('audit',undefined,403,'warehouse');
  await operator('C',0,{...person,payrollId:'emp-001'},400);
  await operator('C',0,{...person,payrollId:'ID\n0001'},400);
  assert.deepEqual((await state('accountant')).payroll,{provider:'csv'});
  for (const values of [{month:'2025-13'},{employee:'missing'},{employee:false},{provider:'json'}])
    await payroll({...prepare,...values},400);
  const record=await payroll({...prepare,employee:'A',lines:[{minutes:1234}]},201,'accountant');
  assert.equal(record.totalMinutes,60);
  assert.equal(record.updatedBy,'accountant');
  assert.equal(record.lines[0].payrollId,person.payrollId);
  assert.equal(record.lines[0].employeeName,person.name);
  assert.equal(record.status,'prepared');
  await command('stock-payroll','PAY',1,{action:'cancel'},400);
  await command('stock-work-order','W',1,{action:'cancel',reason:'إلغاء'},400);
  await payroll({...prepare,code:'DUP',employee:'A'},400);
  await payroll(prepare,409);
  await card('JC',2,undo,400);
  await operator('A',1,{...person,payrollId:'DIFFERENT'},400);
  await payroll({...send,action:'cancel'},400);
  const cancel=await payroll({...send,action:'cancel',reason:'خطأ في الفترة'});
  assert.equal(cancel.status,'cancelled');
  await card('JC',2,undo);
  await card('JC',3,log);
  const repeated=await payroll({...prepare,code:'CSV',employee:'A'});
  assert.equal(repeated.totalMinutes,60);
  const rest=await payroll({...prepare,code:'REST'});
  assert.deepEqual(rest.lines.map(l=>l.employeeCode),['B']);
  const action={...send,code:'CSV',action:'export'};
  await payroll({...action,confirm:false},400);
  assert.equal((await payroll(action)).status,'exported');
  await payroll({...action,version:2},400);
  await payroll({...prepare,code:'OTHER'},400);
  await card('JC',4,undo,400);
  await operator('A',1,{...person,name:'اسم جديد',payrollId:'EMP-003'});
  const snapshot=(await state()).stockRecords.find(r=>r.kind==='stock-payroll' && r.code==='CSV');
  assert.equal(snapshot.lines[0].employeeName,person.name);
  assert.equal(snapshot.lines[0].payrollId,person.payrollId);
  const limited=await state('warehouse');
  assert.equal(limited.payroll,undefined);
  assert(!JSON.stringify(limited).includes('EMP-001'));
  assert(!limited.stockRecords.some(r=>r.kind==='stock-payroll'));
});

test('يقفل الإرسال قبل الاتصال ويحافظ على مفتاح إعادة المحاولة ويرفض تحويل الوجهة أو تسريب بيانات الاعتماد',async t=>{
  const tenant='payroll-json';
  const calls=[];
  let started,release;
  const pending=new Promise(resolve=>{started=resolve;});
  const resume=new Promise(resolve=>{release=resolve;});
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls.push({url,options});
    if (calls.length===1) { started(); await resume; throw Error('Lost connection'); }
    return Response.json({reference:calls.length===2?json.token:'REMOTE-001'});
  });
  const {api,payroll,operator,state,card}=await setup(t,tenant,json);
  const preview=await state();
  assert.deepEqual(preview.payroll,{provider:'json',environment:'test',company:json.company});
  assert(!JSON.stringify(preview).includes(json.token));
  await operator('B',1,{...other,payrollId:''});
  await payroll({...prepare,provider:'json'},400);
  await operator('B',2,other);
  await payroll({...prepare,provider:'json'});
  await payroll({...send,confirm:false},400);
  const first=payroll(send);
  await Promise.race([pending,first]);
  try {
    const row=(await state()).stockRecords.find(r=>r.kind==='stock-payroll');
    assert.equal(row.status,'sending');
    await payroll(send,409);
    await payroll({...send,version:2},400);
    await card('JC',2,undo,400);
  } finally { release(); }
  const failed=await first;
  assert.equal(failed.status,'failed');
  assert.equal(failed.version,3);
  assert.equal(calls[0].url,json.url);
  assert.equal(calls[0].options.redirect,'error');
  assert.equal(calls[0].options.headers.Authorization,'Bearer '+json.token);
  const payload=JSON.parse(calls[0].options.body);
  assert.equal(payload.idempotencyKey,calls[0].options.headers['Idempotency-Key']);
  assert.deepEqual(payload.lines.map(l=>l.employee),['EMP-001','EMP-002']);
  assert.equal(payload.lines[0].minutes,60);
  assert(!calls[0].options.body.includes(person.name));
  assert(!calls[0].options.body.includes('rate'));
  await payroll({...send,version:3,action:'cancel',reason:'خطأ'},400);
  await payroll({...send,version:3,action:'export'},400);
  process.env.FARM_PAYROLL_CONNECTIONS=JSON.stringify([{...json,tenant,url:'https://wrong.example.test'}]);
  await payroll({...send,version:3},400);
  assert.equal(calls.length,1);
  process.env.FARM_PAYROLL_CONNECTIONS=JSON.stringify([{...json,tenant}]);
  const echoed=await payroll({...send,version:3});
  assert.equal(echoed.status,'failed');
  assert(!JSON.stringify(echoed).includes(json.token));
  const sent=await payroll({...send,version:echoed.version});
  assert.equal(sent.status,'sent');
  assert.equal(sent.attempts,3);
  assert.deepEqual(sent.receipts,[{ref:'REMOTE-001'}]);
  const backup=await api('backup');
  assert(!JSON.stringify(backup).includes(json.token));
  assert(!JSON.stringify(backup).includes(json.url));
  assert.equal(backup.audit.filter(r=>r.detail.includes('stock-payroll:PAY')).length,sent.version);
  assert.equal(calls.length,3);
  assert(calls.every(c=>c.options.body===calls[0].options.body));
  await payroll({...send,version:sent.version},400);
  await payroll({...prepare,code:'DUP',provider:'json'},400);
});

test('ينشئ مسودة Timesheet لكل موظف ويسجل التصحيح ويستعيد الرد المفقود دون إعادة الإرسال',async t=>{
  const calls=[],saved=new Map();
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls.push({url,options});
    if (options.method==='GET') {
      const [[,,id]]=JSON.parse(new URL(url).searchParams.get('filters'));
      return Response.json({data:saved.has(id)?[saved.get(id)]:[]});
    }
    const doc=JSON.parse(options.body);
    const data={...doc,name:'TS-'+doc.employee};
    saved.set(doc.custom_poultry_batch,data);
    if (doc.employee==='EMP-002') throw Error('Response lost after insert');
    return Response.json({data});
  });
  const {payroll,card}=await setup(t,'payroll-erp',erp);
  await card('R1',0,{...plan,correctiveFor:'JC',originalVersion:2,operation:'إعادة الخلط',reason:'تصحيح',
    start:stamp('09:00'),qty:4,minutes:30,rate:100,includeCost:true,employeeCodes:['A']});
  await card('R1',1,{action:'log',start:stamp('09:00'),end:stamp('09:30'),qty:4});
  const batch=await payroll({...prepare,provider:'erpnext'});
  assert.equal(batch.totalMinutes,150);
  assert.equal(batch.lines.length,3);
  assert(!JSON.stringify(batch).includes(erp.apiSecret));
  const first=await payroll(send);
  assert.equal(first.status,'failed');
  assert.deepEqual(first.receipts,[{employeeCode:'A',ref:'TS-EMP-001'}]);
  await card('R1',2,undo,400);
  assert.deepEqual(calls.map(c=>c.options.method),['GET','POST','GET','POST']);
  assert.equal(saved.size,2);
  const [doc]=saved.values();
  assert.equal(doc.doctype,'Timesheet');
  assert.equal(doc.naming_series,'TS-.YYYY.-');
  assert.equal(doc.employee,person.payrollId);
  assert.equal(doc.docstatus,0);
  assert.equal(doc.company,erp.company);
  assert.deepEqual(doc.time_logs.map(l=>l.activity_type),['Assembly','Rework']);
  assert.equal(doc.time_logs[0].from_time,'2025-01-05 08:00:00');
  assert.equal(doc.time_logs[1].to_time,'2025-01-05 09:30:00');
  assert.equal(doc.time_logs[1].hours,0.5);
  const second=await payroll({...send,version:first.version});
  assert.equal(second.status,'sent');
  assert.deepEqual(second.receipts,[{employeeCode:'A',ref:'TS-EMP-001'},{employeeCode:'B',ref:'TS-EMP-002'}]);
  assert.equal(calls.length,5);
  assert.equal(calls.at(-1).options.method,'GET');
  assert(calls.every(c=>new URL(c.url).pathname==='/api/resource/Timesheet'));
  assert(calls.every(c=>c.options.headers.Authorization==='token '+erp.apiKey+':'+erp.apiSecret));
});
