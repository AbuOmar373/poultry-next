import test from 'node:test';
import assert from 'node:assert/strict';
import { bankConnections, fetchBankFeed } from '../lib/bank-feed.mjs';
import { FarmError } from '../lib/engine.mjs';
import { activeConnections, open, payload, render } from '../public/accounting-feed.js';
import { automaticMatches } from '../public/bank-fx.js';

const lean = {
  mode:'live', tenant:'a', cashAccount:'111', provider:'lean', clientId:'test-app', clientSecret:'test-secret',
  entityId:'a2345678-1234-1234-1234-123456789012', accountId:'b2345678-1234-1234-1234-123456789012',
};
const plaid = {mode:'live',tenant:'a',cashAccount:'1601',provider:'plaid',clientId:'test-app',
  clientSecret:'test-secret',accountId:'abc-account',accessToken:'test-access'};
const query = {mode:'live',tenant:'a',cashAccount:'111',from:'2024-03-01',to:'2024-03-31'};
const foreign = (provider, fxAccount, currency, precision) =>
  ({ ...provider, cashAccount:undefined, fxAccount, currency, precision });
const walletQuery = fxAccount => ({ ...query, cashAccount:undefined, fxAccount });
const txn = {
  status:'BOOKED', transaction_mutability:'IMMUTABLE', account_id:lean.accountId, entity_id:lean.entityId,
  transaction_id:'unique', credit_debit_indicator:'CREDIT', amount:{amount:45.10,currency:'SAR'},
  transaction_information:'Payment 123456789012', booking_date_time:'2024-03-31T20:00:00Z',
};
const token = () => Response.json({token_type:'Bearer',access_token:'mock-bank-token',expires_in:3600});
const page = (transactions,number=0,total=transactions.length,size=100) => Response.json({
  status:'OK',data:{transactions,page:{number,size,total_elements:total,total_pages:Math.ceil(total/size)}},
});

function configure(t, entries) {
  const original = process.env.FARM_BANK_CONNECTIONS;
  t.after(() => {
    if (original === undefined) delete process.env.FARM_BANK_CONNECTIONS;
    else process.env.FARM_BANK_CONNECTIONS = original;
  });
  process.env.FARM_BANK_CONNECTIONS = JSON.stringify(entries);
}

test('Bank credentials reject malformed, ambiguous, foreign or obsolete mappings before contacting a provider', async t => {
  configure(t,[lean,plaid]);
  const publicData = bankConnections('a','live');
  assert.equal(publicData.length,2);
  assert(publicData.every(account=>account.sandbox===false));
  assert.deepEqual(Object.keys(publicData[0]).sort(),['cashAccount','id','provider','sandbox']);
  assert.doesNotMatch(JSON.stringify(publicData),/2345678|abc-account|test-access|test-secret|test-app/);
  assert.deepEqual(bankConnections('b','live'),[]);
  assert.deepEqual(bankConnections('a','demo'),[]);
  const fetch = t.mock.fn();
  for (const fields of [{tenant:'b'},{mode:'demo'},{mode:''},{cashAccount:'111?extra'},
    {from:'2024-02-30'},{from:'2024-02-01'},{from:'2024-04-01'}])
    await assert.rejects(fetchBankFeed({...query,...fields},{fetch}),FarmError);
  for (const entries of [[lean, {...lean,tenant:'b'}], [lean, {...plaid,cashAccount:'111'}],
    [{...lean,accountId:'fake/?secret=1'}], [{...lean,mode:'demo'}], [{...lean,provider:'arbitrary'}],
    [{...lean,clientSecret:''}], {}, null]) {
    process.env.FARM_BANK_CONNECTIONS = JSON.stringify(entries);
    assert.deepEqual(bankConnections('a','live'),[]);
    await assert.rejects(fetchBankFeed(query,{fetch}),FarmError);
  }
  process.env.FARM_BANK_CONNECTIONS = JSON.stringify([{...plaid,mode:'demo'}]);
  assert.deepEqual(bankConnections('a','demo'),[]);
  await assert.rejects(fetchBankFeed({...query,mode:'demo',cashAccount:plaid.cashAccount},{fetch}),FarmError);
  process.env.FARM_BANK_CONNECTIONS = 'not valid JSON';
  assert.deepEqual(bankConnections('a','live'),[]);
  assert.equal(fetch.mock.callCount(),0);
});

test('Lean KSA uses server OAuth, exact date range, pagination, UTC posting dates and immutable signed amounts', async t => {
  configure(t,[lean]);
  const data = [txn,{...txn,transaction_id:'withdrawal',booking_date_time:'2024-03-03T01:15:00+03:00',
    credit_debit_indicator:'DEBIT',amount:{amount:'12.34',currency:'SAR'}},
    {...txn,status:'PENDING'},{...txn,transaction_mutability:'MUTABLE'}];
  const calls = [];
  const fetch = async (url, init) => {
    calls.push([url,init]);
    if (url.includes('oauth2')) return token();
    const number = Number(new URL(url).searchParams.get('page'));
    return page(data.slice(number*2,number*2+2),number,data.length,2);
  };
  const a = await fetchBankFeed(query,{fetch});
  const b = await fetchBankFeed(query,{fetch});
  assert.deepEqual(a,b);
  assert.deepEqual(a.rows.map(row => [row.date,row.amount]),[['2024-03-31',4510],['2024-03-02',-1234]]);
  assert.equal(a.rows[0].description,'Payment ••••9012');
  assert.equal(calls.length,5);
  assert.equal(calls[0][0],'https://auth.sa.leantech.me/oauth2/token');
  assert.deepEqual(Object.fromEntries(calls[0][1].body),{
    client_id:lean.clientId,client_secret:lean.clientSecret,grant_type:'client_credentials',scope:'api',
  });
  for (const [url, init] of calls.slice(1)) {
    const endpoint = new URL(url);
    assert.equal(endpoint.origin,'https://api2.sa.leantech.me');
    assert.equal(endpoint.pathname,'/data/v2/accounts/' + lean.accountId + '/transactions');
    assert.equal(endpoint.searchParams.get('entity_id'),lean.entityId);
    assert.equal(endpoint.searchParams.get('start_date'),query.from);
    assert.equal(endpoint.searchParams.get('end_date'),query.to);
    assert.equal(init.headers.Authorization,'Bearer mock-bank-token');
    assert.equal(init.redirect,'error');
    assert.equal(init.method,'GET');
  }
  process.env.FARM_BANK_CONNECTIONS = JSON.stringify([{...lean,tenant:'b'}]);
  const other = await fetchBankFeed({...query,tenant:'b'},{fetch});
  assert.equal(calls[5][0],'https://auth.sa.leantech.me/oauth2/token');
  assert.equal(new URL(calls[6][0]).origin,'https://api2.sa.leantech.me');
  assert.notEqual(other.connection.id,a.connection.id);
  assert.notEqual(other.rows[0].id,a.rows[0].id);
});

test('Untrusted provider failures, duplicates, cross-account data and inconsistent totals reject the whole bank pull', async t => {
  configure(t,[lean]);
  const errors = [
    () => {throw new Error('test-secret');},
    () => Response.json({error:'test-secret'},{status:403}),
    () => Response.redirect('https://example.test'),
    () => Response.json({status:'PENDING'},{status:202}),
    () => Response.json({status:'RECONNECT_REQUIRED'}),
    () => Response.json({status:'OK',data:{transactions:[]}}),
    () => page([txn,txn]), () => page([txn],1,2,1), () => page([txn],0,1001,1),
    () => page([],0,1), () => page([{...txn,booking_date_time:'2024-02-01T00:00:00Z'}]),
    ...[{amount:{currency:'SAR',amount:'1.001'}},{amount:{currency:'USD',amount:10}},{amount:{currency:'SAR',amount:-3}},
      {account_id:'elsewhere'},{entity_id:'elsewhere'},{transaction_id:null},{credit_debit_indicator:'UNKNOWN'},
      {status:'UNKNOWN'}].map(row => () => page([{...txn,...row}])),
  ];
  for (const error of errors) {
    const fetch = async url => url.includes('oauth2') ? token() : error();
    await assert.rejects(fetchBankFeed(query,{fetch}), e => {
      assert(e instanceof FarmError);
      assert.doesNotMatch(e.message,/test-secret|mock-bank-token|https:|account_id/);
      return true;
    });
  }
});

test('Plaid transactions are scoped to a selected account and use positive withdrawals and negative deposits', async t => {
  configure(t,[plaid]);
  const records = [1.25,-50,31].map((amount,i) => ({amount, pending:i===2, account_id:plaid.accountId, date:query.from,
    transaction_id:'P'+i, iso_currency_code:'SAR', merchant_name:'Merchant'}));
  const calls = [];
  const fetch = async (url,init) => {
    const body = JSON.parse(init.body);
    calls.push([url,init.redirect,body.options]);
    return Response.json({total_transactions:3,transactions:records.slice(body.options.offset,body.options.offset+2)});
  };
  const result = await fetchBankFeed({...query,cashAccount:plaid.cashAccount},{fetch});
  assert.deepEqual(result.rows.map(r => r.amount),[-125,5000]);
  assert.deepEqual(calls,[0,2].map(offset => [
    'https://production.plaid.com/transactions/get','error',{offset,count:100,account_ids:[plaid.accountId]},
  ]));
  records[1].account_id = 'other';
  await assert.rejects(fetchBankFeed({...query,cashAccount:plaid.cashAccount},{fetch}),FarmError);
});

test('FX targets require a real non-SAR currency, explicit precision and an unambiguous account', async t => {
  const wallet = foreign(plaid,'111','USD',2);
  const ref = 'محفظة 1'.padEnd(80,'x');
  const other = {...foreign(plaid,ref,'KWD',3),accountId:'second'};
  configure(t,[lean,wallet,other]);
  const [cash,usd,kwd] = bankConnections('a','live');
  assert.deepEqual([cash.cashAccount,usd.fxAccount,kwd.fxAccount],['111','111',ref]);
  assert.deepEqual(Object.keys(usd).sort(),['currency','fxAccount','id','precision','provider','sandbox']);
  assert.equal(new Set([cash.id,usd.id,kwd.id]).size,3);
  assert.doesNotMatch(JSON.stringify([cash,usd,kwd]),/2345678|abc-account|test-access|test-secret|test-app/);
  const fetch = t.mock.fn();
  for (const request of [{...query,fxAccount:'111'},walletQuery(undefined),walletQuery(111),walletQuery(''),
    {...walletQuery('111'),mode:'demo'},{...walletQuery('111'),tenant:'b'}])
    await assert.rejects(fetchBankFeed(request,{fetch}),FarmError);
  const badFields = [
    {cashAccount:'123'}, {cashAccount:null}, {currency:'SAR'}, {currency:'usd'}, {currency:'ZZZ'},
    {currency:undefined}, {currency:' USD'}, {precision:undefined}, {precision:'2'}, {precision:0.5},
    {precision:null}, {precision:-1}, {precision:4}, {fxAccount:111}, {fxAccount:' '}, {fxAccount:' 111'},
    {fxAccount:ref+'x'}, {fxAccount:'A\u202e1'}, {fxAccount:'A\n1'},
  ];
  for (const entries of [
    ...badFields.map(fields=>[{...wallet,...fields}]),
    [{...lean,precision:2,currency:'SAR'}],
    [wallet,{...other,fxAccount:'111'}],
    [wallet,plaid],
    [wallet,{...other,tenant:'b',accountId:wallet.accountId.toUpperCase()}],
  ]) {
    process.env.FARM_BANK_CONNECTIONS = JSON.stringify(entries);
    assert.deepEqual(bankConnections('a','live'),[]);
    await assert.rejects(fetchBankFeed(walletQuery('111'),{fetch}),FarmError);
  }
  assert.equal(fetch.mock.callCount(),0);
});

test('Lean keeps the external account identity and exact signed wallet minor units on a relink', async t => {
  configure(t,[lean]);
  const request = walletQuery('111');
  const account = foreign(lean,'111','KWD',3);
  let transactions = [txn];
  const fetch = async url => url.includes('oauth2') ? token() : page(transactions);
  const legacy = await fetchBankFeed(query,{fetch});
  process.env.FARM_BANK_CONNECTIONS = JSON.stringify([account]);
  transactions = [
    {...txn,amount:{currency:'KWD',amount:'12.345000'},
      transaction_information:'Deposit test-secret mock-bank-token '+lean.accountId},
    {...txn,credit_debit_indicator:'DEBIT',transaction_id:'two',amount:{currency:'KWD',amount:0.001}},
  ];
  const feed = await fetchBankFeed({...request,precision:0,currency:'JPY'},{fetch});
  assert.equal(legacy.connection.id,feed.connection.id);
  assert.equal(legacy.rows[0].id,feed.rows[0].id);
  assert.deepEqual(feed.rows.map(r => [r.fxAccount,r.currency,r.precision,r.amount]),
    [['111','KWD',3,12345],['111','KWD',3,-1]]);
  assert.doesNotMatch(JSON.stringify(feed),/2345678|mock-bank-token|test-secret|test-app/);
  await assert.rejects(fetchBankFeed(query,{fetch}),FarmError);
  for (const amount of [{currency:'USD',amount:'1'}, {amount:'1'}, {currency:'kwd',amount:1},
    ...['1.0001','0.000','1.23test',-1,'-1','',null,{},'99999999999.999'].map(amount=>({currency:'KWD',amount}))]) {
    transactions = [transactions[0], {...txn,transaction_id:'second',amount}];
    await assert.rejects(fetchBankFeed(request,{fetch}),FarmError);
  }
});

test('Plaid maps only explicit ISO amounts and rejects digits hidden by JSON floating-point rounding', async t => {
  const request = walletQuery('JPY');
  configure(t,[foreign(plaid,'JPY','JPY',0)]);
  const transaction = {account_id:plaid.accountId,pending:false,date:query.from,
    transaction_id:'plaid-txn',iso_currency_code:'JPY',merchant_name:'test-secret test-access '+plaid.accountId};
  let raw = '-117.000', extra = {};
  const fetch = async () => {
    const text = JSON.stringify({transactions:[{...transaction,...extra,amount:'DECIMAL'}],total_transactions:1});
    return new Response(text.replace('"DECIMAL"',raw));
  };
  const result = await fetchBankFeed(request,{fetch});
  assert.deepEqual(result.rows.map(r => [r.fxAccount,r.currency,r.precision,r.amount]),[['JPY','JPY',0,117]]);
  assert.doesNotMatch(JSON.stringify(result),/abc-account|test-access|test-secret/);
  raw = '117';
  assert.equal((await fetchBankFeed(request,{fetch})).rows[0].amount,-117);
  for (raw of ['-117.0000000000000000001','0.01','0','"1"','null','{}'])
    await assert.rejects(fetchBankFeed({...request,precision:3},{fetch}),FarmError);
  raw = '17';
  for (extra of [{iso_currency_code:null},{iso_currency_code:'USD'}, {iso_currency_code:undefined},
    {unofficial_currency_code:'BTC'},{account_id:'wrong'}])
    await assert.rejects(fetchBankFeed(request,{fetch}),FarmError);
});

test('Automatic cash matches respect references, cheque maturity and competing claims on a line',()=>{
  const day = '2024-03-05', later = '2024-03-08', account = '111';
  const receipt = {account,debit:125,credit:0};
  const state = {events:[],chartOfAccounts:[{code:account,cash:true}],
    clearances:[{cashAccount:account,transactionRef:'JV/9',ref:'DONE'}],
    banking:{cheques:[{paymentRef:'PAY',chequeNo:'0007',chequeDate:later}]},
    journal:[
      {ref:'JV/9',date:day,lines:[receipt]},
      {ref:'J1',date:day,lines:[{...receipt,lineNo:1},{...receipt,lineNo:3,debit:200}]},
      {ref:'PAY',date:day,lines:[{account,debit:0,credit:100}]},
    ]};
  const row = {cashAccount:account,date:day,amount:125};
  const delayed = {...row,date:later,description:'Deposit J1'};
  assert.deepEqual(automaticMatches(state,[row,delayed]),[]);
  assert.equal(automaticMatches(state,[delayed])[0].movement.lineNo,1);
  for (const description of ['JV/9','Deposit JV/9 and J1']) {
    assert.deepEqual(automaticMatches(state,[{...row,description}]),[]);
  }
  const cheque = {...row,amount:-100,description:'Cheque 0007'};
  assert.deepEqual(automaticMatches(state,[cheque]),[]);
  assert.equal(automaticMatches(state,[{...cheque,date:later}])[0].movement.ref,'PAY');
});

test('The bank page keeps setup guidance on empty farms and only allows precise, uncleared cash movements', t => {
  configure(t,[lean]);
  const state = {mode:'live',start:'2024-03-03',closedThrough:'2024-03-04',accounts:{111:['Account']},
    chartOfAccounts:[{code:'111',cash:true},{code:'112',cash:true}],clearances:[{cashAccount:'111',transactionRef:'CLEARED'}],
    events:[],journal:[]};
  const tr = x => x;
  let form;
  const ctx = {state,view:'bank-feed',month:'2024-03',today:()=>query.to,tr,E:v=>String(v).replaceAll('<','&lt;'),
    M:String,params:new URLSearchParams(),link:(_view,label)=>label,btn:(_name,action,val)=>action+' '+val,
    pill:tr,panel:(_name,_hint,body,actions='')=>body+actions,table:(_heads,rows)=>JSON.stringify(rows),csv:(_view,_heads,rows)=>rows,
    tf:(name,label,value)=>({name,label,value}),df:(name,label,value)=>({name,label,value}),
    sf:(name,label,choices)=>({name,label,choices}),newRef:()=> 'B',formHTML:(id,fields,body,attrs)=>({id,fields,body,attrs}),
    dialog:(_title,_subtitle,data)=>{form=data;}};
  assert.match(render(ctx),/لا يوجد ربط بنكي نشط/);
  assert.match(render(ctx),/بيئة الإنتاج/);
  const connections = bankConnections('a','live');
  state.bankFeed = {connections:[{...connections[0],sandbox:true}],rows:[]};
  assert.deepEqual(activeConnections(state),[]);
  const row = {id:'subject',cashAccount:'111',description:'<unsafe>',amount:175,date:'2024-03-05'};
  state.bankFeed = {connections,rows:[row]};
  for (const [ref,date,account,debit,credit] of [
    ['VALID','2024-03-04','111',175,0],['FUTURE','2024-03-06','111',175,0],['CLEARED','2024-03-04','111',175,0],
    ['WRONG','2024-03-04','112',175,0],['DEBIT','2024-03-04','111',0,175],['OTHER','2024-03-04','111',174,0],
  ]) state.journal.push({ref,date,desc:'test',lines:[{account,debit,credit}]});
  assert.match(render(ctx),/acc-feed-match subject/);
  assert.doesNotMatch(render(ctx),/<unsafe>/);
  assert.equal(render(ctx,true)[0][3],1.75);
  open(ctx,'acc-feed-sync','111');
  assert.equal(form.fields[1].value,state.start);
  assert.equal(form.fields[2].value,query.to);
  open(ctx,'acc-feed-match','subject');
  assert.match(form.attrs,/data-bank-row="subject"/);
  assert.deepEqual(form.fields[2].choices.map(([ref])=>ref),['VALID']);
  assert.deepEqual(payload({id:'acc-feed-match',dataset:{bankRow:row.id}},
    {ref:'B',transactionRef:'VALID',amount:175,cashAccount:'111'}),['accounting/bank-match',
      {id:row.id,cashAccount:'111',ref:'B',transactionRef:'VALID'}]);
  assert.match(render(ctx),/acc-feed-auto 111/);
  open(ctx,'acc-feed-auto','111');
  const request = {cashAccount:'111',from:state.start,to:query.to};
  assert.deepEqual(payload(form,request),['accounting/bank-auto',request]);

  const repeated = {account:'111',debit:175,credit:0};
  state.journal.push({ref:'JV',date:row.date,desc:'Split',lines:[
    {...repeated,lineNo:1},{account:'406',credit:350,debit:0},{...repeated,lineNo:3},
  ]});
  state.journal[0].ref = '["JV",3]';
  open(ctx,'acc-feed-match','subject');
  assert.match(form.attrs,/data-bank-lines="1"/);
  const options = form.fields[2].choices;
  assert.equal(new Set(options.map(([value])=>value)).size,3);
  assert.match(options[2][1],/JV · رقم البند 3/);
  const choose = i => payload({...form,dataset:{bankRow:row.id,bankLines:'1'}},
    {ref:'B',transactionRef:options[i][0],cashAccount:'111'})[1];
  assert.deepEqual(choose(0),{id:row.id,cashAccount:'111',ref:'B',transactionRef:'["JV",3]'});
  assert.deepEqual(choose(2),{id:row.id,cashAccount:'111',ref:'B',transactionRef:'JV',lineNo:3});
  state.clearances.push({ref:'MATCHED',cashAccount:'111',transactionRef:'JV',lineNo:3});
  open(ctx,'acc-feed-match','subject');
  assert.equal(form.fields[2].choices.length,2);
  assert.match(form.fields[2].choices[1][1],/JV · رقم البند 1/);
  row.clearanceRef = 'MATCHED';
  assert.doesNotMatch(render(ctx),/acc-feed-match/);
  assert.match(render(ctx),/JV · رقم البند 3/);
  assert.deepEqual(render(ctx,true)[0].slice(-2),['JV',3]);
});

test('الأرصدة الجزئية تمنع المطابقة التلقائية الملتبسة على جانبي الكشف',()=>{
  const date = '2025-04-02', cashAccount = '111';
  const row = {cashAccount,date,amount:900,description:'JV-SPLIT'};
  const state = {chartOfAccounts:[{code:cashAccount,cash:true}],events:[],journal:[
    {ref:'JV-SPLIT',date,lines:[{account:cashAccount,lineNo:1,debit:1000,credit:0},
      {account:'213',credit:1900,debit:0},{account:cashAccount,lineNo:3,debit:900,credit:0}]},
  ],clearances:[{date,ref:'P',cashAccount,lineNo:1,transactionRef:'JV-SPLIT',allocatedAmount:100}]};
  assert.deepEqual(automaticMatches(state,[row]),[]);
  const untouched = {...state,clearances:[]};
  assert.equal(automaticMatches(untouched,[row])[0].movement.lineNo,3);
  const partial = {...row,amount:1000,allocatedAmount:100,remainingAmount:900};
  assert.deepEqual(automaticMatches(untouched,[partial,row]),[]);
  assert.deepEqual(automaticMatches(untouched,[partial]),[]);
  const fxAccount = 'W', wallet = {fxAccount,currency:'USD',precision:2,date};
  const fx = {accounts:[{...wallet,ref:fxAccount}],movements:[
    {ref:'A1',fxAccount,date,units:10000,allocatedAmount:100,remainingAmount:900},
    {ref:'OTHER',fxAccount,date,units:9000},
  ]};
  for (const description of ['A1','']) assert.deepEqual(automaticMatches({fx},[{...wallet,amount:900,description}]),[]);
  assert.equal(automaticMatches({fx},[{...wallet,amount:900,description:'OTHER'}])[0].movement.ref,'OTHER');
});
