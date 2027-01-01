import test from 'node:test';
import assert from 'node:assert/strict';
import {FarmError} from '../lib/engine.mjs';
import {professionalRecord} from '../lib/professional-accounting.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {periodWeights,templateWeights,validTotal} from '../public/monthly-distribution.js';
import {isolate} from './fixtures/isolate.mjs';

const kind='distribution',name='موسم الشتاء';
const equal=Array(12).fill('8.333333');
const named=(month,percentage_allocation)=>({month,percentage_allocation});
const seasonal=[named('February',30),named('January',50),named('March',20)];
const create=(values,professional=[])=>professionalRecord({kind,code:'',version:0,values:{name,...values}},{professional}).record;

test('نسب الأشهر تتبع التقويم وتجمع الفترات عبر ديسمبر وتتعامل مع الشهر الغائب كصفر',()=>{
  const doc=create({percentages:seasonal});
  assert.deepEqual(templateWeights(doc),[50000000,30000000,20000000,...Array(9).fill(0)]);
  const windows=(from,to,key)=>periodWeights(doc,from,to,key).map(p=>p.weight/1e6);
  assert.deepEqual(windows('2025-01','2025-06','quarterly'),[100,0]);
  assert.deepEqual(windows('2025-02','2025-04','monthly'),[30,20,0]);
  assert.deepEqual(windows('2025-12','2026-11','quarterly'),[80,20,0,0]);
  assert.deepEqual(windows('2025-09','2026-08','half-yearly'),[80,20]);
  assert.deepEqual(windows('2025-11','2026-10','yearly'),[100]);
  assert.deepEqual(templateWeights({percentages:[5000,3000,2000,...Array(9).fill(0)]}),doc.weights);
});

test('يقارن التوزيع المجموع بعد التقريب لمنزلتين ويتحقق من الحقول والنسب المرسلة',()=>{
  assert.deepEqual(create({percentages:equal}).weights,Array(12).fill(8333333));
  assert(validTotal(99995000) && validTotal(100004999));
  assert(!validTotal(99994999) && !validTotal(100005000));
  for (const percentages of [[],[...equal,'0'],Array(12).fill('8.33'),Array(12).fill(10),
    [named('January',50),named('January',50)],[named('jan',100)],[named('January',-1),named('April',101)],
    [named('January','99.9999999')],[named('May',100),0],['-1','101',...Array(10).fill(0)]])
    assert.throws(()=>create({percentages}),FarmError);
  for (const patch of [{disabled:'no'},{action:'submit'},{name:''},{weights:equal},{fiscalYear:'BAD'},{deleted:false}])
    assert.throws(()=>create({percentages:equal,...patch}),FarmError);
});

test('تحفظ روابط التوزيع فلاتر الصفحة فقط',()=>{
  const base='/accounts/budget?section=monthly-distribution';
  const {params}=farmRoute(base+'&mdTerm=تحليل&mdYear=FY&mdStatus=active&mdPeriod=half-yearly&mdCode=X&ccStatus=draft');
  assert.deepEqual(['desk','mdTerm','mdYear','mdStatus','mdPeriod','mdCode','ccStatus'].map(k=>params.get(k)),
    ['professional','تحليل','FY','active','half-yearly','X',null]);
  assert(![...farmRoute(base+'&mdYear=%00&mdStatus=all&mdPeriod=x').params.keys()].some(key=>key.startsWith('md')));
  assert(!farmRoute('/accounts/budget?section=cost-center-allocation&mdTerm=x').params.has('mdTerm'));
});

test('حفظ وتعديل وحذف التوزيع مع التحقق من الصلاحيات والنسخ والارتباط بسنة مالية وأهداف محفوظة',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000',tenant='monthly-weights',password='Temporary-owner-123';
  let cookie='';
  async function api(path,body,status=200,lang='ar') {
    const res=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','X-Farm-Language':lang}}));
    const result=await res.json();
    assert.equal(res.status,status,path+' '+JSON.stringify(result).slice(0,270));
    cookie ||= res.headers.get('set-cookie')?.split(';')[0] ?? '';
    return result;
  }
  await api('register',{tenant,password,email:'monthly@example.test',name:'مالك',username:'owner',farmName:'بيّاض'},201);
  await api('settings',{name:'المزرعة',start:'2025-01-01'});
  const post=(body,status,lang)=>api('accounting/professional',body,status,lang);
  const save=(values,doc={},status,lang)=>post({kind,values,version:doc.version ?? 0,code:doc.code ?? ''},status,lang);
  const year={name:'سنة الإنتاج',from:'2025-04',to:'2026-03'};
  await post({kind:'fiscal-year',code:'FY',version:0,values:year});
  await post({kind:'fiscal-year',code:'OLD',version:0,values:{name:'السنة السابقة',from:'2024-01',to:'2024-12',disabled:true}});
  const values={action:'save',name,fiscalYear:'FY',percentages:seasonal};
  await save({...values,fiscalYear:'OLD'},{},400);
  assert.match((await save({...values,percentages:seasonal.slice(0,2)},{},400,'en')).error,/80%/);
  const doc=await save(values);
  assert.equal(doc.code,'MD-00001');
  await save({...values,name:' موسم   الشتاء '},{},400);
  await save({...values,name:'اسم جديد'},doc,400);
  const annual=(from,to,template,status)=>post({kind:'annual-budget',code:'PLAN',version:0,values:{
    account:'406',from,to,distribution:template.code,distributionVersion:template.version,
    amount:'100.01',versions:Array(12).fill(0)}},status);
  await annual('2027-01','2027-12',doc,400);
  const plan=await annual(year.from,year.to,doc);
  assert.deepEqual(plan.amounts,[...Array(9).fill(0),5001,3000,2000]);
  await save({action:'delete'},doc,400);
  await save({...values,fiscalYear:''},doc,400);
  const edit=await save({...values,percentages:equal},doc);
  assert.equal(edit.version,2);
  assert.deepEqual(edit.percentages,[834,834,834,834,...Array(8).fill(833)]);
  await save(values,doc,409);
  const state=await api('state?month=2026-01');
  assert.deepEqual(state.professional.find(r=>r.kind==='annual-budget').amounts,plan.amounts);
  const update={kind:'annual-budget',code:'PLAN',version:1,values:{account:'406',from:year.from,to:year.to,
    distribution:doc.code,distributionVersion:1,amount:'120',versions:Array(12).fill(1)}};
  const kept=await post(update);
  assert.deepEqual(kept.amounts,[...Array(9).fill(0),6000,3600,2400]);
  const refreshed=await post({...update,version:2,values:{...update.values,versions:Array(12).fill(2),distributionVersion:2}});
  assert.deepEqual(refreshed.amounts,Array(12).fill(1000));
  await api('state?mode=demo',undefined,400);
  const extra=await save({...values,name:'اسم آخر'});
  await save({action:'delete'},extra);
  await save({...values,name:'اسم آخر'},{...extra,version:2},400);
  assert.notEqual((await save({...values,name:'اسم آخر'})).code,extra.code);
  await api('users',{username:'worker',name:'موظف',role:'warehouse',password},201);
  cookie='';
  await api('login',{tenant,username:'worker',password});
  await save(values,edit,403);
  await post({kind:'distribution-target',code:'',version:0,values:{action:'save'}},403);
  assert.equal((await api('state')).professional,undefined);
});
