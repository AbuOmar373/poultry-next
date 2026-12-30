import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { open, payload, render } from '../public/accounting-feed.js';

const day = '2026-06-08', tomorrow = '2026-06-09';
const instant = (time,date=day) => new Date(date+'T'+time+':00+03:00');
const config = {mode:'live',provider:'plaid',clientId:'private-client',clientSecret:'private-secret',
  accessToken:'private-access'};
const cash = {...config,cashAccount:'111',accountId:'private-riyals'};
const fx = {...config,fxAccount:'111',currency:'USD',precision:2,accountId:'private-usd'};
const schedulePath = 'accounting/bank-schedule?mode=live';

test('Schedule form makes matching optional and keeps the stop action available after disconnection',()=>{
  const id = 'a'.repeat(64);
  const connection = {id,provider:'plaid',sandbox:false,fxAccount:'111',currency:'USD',precision:2};
  const bankFeed = {connections:[connection],rows:[],schedules:[]};
  const state = {bankFeed,mode:'live',chartOfAccounts:[],fx:{accounts:[
    {ref:'111',currency:'USD',precision:2,date:day,fxName:'Dollar'},
  ]}};
  const field = (name,label,value)=>({name,label,value});
  let form;
  const ctx = {state,tr:String,E:String,tf:field,nf:field,params:new URLSearchParams(),pill:String,link:()=>'',btn:(_,a,v)=>a+' '+v,
    panel:(_title,_hint,body)=>body,table:(_labels,rows)=>JSON.stringify(rows),
    formHTML:(id,fields,extra,attrs)=>({id,fields,extra,attrs}),dialog:(_title,_subtitle,result)=>{form=result;}};
  open(ctx,'acc-feed-schedule',id);
  assert.equal(form.attrs,'data-bank-connection="'+id+'"');
  assert.deepEqual(form.fields.map(f=>f.value),['111','06:00',7]);
  assert.doesNotMatch(form.extra,/ checked/);
  const dataset = {bankConnection:id};
  const [path,settings] = payload({...form,dataset},{fxAccount:'111',time:'19:30',lookback:'3',autoMatch:'on'});
  assert.equal(path,'accounting/bank-schedule');
  assert.deepEqual(settings,{connectionId:id,enabled:true,fxAccount:'111',time:'19:30',lookback:3,autoMatch:true});
  bankFeed.schedules.push({...connection,...settings});
  open(ctx,'acc-feed-schedule',id);
  assert.match(form.extra,/ checked/);
  bankFeed.connections = [];
  assert.match(render(ctx),new RegExp('acc-feed-disable '+id));
  open(ctx,'acc-feed-disable',id);
  assert.deepEqual(payload({...form,dataset},{}),[path,{connectionId:id,enabled:false}]);
});

async function setup(t,tenant) {
  t.mock.timers.enable({apis:['Date'],now:instant('01:00')});
  const previous = process.env.FARM_BANK_CONNECTIONS;
  t.after(()=>{
    if (previous === undefined) delete process.env.FARM_BANK_CONNECTIONS;
    else process.env.FARM_BANK_CONNECTIONS = previous;
  });
  const configure = (...connections) => {process.env.FARM_BANK_CONNECTIONS = JSON.stringify(connections.map(c=>({...c,tenant})));};
  configure(cash,fx);
  const {handle} = await import('../lib/server.mjs');
  const {runBankSchedules} = await import('../lib/store.mjs');
  const {getDataSource} = await import('../lib/database.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie,path,body,status=200) {
    const response = await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify(body),
    }));
    const json = await response.json();
    assert.equal(response.status,status,path+' '+(json.error ?? ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? json;
  }
  const register = tenant=>api('','register',{tenant,username:'owner',name:'مالك',farmName:tenant,
    email:tenant+'@example.test',password:'Temporary-owner-123'},201);
  let owner = await register(tenant);
  await api(owner,'settings?mode=live',{start:'2026-05-01',name:'تجربة'});
  const state = () => api(owner,'state?mode=live&month=2026-06');
  const add = (type,ref,data)=>api(owner,'event?mode=live',{event:{type,ref,date:day,...data}},201);
  const run = async (time='06:15',date=day) => {
    const now = instant(time,date);
    if (date > day) {
      // The provider validates its date window against the same clock as
      // the scheduled job. Renew the session after advancing a full day.
      t.mock.timers.setTime(+now);
      owner = await api('','login',{tenant,username:'owner',password:'Temporary-owner-123'});
    }
    return runBankSchedules(await getDataSource(),now);
  };
  const schedule = (body,status=201) => api(owner,schedulePath,body,status);
  const disable = ({connectionId}) => schedule({connectionId,enabled:false});
  const cashSchedule = {connectionId:(await state()).bankFeed.connections[0].id,enabled:true,
    cashAccount:'111',lookback:31,time:'06:15'};
  const bank = {requests:[]};
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    const body = JSON.parse(init.body);
    const [id] = body.options.account_ids;
    bank.requests.push({url,id,from:body.start_date,to:body.end_date});
    await bank.onRead?.();
    if (bank.fail) return new Response('private-error',{status:503});
    const transactions = body.start_date <= day && day <= body.end_date ? [{account_id:id,
      date:day,amount:-8,pending:false,iso_currency_code:id===fx.accountId?'USD':'SAR',
      transaction_id:'private-id-'+id,name:'Deposit'}] : [];
    return Response.json({transactions,total_transactions:transactions.length});
  });
  return {tenant,api,state,add,register,owner,run,schedule,disable,cashSchedule,bank,configure};
}

test('Daily bank synchronization',async suite=>{
  const transact = await isolate(suite);
  await suite.test('Bank schedules require an explicit, authorized, tenant-bound target and run once per Riyadh day',async t=>{
    const {tenant,api,state,add,register,owner,run,schedule,disable,cashSchedule,bank} = await setup(t,'schedule-bank');
    await run();
    assert.deepEqual((await state()).bankFeed.schedules,[]);
    const worker = {username:'worker',password:'Temporary-worker-123'};
    await api(owner,'users',{...worker,role:'worker',name:'عامل'},201);
    const user = await api('','login',{tenant,...worker});
    await api(user,schedulePath,cashSchedule,403);
    const other = await register('other-schedules');
    await api(other,schedulePath,cashSchedule,400);
    await api(owner,'accounting/bank-schedule?mode=demo',cashSchedule,400);
    for (const bad of [{enabled:'yes'},{time:'24:01'},{time:'6:15'},{time:'00:60'},
      {lookback:0},{lookback:32},{lookback:'3'},{lookback:1.5},{autoMatch:true},{fxAccount:'111'},
      {connectionId:'a'.repeat(64)},{cashAccount:'999'}]) await schedule({...cashSchedule,...bad},400);

    await add('capital','CAP',{amount:'1000',date:'2026-05-01'});
    await api(owner,'close?mode=live',{month:'2026-05',confirmed:true});
    await schedule(cashSchedule);
    await run('06:14');
    assert.equal(bank.requests.length,0);
    await Promise.all([run(),run(),run()]);
    await run('19:00');
    assert.deepEqual(bank.requests,[{url:'https://production.plaid.com/transactions/get',id:cash.accountId,
      from:'2026-06-01',to:day}]);
    const imported = await state();
    const [s] = imported.bankFeed.schedules;
    assert.equal(s.lastCount,1);
    assert.equal(s.lastMatched,0);
    assert.equal(s.scheduledDay,day);
    assert.equal(s.lastSuccess,instant('06:15').toISOString());
    assert.equal(imported.bankFeed.rows[0].amount,800);
    assert.equal(imported.bankFeed.rows[0].clearanceRef,undefined);
    assert.deepEqual((await api(other,'state?mode=live')).bankFeed.schedules,[]);
    assert.deepEqual((await api(owner,'state')).bankFeed.schedules,[s]);
    const backup = await api(owner,'backup?mode=live');
    assert.deepEqual(backup.bankSchedules,[s]);
    assert.ok(backup.audit.some(a=>a.action==='bankSync' && a.actor==='@bank-feed'));
    assert.ok(backup.audit.some(a=>a.action==='bankSchedule' && a.actor==='owner'));
    assert.doesNotMatch(JSON.stringify([backup,imported]),/private-|leaseUntil/);
    // Recover the previous day's missed slot before today's scheduled time.
    await run('00:30','2026-06-10');
    assert.equal(bank.requests.at(-1).to,tomorrow);
    assert.equal((await state()).bankFeed.schedules[0].lastCount,0);
    await disable(cashSchedule);
    await run('06:15','2026-06-10');
    assert.equal(bank.requests.length,2);
  });

  await suite.test('FX auto-match is opt-in and a failed bank job retries after an hour without stopping another account',async t=>{
    const {state,add,run,schedule,bank,cashSchedule} = await setup(t,'schedule-wallet');
    await add('capital','CAP',{amount:'1000'});
    await add('fx_account','111',{currency:'USD',precision:2,fxName:'USD'});
    await add('fx_rate','USD-R',{currency:'USD',fxRate:'3.75',purpose:'market'});
    await add('fx_buy','BUY',{fxAccount:'111',units:'8',cashAccount:'111',rateRef:'USD-R'});
    const connectionId = (await state()).bankFeed.connections.find(c=>c.fxAccount).id;
    const settings = {connectionId,enabled:true,time:'06:15',lookback:7,fxAccount:'111'};
    await schedule(settings);
    await schedule(cashSchedule);
    bank.onRead = ()=>{bank.fail = bank.requests.at(-1).id===fx.accountId;};
    await run();
    const fxStatus = async ()=>(await state()).bankFeed.schedules.find(s=>s.fxAccount);
    assert.equal((await fxStatus()).failed,true);
    assert.equal((await fxStatus()).retryAt,instant('07:15').toISOString());
    assert.equal((await state()).bankFeed.rows.length,1);
    assert.equal(bank.requests.find(r=>r.id===fx.accountId).from,day);
    await run('07:14');
    assert.equal(bank.requests.length,2);
    bank.onRead = null;
    bank.fail = false;
    await run('07:15');
    assert.equal(bank.requests.length,3);
    assert.equal((await fxStatus()).failed,false);
    const pending = await state();
    assert.equal(pending.bankFeed.rows.find(r=>r.fxAccount).clearanceRef,undefined);
    await schedule({...settings,autoMatch:true});
    await run('08:00');
    assert.equal(bank.requests.length,3);
    await run('06:15',tomorrow);
    const matched = await state();
    assert.equal((await fxStatus()).lastMatched,1);
    assert.equal((await fxStatus()).lastCount,0);
    assert.equal((await fxStatus()).lastRemaining,0);
    assert.ok(matched.bankFeed.rows.find(r=>r.fxAccount).clearanceRef);
    assert.equal(matched.bankFeed.rows.find(r=>r.cashAccount).clearanceRef,undefined);
    assert.deepEqual(matched.journal,pending.journal);
  });

  await suite.test('Scheduled clearance belongs to the actual FX deposit through allocation and reversal',async t=>{
    const {state,add,run,schedule} = await setup(t,'schedule-advances');
    await add('fx_account','111',{currency:'USD',precision:2,fxName:'USD'});
    await add('fx_rate','USD-R',{currency:'USD',fxRate:'3.75',purpose:'market'});
    await add('advance','DEPOSIT',{direction:'ar',party:'Client',fxAccount:'111',paymentRateRef:'USD-R',amount:'8'});
    const item = {qty:'1',item:'F01',location:'MAIN',invoiceRateRef:'USD-R',party:'Client',price:'8'};
    await add('purchase','P',item);
    await add('sale','S',{...item,product:'item'});
    await add('allocate_advance','MATCH',{transactionRef:'DEPOSIT',invoice:'S',amount:'8'});
    const before = await state();
    const connectionId = before.bankFeed.connections.find(c=>c.fxAccount).id;
    await schedule({connectionId,enabled:true,time:'06:15',lookback:7,fxAccount:'111',autoMatch:true});
    await run();
    const cleared = await state();
    assert.equal(cleared.bankFeed.schedules[0].lastMatched,1);
    assert.deepEqual(cleared.balances,before.balances);
    assert.equal(cleared.fx.movements.length,1);
    assert.equal(cleared.fx.movements[0].ref,'DEPOSIT');
    assert.equal(cleared.fx.movements[0].clearance.ref,cleared.bankFeed.rows[0].clearanceRef);
    await add('unlink_payment','UNDO',{transactionRef:'MATCH',invoice:'S',note:'Reassign'});
    await run('06:15',tomorrow);
    const after = await state();
    assert.equal(after.bankFeed.schedules[0].lastMatched,0);
    assert.deepEqual(after.fx.movements,cleared.fx.movements);
    assert.equal(after.collections.advances[0].foreign.balance,800);
  });

  await suite.test('A disabled, disconnected, re-bound or suspended schedule cannot commit an in-flight response',async t=>{
    const {state,run,schedule,disable,bank,cashSchedule,configure,tenant} = await setup(t,'schedule-offline');
    await schedule(cashSchedule);
    configure();
    await run();
    configure(fx);
    await run();
    configure({...cash,accountId:'private-replacement'});
    await run();
    assert.equal(bank.requests.length,0);
    configure(cash);
    const active = enabled => transact(db=>db.manager.getRepository('tenant_subscriptions')
      .update({tenant_id:tenant},{active:enabled ? 1 : 0}),true,tenant);
    await active(false);
    await run();
    assert.equal(bank.requests.length,0);
    await active(true);
    bank.onRead = ()=>disable(cashSchedule);
    await run();
    assert.equal((await state()).bankFeed.schedules[0].enabled,false);
    assert.equal((await state()).bankFeed.rows.length,0);
    await schedule(cashSchedule);
    bank.onRead = ()=>configure();
    await run();
    const disconnected = (await state()).bankFeed;
    assert.equal(disconnected.connections.length,0);
    assert.equal(disconnected.schedules[0].failed,true);
    await disable(cashSchedule);
    configure(cash);
    assert.equal((await state()).bankFeed.rows.length,0);
    await schedule(cashSchedule);
    bank.onRead = ()=>active(false);
    await run();
    await active(true);
    assert.equal((await state()).bankFeed.rows.length,0);
    assert.doesNotMatch(JSON.stringify(await state()),/leaseUntil|private-/);
    bank.onRead = null;
    await run('06:19');
    assert.equal(bank.requests.length,3);
    await run('06:20');
    assert.equal((await state()).bankFeed.rows.length,1);
  });

  await suite.test('Closing a period while waiting for the bank forces a retry with the new cutoff',async t=>{
    const {api,owner,state,add,run,schedule,bank,cashSchedule} = await setup(t,'schedule-close');
    await add('capital','CAP',{amount:'1000',date:'2026-05-01'});
    await schedule({...cashSchedule,time:'00:00'});
    bank.onRead = () => api(owner,'close?mode=live',{month:'2026-05',confirmed:true});
    await run('00:00');
    assert.equal(bank.requests[0].from,'2026-05-09');
    const rejected = (await state()).bankFeed;
    assert.equal(rejected.rows.length,0);
    assert.equal(rejected.schedules[0].failed,true);
    bank.onRead = null;
    await run('01:00');
    assert.equal(bank.requests[1].from,'2026-06-01');
    assert.equal((await state()).bankFeed.rows.length,1);
  });
});
