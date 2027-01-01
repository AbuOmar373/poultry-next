import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { pendingFiscalYears } from '../lib/fiscal-year-scheduler.mjs';

const legacy = {name:'FY23',code:'23',from:'2023-01',to:'2023-12'};

test('يتقدم إنشاء السنة التالية بثلاثة أيام ويشمل السنة الكبيسة وحدود اليوم واسم السنة غير الميلادية', () => {
  assert.deepEqual(pendingFiscalYears([legacy],'2023-12-27'),[]);
  assert.deepEqual(pendingFiscalYears([legacy],'2023-12-28'),[{
    kind:'fiscal-year',version:0,code:'FY-2024-01-01',values:{
      name:'2024',startDate:'2024-01-01',endDate:'2024-12-31',disabled:false,isShortYear:false,
    },
  }]);
  const custom = {code:'C',name:'C',startDate:'2023-04-15',endDate:'2024-04-14',disabled:true};
  assert.deepEqual(pendingFiscalYears([custom],'2024-04-11')[0].values,{
    name:'2024-2025',startDate:'2024-04-15',endDate:'2025-04-14',disabled:true,isShortYear:false,
  });
  const leap = {code:'L',name:'L',startDate:'2024-02-29',endDate:'2025-02-27'};
  assert.equal(pendingFiscalYears([leap],'2025-02-27')[0].values.startDate,'2025-02-28');
  assert.deepEqual(pendingFiscalYears([{...legacy,from:'2098-02',to:'2099-01'}],'2099-01-30'),[]);
  assert.deepEqual(pendingFiscalYears([{...legacy,from:'2099-01',to:'2099-12'}],'2099-12-31'),[]);
});

test('تُستثنى السنوات القصيرة والطويلة والفترات المتداخلة والأسماء المحجوزة دون استبدال أي رمز يدوي', () => {
  const day = '2026-01-01';
  for (const year of [{...legacy,isShortYear:true},{...legacy,to:'2023-06'},
    {...legacy,to:'2024-05',isShortYear:true},{...legacy,name:'2024'}])
    assert.deepEqual(pendingFiscalYears([year],day),[]);
  const other = {code:'OTHER',name:'OTHER',startDate:'2024-12-31',endDate:'2025-01-02',isShortYear:true};
  assert.deepEqual(pendingFiscalYears([other,legacy],day),[]);
  const next = pendingFiscalYears([{...legacy,code:'FY-2024-01-01'}],day);
  assert.equal(next.length,1);
  assert.equal(next[0].code,'FY-2024-01-01-2');
});

test('تُعزل المزارع وتُحفظ حالة التعطيل والسجل مرة واحدة مع تزامن الجدولة وتكرارها في يوم الرياض', async t => {
  const start = Date.parse('2025-12-27T20:59:59Z');
  t.mock.timers.enable({apis:['Date'],now:start});
  const transact = await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const {runJournalSchedules} = await import('../lib/store.mjs');
  const origin = 'http://localhost:3000';
  async function setup(tenant,year,disabled) {
    let cookie = '';
    async function post(path,body,status) {
      const response = await handle(new Request(origin+'/api/'+path,{
        method:'POST',body:JSON.stringify(body),headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},
      }));
      assert.equal(response.status,status,path+' '+(await response.text()).slice(0,180));
      if (!cookie) cookie = response.headers.get('set-cookie').split(';')[0];
    }
    await post('register',{tenant,username:'owner',name:'مالك',farmName:'المزرعة',
      email:tenant+'@example.test',password:'Temporary-owner-123'},201);
    await post('settings',{start:'2022-01-01',name:'المزرعة'},200);
    await post('accounting/professional',{kind:'fiscal-year',code:'FY-'+year,version:0,
      values:{name:year,from:year+'-01',to:year+'-12',disabled}},200);
  }
  const active = 'fy-active', delayed = 'fy-delayed';
  await setup(active,'2025',true);
  await setup(delayed,'2022',false);
  const generated = tenant => transact(async db => {
    const records = await db.manager.getRepository('masters').find({
      where:{tenant_id:tenant,mode:'live',kind:'professional'},order:{code:'ASC'},
    });
    return records.map(row => JSON.parse(row.payload)).filter(row => row.autoCreated);
  },false);
  const enable = enabled => transact(db => db.manager.getRepository('tenant_subscriptions')
    .update({tenant_id:delayed},{active:enabled?1:0}),true,delayed);
  const tick = () => Promise.all([runJournalSchedules(),runJournalSchedules()]);
  await enable(false);
  await tick();
  assert.deepEqual(await generated(active),[]);
  assert.deepEqual(await generated(delayed),[]);
  await enable(true);
  t.mock.timers.setTime(start+1000);
  await tick();
  await tick();
  const [created,...more] = await generated(active);
  assert.equal(more.length,0);
  assert.equal(created?.name,'2026');
  assert.equal(created.startDate,'2026-01-01');
  assert.equal(created.endDate,'2026-12-31');
  assert.equal(created.disabled,true);
  assert.equal(created.version,1);
  assert.deepEqual((await generated(delayed)).map(row => row.name),['2023']);
  t.mock.timers.setTime(start+1000+86400000);
  await tick();
  assert.deepEqual((await generated(delayed)).map(row => row.name),['2023','2024']);
  const audit = await transact(db => db.manager.getRepository('audit').find({
    where:{tenant_id:active,mode:'live',actor:'@fiscal-year',action:'accountingSettings'},
  }),false);
  assert.equal(audit.length,1);
  assert(audit[0].detail.startsWith('fiscal-year:'+created.code+' '));
});
