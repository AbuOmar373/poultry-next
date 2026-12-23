import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('Direct bank sync is permissioned, tenant-scoped, idempotent and matched only to an exact signed cash leg', async t => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const tenant = 'bank-test';
  const config = { tenant, mode:'demo', provider:'lean', clientId:'test-application', clientSecret:'test-secret',
    entityId:'a2345678-1234-1234-1234-123456789012', accountId:'b2345678-1234-1234-1234-123456789012', cashAccount:'111' };
  const previous = process.env.FARM_BANK_CONNECTIONS;
  process.env.FARM_BANK_CONNECTIONS = JSON.stringify([config]);
  t.after(() => {
    if (previous === undefined) delete process.env.FARM_BANK_CONNECTIONS;
    else process.env.FARM_BANK_CONNECTIONS = previous;
  });
  const day = '2024-03-05', api = async (cookie, path, body, code = 200) => {
    const result = await handle(new Request(origin + '/api/' + path, {
      method:body ? 'POST' : 'GET', body:JSON.stringify(body),
      headers:{ Cookie:cookie, Origin:origin, 'Content-Type':'application/json' },
    }));
    const obj = await result.json();
    assert.equal(result.status,code,path + ' ' + (obj.error ?? ''));
    return result.headers.get('set-cookie')?.split(';')[0] ?? obj;
  };
  let requests = 0;
  const transaction = {account_id:config.accountId, entity_id:config.entityId, transaction_id:'private-bank-record',
    amount:{currency:'SAR',amount:17.60}, credit_debit_indicator:'CREDIT', status:'BOOKED', transaction_mutability:'IMMUTABLE',
    booking_date_time:day + 'T02:30:00Z', transaction_information:'Deposit', sensitive:'PRIVATE PROVIDER DATA'};
  let entries = [transaction];
  let onRead;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests++;
    if (url === 'https://auth.sandbox.sa.leantech.me/oauth2/token')
      return Response.json({access_token:'test-bank-bearer',token_type:'Bearer',expires_in:3600});
    const endpoint = new URL(url);
    assert.equal(endpoint.origin,'https://sandbox.sa.leantech.me');
    assert.equal(endpoint.pathname,'/data/v2/accounts/' + config.accountId + '/transactions');
    assert.equal(endpoint.searchParams.get('entity_id'),config.entityId);
    assert.equal(init.headers.Authorization,'Bearer test-bank-bearer');
    await onRead?.();
    return Response.json({ status:'OK', data:{ transactions:entries,
      page:{ size:100,number:0,total_elements:entries.length,total_pages:1 } } });
  });
  const register = tenant => api('', 'register', {tenant,farmName:tenant,username:'owner',name:'مالك',
    email:tenant + '@example.test',password:'Temporary-owner-123'},201);
  const owner = await register(tenant), other = await register('bank-other');
  const credentials = {username:'worker',password:'Temporary-worker-123'};
  await api(owner,'users',{...credentials,role:'worker',name:'عامل'},201);
  const worker = await api('','login',{tenant,...credentials});
  await api(owner,'settings?mode=demo',{start:'2024-03-01',name:'اختبار'});
  const state = () => api(owner,'state?month=2024-03&mode=demo');
  const sync = 'accounting/bank-sync?mode=demo', match = 'accounting/bank-match?mode=demo';
  const query = {cashAccount:'111',from:'2024-03-01',to:'2024-03-31'};
  assert.equal((await api(worker,'state?mode=demo')).bankFeed,undefined);
  assert.deepEqual((await api(other,'state?mode=demo')).bankFeed.connections,[]);
  assert.deepEqual((await api(owner,'state')).bankFeed.connections,[]);
  await api(worker,sync,query,403);
  await api(other,sync,query,400);
  await api(owner,'accounting/bank-sync',query,400);
  await api(owner,sync,{...query,cashAccount:'112'},400);
  await api(owner,sync,{...query,to:'2024-04-01'},400);
  const before = await state();
  assert.equal(requests,0);
  assert.deepEqual(await api(owner,sync,query,201),{count:1});
  assert.deepEqual(await api(owner,sync,query,201),{count:0});
  const imported = await state();
  assert.deepEqual(imported.journal,before.journal);
  assert.equal(imported.bankFeed.rows.length,1);
  const row = imported.bankFeed.rows[0];
  assert.equal(row.amount,1760);
  assert.equal(row.date,day);
  assert.match(row.id,/^[a-f0-9]{64}$/);
  assert.equal((await api(owner,'state?month=2024-04&mode=demo')).bankFeed.rows.length,0);
  for (const item of [imported,await api(owner,'backup?mode=demo'),await api(owner,'audit?mode=demo')]) {
    const text = JSON.stringify(item);
    for (const secret of ['PRIVATE PROVIDER DATA','private-bank-record','test-bank-bearer',
       config.accountId,config.entityId,config.clientSecret,config.clientId]) assert(!text.includes(secret), secret);
  }

  entries = [{...transaction, transaction_id:'additional'}, {...transaction,amount:{currency:'SAR',amount:18}}];
  await api(owner,sync,query,400);
  assert.deepEqual((await state()).bankFeed.rows,[row]);
  entries = [transaction];
  const event = (type, ref, amount, date = day) => api(owner,'event?mode=demo',{event:{type,ref,amount,date}},201);
  await event('capital','FUNDS','100');
  await event('capital','SAME','17.60');
  await event('draw','OPPOSITE','17.60');
  await event('capital','FUTURE','17.60','2024-03-06');
  const request = {cashAccount:'111',id:row.id,ref:'MATCH',transactionRef:'SAME'};
  await api(worker,match,request,403);
  await api(other,match,request,400);
  for (const transactionRef of ['FUNDS','OPPOSITE','FUTURE','MISSING'])
    await api(owner,match,{...request,transactionRef,date:'2024-03-07',amount:10000},400);
  assert.deepEqual((await state()).clearances,[]);
  const original = (await state()).journal;
  assert.deepEqual(await api(owner,match,request,201),{ref:'MATCH'});
  await api(owner,match,{...request,ref:'DUP'},400);
  assert.deepEqual(await api(owner,sync,query,201),{count:0});
  const matched = await state();
  assert.deepEqual(matched.journal,original);
  assert.equal(matched.clearances[0].date,day);
  assert.equal(matched.bankFeed.rows[0].clearanceRef,'MATCH');
  await api(owner,'void?mode=demo',{ref:'MATCH',reason:'تصحيح'});
  assert.deepEqual((await state()).bankFeed.rows,[row]);
  assert.deepEqual(await api(owner,match,{...request,ref:'RETRY'},201),{ref:'RETRY'});

  // A bank request may outlive its session. A second authenticated transaction
  // must refuse to commit, even if the external response itself is valid.
  entries = [{...transaction, transaction_id:'after-logout'}];
  onRead = () => api(owner,'logout',{});
  await api(owner,sync,query,403);
  const fresh = await api('','login',{tenant,username:'owner',password:'Temporary-owner-123'});
  assert.equal((await api(fresh,'state?month=2024-03&mode=demo')).bankFeed.rows.length,1);
});
