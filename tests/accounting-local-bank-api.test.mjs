import test from 'node:test';
import assert from 'node:assert/strict';
import { bankMovements } from '../public/bank-fx.js';
import { isolate } from './fixtures/isolate.mjs';

const start = '2025-06-01', date = '2025-06-03', later = '2025-06-04';
const local = 'accounting/bank-statement', match = 'accounting/bank-match';
const cash = {cashAccount:'111',currency:'KWD',precision:3};
// A wallet and a cash account may have the same reference and statement IDs.
const wallet = {fxAccount:'111',currency:'USD',precision:2};
const deposit = {reference:'BANK-A',date,amount:1001};
const remainder = {reference:'BANK-B',date:later,amount:700};
const outgoing = {reference:'BANK-A',date,amount:-200};
const balance = {reference:'BANK-B',date:later,amount:-13};
const rowById = (state,id) => state.bankFeed.rows.find(r=>r.id===id);

test('Local bank statements support split and combined reconciliations without a provider', async t => {
  await isolate(t);
  const previous = process.env.FARM_BANK_CONNECTIONS;
  delete process.env.FARM_BANK_CONNECTIONS;
  t.after(()=>{
    if (previous !== undefined) process.env.FARM_BANK_CONNECTIONS = previous;
  });
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie, path, data, status=200) {
    const response = await handle(new Request(origin+'/api/'+path,{
      method:data?'POST':'GET', headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify(data),
    }));
    const result = await response.json();
    assert.equal(response.status,status,path+' '+(result.error ?? ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  const password = 'Temporary-owner-123', tenant = 'local-statements';
  const register = key => api('','register',{tenant:key,username:'owner',password,
    name:'مالك',farmName:'بيّاض',email:key+'@example.test'},201);
  const owner = await register(tenant), other = await register('other-statement-farm');
  await api(owner,'users',{username:'worker',role:'worker',name:'عامل',password},201);
  const worker = await api('','login',{tenant,username:'worker',password});
  const post = (path,body,status=201,cookie=owner) => api(cookie,path+'?mode=demo',body,status);
  const state = (cookie=owner,mode='demo') => api(cookie,'state?mode='+mode+'&month=2025-06');
  const add = (account,rows,status,cookie) => post(local,{...account,rows},status,cookie);
  const remove = (account,removeId,status,cookie) => post(local,{...account,removeId,reason:'تصحيح'},status,cookie);
  const batch = (account,allocations,status) => post(match,{...account,manual:true,allocations},status);
  const undo = ref => post('void',{ref,reason:'تصحيح'},200);
  // Give the other farm and the live dataset the same currency and voucher
  // so an attempted cross-scope match cannot fail only on missing ledger data.
  const capital = {type:'capital',date:start,ref:'CAP',amount:'0.200'};
  for (const [cookie,mode] of [[owner,'demo'],[owner,'live'],[other,'demo']]) {
    await api(cookie,'settings?mode='+mode,{start,name:'بيّاض'});
    await api(cookie,'accounting/professional?mode='+mode,{kind:'company',code:'company',version:0,
      values:{name:'بيّاض',abbr:'HQ',currency:'KWD'}});
    if (cookie===owner && mode==='demo') {
      await add(cash,[{...deposit,reference:'UNMATCHED'}]);
      await post('settings',{name:'بيّاض',start:later},400);
      const [unmatched] = (await state()).bankFeed.rows;
      await remove(cash,unmatched.id);
    }
    await api(cookie,'event?mode='+mode,{event:capital},201);
  }
  await post('master',{kind:'account',value:{code:'119',group:'asset',cash:true,name:'بنك آخر'}});
  for (const event of [
    {type:'open_cash',ref:'OPEN',amount:100},
    {type:'journal',ref:'JV',note:'إيداعان',lines:[
      {account:'111',debit:'1.001'},{account:'213',credit:'1.501'},{account:'111',debit:'0.500'},
    ]},
    {type:'fx_account',ref:'111',currency:'USD',precision:2,fxName:'دولار'},
    {type:'fx_rate',ref:'USD',currency:'USD',purpose:'market',fxRate:'0.307'},
    {type:'fx_buy',ref:'BUY',fxAccount:'111',cashAccount:'111',rateRef:'USD',units:'10'},
    {type:'fx_sell',ref:'SELL',fxAccount:'111',cashAccount:'111',rateRef:'USD',units:'2.13'},
  ]) await post('event',{event:{date:start,...event}});
  const before = await state();
  assert.deepEqual(before.bankFeed.rows,[]);
  assert.equal((await state(worker)).bankFeed,undefined);

  await add(cash,[deposit],403,worker);
  await api(owner,local+'?mode=live',{...cash,rows:[{...deposit,date:'2099-01-01'}]},400);
  for (const wrong of [{currency:'SAR'},{precision:2},{cashAccount:'213'},{cashAccount:'9999'},{fxAccount:'111'}])
    await add({...cash,...wrong},[deposit],400);
  for (const wrong of [{currency:'KWD'},{precision:3},{fxAccount:'missing'}])
    await add({...wallet,...wrong},[outgoing],400);
  const hundred = Array.from({length:100},(_,i)=>({...deposit,reference:'ROW-'+i}));
  for (const rows of [[],[null],[...hundred,deposit],[...hundred.slice(0,-1),hundred[0]],
    [deposit,{...deposit,amount:900}],...[{reference:''},{reference:'x'.repeat(81)},{reference:'=1+1'},{date:'2025-05-31'},
      {amount:0},{amount:0.1},{amount:'1001'},{amount:Number.MAX_SAFE_INTEGER+1}].map(patch=>[{...deposit,...patch}])])
    await add(cash,rows,400);
  assert.deepEqual((await state()).bankFeed.rows,[]);

  const sample = {...deposit,reference:'x'.repeat(80)};
  assert.deepEqual(await add(cash,[deposit,remainder,sample]),{count:3});
  assert.deepEqual(await add(cash,[deposit,remainder]),{count:0});
  assert.deepEqual(await add(wallet,[outgoing,balance]),{count:2});
  assert.deepEqual(await add(wallet,[balance]),{count:0});
  for (const patch of [{amount:1000},{date:later}])
    await add(cash,[{...deposit,reference:'NEW'},{...deposit,...patch}],400);
  const imported = await state();
  assert.equal(imported.bankFeed.rows.length,5);
  assert.deepEqual((await state(other)).bankFeed.rows,[]);
  assert.deepEqual((await state(owner,'live')).bankFeed.rows,[]);
  assert.equal(new Set(imported.bankFeed.rows.map(r=>r.id)).size,5);
  const idOf = (account,entry) => {
    const row = imported.bankFeed.rows.find(r=>r.description===entry.reference &&
      r.cashAccount===account.cashAccount && r.fxAccount===account.fxAccount);
    assert.equal(row.manual,true);
    assert.match(row.id,/^[0-9a-f]{64}$/);
    assert.deepEqual([row.date,row.amount],[entry.date,entry.amount]);
    return row.id;
  };
  const first = idOf(cash,deposit), second = idOf(cash,remainder), spare = idOf(cash,sample);
  const debit = idOf(wallet,outgoing), rest = idOf(wallet,balance);
  await remove(cash,spare,403,worker);
  await remove(cash,spare,400,other);
  await remove({...cash,cashAccount:'119'},spare,400);
  await post(local,{...cash,removeId:spare,reason:''},400);
  await post(local,{...cash,removeId:spare,reason:'تصحيح',rows:[deposit]},400);
  assert.deepEqual(await remove(cash,spare),{count:1});
  assert(!rowById(await state(),spare));

  const a = {ref:'A',id:first,transactionRef:'CAP',allocatedAmount:200};
  const b = {ref:'B',id:first,transactionRef:'JV',lineNo:1,allocatedAmount:801};
  const c = {...b,ref:'C',id:second,allocatedAmount:200};
  const d = {...c,ref:'D',lineNo:3,allocatedAmount:500};
  const allocate = allocations => ({cashAccount:'111',manual:true,allocations});
  await post(match,allocate([a]),403,worker);
  await post(match,allocate([a]),400,other);
  await api(owner,match+'?mode=live',allocate([a]),400);
  await post(match,{...allocate([a]),manual:false},400);
  await post(match,{cashAccount:'111',manual:true,id:first,transactionRef:'JV',lineNo:1,ref:'UNSPLIT'},400);
  await batch({cashAccount:'119'},[a],400);
  await batch({fxAccount:'111'},[a],400);
  await batch({cashAccount:'111'},[{...a,id:debit}],400);
  for (const entries of [[a,{...b,allocatedAmount:802}],[b,{...c,allocatedAmount:201}],
    [a,{...b,lineNo:2}],[a,{...b,ref:'A'}],[a,{...b,id:spare}]])
    await post(match,allocate(entries),400);
  assert.deepEqual((await state()).clearances,[]);
  assert.deepEqual(await post(match,allocate([a])),{count:1});
  const partial = rowById(await state(),first);
  assert.deepEqual([partial.allocatedAmount,partial.remainingAmount,partial.clearanceRef],[200,801,undefined]);
  await remove(cash,first,400);
  assert.deepEqual(await post(match,allocate([b,c,d])),{count:3});
  const posted = await state();
  for (const id of [first,second]) {
    const row = rowById(posted,id);
    assert.equal(row.remainingAmount,0);
    assert.equal(row.allocations.length,2);
    await remove(cash,id,400);
  }
  const legs = s => bankMovements(s).filter(m=>m.ref==='JV').map(m=>[m.lineNo,m.remainingAmount]);
  assert.deepEqual(legs(posted),[[1,0],[3,0]]);
  assert.deepEqual(await add(cash,[deposit]),{count:0});
  await undo('B');
  const reopened = await state();
  assert.deepEqual(legs(reopened),[[1,801],[3,0]]);
  assert.equal(rowById(reopened,second).remainingAmount,0);
  assert.equal(rowById(reopened,first).remainingAmount,801);
  await remove(cash,first,400);
  await undo('A');
  assert.deepEqual(await remove(cash,first),{count:1});
  assert(!rowById(await state(),first));
  // Correcting an imported row must not let a stale allocation dialog
  // attach to the replacement, even when its bank reference is reused.
  assert.deepEqual(await add(cash,[{...deposit,amount:1002}]),{count:1});
  const corrected = (await state()).bankFeed.rows.find(r=>r.cashAccount==='111' && r.description===deposit.reference);
  assert.notEqual(corrected.id,first);
  await post(match,allocate([{...a,ref:'STALE'}]),400);
  await remove(cash,corrected.id);

  const fx = {fxAccount:'111'};
  const payment = {ref:'OUT',id:debit,transactionRef:'SELL',allocatedAmount:200};
  const final = {...payment,ref:'REST',id:rest,allocatedAmount:13};
  await batch(fx,[{...payment,transactionRef:'BUY'}],400);
  await batch(fx,[payment,{...final,allocatedAmount:14}],400);
  assert.deepEqual(await batch(fx,[payment]),{count:1});
  const sold = s => s.fx.movements.find(m=>m.ref==='SELL');
  assert.equal(sold(await state()).remainingAmount,13);
  await remove(wallet,debit,400);
  assert.deepEqual(await batch(fx,[final]),{count:1});
  assert.equal(sold(await state()).clearance.ref,'REST');
  await undo('OUT');
  const unlinked = await state();
  assert.equal(sold(unlinked).remainingAmount,200);
  assert.equal(rowById(unlinked,rest).remainingAmount,0);
  assert.deepEqual(await remove(wallet,debit),{count:1});
  const after = await state();
  assert.deepEqual(after.balances,before.balances);
  assert.deepEqual(after.journal,before.journal);
  assert.deepEqual(after.fx.accounts,before.fx.accounts);
  const {audit} = await api(owner,'audit?mode=demo');
  for (const amount of ['1.001 KWD','1.002 KWD','-2.00 USD'])
    assert(audit.some(r=>r.action==='void' && r.actor==='owner' && r.detail.includes('BANK-A') &&
      r.detail.includes(amount) && r.detail.includes('تصحيح')),amount);
  assert.deepEqual(await add(cash,hundred),{count:100});
  assert.deepEqual(await add(cash,hundred),{count:0});
  assert.equal((await state()).bankFeed.rows.length,after.bankFeed.rows.length+100);

  // A closed month freezes its share, while the rest of the same voucher
  // may still be matched and independently reopened in the next month.
  await post('event',{event:{...capital,ref:'CARRY',amount:'2.000'}});
  const rows = (await state()).bankFeed.rows;
  const share = {id:rows.find(r=>r.description==='ROW-0').id,transactionRef:'CARRY',allocatedAmount:1001,ref:'JUNE'};
  await batch(cash,[share]);
  await post('close',{month:'2025-06',confirmed:true},200);
  await post('void',{ref:'JUNE',reason:'تصحيح'},403);
  const locked = rows.find(r=>r.description==='ROW-1').id;
  await remove(cash,locked,400);
  await add(cash,[{...deposit,reference:'LATE'}],400);
  await batch(cash,[{...share,id:locked,allocatedAmount:999,ref:'LOCKED'}],400);
  const july = () => api(owner,'state?mode=demo&month=2025-07');
  const carry = s => bankMovements(s).find(m=>m.ref==='CARRY');
  assert.equal(carry(await july()).remainingAmount,999);
  const postedDate = '2025-07-02';
  await add(cash,[{reference:'JUL',date:postedDate,amount:999}]);
  const julyId = (await july()).bankFeed.rows.find(r=>r.description==='JUL').id;
  await batch(cash,[{...share,id:julyId,allocatedAmount:999,ref:'JULY'}]);
  assert.equal(carry(await july()).clearance.date,postedDate);
  await undo('JULY');
  assert.equal(carry(await july()).remainingAmount,999);
  assert.equal(rowById(await state(),share.id).remainingAmount,0);
});
