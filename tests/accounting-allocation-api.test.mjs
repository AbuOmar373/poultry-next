import assert from 'node:assert/strict';
import test from 'node:test';
import { bankMovements } from '../public/bank-fx.js';
import { isolate } from './fixtures/isolate.mjs';

const date = '2025-04-03', due = '2025-04-04', later = '2025-04-05';
const fxAccount = 'W', cashAccount = '111';
const cash = {cashAccount}, wallet = {fxAccount,currency:'KWD',precision:3};
const seed = [
  {type:'capital',ref:'CAP',amount:'1000'},
  {type:'journal',ref:'JV',note:'إيداع وسحب',lines:[
    {account:cashAccount,debit:'10.01'},{account:'213',credit:'3.01'},{account:cashAccount,credit:'7'},
  ]},
  {type:'fx_account',ref:fxAccount,fxName:'دينار',currency:'KWD',precision:3},
  {type:'fx_rate',ref:'KD',currency:'KWD',fxRate:'10',purpose:'market'},
  {type:'fx_buy',ref:'BUY',fxAccount,cashAccount,units:'10.001',rateRef:'KD'},
  {type:'fx_sell',ref:'SELL',fxAccount,cashAccount,units:'1.001',rateRef:'KD'},
  {type:'open_due',ref:'INV',direction:'ap',amount:'100',party:'المورد'},
  {type:'pay',ref:'PAY',fxAccount,paymentRateRef:'KD',amount:'10',withholdingRate:'7.5',invoice:'INV'},
  {type:'bank_profile',ref:'BANK',name:'البنك',fxAccount,accountTail:'0017',accountType:'جاري'},
  {type:'cheque_template',ref:'PRINT',name:'شيك',width:175,height:80,dateLeft:10,dateTop:10,
    payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27},
  {type:'cheque_issue',ref:'CH',paymentRef:'PAY',templateRef:'PRINT',payee:'المورد',chequeNo:'001',chequeDate:due},
  {type:'bank_profile',ref:'CASH-BANK',name:'حساب محلي',cashAccount,accountTail:'0018',accountType:'جاري'},
  {type:'pay',ref:'CASH-PAY',cashAccount,invoice:'INV',amount:'5'},
  {type:'cheque_issue',ref:'CASH-CH',paymentRef:'CASH-PAY',templateRef:'PRINT',payee:'المورد',chequeNo:'002',chequeDate:due},
];

test('Manual and offline bank allocations use the posted amount and preserve journal balances', async t=>{
  await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie, path, body, status=200) {
    const response = await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},
    }));
    const value = await response.json();
    assert.equal(response.status,status,path+' '+(body?.event?.ref ?? body?.ref ?? '')+' '+(value.error ?? ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? value;
  }
  const tenant = 'bank-partials',password = 'Temporary-owner-123';
  const owner = await api('','register',{tenant,password,username:'owner',name:'مالك',farmName:'بياض',
    email:'partials@example.test'},201);
  await api(owner,'users',{username:'worker',role:'worker',name:'عامل',password},201);
  const worker = await api('','login',{tenant,password,username:'worker'});
  const post = (path, body, status=201, cookie=owner) => api(cookie,path+'?mode=demo',body,status);
  const state = () => api(owner,'state?mode=demo&month=2025-04');
  const backup = () => api(owner,'backup?mode=demo');
  const event = (entry,status) => post('event',{event:{date,...entry}},status);
  const voidRef = (ref,status=200) => post('void',{ref,reason:'تصحيح'},status);
  const csv = (source,entries,status=201,cookie) => post('accounting/clearances',{...source,entries},status,cookie);
  const movement = (s, ref) => s.fx.movements.find(m=>m.ref===ref);
  const cashLeg = (s,n) => bankMovements(s).find(m=>m.ref==='JV' && m.lineNo===n);
  await post('settings',{name:'بياض',start:date},200);
  for (const entry of seed) await event(entry);
  for (const allocatedAmount of [undefined,100]) {
    const line = {date,ref:'EARLY',transactionRef:'CASH-PAY',allocatedAmount};
    await event({...line,cashAccount,type:'clearance'},400);
    await csv(cash,[{...line,amount:allocatedAmount ? -100 : -500}],400);
  }
  const before = await state();

  await t.test('Direct and generic routes share validation, retry and cancellation checks', async()=>{
    for (const [path,type,request,actual] of [
      ['ledger/clearance','clearance',{...cash,transactionRef:'JV',lineNo:3},-700],
      ['foreign-currency/fx-clearance','fx_clearance',{fxAccount,transactionRef:'BUY'},10001],
      ['bank-instruments/cheque-clearance','cheque_clearance',{transactionRef:'CH'},-925],
    ]) {
      const row = {...request,date:due,ref:'MANUAL-'+type,allocatedAmount:200,
        postedBankAmount:200,postedBankRow:{id:'fake'}};
      await post(path,row,403,worker);
      await post(path,{...row,allocatedAmount:0},400);
      await post(path,row);
      assert((await event({type,...row})).alreadySaved);
      await event({type,...row,allocatedAmount:201},400);
      const saved = (await backup()).dataset.events.find(e=>e.ref===row.ref);
      assert.equal(saved.postedBankAmount,actual);
      assert.equal(saved.allocatedAmount,200);
      assert.equal(saved.postedBankRow,undefined);
      const last = {...row,type,ref:'REST-'+type,date:later};
      await event({...last,allocatedAmount:undefined},400);
      await event({...last,allocatedAmount:Math.abs(actual)-199},400);
      await event({...last,allocatedAmount:Math.abs(actual)-200});
      await voidRef(request.transactionRef,400);
      await voidRef(row.ref);
      const reopened = await state();
      const leg = type==='clearance' ? cashLeg(reopened,3) : movement(reopened,type==='fx_clearance'?'BUY':'PAY');
      assert.deepEqual([leg.remainingAmount,leg.clearance],[200,undefined]);
      await voidRef(last.ref);
    }
  });

  await t.test('Cash CSV distributes one voucher line over two rows and accepts an unrelated exact row', async()=>{
    const first = {date,ref:'C1',transactionRef:'JV',lineNo:3,amount:-300,allocatedAmount:300};
    const next = {...first,ref:'C2',date:due,amount:-250,allocatedAmount:250};
    const exact = {date,ref:'C3',transactionRef:'JV',lineNo:1,amount:1001};
    const initial = await backup();
    await csv(cash,[first],403,worker);
    await csv({...cash,currency:'USD'},[exact],400);
    await csv({...cash,precision:3},[exact],400);
    for (const patch of [{amount:250},{allocatedAmount:251},{allocatedAmount:undefined},{lineNo:1},
      {lineNo:undefined},{id:'fake'},{ref:first.ref},{amount:-401,allocatedAmount:401}])
      await csv(cash,[first,exact,{...next,...patch}],400);
    const rejected = await backup();
    assert.deepEqual(rejected.dataset.events,initial.dataset.events);
    assert.deepEqual(rejected.audit,initial.audit);
    assert.deepEqual(await csv(cash,[first,exact,next]),{count:3});
    const saved = await state();
    assert.equal(cashLeg(saved,1).clearance.ref,exact.ref);
    assert.equal(cashLeg(saved,3).remainingAmount,150);
    const rest = {...first,ref:'C4',date:later,amount:-150,allocatedAmount:150};
    await csv(cash,[{...rest,allocatedAmount:undefined}],400);
    await csv(cash,[rest]);
    assert.equal(cashLeg(await state(),3).clearance.ref,rest.ref);
    await voidRef(first.ref);
    assert.equal(cashLeg(await state(),3).remainingAmount,300);
  });

  await t.test('Foreign CSV allocates the net cheque amount once and can mix it with an exact sale', async()=>{
    const first = {date:due,ref:'W1',transactionRef:'PAY',amount:-400,allocatedAmount:400};
    const next = {...first,date:later,ref:'W2',amount:-525,allocatedAmount:525};
    const exact = {date,ref:'W3',transactionRef:'SELL',amount:-1001};
    for (const source of [{...wallet,currency:'USD'},{...wallet,precision:2},{...wallet,...cash}])
      await csv(source,[first],400);
    for (const patch of [{date},{lineNo:1},{amount:525},{allocatedAmount:0},{allocatedAmount:'525'},
      {amount:-526,allocatedAmount:526},{transactionRef:'CH'},{ref:exact.ref}])
      await csv(wallet,[first,exact,{...next,...patch}],400);
    assert.deepEqual((await state()).fx,before.fx);
    assert.deepEqual(await csv(wallet,[first,exact,next]),{count:3});
    const saved = await state();
    assert.equal(movement(saved,'SELL').clearance.ref,'W3');
    assert.equal(movement(saved,'PAY').clearance.ref,'W2');
    assert.equal(saved.banking.cheques[0].remainingAmount,0);
    const entry = saved.events.find(e=>e.ref==='W1');
    assert.deepEqual([entry.type,entry.transactionRef,entry.postedBankAmount],['cheque_clearance','CH',-925]);
    await voidRef(first.ref);
    const reopened = await state();
    assert.equal(movement(reopened,'PAY').remainingAmount,400);
    assert.equal(reopened.banking.cheques[0].clearance,undefined);
    assert.equal(reopened.banking.cheques[0].remainingAmount,400);
  });

  const after = await state();
  assert.deepEqual(after.balances,before.balances);
  assert.deepEqual(after.journal,before.journal);
  assert.deepEqual(after.fx.accounts,before.fx.accounts);
  assert.deepEqual(after.invoices,before.invoices);
  assert.deepEqual(after.bankFeed.rows,[]);
});
