import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { automaticMatches } from '../public/bank-fx.js';

const tenant = 'wallet-bank';
const account = {tenant,mode:'demo',provider:'plaid',clientId:'private-client',clientSecret:'private-secret',
  accessToken:'private-access',accountId:'private-dollar-account',fxAccount:'111',currency:'USD',precision:2};
const otherWallet = {...account,accountId:'private-account-b',fxAccount:'DOLLAR-B'};
const cash = {...account,accountId:'private-riyal-account',cashAccount:'111',fxAccount:undefined,currency:undefined,precision:undefined};
const period = {fxAccount:account.fxAccount,from:'2024-03-01',to:'2024-03-31'};
const day = '2024-03-05', due = '2024-03-06', later = '2024-03-07';
const sync = 'accounting/bank-sync?mode=demo', match = 'accounting/bank-match?mode=demo';
const auto = 'accounting/bank-auto?mode=demo', statePath = 'state?month=2024-03&mode=demo';

test('Automatic matching cannot substitute an unrelated same-day deposit for an ineligible reference',()=>{
  const movement = {fxAccount:'W',date:day,units:10000};
  const ledger = {fx:{accounts:[{ref:'W',date:day,currency:'USD',precision:2}],movements:[
    {...movement,ref:'RECEIPT-1'},{...movement,ref:'RECEIPT-2',units:5000},
    {...movement,ref:'RECEIPT-3',clearance:{ref:'OLD',date:day}},
  ]}};
  const row = {fxAccount:'W',date:day,amount:1000,currency:'USD',precision:2};
  for (const description of ['Deposit RECEIPT-2','receipt-3','RECEIPT-1 / RECEIPT-2']) {
    assert.deepEqual(automaticMatches(ledger,[{...row,description}]),[]);
  }
  assert.equal(automaticMatches(ledger,[{...row,description:'Deposit RECEIPT-1'}])[0].movement.ref,'RECEIPT-1');
});

async function setup(t) {
  await isolate(t);
  const previous = process.env.FARM_BANK_CONNECTIONS;
  t.after(() => {
    if (previous === undefined) delete process.env.FARM_BANK_CONNECTIONS;
    else process.env.FARM_BANK_CONNECTIONS = previous;
  });
  const configure = (...rows) => { process.env.FARM_BANK_CONNECTIONS = JSON.stringify(rows); };
  configure(account,otherWallet,cash);
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const api = async (cookie,path,body,status=200) => {
    const response = await handle(new Request(origin+'/api/'+path,{
      method:body ? 'POST' : 'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const json = await response.json();
    assert.equal(response.status,status,path+' '+(body?.event?.ref ?? '')+' '+(json.error ?? ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? json;
  };
  const bank = {rows:[],requests:0};
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    bank.requests++;
    assert.equal(url,'https://sandbox.plaid.com/transactions/get');
    const request = JSON.parse(init.body);
    assert.deepEqual(request.options.account_ids,[account.accountId]);
    assert.equal(request.access_token,account.accessToken);
    await bank.onRead?.();
    const transactions = bank.rows.filter(r => r.date >= request.start_date && r.date <= request.end_date);
    return Response.json({transactions,total_transactions:transactions.length});
  });
  const credentials = {username:'owner',password:'Temporary-owner-123'};
  const register = tenant => api('','register',{...credentials,tenant,email:tenant+'@example.test',farmName:tenant,name:'مالك'},201);
  const owner = await register(tenant), other = await register('wallet-other');
  await api(owner,'users',{role:'worker',name:'عامل',username:'worker',password:'Temporary-worker-123'},201);
  const worker = await api('','login',{tenant,username:'worker',password:'Temporary-worker-123'});
  await api(owner,'settings?mode=demo',{start:period.from,name:'اختبار'});
  await api(other,'settings?mode=demo',{start:period.from,name:'مزرعة أخرى'});
  await api(other,'event?mode=demo',{event:{type:'fx_account',ref:'111',date:day,
    fxName:'Other tenant wallet',currency:'USD',precision:2}},201);
  const state = () => api(owner,statePath);
  const post = (path,body,status=201) => api(owner,path,body,status);
  const add = (type,ref,values) => post('event?mode=demo',{event:{date:day,type,ref,...values}});
  const undo = (ref,status=200) => post('void?mode=demo',{ref,reason:'تصحيح'},status);
  return {owner,other,worker,api,post,state,add,undo,bank,configure,
    login:()=>api('','login',{tenant,...credentials})};
}

// Input here uses the wallet sign. Plaid expresses positive payments as debits.
const entry = (name,amount,date=day) => ({name,date,amount:-amount,account_id:account.accountId,
  pending:false,transaction_id:'private-id-'+encodeURIComponent(name),iso_currency_code:account.currency});
const bankRow = (state,description) => state.bankFeed.rows.find(r=>r.description === description);
const leg = (state,ref) => state.fx.movements.find(row=>row.ref === ref);

test('Wallet bank sync, reconciliation, cheque clearance and cancellation stay isolated from SAR posting', async t=>{
  const {owner,other,worker,api,post,state,add,undo,bank,configure,login} = await setup(t);
  assert.deepEqual((await state()).bankFeed.connections.map(c=>c.cashAccount),['111']);
  await post(sync,period,400); // the wallet has not been opened
  await add('capital','CAPITAL',{amount:'1000'});
  for (const c of [account,otherWallet]) await add('fx_account',c.fxAccount,
    {currency:'USD',precision:2,fxName:'Wallet '+c.fxAccount});
  await add('fx_rate','USD-R',{currency:'USD',fxRate:'3.75',purpose:'market'});
  const trade = (type,ref,units,fxAccount='111',date=day) =>
    add(type,ref,{fxAccount,date,units,cashAccount:'111',rateRef:'USD-R'});
  await trade('fx_buy','OPEN-BUY','100');
  await trade('fx_buy','BUY-MANUAL','10');
  await trade('fx_sell','OPPOSITE','10');
  await trade('fx_buy','OTHER','10',otherWallet.fxAccount);
  await trade('fx_buy','FUTURE','10','111',later);
  await trade('fx_buy','UNIQUE','8');
  await trade('fx_buy','AMBIG-A','2.50');
  await trade('fx_buy','AMBIG-B','2.50');
  await trade('fx_buy','TWIN','4');
  await trade('fx_buy','DELAYED-REF','3.25');
  await trade('fx_buy','NO-REF','3.10');
  await add('purchase','PO',{item:'F01',location:'MAIN',qty:'1',price:'20',party:'Supplier',invoiceRateRef:'USD-R'});
  await add('pay','PAY',{invoice:'PO',fxAccount:'111',amount:'20',withholdingRate:'5'});
  await add('bank_profile','BANK',{fxAccount:'111',name:'Bank',accountType:'Current',accountTail:'0017'});
  await add('cheque_template','PRINT',{name:'Test',width:175,height:80,dateLeft:10,dateTop:10,
    payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27});
  await add('cheque_issue','CHEQUE',{paymentRef:'PAY',templateRef:'PRINT',payee:'Supplier',
    chequeNo:'000451',chequeDate:due});

  const before = await state();
  const batch = 'accounting/clearances?mode=demo';
  const csv = {fxAccount:'111',currency:'USD',precision:2,entries:[
    {ref:'CSV-IN',date:day,transactionRef:'BUY-MANUAL',amount:1000},
    {ref:'CSV-OUT',date:due,transactionRef:'PAY',amount:-1900},
  ]};
  configure();
  await api(worker,batch,csv,403);
  for (const bad of [{currency:'KWD'},{cashAccount:'111'},{precision:3},{fxAccount:otherWallet.fxAccount}])
    await post(batch,{...csv,...bad},400);
  for (const bad of [{ref:'CSV-IN'},{date:day},{amount:1900},{amount:-2000},{transactionRef:'BUY-MANUAL'}]) {
    await post(batch,{...csv,entries:[csv.entries[0],{...csv.entries[1],...bad}]},400);
    assert.equal(leg(await state(),'BUY-MANUAL').clearance,undefined);
  }
  assert.deepEqual(await post(batch,csv),{count:2});
  assert.equal((await state()).banking.cheques[0].clearance.ref,'CSV-OUT');
  await post(batch,csv,400);
  await undo('CSV-OUT');
  await undo('CSV-IN');
  assert.deepEqual((await state()).fx,before.fx);
  configure(account,otherWallet,cash);
  assert.equal(before.bankFeed.connections.length,3);
  assert.equal(before.banking.cheques[0].paymentNet,1900);
  assert.equal((await api(worker,statePath)).bankFeed,undefined);
  assert.deepEqual((await api(other,statePath)).bankFeed.connections,[]);
  for (const path of [sync,auto]) {
    await api(worker,path,period,403);
    await api(other,path,period,400);
    await post(path,{...period,cashAccount:'111'},400);
  }
  await post('accounting/bank-sync',period,400);
  await post(sync,{...period,autoMatch:'false'},400);
  for (const invalid of [{currency:'EUR'},{precision:3}]) {
    configure({...account,...invalid});
    assert.deepEqual((await state()).bankFeed.connections,[]);
    await post(sync,period,400);
    await post(auto,period,400);
  }
  assert.equal(bank.requests,0);
  configure(account,otherWallet,cash);
  for (const invalid of [{iso_currency_code:'EUR'},{amount:10.001}]) {
    bank.rows = [entry('Valid',10),{...entry('Invalid',10),...invalid}];
    await post(sync,period,400);
    assert.deepEqual((await state()).bankFeed.rows,[]);
  }

  bank.rows = [entry('Manual',10),entry('Early cheque',-19)];
  assert.deepEqual(await post(sync,{...period,autoMatch:false}),{count:2});
  assert.deepEqual(await post(sync,{...period,autoMatch:false}),{count:0});
  const imported = await state();
  const row = bankRow(imported,'Manual');
  assert.deepEqual([row.amount,row.fxAccount,row.currency,row.precision,row.clearanceRef],[1000,'111','USD',2,undefined]);
  assert.equal(bankRow(imported,'Early cheque').amount,-1900);
  assert.equal((await api(owner,'state?month=2024-04&mode=demo')).bankFeed.rows.length,0);
  const request = {fxAccount:'111',id:row.id,ref:'MANUAL-MATCH',transactionRef:'BUY-MANUAL'};
  await api(worker,match,request,403);
  await api(other,match,request,400);
  await post(match,{...request,fxAccount:'DOLLAR-B'},400);
  await post(match,{...request,fxAccount:undefined,cashAccount:'111'},400);
  for (const transactionRef of ['OPPOSITE','OTHER','FUTURE','UNIQUE','MISSING'])
    await post(match,{...request,transactionRef,amount:1000,date:later},400);
  await post(match,{...request,id:bankRow(imported,'Early cheque').id,transactionRef:'PAY'},400);
  await post(match,{...request,ref:'CAPITAL'},400);
  assert.deepEqual((await state()).bankFeed.rows,imported.bankFeed.rows);
  assert.deepEqual(await post(match,request),{ref:'MANUAL-MATCH'});
  await post(match,{...request,ref:'REPEAT'},400);
  assert.deepEqual(leg(await state(),'BUY-MANUAL').clearance,{ref:'MANUAL-MATCH',date:day});
  await undo('MANUAL-MATCH');
  assert.deepEqual((await state()).bankFeed.rows,imported.bankFeed.rows);
  await post(match,{...request,ref:'REDO'});

  // Only a unique same-day entry or a unique exact reference can clear.
  // Two bank rows competing for one leg also have to remain for review.
  bank.rows.push(entry('Same day',8),entry('Ambiguous',2.50),entry('Twin one',4),entry('Twin two',4),
    entry('Deposit DELAYED-REF',3.25,later),entry('Late deposit',3.10,later),
    entry('Paid cheque 000451',-19,later),entry('Gross not net',-20,due));
  assert.deepEqual(await post(sync,period),{count:8,matched:3,remaining:6});
  assert.deepEqual(await post(sync,period),{count:0,matched:0,remaining:6});
  const matched = await state();
  assert.equal(matched.bankFeed.rows.length,10);
  assert.equal(matched.bankFeed.rows.filter(r=>r.clearanceRef).length,4);
  for (const [description,ref,date] of [['Same day','UNIQUE',day],['Deposit DELAYED-REF','DELAYED-REF',later],
    ['Paid cheque 000451','PAY',later]]) {
    const {clearanceRef} = bankRow(matched,description);
    assert.match(clearanceRef,/^FX-MATCH-/);
    assert.deepEqual(leg(matched,ref).clearance,{ref:clearanceRef,date});
    const e = matched.events.find(e=>e.ref===clearanceRef);
    assert.equal(e.type,ref === 'PAY' ? 'cheque_clearance' : 'fx_clearance');
    assert.equal(e.transactionRef,ref === 'PAY' ? 'CHEQUE' : ref);
  }
  const chequeRow = bankRow(matched,'Paid cheque 000451');
  assert.equal(matched.banking.cheques[0].clearance.ref,chequeRow.clearanceRef);
  assert.equal(matched.banking.cheques[0].clearance.date,later);
  assert.deepEqual(matched.balances,before.balances);
  assert.deepEqual(matched.journal,before.journal);
  assert.deepEqual(matched.fx.accounts,before.fx.accounts);
  assert.deepEqual(matched.clearances,before.clearances);
  const requests = bank.requests;
  await undo(chequeRow.clearanceRef);
  await undo(bankRow(matched,'Same day').clearanceRef);
  const cleared = await state();
  assert.equal(cleared.banking.cheques[0].clearance,undefined);
  assert.equal(leg(cleared,'PAY').clearance,undefined);
  assert.equal(bankRow(cleared,'Paid cheque 000451').clearanceRef,undefined);
  await post(match,{...request,id:chequeRow.id,ref:'RE-CHEQUE',transactionRef:'PAY'});
  assert.equal((await state()).banking.cheques[0].clearance.ref,'RE-CHEQUE');
  assert.deepEqual(await post(auto,period),{matched:1,remaining:6});
  assert.deepEqual(await post(auto,period),{matched:0,remaining:6});
  assert.equal(bank.requests,requests);
  const rematched = await state();
  assert.notEqual(bankRow(rematched,'Same day').clearanceRef,bankRow(matched,'Same day').clearanceRef);

  // The provider's account identifier is stable. A new local link cannot
  // inherit an imported statement or reinterpret its original currency.
  configure({...account,fxAccount:otherWallet.fxAccount});
  assert.deepEqual((await state()).bankFeed.rows,[]);
  await post(sync,{...period,fxAccount:otherWallet.fxAccount},400);
  configure(account,otherWallet,cash);
  assert.deepEqual((await state()).bankFeed.rows,rematched.bankFeed.rows);
  assert.deepEqual((await api(other,statePath)).bankFeed.rows,[]);
  for (const data of [rematched,await api(owner,'backup?mode=demo'),await api(owner,'audit?mode=demo')])
    assert.doesNotMatch(JSON.stringify(data),/private-(?:client|secret|access|dollar-account|id-)/);

  // Closed months may retain imported statements but cannot gain or lose
  // clearances until that month has been reopened through the ordinary API.
  await post('close?mode=demo',{month:'2024-03',confirmed:true},200);
  bank.rows.push(entry('Opening purchase',100));
  assert.deepEqual(await post(sync,period),{count:1,matched:0,remaining:7});
  const closed = await state();
  assert.equal(closed.closedThrough,period.to);
  await post(match,{...request,id:bankRow(closed,'Opening purchase').id,transactionRef:'OPEN-BUY',ref:'LOCKED'},400);
  await undo('RE-CHEQUE',403);
  assert.deepEqual(await post(auto,period),{matched:0,remaining:7});
  await post('reopen?mode=demo',{reason:'تصحيح'},200);
  assert.deepEqual(await post(auto,period),{matched:1,remaining:6});
  const reopened = await state();
  assert.equal(bankRow(reopened,'Opening purchase').clearanceRef,leg(reopened,'OPEN-BUY').clearance.ref);
  assert.deepEqual(reopened.balances,before.balances);

  // A logout during the provider call must cancel both the cache insert and
  // the automatic clearance, even when the incoming row could be matched.
  bank.rows.push(entry('NO-REF',3.10,later));
  bank.onRead = () => api(owner,'logout',{});
  await post(sync,period,403);
  const fresh = await api(await login(),statePath);
  assert.deepEqual(fresh.bankFeed.rows,reopened.bankFeed.rows);
  assert.equal(leg(fresh,'NO-REF').clearance,undefined);
});
