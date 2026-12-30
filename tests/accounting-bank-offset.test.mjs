import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';

const start='2025-01-01',day='2025-01-03',later='2025-01-05';
test('المقاصة العكسية عبر الكشف المحلي والمزوّد والسداد الجزئي وفك الربط دون إنشاء قيود',async t=>{
  await isolate(t);
  const origin='http://localhost:3000',tenant='bank-offset',password='Temporary-owner-123';
  const previous=process.env.FARM_BANK_CONNECTIONS;
  t.after(()=>{
    if (previous===undefined) delete process.env.FARM_BANK_CONNECTIONS;
    else process.env.FARM_BANK_CONNECTIONS=previous;
  });
  const connection={tenant,mode:'live',provider:'plaid',cashAccount:'111',clientId:'private-client',
    clientSecret:'private-secret',accountId:'private-bank-id',accessToken:'private-access'};
  process.env.FARM_BANK_CONNECTIONS=JSON.stringify([connection]);
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,'https://production.plaid.com/transactions/get');
    return Response.json({total_transactions:1,transactions:[{account_id:connection.accountId,
      transaction_id:'abc',date:later,pending:false,iso_currency_code:'SAR',amount:-7.5,name:'External'}]});
  });
  const {handle}=await import('../lib/server.mjs');
  async function api(cookie,path,body,status=body?201:200) {
    const response=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}));
    const value=await response.json();
    assert.equal(response.status,status,path+' '+(value.error || ''));
    return response.headers.get('set-cookie')?.split(';')[0] || value;
  }
  const create=name=>api('','register',{tenant:name,username:'owner',name:'Owner',farmName:'Farm',
    email:name+'@example.test',password});
  const owner=await create(tenant),other=await create(tenant+'-other');
  for (const cookie of [owner,other]) await api(cookie,'settings?mode=live',{name:'Farm',start},200);
  await api(owner,'users',{username:'worker',name:'Worker',role:'worker',password});
  const worker=await api('','login',{tenant,username:'worker',password},200);
  const post=(path,body,status)=>api(owner,'accounting/'+path+'?mode=live',body,status);
  const state=()=>api(owner,'state?mode=live&month=2025-01');
  const cash={cashAccount:'111',currency:'SAR',precision:2};
  const window={cashAccount:'111',from:start,to:later};
  await api(owner,'event?mode=live',{event:{type:'capital',date:later,ref:'CAP',amount:'7.5',cashAccount:'111'}});
  await api(owner,'master?mode=live',{kind:'account',value:{code:'119',group:'asset',cash:true,name:'Other'}});
  await post('bank-statement',{...cash,rows:[{date:day,amount:-400,reference:'REV-1'},
    {date:later,amount:-500,reference:'REV-2'},{date:day,amount:150,reference:'CREDIT'}]});
  await post('bank-statement',{...cash,cashAccount:'119',rows:[{date:day,amount:-750,reference:'OTHER'}]});
  await post('bank-sync',window);
  const initial=await state(),rows=initial.bankFeed.rows;
  const pick=r=>({date:r.date,id:r.id,amount:r.amount,manual:r.manual,remainingAmount:r.remainingAmount ?? Math.abs(r.amount)});
  const row=name=>pick(rows.find(r=>r.description===name));
  const credit=pick(rows.find(r=>!r.manual)),a=row('REV-1'),b=row('REV-2');
  const offset=(data,status=201)=>post('bank-offset',{...cash,...data},status);
  const undo=(ref,status)=>offset({ref,reason:'Reversal'},status);
  const link={rows:[credit,a],allocatedAmount:400};
  await api(worker,'accounting/bank-offset?mode=live',{...cash,...link},403);
  await api(other,'accounting/bank-offset?mode=live',{...cash,...link},400);
  await api(owner,'accounting/bank-offset?mode=demo',{...cash,...link},400);
  for (const patch of [{allocatedAmount:401},{allocatedAmount:0},{allocatedAmount:0.5},{precision:3},{currency:'USD'},
    {rows:[credit,row('OTHER')]},{rows:[credit,credit]},{rows:[a,b]},{rows:[credit,{...a,manual:undefined}]},
    {rows:[{...credit,manual:true},a]},{rows:[credit,{...a,date:later}]},{rows:[credit,{...a,remainingAmount:300}]}])
    await offset({...link,...patch},400);
  const first=await offset(link);
  await offset(link,400);
  const find=async item=>(await state()).bankFeed.rows.find(r=>r.id===item.id);
  const partial=await find(credit);
  assert.equal(partial.remainingAmount,350);
  assert.deepEqual(partial.allocations[0],{...first,date:later,allocatedAmount:400,offset:true,
    peerId:a.id,peerDate:day,transactionRef:'REV-1'});
  await post('bank-statement',{...cash,removeId:a.id,reason:'linked'},400);
  await offset({rows:[credit,b],allocatedAmount:350},400);
  const second=await offset({rows:[pick(partial),b],allocatedAmount:350});
  assert.equal((await find(credit)).remainingAmount,0);
  assert.equal((await find(b)).remainingAmount,150);
  assert.deepEqual(await post('bank-auto',window),{matched:0,remaining:0});
  await post('bank-match',{cashAccount:'111',id:credit.id,transactionRef:'CAP',ref:'NO'},400);
  await post('bank-match',{cashAccount:'111',allocations:[{id:credit.id,transactionRef:'CAP',ref:'NO',allocatedAmount:1}]},400);
  await offset({...first,reason:'bad',cashAccount:'119'},400);
  await undo(first.ref);
  await undo(first.ref,400);
  assert.equal((await find(credit)).remainingAmount,400);
  assert.equal((await find(a)).allocations,undefined);
  assert.equal((await find(credit)).allocations[0].ref,second.ref);
  await post('bank-match',{cashAccount:'111',allocations:[{id:credit.id,transactionRef:'CAP',ref:'KEPT',allocatedAmount:200}]});
  await undo(second.ref);
  const restored=await state();
  assert.equal(restored.bankFeed.rows.find(r=>r.id===credit.id).remainingAmount,550);
  assert.equal(restored.clearances[0].ref,'KEPT');
  assert.deepEqual(restored.journal,initial.journal);
  // The wallet reference intentionally equals the cash code. All amounts
  // stay in the wallet's own three-decimal precision throughout the undo.
  await api(owner,'event?mode=live',{event:{type:'fx_account',ref:'111',currency:'KWD',precision:3,
    date:start,fxName:'Kuwait'}});
  const wallet={fxAccount:'111',currency:'KWD',precision:3};
  await post('bank-statement',{...wallet,rows:[{date:day,amount:750,reference:'FX-IN'},
    {date:later,amount:-400,reference:'FX-OUT'}]});
  const fx=(await state()).bankFeed.rows.filter(r=>r.fxAccount).map(pick);
  const fxPair={...wallet,rows:fx,allocatedAmount:400};
  await post('bank-offset',{...fxPair,rows:[a,fx.find(r=>r.amount>0)]},400);
  const fxResult=await post('bank-offset',fxPair);
  assert.equal((await find(fx.find(r=>r.amount>0))).remainingAmount,350);
  await offset({...fxResult,reason:'wrong account'},400);
  await post('bank-offset',{...fxResult,...wallet,reason:'checked'});
  assert.equal((await find(fx[0])).allocations,undefined);
  const pair={rows:[a,row('CREDIT')],allocatedAmount:150};
  const local=await offset(pair);
  const account={ref:'BANK',date:start,isCompanyAccount:true,cashAccount:'111',bank:'Test',accountName:'Test'};
  await post('bank-account',{action:'save',account});
  await post('bank-account',{action:'disable',ref:'BANK',version:1});
  await undo(local.ref,400);
  await post('bank-account',{action:'enable',ref:'BANK',version:2});
  await api(owner,'close?mode=live',{month:'2025-01',confirmed:true},200);
  await undo(local.ref,400);
});
