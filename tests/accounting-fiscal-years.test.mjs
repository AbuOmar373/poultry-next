import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { professionalRecord } from '../lib/professional-accounting.mjs';
import { fiscalEnd, fiscalStart, fiscalYearAt, standardFiscalEnd, isShortYear } from '../public/fiscal-year.js';
import { farmRoute } from '../public/farm-routes.js';
import { fiscalActivity } from '../app/accounts/_components/ledger/fiscal-summary.js';
import { fiscalRows } from '../app/accounts/_components/ledger/fiscal-years.js';

const body=(code,values,version=0)=>({kind:'fiscal-year',code,values,version});
const year={name:'الموسم الأول',startDate:'2024-02-29',endDate:'2025-02-27',isShortYear:false};
const stub={name:'الانتقال',startDate:'2025-02-28',endDate:'2025-03-14',isShortYear:true};
const long={name:'السنة الممتدة',startDate:'2025-03-15',endDate:'2026-12-31',isShortYear:true};
const remove={action:'delete'};

test('حدود اليوم الواحد والسنة الكبيسة والسنوات الطويلة وحماية النوع والاسم والحالة',()=>{
  const farm={professional:[],events:[]};
  const save=(...args)=>professionalRecord(body(...args),farm)?.record;
  assert.equal(standardFiscalEnd('2024-02-29'),'2025-02-27');
  assert.equal(standardFiscalEnd('2023-03-01'),'2024-02-29');
  const first=save('FIRST',{name:year.name,startDate:year.startDate});
  assert.equal(fiscalEnd(first),year.endDate);
  assert.equal(first.autoCreated,false);
  farm.professional.push(first);
  for(const fields of [{startDate:'2024-03-01'},{endDate:'2025-02-28'},{isShortYear:true},
    {autoCreated:true},{companies:['B']},{disabled:1},{from:'2024-02',to:'2025-02'}])
    assert.throws(()=>save('FIRST',fields,1));
  assert.equal(save('FIRST',{disabled:true},0),undefined);
  assert.equal(save('FIRST',{disabled:true},1).disabled,true);
  for(const fields of [{...stub,startDate:year.endDate},{...stub,startDate:'2025-02-29'},
    {...stub,name:year.name},{...stub,isShortYear:false},{...stub,endDate:'2025-01-01'},
    {...long,isShortYear:false},{...stub,autoCreated:true}]) assert.throws(()=>save('Y',fields));
  assert.throws(()=>save('first',stub));
  const mid=save('MID',stub);
  farm.professional.push(mid,save('LONG',long));
  assert.equal(fiscalYearAt(farm,'2025-02-27'),first);
  assert.equal(fiscalYearAt(farm,'2025-02'),mid);
  assert.equal(fiscalYearAt(farm,'2025-03-14'),mid);
  assert.equal(fiscalYearAt(farm,'2025-03-15').code,'LONG');
  const one=save('D',{name:'يوم',startDate:'2027-01-01',endDate:'2027-01-01',isShortYear:true});
  assert.equal(one.from,one.to);
  const legacy={kind:'fiscal-year',name:'FY',code:'Y',version:1,from:'2022-12',to:'2023-02'};
  farm.professional.push(legacy);
  assert.equal(fiscalStart(legacy),'2022-12-01');
  assert.equal(fiscalEnd(legacy),'2023-02-28');
  assert(isShortYear(legacy));
  assert.equal(save('Y',{disabled:true},1).endDate,'2023-02-28');
  for(const linked of [{kind:'distribution',fiscalYear:'MID'},{kind:'budget-document',from:'2025-01',to:'2025-12'},
    {kind:'distribution-target',fiscalYear:'MID'}]){
    farm.professional.push(linked);
    assert.throws(()=>save('MID',remove,1));
    farm.professional.pop();
  }
  farm.budgets=[{code:'2025-03',lines:[{}]}];
  assert.throws(()=>save('MID',remove,1));
});

test('تصفية السجل وربط الدخل والمصروف بيوم القيد واستبعاد الإقفال والأيام خارج السنة',()=>{
  const state={start:'2024-01-01',accounts:{'400':['','income'],'500':['','expense']},
    professional:[{...stub,code:'MID',kind:'fiscal-year'},{...long,code:'LONG',kind:'fiscal-year',disabled:true}],
    history:['2025-01','2025-02','2025-03'].map(month=>({month})),
    journal:['02-27','02-28','03-01','03-14','03-15'].map(day=>({date:'2025-'+day,periodClosing:day==='03-01',
      lines:[{account:'400',credit:80,debit:0},{account:'500',credit:0,debit:10}]}))};
  const route=p=>farmRoute('/accounts/settings?section=fiscal-year&'+p).params;
  const params=route('fyTerm=mid&fyDay=2025-03-14&fySource=manual&fyKind=custom&fyStatus=active');
  assert.equal(params.get('desk'),'professional');
  assert.deepEqual(fiscalRows({state,params}),[state.professional[0]]);
  assert.equal(fiscalRows({state,params:route('fyStatus=disabled')})[0].code,'LONG');
  assert(!route('fyDay=2025-02-29&fyCode=../x').has('fyDay'));
  assert(!route('fyCode=../x').has('fyCode'));
  const result=fiscalActivity({state,today:()=> '2025-12-31',month:'2025-03'},stub);
  assert.equal(result.closing.length,1);
  assert.deepEqual(result.months.map(m=>[m.from,m.to,m.income,m.expense]),[
    ['2025-02-28','2025-02-28',80,10],['2025-03-01','2025-03-14',80,10]]);
});

test('استيراد السنوات دفعة واحدة مع منع الحذف عند وجود قيود وحماية صلاحية المالك وتعارض الإصدارات',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  let cookie='';
  async function api(path,values,status=200) {
    const response=await handle(new Request(origin+'/api/'+path,{method:values?'POST':'GET',
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(values)}));
    const data=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(data).slice(0,190));
    if(response.headers.has('set-cookie')) cookie=response.headers.get('set-cookie').split(';')[0];
    return data;
  }
  const password='Temporary-owner-123',tenant='fy-years',user='finance';
  const rows=async()=> (await api('state?month=2025-03')).professional.filter(r=>r.kind==='fiscal-year');
  const post=(values,status)=>api('accounting/professional',values,status);
  const batch=years=>body('import',{action:'import',years});
  await api('register',{tenant,username:'owner',name:'Owner',farmName:'Farm',email:'fiscal@example.test',password},201);
  await api('settings',{start:'2024-01-01',name:'Farm'});
  await api('users',{username:user,name:'Finance',role:'accountant',password},201);
  const first={code:'FIRST',...year},second={code:'MID',...stub};
  await post(batch([first,{...second,startDate:year.endDate}]),400);
  await post(batch([first,{...second,code:'FIRST'}]),400);
  await post(batch([first,{...second,autoCreated:true}]),400);
  assert.equal((await rows()).length,0);
  await post(batch([first,second]));
  assert.equal((await rows()).length,2);
  await post(body('FIRST',remove,2),409);
  await api('event',{event:{type:'capital',ref:'FUND',date:'2025-02-27',amount:'20'}},201);
  await post(body('FIRST',remove,1),400);
  const owner=cookie;
  cookie='';
  await api('login',{tenant,username:user,password});
  await post(body('MID',remove,1),403);
  await post(batch([{...long,code:'LONG'}]),403);
  cookie=owner;
  await post(body('MID',remove,1));
  assert.deepEqual((await rows()).map(r=>r.code),['FIRST']);
  await post(body('MID',stub));
  assert.equal((await rows()).length,2);
});
