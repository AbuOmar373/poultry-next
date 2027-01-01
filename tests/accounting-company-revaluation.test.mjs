import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { revaluationPeriod, revaluationRows } from '../lib/company-revaluation.mjs';

test('دورية إعادة التقييم واشتراط سعر سوق فعّال مع مراعاة تاريخ المصدر ودقة العملة',()=>{
  const day='2025-01-01';
  assert.equal(revaluationPeriod(day,'Weekly'),'2024-12-29');
  assert.equal(revaluationPeriod('2025-01-05','Weekly'),'2025-01-05');
  assert.equal(revaluationPeriod('2025-02-15','Monthly'),'2025-02-01');
  assert.equal(revaluationPeriod(day,'Daily'),day);
  const data={basePrecision:3,professional:[{kind:'policy',enforceFreshRates:true,staleDays:1}]};
  const wallet={ref:'A',book:301,currency:'USD',units:1000,precision:2};
  const market={ref:'Q',currency:'USD',date:day,sourceDate:'2024-12-30',purpose:'market',fxRate:'0.300500'};
  const fx={accounts:[wallet,{...wallet,ref:'B',units:0,book:0},{...wallet,ref:'C',currency:'EUR'}],
    rates:[market,{...market,ref:'Q1',sourceDate:day,purpose:'buy'},{...market,ref:'Q2',date:'2025-01-02'}]};
  assert.deepEqual(revaluationRows(data,fx,day),[]);
  market.sourceDate='2024-12-31';
  assert.deepEqual(revaluationRows(data,fx,day),[]);
  market.fxRate='0.300499';
  assert.deepEqual(revaluationRows(data,fx,day).map(row=>[row.fxAccount,row.difference,row.rateRef]),[['A',-1,'Q']]);
  market.sourceDate='2024-12-30';
  assert.deepEqual(revaluationRows(data,fx,day),[]);
});

test('إعادة تقييم الشركة المجدولة تفصل المراجعة عن الترحيل وتمنع تكراره داخل الفترة',async t=>{
  const setupTime=Date.parse('2025-01-10T10:00:00Z');
  t.mock.timers.enable({apis:['Date'],now:setupTime});
  const transact=await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const {runJournalSchedules}=await import('../lib/store.mjs');
  const origin='http://localhost:3000', tenant='company-fx', start='2025-01-01';
  let cookie='';
  async function api(path,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const result=await response.json();
    assert.equal(response.status,status,path+' '+(result.error || ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  cookie=await api('register',{tenant,username:'owner',password:'Temporary-owner-123',name:'المالك',
    farmName:'المزرعة',email:tenant+'@example.test'},201);
  await api('settings',{start,name:'المزرعة'});
  const configure=(version,values)=>api('accounting/professional',{kind:'company',code:'company',version,
    values:{name:'المزرعة',abbr:'HQ',currency:'KWD',autoErrFrequency:'Weekly',...values}});
  const state=()=>api('state?month=2025-01');
  const post=event=>api('event',{event:{date:start,...event}},201);
  const quote=(ref,date,fxRate)=>post({type:'fx_rate',currency:'USD',purpose:'market',ref,date,fxRate});
  const run=async(now=setupTime)=>{
    t.mock.timers.setTime(now);
    try { await Promise.all([runJournalSchedules(),runJournalSchedules()]); }
    finally { t.mock.timers.setTime(setupTime); }
  };
  await configure(0,{});
  await post({type:'capital',ref:'C',amount:'20'});
  for (const ref of ['F','G']) await post({type:'fx_account',ref,currency:'USD',fxName:ref});
  await quote('Q',start,'0.300');
  for (const fxAccount of ['F','G']) await post({type:'fx_buy',ref:'B'+fxAccount,fxAccount,
    units:'2',cashAccount:'111',rateRef:'Q'});
  await quote('Q2','2025-01-02','0.3005');
  await run();
  assert.equal((await state()).companyRevaluation,undefined);
  await configure(1,{autoExchangeRateRevaluation:true});
  await run();
  let ledger=await state();
  assert.equal(ledger.companyRevaluation.submitted,false);
  assert.deepEqual(ledger.companyRevaluation.rows.map(r=>[r.fxAccount,r.book,r.difference]),[['F',600,1],['G',600,1]]);
  assert.equal(ledger.fx.movements.length,2);
  await post({type:'fx_revalue',ref:'R',fxAccount:'G',rateRef:'Q2',date:'2025-01-03'});
  assert.deepEqual((await state()).companyRevaluation.rows.map(row=>row.fxAccount),['F']);
  await quote('Q3','2025-01-04','0.299');
  assert.equal((await state()).companyRevaluation,undefined);
  await post({type:'fx_rate',currency:'USD',purpose:'buy',ref:'QB',date:'2025-01-04',fxRate:'0.29'});
  await post({type:'fx_buy',ref:'BUY',fxAccount:'G',units:'2',cashAccount:'111',date:'2025-01-04',rateRef:'QB'});
  await configure(2,{submitErrJv:true,frozenThrough:'2025-01-10',frozenRole:'owner'});
  await run();
  assert.equal((await state()).fx.movements.length,4);
  await configure(3,{frozenThrough:''});
  const active=enabled=>transact(db=>db.manager.getRepository('tenant_subscriptions')
    .update({tenant_id:tenant},{active:enabled?1:0}),true,tenant);
  await active(false);
  await run();
  await active(true);
  assert.equal((await state()).fx.movements.length,4);
  // F's loss is valid. G's gain hits the frozen account, so neither posts.
  const freeze=(version,frozen)=>api('master',{kind:'account',originalCode:'FX4',value:{version,frozen}});
  const account=await freeze(0,true);
  await run();
  ledger=await state();
  assert.equal(ledger.companyRevaluation.failed,true);
  assert.equal(ledger.fx.movements.length,4);
  await freeze(account.version,false);
  await run();
  ledger=await state();
  assert.equal(ledger.companyRevaluation.submitted,true);
  assert.deepEqual(ledger.companyRevaluation.rows.map(r=>[r.rateRef,r.difference]),[['Q3',-2],['Q3',15]]);
  assert.equal(ledger.fx.movements.length,6);
  assert.deepEqual(ledger.fx.accounts.map(row=>row.book),[598,1196]);
  await quote('Q4','2025-01-10','0.303');
  await run();
  assert.equal((await state()).fx.movements.length,6);
  // Sunday in Riyadh begins at 21:00 UTC on Saturday.
  await run(Date.parse('2025-01-11T21:00:00Z'));
  ledger=await state();
  assert.equal(ledger.companyRevaluation.date,'2025-01-12');
  assert.equal(ledger.fx.movements.length,8);
  assert.deepEqual(ledger.fx.accounts.map(row=>row.book),[606,1212]);
  await configure(4,{autoExchangeRateRevaluation:false});
  assert.equal((await state()).companyRevaluation,undefined);
});
