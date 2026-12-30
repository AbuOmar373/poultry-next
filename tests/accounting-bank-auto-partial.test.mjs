import assert from 'node:assert/strict';
import test from 'node:test';
import { account, auto, bankRow, cash, day, due, entry, later, leg, match, period, setup, sync } from './fixtures/bank-wallet.mjs';

const statement = 'accounting/bank-statement?mode=live';
const schedule = 'accounting/bank-schedule?mode=live';
const local = {cashAccount:'111',currency:'SAR',precision:2};
const localPeriod = {cashAccount:'111',from:period.from,to:period.to,manual:true};
const partial = {...localPeriod,autoPartial:true};

test('المطابقة الجزئية التلقائية', async t => {
  const at = date => new Date(date+'T06:15:00+03:00');
  // All March statements, including the final batch, must be historical.
  t.mock.timers.enable({apis:['Date'],now:at(period.to)});
  const {add,api,post,bank,configure,login,other,owner,state,undo,worker} = await setup(t);
  const {runBankSchedules} = await import('../lib/store.mjs');
  const {getDataSource} = await import('../lib/database.mjs');
  const run = async () => runBankSchedules(await getDataSource(),at(period.to));
  await add('fx_account','111',{currency:'USD',precision:2,fxName:'USD'});
  await add('fx_rate','RATE',{currency:'USD',fxRate:'3.75',purpose:'market'});

  await t.test('المطابقة التلقائية للكشف المحلي تجمع الحركات وتوزّعها وتستعيد الجزء الملغى فقط', async () => {
    configure();
    for (const [ref,amount] of [['RECEIPT-1','10'],['RECEIPT-2','8'],['RECEIPT-3','1.25'],
      ['RECEIPT-4','13'],['RECEIPT-5','6'],['RECEIPT-6','0.50']]) await add('capital',ref,{amount});
    await add('fx_buy','BUY-USD',{fxAccount:'111',units:'7',cashAccount:'111',rateRef:'RATE'});
    await post(statement,{fxAccount:'111',currency:'USD',precision:2,rows:[
      {reference:'BUY-USD',date:day,amount:300},
    ]});
    const group = 'RECEIPT-1 / RECEIPT-2';
    const rows = [[group,1800],['RECEIPT-3',201],['RECEIPT-4 part 1',500],['RECEIPT-4 part 2',800],
      ['RECEIPT-5',600],['RECEIPT-6 part 1',40],['RECEIPT-6 part 2',40]];
    await post(statement,{...local,rows:rows.map(([reference,amount])=>({reference,date:due,amount}))});
    const before = await state();
    await api(worker,auto,partial,403);
    assert.deepEqual(await api(other,auto,partial,201),{matched:0,partial:0,remaining:0});
    for (const invalid of [{manual:false},{manual:'true'},{autoPartial:'true'},{autoPartial:null},
      {lineNo:1},{id:bankRow(before,group).id},{allocatedAmount:1},{transactionRef:'RECEIPT-5'},
      {allocations:[]},{fxAccount:'111'},{cashAccount:'999'},{to:'2024-04-01'}])
      await post(auto,{...partial,...invalid},400);
    await post(auto,{...partial,manual:undefined},400);
    assert.deepEqual(await post(auto,localPeriod),{matched:1,remaining:6});
    const exact = bankRow(await state(),'RECEIPT-5');
    assert.ok(exact.clearanceRef);
    assert.equal(exact.allocations[0].allocatedAmount,600);
    await post(match,{cashAccount:'111',manual:true,allocations:[{id:bankRow(before,'RECEIPT-3').id,
      ref:'MANUAL',transactionRef:'RECEIPT-3',allocatedAmount:100}]});
    const rerun = {matched:0,partial:0,remaining:3};
    const results = await Promise.all([post(auto,partial),post(auto,partial)]);
    assert.deepEqual(results.sort((a,b)=>b.matched-a.matched),[{matched:3,partial:1,remaining:3},rerun]);
    const after = await state();
    assert.deepEqual(after.journal,before.journal);
    assert.deepEqual(after.balances,before.balances);
    const combined = bankRow(after,group);
    assert.deepEqual(combined.allocations.map(a=>[a.transactionRef,a.allocatedAmount]).sort(),
      [['RECEIPT-1',1000],['RECEIPT-2',800]]);
    assert.equal(combined.remainingAmount,0);
    const smaller = bankRow(after,'RECEIPT-3');
    assert.equal(smaller.remainingAmount,76);
    assert.deepEqual(smaller.allocations.map(a=>a.allocatedAmount),[100,25]);
    for (const i of [1,2]) {
      assert.ok(bankRow(after,'RECEIPT-4 part '+i).clearanceRef);
      assert.equal(bankRow(after,'RECEIPT-6 part '+i).allocations,undefined);
    }
    assert.equal(bankRow(after,'BUY-USD').allocations,undefined);
    assert.deepEqual(await post(auto,{...period,manual:true,autoPartial:true}),{matched:1,partial:0,remaining:0});
    assert.equal(leg(await state(),'BUY-USD').remainingAmount,400);
    await undo(smaller.allocations[1].ref);
    assert.equal(bankRow(await state(),'RECEIPT-3').remainingAmount,101);
    assert.deepEqual(await post(auto,partial),{matched:0,partial:1,remaining:3});
    assert.deepEqual(await post(auto,partial),rerun);
    assert.equal(bank.requests,0);
  });

  await t.test('تراعي المطابقة الأرصدة عبر أكثر من مئة حركة ولا تُرحّل أي جزء من مطالبات متنافسة', async () => {
    const bulk = {...partial,from:'2024-03-20',to:'2024-03-21'};
    await add('capital','BULK-VOUCHER',{amount:'51.51'});
    const rows = Array.from({length:101},(_,i)=>({reference:'BULK-VOUCHER part '+i,amount:i+1,date:bulk.from}));
    await post(statement,{...local,rows:rows.slice(0,100)});
    await post(statement,{...local,rows:[rows[100],{reference:'BULK-VOUCHER extra',amount:1,date:bulk.to}]});
    // The conflicting row sorts after all the valid ones, beyond the first batch.
    assert.deepEqual(await post(auto,bulk),{matched:0,partial:0,remaining:102});
    assert.deepEqual(await post(auto,{...bulk,to:bulk.from}),{matched:101,partial:0,remaining:0});
    const parts = (await state()).clearances.filter(c=>c.transactionRef==='BULK-VOUCHER');
    assert.equal(parts.length,101);
    assert.equal(parts.reduce((sum,c)=>sum+c.allocatedAmount,0),5151);
    assert.deepEqual(await post(auto,bulk),{matched:0,partial:0,remaining:1});
  });

  await t.test('المزامنة الفورية والمجدولة تحفظ خيار المطابقة الجزئية لكل حساب بانفراده', async () => {
    configure(account,cash);
    await add('capital','CAPITAL-1',{amount:'1000'});
    await add('capital','CAPITAL-2',{amount:'4.50'});
    for (const [ref,units] of [['BUY-1','10'],['BUY-2','20']])
      await add('fx_buy',ref,{fxAccount:'111',cashAccount:'111',units,rateRef:'RATE'});
    const initial = await state();
    const settings = {connectionId:initial.bankFeed.connections.find(c=>c.fxAccount==='111').id,
      fxAccount:'111',enabled:true,time:'06:15',lookback:31,autoPartial:true};
    const query = {...period,autoPartial:true};
    await api(worker,sync,query,403);
    await api(worker,schedule,settings,403);
    for (const bad of [{autoPartial:'false'},{autoPartial:null},{autoMatch:false},{manual:true}]) {
      await post(sync,{...query,...bad},400);
      await post(schedule,{...settings,...bad},400);
    }
    await post(sync,{...query,transactionRef:'BUY-1'},400);
    assert.equal(bank.requests,0);
    bank.rows = [entry('Payment BUY-1',6.25)];
    assert.deepEqual(await post(sync,period),{count:1,matched:0,remaining:1});
    assert.deepEqual(await post(sync,query),{count:0,matched:1,partial:0,remaining:0});
    assert.equal(leg(await state(),'BUY-1').remainingAmount,375);
    bank.rows.push(entry('Final BUY-1',3.75,due),entry('Payment BUY-2',22.50,due));
    const saved = await post(schedule,settings);
    assert.ok(saved.autoPartial && saved.autoMatch);
    await run();
    const scheduled = await state();
    const [s] = scheduled.bankFeed.schedules;
    assert.deepEqual([s.lastCount,s.lastMatched,s.lastPartial,s.lastRemaining],[2,1,1,1]);
    assert.equal(leg(scheduled,'BUY-1').clearance.date,due);
    assert.equal(bankRow(scheduled,'Payment BUY-2').remainingAmount,250);
    assert.deepEqual(scheduled.journal,initial.journal);
    assert.deepEqual((await api(owner,'backup?mode=live')).bankSchedules,[s]);
    await post(schedule,{connectionId:settings.connectionId,enabled:false});

    const deposit = (ref,amount,date) => ({...entry(ref,amount,date),account_id:cash.accountId,iso_currency_code:'SAR'});
    t.mock.method(globalThis,'fetch',async (url,init)=>{
      assert.equal(url,'https://production.plaid.com/transactions/get');
      assert.deepEqual(JSON.parse(init.body).options.account_ids,[cash.accountId]);
      return Response.json({transactions:bank.rows,total_transactions:bank.rows.length});
    });
    const cashQuery = {...localPeriod,manual:undefined};
    bank.rows = [deposit('Deposit CAPITAL-1',8,due)];
    assert.deepEqual(await post(sync,cashQuery),{count:1});
    assert.deepEqual(await post(sync,{...cashQuery,autoPartial:true}),{count:0,matched:1,partial:0,remaining:0});
    bank.rows.push(deposit('Deposit CAPITAL-2',5,later));
    const cashSettings = {...settings,connectionId:initial.bankFeed.connections.find(c=>c.cashAccount).id,
      cashAccount:'111',fxAccount:undefined};
    await post(schedule,cashSettings);
    await run();
    const result = await state();
    const job = result.bankFeed.schedules.find(row=>row.cashAccount==='111');
    assert.deepEqual([job.lastCount,job.lastMatched,job.lastPartial,job.lastRemaining],[1,0,1,1]);
    assert.equal(bankRow(result,'Deposit CAPITAL-2').remainingAmount,50);
    assert.deepEqual(result.journal,initial.journal);
    const updated = await post(schedule,{...cashSettings,autoPartial:false});
    assert.equal(updated.autoPartial,false);
  });

  await t.test('تلتزم المطابقة باتجاه بند القيد وتستثني كشف الشهر المقفل', async () => {
    const from = '2024-03-28', to = '2024-03-29';
    await add('journal','JV-CASH',{note:'حركة نقدية',lines:[
      {account:'111',debit:'1.25'},{account:'213',credit:'1.00'},{account:'111',credit:'0.25'},
    ]});
    await post(statement,{...local,rows:[
      {reference:'JV-CASH payment',amount:-19,date:from},
      {reference:'JV-CASH deposit',amount:24,date:to},
    ]});
    assert.deepEqual(await post(auto,{...partial,from,to:from}),{matched:1,partial:0,remaining:0});
    const paid = bankRow(await state(),'JV-CASH payment');
    assert.equal(paid.allocations[0].lineNo,3);
    t.mock.timers.setTime(+at('2024-04-01'));
    const renewed = await login();
    await api(renewed,'close?mode=live',{month:'2024-03',confirmed:true});
    assert.deepEqual(await api(renewed,auto,{...partial,from,to},201),{matched:0,partial:0,remaining:1});
    await api(renewed,'void?mode=live',{ref:paid.clearanceRef,reason:'تصحيح'},403);
    assert.equal(bankRow(await api(renewed,'state?month=2024-03&mode=live'),'JV-CASH deposit').allocations,undefined);
  });
});
