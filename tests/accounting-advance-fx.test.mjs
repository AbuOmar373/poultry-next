import assert from 'node:assert/strict';
import test from 'node:test';
import {compute,FarmError,normalizeEvent,settlementAllocation} from '../lib/engine.mjs';
import {advanceAllocation} from '../public/invoice-currency.js';
import {proposedMatches} from '../public/accounting-matching.js';
import {isolate} from './fixtures/isolate.mjs';

const start = '2026-01-01';
const event = (type,ref,fields,month=1) => ({type,ref,date:'2026-0'+month+'-01',...fields});
const run = (events,month='2026-05') => compute({events,start,mode:'demo',barns:[],
  items:[{code:'F',group:'feed'}],locations:[{code:'MAIN'}]},month);
const wallet = (currency,precision=2) => event('fx_account',currency,{fxName:currency,currency,precision});
const rate = (ref,fxRate,currency='USD',purpose='market') => event('fx_rate',ref,{currency,purpose,fxRate});
const stock = {party:'A',item:'F',location:'MAIN',qty:'1',price:'100',invoiceRateRef:'HIST'};
const base = [wallet('USD'),rate('HIST','3.75'),rate('SELL','4','USD','sell'),rate('BUY','3.5','USD','buy'),
  event('purchase','P',stock),event('sale','S',{...stock,product:'item'})];
const customer = event('advance','A',{party:'A',direction:'ar',amount:'100',fxAccount:'USD',paymentRateRef:'SELL'});
const supplier = event('advance','B',{party:'A',direction:'ap',amount:'60',fxAccount:'USD',paymentRateRef:'BUY'});
const allocate = (ref,transactionRef,invoice,amount,month=1) =>
  event('allocate_advance',ref,{transactionRef,invoice,amount},month);
const refund = (ref,transactionRef,amount,paymentRateRef) =>
  event('refund_advance',ref,{transactionRef,amount,fxAccount:'USD',paymentRateRef});
const detach = (ref,transactionRef,invoice,month=2) =>
  event('unlink_payment',ref,{transactionRef,invoice,note:'Wrong invoice'},month);
const positions = s => s.invoices.map(i=>[i.ref,i.balance,i.foreign.balance,i.foreign.paid]);

test('Advance allocation relieves the two carrying amounts, refund moves wallet units once and separates gains',()=>{
  const events = [...base,customer,supplier,allocate('M1','A','S','60'),allocate('M2','B','P','40'),
    refund('F1','A','40','BUY'),refund('F2','B','20','SELL')];
  for (const e of events) assert.deepEqual(normalizeEvent(normalizeEvent(e)),normalizeEvent(e));
  const end = run(events);
  assert.deepEqual(end.collections.allocations.map(a=>[a.value,a.applied,a.realized,a.foreign.amount]),[
    [24000,22500,1500,6000],[14000,15000,1000,4000],[16000,14000,2000,4000],[7000,8000,1000,2000],
  ]);
  assert.deepEqual(end.fx.movements.map(m=>[m.units,m.realized,m.invoiceDifference]),[
    [100000,0,0],[-60000,-3000,0],[-40000,-2000,2000],[20000,0,1000],
  ]);
  assert.deepEqual(positions(end),[['P',22500,6000,4000],['S',15000,4000,6000]]);
  assert.deepEqual(['AD1','AD2','111','FX1','FX2','FX3'].map(a=>end.balances[a]),[0,0,0,8000,-5500,5000]);
  assert.equal(end.history[0].result,500);
  assert.ok(end.collections.advances.every(a=>a.balance===0 && a.foreign.balance===0));
  const undo = run([...events,detach('U1','M1','S'),detach('U2','M2','P')]);
  assert.deepEqual(positions(undo),positions(run(base)));
  assert.deepEqual(undo.fx.movements,end.fx.movements);
  assert.equal(undo.collections.advances.length,2);
  assert.deepEqual(undo.collections.advances.map(a=>[a.balance,a.foreign.balance]),[[24000,6000],[14000,4000]]);
  assert.deepEqual(undo.collections.unlinks.map(a=>[a.advance,a.realized]),[['A',-1500],['B',-1000]]);
  assert.equal(undo.balances.FX2,-3000);
  assert.equal(undo.balances.FX3,5000);
  assert.deepEqual(undo.history[0],run(events,'2026-01').report);
  assert.throws(()=>run([...events,detach('U','F1','S')]),FarmError);
  assert.throws(()=>run([...events,detach('U','M1','S'),detach('UU','M1','S')]),FarmError);
});

test('Cross-currency detachment preserves the cleared EUR payment and its gain, then reapplies in USD',()=>{
  const paid = [...base,wallet('EUR'),rate('EU','5','EUR'),rate('EU2','4','EUR','sell'),
    event('advance','FUND',{party:'Other',direction:'ar',amount:'100',fxAccount:'EUR',paymentRateRef:'EU2'}),
    event('pay','PAID',{invoice:'P',amount:'100',fxAccount:'EUR',settlementRateRef:'HIST',paymentRateRef:'EU'}),
    event('fx_clearance','CLEARED',{fxAccount:'EUR',transactionRef:'PAID'})];
  const original = run(paid);
  const events = [...paid,detach('DETACHED','PAID','P')];
  const opened = run(events);
  assert.deepEqual(opened.fx.movements,original.fx.movements);
  assert.equal(opened.fx.movements.at(-1).clearance.ref,'CLEARED');
  assert.equal(opened.balances.FX2,-7500);
  assert.equal(opened.collections.advances[1].foreign.currency,'USD');
  assert.equal(opened.collections.advances[1].foreign.balance,10000);
  assert.deepEqual(run([...events,allocate('REAPPLY','DETACHED','P','100',2)]).balances,original.balances);
  const loss = [...paid.slice(0,-2),rate('HIGH','4.5','USD','buy')];
  // Use a separate month for a second buy quote for the same currency.
  loss.at(-1).date = '2026-02-01';
  loss.push({...paid.at(-2),date:'2026-02-01',settlementRateRef:'HIGH'});
  const withLoss = run(loss);
  assert.equal(withLoss.balances.FX3,7500);
  const reversed = run([...loss,detach('UNDO','PAID','P',3)]);
  assert.equal(reversed.balances.FX3,0);
  assert.equal(reversed.balances.FX2,-9000);
  assert.equal(reversed.collections.advances[1].balance,45000);
  assert.deepEqual(reversed.fx.accounts,withLoss.fx.accounts);
});

test('Precision, over-allocation, party, date, direction and single account are enforced on both sides',()=>{
  const match = allocate('M','A','S','100');
  const wrong = refund('REF','A','5','BUY');
  const extra = [wallet('EUR'),rate('EUR1','5','EUR')];
  for (const e of [
    {...match,amount:'1.011'}, {...match,amount:'100.01'}, {...match,invoice:'P'}, {...match,cashAccount:'111'},
    {...wrong,fxAccount:'EUR',paymentRateRef:'EUR1'}, {...wrong,fxAccount:'',paymentRateRef:'',cashAccount:'111'},
    {...wrong,paymentRateRef:'SELL'}, {...wrong,amount:'101'}, {...wrong,cashAccount:'111'},
    {...customer,ref:'AA',amount:'1.001'}, {...customer,ref:'AA',paymentRateRef:'BUY'},
  ]) assert.throws(()=>run([...base,...extra,customer,e]),FarmError,JSON.stringify(e));
  assert.throws(()=>run([...base,{...customer,party:'Other'},match]),FarmError);
  assert.throws(()=>run([...base,{...customer,date:'2026-02-01'},match]),FarmError);
  const tiny = {side:'ar',balance:1,foreign:{currency:'KWD',precision:3,balance:2}};
  assert.equal(advanceAllocation(tiny,tiny,1),null);
  assert.deepEqual(advanceAllocation(tiny,tiny,2),{value:1,applied:1,realized:0});
  const list = [...base,customer,match];
  const snapshot = settlementAllocation(run(list).collections.allocations[0]);
  assert.throws(()=>run([...list.slice(0,-1),{...match,postedAllocation:{...snapshot,amount:1}}]),FarmError);
});

test('Batched advances validate the proposed currency and precision under lock, replay the snapshot and reject stale proposals',async t=>{
  await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  let cookie = '';
  async function api(path,body,status=200) {
    const response = await handle(new Request(origin+'/api/'+path,{
      method:body ? 'POST':'GET',body:JSON.stringify(body),headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const data = await response.json();
    assert.equal(response.status,status,path+' '+(data.error ?? ''));
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return data;
  }
  await api('register',{tenant:'advance-fx',farmName:'Demo',username:'owner',name:'Owner',
    email:'advance@example.test',password:'Temporary-owner-123'},201);
  await api('settings?mode=demo',{start,name:'Demo'});
  const state = ()=>api('state?mode=demo&month=2026-01');
  const submit = (event,code=201)=>api('event?mode=demo',{event},code);
  for (const currency of ['KWD','JPY']) {
    const r = currency+'1', price = currency==='KWD' ? '1.234' : '40';
    await submit(wallet(currency,currency==='KWD' ? 3 : 0));
    await submit(rate(r,currency==='KWD' ? '12.5' : '0.03',currency));
    const bill = {...stock,item:'F01',invoiceRateRef:r,price};
    await submit(event('purchase','P'+currency,bill));
    await submit(event('sale','S'+currency,{...bill,product:'item'}));
    await submit({...customer,ref:'A'+currency,partyRef:'S'+currency,party:'wrong',amount:price,fxAccount:currency,paymentRateRef:r});
  }
  const entries = proposedMatches(await state()).map((r,i)=>({...r,ref:'MATCH'+i}));
  assert.deepEqual(entries.map(r=>[r.currency,r.precision,r.amount]),[['JPY',0,40],['KWD',3,1234]]);
  const post = (entries,code)=>api('accounting/reconcile?mode=demo',{date:start,entries},code);
  for (const altered of [{precision:2},{currency:'USD'},{amount:1233}]) {
    await post([entries[0],{...entries[1],...altered}],400);
    assert.equal((await state()).collections.allocations.length,0);
  }
  assert.deepEqual(await post(entries,201),{count:2});
  await post(entries,400);
  const settled = await state();
  assert.deepEqual(settled.events.filter(e=>e.type==='allocate_advance').map(e=>e.amount),['40','1.234']);
  assert.ok(settled.invoices.filter(i=>i.side==='ar').every(i=>i.balance===0 && i.foreign.balance===0));
  const saved = settled.events.find(e=>e.ref==='MATCH1');
  assert.equal(saved.postedAllocation.amount,1234);
  assert.equal((await submit({...saved,postedAllocation:{applied:1}})).alreadySaved,true);
  const unlink = detach('U','MATCH1','SKWD',1);
  await submit(unlink);
  await submit({...unlink,ref:'U2'},400);
  assert.equal((await state()).collections.advances.find(a=>a.ref==='AKWD').foreign.balance,1234);
  // Return the KWD deposit to its bill, then fund a new KWD invoice in JPY.
  await submit(allocate('REUSE','AKWD','SKWD','1.234'));
  const goods = {...stock,item:'F01',invoiceRateRef:'KWD1',price:'1.200'};
  await submit(event('purchase','PK2',goods));
  await submit(event('sale','SK2',{...goods,product:'item'}));
  await submit({...customer,ref:'AY2',amount:'500',fxAccount:'JPY',paymentRateRef:'JPY1'});
  const original = await state();
  const cross = {...proposedMatches(original)[0],ref:'CROSS'};
  assert.deepEqual([cross.currency,cross.amount,cross.invoiceCurrency,cross.invoiceAmount],['JPY',500,'KWD',1200]);
  for (const altered of [{invoiceAmount:1199},{invoicePrecision:2},{paymentRateRef:'KWD1'},
    {settlementRateRef:undefined},{invoiceCurrency:'USD'}]) await post([{...cross,...altered}],400);
  await submit({...allocate('INVALID','AY2','SK2','500'),paymentRateRef:'JPY1',settlementRateRef:'KWD1',
    invoiceAmount:'1.201'},400);
  assert.deepEqual((await state()).balances,original.balances);
  await post([cross],201);
  const result = await state();
  assert.equal(result.invoices.find(i=>i.ref==='SK2').balance,0);
  const posted = result.events.find(e=>e.ref==='CROSS');
  assert.equal(posted.invoiceAmount,'1.200');
  assert.equal(posted.postedAllocation.advanceAmount,500);
  assert.equal(posted.postedAllocation.invoiceAmount,1200);
  await post([cross],400);
  await submit(detach('REVERSE','CROSS','SK2',1));
  const reversed = await state();
  assert.deepEqual(reversed.balances,original.balances);
  assert.deepEqual(reversed.fx.movements,original.fx.movements);
  assert.equal(reversed.collections.advances.find(a=>a.ref==='AY2').foreign.balance,500);
  assert.equal((await api('state?mode=live')).collections.advances.length,0);
});
