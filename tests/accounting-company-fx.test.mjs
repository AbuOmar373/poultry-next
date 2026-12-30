import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, FarmError, settlementAllocation } from '../lib/engine.mjs';
import { fetchExchangeRates } from '../lib/exchange-rates.mjs';
import { isolate } from './fixtures/isolate.mjs';

const date = '2025-03-01';
const rate = (quote, rate, day=date) => ({base:'USD',quote,rate,date:day});
const event = (type,ref,values) => ({type,ref,date,...values});
const ledger = events => compute({
  mode:'live',start:date,events,professional:[{kind:'company',currency:'USD'}],
  barns:[],items:[{code:'F01',group:'feed'}],locations:[{code:'MAIN'}],
},date.slice(0,7));
const wallet = event('fx_account','SAR-CASH',{currency:'SAR',precision:2,fxName:'Riyal wallet'});
const quote = event('fx_rate','QUOTE',{currency:'SAR',purpose:'market',fxRate:'0.25'});
const purchase = event('purchase','P',{party:'Farm',qty:'1',price:'100',item:'F01',location:'MAIN'});

test('One cached public table supports different company currencies on each latest common day', async t => {
  const fetch = t.mock.fn(async () => Response.json([
    rate('GBP',0.75),rate('EUR',0.9),rate('SAR',3.75,'2025-02-28'),rate('EUR',0.8,'2025-02-28'),
  ]));
  const read = async baseCurrency => (await fetchExchangeRates({
    currencies:['GBP','USD','SAR','EUR'],baseCurrency,date,
  },{fetch})).map(r=>[r.currency,r.fxRate,r.sourceDate]);
  assert.deepEqual(await read('EUR'),[['GBP','1.2',date],['USD','0.9',date],['SAR','0.213333','2025-02-28']]);
  assert.deepEqual(await read('USD'),[['GBP','1.333333',date],['SAR','0.266667','2025-02-28'],['EUR','1.111111',date]]);
  assert.deepEqual(await read('SAR'),[['USD','3.75','2025-02-28'],['EUR','4.6875','2025-02-28']]);
  assert.equal(fetch.mock.callCount(),1);
});

test('USD books accept a SAR wallet, settle USD invoices and distinguish SAR from USD withholding', () => {
  assert.throws(()=>ledger([{...wallet,currency:'USD'}]),FarmError);
  const report = ledger([wallet,quote,event('capital','C',{amount:'200'}),
    event('fx_buy','BUY',{fxAccount:wallet.ref,rateRef:quote.ref,cashAccount:'111',units:'400'}),
    purchase,event('pay','PAY',{invoice:'P',amount:'100',fxAccount:wallet.ref,paymentRateRef:quote.ref,withholdingRate:'10'}),
    event('remit_tax','TAX',{transactionRef:'PAY',amount:'10',cashAccount:'111'}),
    {...purchase,ref:'P2',price:'20'},
    event('pay','PAY2',{invoice:'P2',amount:'20',cashAccount:'111',withholdingRate:'10'}),
    event('remit_tax','TAX2',{transactionRef:'PAY2',amount:'2',cashAccount:'111'}),
  ]);
  assert.equal(report.baseCurrency,'USD');
  const [row] = report.fx.settlements;
  assert.deepEqual([row.currency,row.amount,row.paymentCurrency,row.paymentNet],['USD',10000,'SAR',36000]);
  assert.deepEqual(report.collections.withheld.map(r=>[r.paymentCurrency,r.paymentTax]),[['SAR',4000],['USD',200]]);
  assert.deepEqual(report.collections.remittances.map(r=>[r.originalCurrency,r.originalAmount,r.paymentCurrency,r.paymentAmount]),
    [['SAR',4000,'USD',1000],['USD',200,'USD',200]]);
  assert.equal(report.balances.WH1,0);
  assert.equal(report.balances.FX1,1000);
  assert.equal(report.balances['111'],7000);
});

test('An advance in USD matches a SAR invoice using the company currency during posting and replay', () => {
  const events = [wallet,quote,event('capital','C',{amount:'100'}),{...purchase,invoiceRateRef:quote.ref},
    event('advance','ADV',{party:'Farm',direction:'ap',cashAccount:'111',amount:'25'}),
    event('allocate_advance','MATCH',{invoice:'P',transactionRef:'ADV',amount:'25',invoiceAmount:'100',settlementRateRef:quote.ref})];
  const report = ledger(events);
  const frozen = settlementAllocation(report.collections.allocations[0],report.baseCurrency);
  assert.deepEqual([frozen.currency,frozen.amount,frozen.advanceCurrency,frozen.advanceAmount],['SAR',10000,'USD',2500]);
  events.at(-1).postedAllocation = frozen;
  assert.equal(ledger(events).invoices[0].balance,0);
  events.at(-1).postedAllocation.advanceCurrency = 'SAR';
  assert.throws(()=>ledger(events),FarmError);
});

test('The server controls domestic bank currency, scheduled FX rates, imported amounts and ZATCA eligibility',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date(date+'T23:58:00+03:00')});
  await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const {runRateSchedules,runBankSchedules} = await import('../lib/store.mjs');
  const {getDataSource} = await import('../lib/database.mjs');
  const origin = 'http://localhost:3000', tenant = 'company-fx';
  const previous = process.env.FARM_BANK_CONNECTIONS;
  t.after(()=>{
    if (previous === undefined) delete process.env.FARM_BANK_CONNECTIONS;
    else process.env.FARM_BANK_CONNECTIONS = previous;
  });
  const bank = {tenant,mode:'live',provider:'plaid',clientId:'test-app',clientSecret:'test-secret',accessToken:'test-token'};
  process.env.FARM_BANK_CONNECTIONS = JSON.stringify([
    {...bank,accountId:'cash',cashAccount:'111'},
    {...bank,accountId:'foreign',fxAccount:wallet.ref,currency:'SAR',precision:2},
  ]);
  let currency = 'SAR', cookie = '';
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if (new URL(url).hostname==='api.frankfurter.dev') {
      const day = new URL(url).searchParams.get('to');
      return Response.json([rate('SAR',3.75,day),rate('EUR',0.9,day)]);
    }
    assert.equal(new URL(url).hostname,'production.plaid.com');
    const {options:{account_ids:[id]}} = JSON.parse(init.body);
    return Response.json({total_transactions:1,transactions:[{
      transaction_id:'deposit',account_id:id,pending:false,amount:-10.25,date,
      iso_currency_code:id==='cash' ? currency : 'SAR',
    }]});
  });
  const api = async (path,body,status=200) => {
    const response = await handle(new Request(origin+'/api/'+path,{
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},
      method:body?'POST':'GET',body:JSON.stringify(body),
    }));
    const result = await response.json();
    assert.equal(response.status,status,path+' '+(result.error ?? ''));
    if (!cookie) cookie = response.headers.get('set-cookie').split(';')[0];
    return result;
  };
  const state = () => api('state?mode=live&month=2025-03');
  const add = e => api('event?mode=live',{event:e},201);
  const company = (currency,version,status=200) => api('accounting/professional?mode=live',{
    kind:'company',code:'company',values:{name:'Farm',abbr:'F',currency},version,
  },status);
  await api('register',{tenant,username:'owner',password:'Temporary-owner-123',name:'مالك',farmName:'Farm',
    email:'company-fx@example.test'},201);
  await api('settings?mode=live',{name:'Farm',start:date});
  await company('EUR',0);
  const sync = 'accounting/bank-sync?mode=live';
  const params = {cashAccount:'111',from:date,to:date};
  await api(sync,{...params,baseCurrency:'SAR'},400);
  assert.equal((await state()).bankFeed.rows.length,0);
  currency = 'EUR';
  const cash = (await state()).bankFeed.connections[0];
  assert.equal(cash.baseCurrency,'EUR');
  const db = await getDataSource();
  await api('accounting/bank-schedule?mode=live',{cashAccount:'111',enabled:true,time:'18:00',connectionId:cash.id,lookback:1},201);
  await runBankSchedules(db,new Date());
  assert.equal((await state()).bankFeed.rows[0].amount,1025);
  await company('USD',1,400);
  assert.deepEqual(await api(sync,params,201),{count:0});
  await add(wallet);
  await api(sync,{fxAccount:wallet.ref,from:date,to:date},201);
  const feed = (await state()).bankFeed;
  assert.equal(feed.rows.find(r=>r.fxAccount===wallet.ref).currency,'SAR');
  const day = '2025-03-02';
  await api('accounting/rate-settings?mode=live',{enabled:true},201);
  await runRateSchedules(db,new Date());
  t.mock.timers.tick(180000);
  await api('accounting/rate-sync?mode=live',{date:day,baseCurrency:'SAR'},201);
  const rates = (await state()).fx.rates;
  assert.deepEqual(rates.map(r=>[r.currency,r.fxRate,r.date]),[['SAR','0.24',date],['SAR','0.24',day]]);
  await add({...purchase,invoiceRateRef:rates[0].ref});
  assert.equal((await state()).invoices[0].total,2400);
  await add({...purchase,type:'sale',ref:'S',product:'item'});
  const denied = await api('accounting/tax-draft?mode=live',{ref:'S'},400);
  assert.match(denied.error,/SAR/);
  assert.equal((await state()).taxDocuments.configured,false);
});
