import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';

test('إنشاء حساب شركة مربوط وفصله وإعادة ربطه عبر واجهة الحسابات يضبط تاريخ المزامنة ويوقف الجدولة',async t=>{
  await isolate(t);
  const day='2025-01-16',start='2025-01-01',depositDay='2025-01-13';
  const now=new Date(day+'T07:00:00+03:00');
  t.mock.timers.enable({apis:['Date'],now:+now});
  const previous=process.env.FARM_BANK_CONNECTIONS;
  t.after(()=>{
    if (previous===undefined) delete process.env.FARM_BANK_CONNECTIONS;
    else process.env.FARM_BANK_CONNECTIONS=previous;
  });
  const tenant='bank-account-link',cashAccount='111',ref='BA';
  const connection={tenant,mode:'live',provider:'plaid',cashAccount,clientId:'private-client',
    clientSecret:'private-secret',accountId:'private-bank-id',accessToken:'private-access'};
  process.env.FARM_BANK_CONNECTIONS=JSON.stringify([connection]);
  const {handle}=await import('../lib/server.mjs');
  const {runBankSchedules}=await import('../lib/store.mjs');
  const {getDataSource}=await import('../lib/database.mjs');
  let cookie='';
  const origin='http://localhost:3000';
  async function api(path,body,status=body?201:200) {
    const response=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}));
    const value=await response.json();
    assert.equal(response.status,status,path+' '+(value.error ?? ''));
    if (response.headers.has('set-cookie')) cookie=response.headers.get('set-cookie').split(';')[0];
    return value;
  }
  const calls=[],transactions=[];
  let beforeReply;
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    assert.equal(url,'https://production.plaid.com/transactions/get');
    const request=JSON.parse(init.body);
    assert.deepEqual(request.options.account_ids,[connection.accountId]);
    calls.push([request.start_date,request.end_date]);
    await beforeReply?.();
    const rows=transactions.filter(r=>r.date>=request.start_date && r.date<=request.end_date);
    return Response.json({transactions:rows,total_transactions:rows.length});
  });
  const deposit=(date,id)=>({date,transaction_id:id,account_id:connection.accountId,
    pending:false,amount:-12.5,iso_currency_code:'SAR',name:'Deposit'});
  await api('register',{tenant,username:'owner',name:'Owner',farmName:'Farm',
    email:'account-link@example.test',password:'Temporary-owner-123'});
  await api('settings?mode=live',{name:'Farm',start},200);
  const state=()=>api('state?mode=live&month=2025-01');
  const profile=async()=>(await state()).bankDirectory.accounts.find(a=>a.ref===ref);
  const path='accounting/bank-account?mode=live';
  const update=(action,version,status=201)=>api(path,{action,ref,version,confirm:true},status);
  const account={ref,accountName:'One',bank:'Bank',isCompanyAccount:true,cashAccount,date:start,version:0};
  assert.deepEqual(await api(path,{action:'save',account}),{ref,version:1});
  assert.equal((await profile()).configured,true);
  assert.equal((await profile()).linked,true);
  await api(path,{action:'unlink',ref,version:1},400);
  const sync=(status=201)=>api('accounting/bank-sync?mode=live',{cashAccount,from:start,to:day},status);
  const connectionId=(await state()).bankFeed.connections[0].id;
  const schedule=(status=201)=>api('accounting/bank-schedule?mode=live',
    {connectionId,cashAccount,enabled:true,time:'06:00',lookback:7},status);
  await schedule();
  transactions.push(deposit(depositDay,'first'));
  assert.equal((await sync()).count,1);
  assert.equal((await profile()).lastIntegrationDate,depositDay);
  assert.equal((await profile()).version,2);
  await api(path,{action:'save',account:{...account,version:1,lastIntegrationDate:start}},400);
  await update('unlink',1,400);
  assert.equal((await profile()).lastIntegrationDate,depositDay);
  assert.equal((await state()).bankFeed.schedules[0].enabled,true);
  await update('unlink',2);
  assert.equal((await profile()).linked,false);
  assert.equal((await profile()).configured,true);
  assert.equal((await state()).bankFeed.schedules[0].enabled,false);
  await sync(400);
  await schedule(400);
  await runBankSchedules(await getDataSource(),now);
  assert.equal(calls.length,1);
  await update('link',3);
  assert.equal((await profile()).linked,true);
  assert.equal((await state()).bankFeed.schedules[0].enabled,false);
  await schedule();
  transactions.push(deposit(day,'second'));
  // The provider response arrives after disabling the account. Neither
  // the new row nor the new date may enter the directory in this case.
  beforeReply=()=>update('disable',4);
  await runBankSchedules(await getDataSource(),now);
  beforeReply=undefined;
  assert.deepEqual(calls,[[start,day],[depositDay,day]]);
  assert.equal((await profile()).disabled,true);
  assert.equal((await profile()).linked,false);
  assert.equal((await profile()).lastIntegrationDate,depositDay);
  assert.equal((await state()).bankFeed.schedules[0].enabled,false);
  assert.equal((await state()).bankFeed.rows.length,1);
  await sync(400);
  await schedule(400);
  await update('link',5,400);
  assert.equal(calls.length,2);
  await update('enable',5);
  assert.equal((await profile()).linked,true);
  assert.equal((await state()).bankFeed.schedules[0].enabled,false);
  assert.equal((await sync()).count,1);
  assert.equal((await profile()).lastIntegrationDate,day);
  assert.equal((await profile()).version,7);
  assert.equal((await sync()).count,0);
  assert.equal((await profile()).version,7);
  assert.equal((await state()).bankFeed.rows.length,2);
  assert.doesNotMatch(JSON.stringify(await state()),/private-(client|secret|bank-id|access)/);
});
