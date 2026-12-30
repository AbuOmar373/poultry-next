import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('Direct bank sync is permissioned, tenant-scoped, idempotent and matched only to an exact signed cash leg', async t => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const tenant = 'bank-test';
  const config = { tenant, mode:'live', provider:'lean', clientId:'test-application', clientSecret:'test-secret',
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
    if (url === 'https://auth.sa.leantech.me/oauth2/token')
      return Response.json({access_token:'test-bank-bearer',token_type:'Bearer',expires_in:3600});
    const endpoint = new URL(url);
    assert.equal(endpoint.origin,'https://api2.sa.leantech.me');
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
  await api(owner,'settings?mode=live',{start:'2024-03-01',name:'اختبار'});
  const state = () => api(owner,'state?month=2024-03&mode=live');
  const sync = 'accounting/bank-sync?mode=live', match = 'accounting/bank-match?mode=live';
  const query = {cashAccount:'111',from:'2024-03-01',to:'2024-03-31'};
  assert.equal((await api(worker,'state?mode=live')).bankFeed,undefined);
  assert.deepEqual((await api(other,'state?mode=live')).bankFeed.connections,[]);
  assert.equal((await api(owner,'state')).bankFeed.connections[0].sandbox,false);
  await api(worker,sync,query,403);
  await api(other,sync,query,400);
  await api(owner,'accounting/bank-sync?mode=demo',query,400);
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
  assert.equal((await api(owner,'state?month=2024-04&mode=live')).bankFeed.rows.length,0);
  for (const item of [imported,await api(owner,'backup?mode=live'),await api(owner,'audit?mode=live')]) {
    const text = JSON.stringify(item);
    for (const secret of ['PRIVATE PROVIDER DATA','private-bank-record','test-bank-bearer',
       config.accountId,config.entityId,config.clientSecret,config.clientId]) assert(!text.includes(secret), secret);
  }

  entries = [{...transaction, transaction_id:'additional'}, {...transaction,amount:{currency:'SAR',amount:18}}];
  await api(owner,sync,query,400);
  assert.deepEqual((await state()).bankFeed.rows,[row]);
  entries = [transaction];
  const event = (type, ref, amount, date = day) => api(owner,'event?mode=live',{event:{type,ref,amount,date}},201);
  await event('capital','FUNDS','100');
  await event('capital','SAME','17.60');
  await event('draw','OPPOSITE','17.60');
  await event('capital','FUTURE','17.60','2024-03-06');
  const request = {cashAccount:'111',id:row.id,ref:'MATCH',transactionRef:'SAME'};
  await api(worker,match,request,403);
  await api(other,match,request,400);
  await api(owner,match,{...request,lineNo:1},400);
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
  await api(owner,'void?mode=live',{ref:'MATCH',reason:'تصحيح'});
  assert.deepEqual((await state()).bankFeed.rows,[row]);
  assert.deepEqual(await api(owner,match,{...request,ref:'RETRY'},201),{ref:'RETRY'});

  // A bank request may outlive its session. A second authenticated transaction
  // must refuse to commit, even if the external response itself is valid.
  entries = [{...transaction, transaction_id:'after-logout'}];
  onRead = () => api(owner,'logout',{});
  await api(owner,sync,query,403);
  const fresh = await api('','login',{tenant,username:'owner',password:'Temporary-owner-123'});
  assert.equal((await api(fresh,'state?month=2024-03&mode=live')).bankFeed.rows.length,1);

  await t.test('Bank rows target original cash lines independently and leave ambiguous pairs for review',async () => {
    onRead = undefined;
    const current = () => api(fresh,'state?month=2024-03&mode=live');
    const auto = 'accounting/bank-auto?mode=live';
    const post = (path,body,status=201) => api(fresh,path,body,status);
    const debit = amount => ({account:'111',debit:String(amount)});
    await post('event?mode=live',{event:{type:'journal',date:day,ref:'SPLIT',note:'Split deposit',lines:[
      debit(11),{account:'406',credit:'52'},debit(12),debit(13),debit(13),{account:'111',credit:'11'},debit(14),
    ]}});
    entries = [11,12,13,13,-11,14,14].map((value,i)=>({...transaction,transaction_id:'split-'+i,
      credit_debit_indicator:value<0 ? 'DEBIT' : 'CREDIT',amount:{currency:'SAR',amount:Math.abs(value)},
      transaction_information:'SPLIT / '+i}));
    assert.deepEqual(await post(sync,query),{count:7});
    const before = requests;
    assert.deepEqual(await post(auto,query),{matched:3,remaining:4});
    assert.deepEqual(await post(auto,query),{matched:0,remaining:4});
    assert.equal(requests,before);
    const state = await current();
    const lines = state.clearances.filter(c=>c.transactionRef==='SPLIT').map(c=>c.lineNo);
    assert.deepEqual(lines.sort(),[1,3,6]);
    const [first,second] = state.bankFeed.rows.filter(r=>r.amount===1300);
    const manual = {id:first.id,cashAccount:'111',transactionRef:'SPLIT',ref:'MATCH-5'};
    for (const lineNo of [undefined,0,1,2,7,8,4.5]) await post(match,{...manual,lineNo},400);
    await post(match,{...manual,lineNo:5});
    const other = {...manual,id:second.id,ref:'MATCH-4'};
    await post(match,{...other,lineNo:5},400);
    await post(match,{...other,lineNo:4});
    await post('void?mode=live',{ref:manual.ref,reason:'تصحيح'},200);
    const after = await current();
    assert.equal(after.bankFeed.rows.find(r=>r.id===first.id).clearanceRef,undefined);
    assert.equal(after.bankFeed.rows.find(r=>r.id===second.id).clearanceRef,'MATCH-4');
    assert.deepEqual(after.journal,state.journal);
  });

  await t.test('التوزيع بين عدة حركات وسندات يحجز المتبقي على الطرفين ويفك الجزء المختار فقط',async () => {
    onRead = undefined;
    const current = () => api(fresh,'state?month=2024-03&mode=live');
    const post = (path,body,status=201) => api(fresh,path,body,status);
    const date = '2024-03-27', period = {...query,from:date};
    const batch = (allocations,status=201) => post(match,{cashAccount:'111',allocations},status);
    const undo = ref=>post('void?mode=live',{ref,reason:'تصحيح'},200);
    const lookup = (state,id) => state.bankFeed.rows.find(r=>r.id===id);
    const source = (amount,index) => ({...transaction,transaction_id:'portions-'+index,
      booking_date_time:date+'T02:30:00Z',credit_debit_indicator:amount>0?'CREDIT':'DEBIT',
      amount:{currency:'SAR',amount:Math.abs(amount)},transaction_information:'Batch '+index});
    entries = [85,25.01,-20,8].map(source);
    await post('event?mode=live',{event:{type:'journal',date,ref:'JV-PORTIONS',note:'إيداعان',lines:[
      {account:'111',debit:'80.01'},{account:'213',credit:'110.01'},{account:'111',debit:'30'},
    ]}});
    await post('event?mode=live',{event:{type:'draw',date,ref:'D-PORTIONS',amount:'20'}});
    await post('event?mode=live',{event:{type:'capital',date,ref:'C-PORTIONS',amount:'8'}});
    assert.deepEqual(await post(sync,period),{count:4});
    const before = await current();
    const [first,second,negative,twin] = [0,1,2,3].map(n=>before.bankFeed.rows.find(r=>r.description==='Batch '+n).id);
    const a = {id:first,transactionRef:'JV-PORTIONS',lineNo:1,ref:'A-1',allocatedAmount:8001};
    const b = {...a,lineNo:3,ref:'A-2',allocatedAmount:499};
    const c = {...b,id:second,ref:'B-1',allocatedAmount:2501};
    await api(worker,match,{cashAccount:'111',allocations:[a]},403);
    await api(other,match,{cashAccount:'111',allocations:[a]},400);
    for (const invalid of [null,[],[null],Array(101).fill(a),[a,b,{...c,allocatedAmount:2502}],
      [a,{...b,allocatedAmount:500}],[{...a,allocatedAmount:1},{...a,ref:'A-3',allocatedAmount:1}],
      [a,{...b,ref:a.ref}],[a,{...b,ref:'D-PORTIONS'}],[{...a,id:negative}],[{...a,lineNo:2}],
      [{...a,id:'a'.repeat(64)}],[{...a,lineNo:undefined}],...[0,-1,1.5,undefined,'3',null].map(allocatedAmount=>[{...a,allocatedAmount}])])
      await batch(invalid,400);
    const rejected = await current();
    assert.deepEqual(rejected.clearances,before.clearances);
    assert.deepEqual(rejected.bankFeed.rows,before.bankFeed.rows);
    assert.deepEqual(await batch([b]),{count:1});
    const partial = lookup(await current(),first);
    assert.deepEqual([partial.allocatedAmount,partial.remainingAmount,partial.clearanceRef],[499,8001,undefined]);
    await post(match,{cashAccount:'111',id:first,transactionRef:'JV-PORTIONS',lineNo:1,ref:'NO'},400);
    await batch([{...c,allocatedAmount:2501},{...a,allocatedAmount:8002}],400);
    assert.deepEqual(await batch([a,c]),{count:2});
    assert.deepEqual(await post(sync,period),{count:0});
    const complete = await current();
    assert.equal(lookup(complete,first).remainingAmount,0);
    assert.equal(lookup(complete,second).clearanceRef,c.ref);
    assert.deepEqual(lookup(complete,first).allocations.map(p=>[p.ref,p.allocatedAmount]),[[b.ref,499],[a.ref,8001]]);
    assert.deepEqual(complete.balances,before.balances);
    assert.deepEqual(complete.journal,before.journal);
    await undo(b.ref);
    const undone = await current();
    assert.equal(lookup(undone,first).remainingAmount,499);
    assert.equal(lookup(undone,first).clearanceRef,undefined);
    assert.equal(lookup(undone,second).remainingAmount,0);
    await batch([{...b,ref:'A-4'}]);
    const single = {cashAccount:'111',id:negative,transactionRef:'D-PORTIONS',allocatedAmount:1234,ref:'NEGATIVE'};
    assert.deepEqual(await post(match,single),{ref:'NEGATIVE'});
    const untouched = {id:twin,transactionRef:'C-PORTIONS',allocatedAmount:200,ref:'TWIN'};
    await batch([untouched]);
    assert.deepEqual(await post('accounting/bank-auto?mode=live',period),{matched:0,remaining:2});
    await post(match,{cashAccount:'111',id:twin,transactionRef:'C-PORTIONS',ref:'FILL'},400);
    assert.equal(lookup(await current(),negative).remainingAmount,766);
    await undo('TWIN');
    const responses = await Promise.all(['RACE-A','RACE-B'].map(ref=>handle(new Request(origin+'/api/'+match,{
      method:'POST',headers:{Cookie:fresh,Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({cashAccount:'111',allocations:[{...untouched,allocatedAmount:500,ref}]}),
    }))));
    assert.deepEqual(responses.map(r=>r.status).sort(),[201,400]);
    assert.equal(lookup(await current(),twin).remainingAmount,300);
    assert.deepEqual((await current()).balances,before.balances);
  });
});
