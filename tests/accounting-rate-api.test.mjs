import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { dayNo, fromDay, today } from '../lib/engine.mjs';

async function fixture(tenant) {
  const {handle} = await import('../lib/server.mjs');
  const {runRateSchedules} = await import('../lib/store.mjs');
  const {getDataSource} = await import('../lib/database.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie,path,body,code=200) {
    const result = await handle(new Request(origin+'/api/'+path,{
      method:body ? 'POST' : 'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const data = await result.json();
    assert.equal(result.status,code,path+' '+(data.error ?? ''));
    return result.headers.get('set-cookie')?.split(';')[0] ?? data;
  }
  const owner = await api('','register',{tenant,farmName:tenant,username:'owner',name:'مالك',
    email:tenant+'@example.test',password:'Temporary-owner-123'},201);
  const day = today(), start = fromDay(dayNo(day)-10);
  await api(owner,'settings?mode=demo',{name:'اختبار',start});
  const state = () => api(owner,'state?mode=demo&month='+day.slice(0,7));
  const add = (type,ref,values) => api(owner,'event?mode=demo',{event:{type,ref,date:start,...values}},201);
  const wallet = (code,ref=code) => add('fx_account',ref,{currency:code,fxName:'Secret wallet name',precision:2});
  const sync = 'accounting/rate-sync?mode=demo', settings = 'accounting/rate-settings?mode=demo';
  const schedule = enabled => api(owner,settings,{enabled},201);
  const run = async hour => runRateSchedules(await getDataSource(),new Date(day+'T'+hour+':00:00Z'));
  return {api,day,start,owner,state,add,wallet,sync,settings,schedule,run};
}
const table = date => Response.json([
  {base:'USD',quote:'SAR',rate:3.75,date},{base:'USD',quote:'EUR',rate:0.85,date},
  {base:'USD',quote:'GBP',rate:0.75,date},
]);

test('Exchange rate synchronization',async suite=>{
  await isolate(suite);
  await suite.test('Server fetch respects authorization, manual quotes, missing rates and backdated publication dates',async t=>{
    const {api,day,start,owner,state,add,wallet,sync,settings} = await fixture('rate-test');
    let requests=0;
    t.mock.method(globalThis,'fetch',async url=>{
      requests++;
      assert.equal(new URL(url).hostname,'api.frankfurter.dev');
      assert.doesNotMatch(url,/Secret|rate-test/);
      // Concurrent manual quote is committed outside the provider request.
      await add('fx_rate','MANUAL',{currency:'GBP',date:day,fxRate:'5.1',purpose:'market',provider:'Frankfurter',sourceDate:day});
      return table(fromDay(dayNo(day)-1));
    });
    const user = {username:'worker',password:'Temporary-worker-123'};
    await api(owner,'users',{...user,role:'worker',name:'عامل'},201);
    const worker = await api('','login',{tenant:'rate-test',...user});
    assert.equal((await api(worker,'state?mode=demo')).exchangeRates,undefined);
    await api(worker,sync,{date:day},403);
    await api(worker,settings,{enabled:true},403);
    await api(owner,sync,{date:day},400);
    await api(owner,settings,{enabled:'yes'},400);
    for (const code of ['USD','EUR','GBP','ZZZ']) await wallet(code);
    await wallet('USD','SECOND');
    await add('fx_rate','CUSTOM',{currency:'USD',date:day,fxRate:'3.99',purpose:'market'});
    await add('fx_rate','BUY',{currency:'EUR',date:day,fxRate:'4.1',purpose:'buy'});
    await api(owner,sync,{date:fromDay(dayNo(start)-1)},400);
    await api(owner,sync,{date:fromDay(dayNo(day)+1)},400);
    assert.equal(requests,0);
    assert.deepEqual(await api(owner,sync,{date:day,currencies:['FAKE']},201),{count:1,missing:['ZZZ']});
    assert.deepEqual(await api(owner,sync,{date:day},201),{count:0,missing:['ZZZ']});
    assert.equal(requests,1);
    const result = await state();
    assert.equal(result.fx.rates.length,4);
    assert.equal(result.fx.rates.find(r=>r.ref==='CUSTOM').fxRate,'3.99');
    assert.equal(result.fx.rates.find(r=>r.ref==='MANUAL').provider,undefined);
    const fx = result.fx.rates.find(r=>r.provider);
    assert.deepEqual([fx.currency,fx.fxRate,fx.provider,fx.date,fx.sourceDate],
      ['EUR','4.411765','Frankfurter',day,fromDay(dayNo(day)-1)]);
    assert.equal(result.journal.length,0);
    assert.equal(result.exchangeRates.enabled,false);
    assert.deepEqual(result.exchangeRates.missing,['ZZZ']);
    assert.equal((await api(owner,'state')).fx.rates.length,0);
  });

  await suite.test('Daily jobs wait for Riyadh evening, coalesce concurrent workers, and never overwrite an existing quote',async t=>{
    const {day,state,wallet,run,schedule,api,owner} = await fixture('rate-job');
    await wallet('EUR');
    let requests=0;
    t.mock.method(globalThis,'fetch',async ()=>{requests++;return table(day);});
    await run(16);
    assert.equal(requests,0);
    await schedule(true);
    await run(14);
    assert.equal(requests,0);
    await Promise.all([run(15),run(15)]);
    await run(16);
    assert.equal(requests,1);
    const result = await state();
    assert.equal(result.fx.rates.length,1);
    assert.equal(result.fx.rates[0].date,day);
    assert.equal(result.exchangeRates.scheduledDay,day);
    assert.equal(result.exchangeRates.failed,false);
    assert.equal((await api(owner,'state')).exchangeRates.enabled,false);
    assert.equal(result.events.find(e=>e.type==='fx_rate').author,'@exchange-rates');
    await schedule(false);
    assert.equal((await state()).exchangeRates.enabled,false);
  });

  await suite.test('A disabled schedule cannot commit in-flight prices, and an unavailable provider leaves the ledger intact',async t=>{
    const {day,state,wallet,schedule,run} = await fixture('rate-disable');
    await wallet('USD');
    await schedule(true);
    const mock = t.mock.method(globalThis,'fetch',async ()=>{await schedule(false);return table(day);});
    await run(15);
    assert.equal((await state()).fx.rates.length,0);
    mock.mock.restore();
    await schedule(true);
    t.mock.method(globalThis,'fetch',async ()=>new Response('Unavailable',{status:503}));
    await run(15);
    const status = await state();
    assert.equal(status.exchangeRates.failed,true);
    assert.ok(status.exchangeRates.lastAttempt);
    assert.equal(status.fx.rates.length,0);
    assert.equal(status.journal.length,0);
  });
});
