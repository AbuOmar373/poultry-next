import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, TYPES } from '../lib/engine.mjs';
import { cashSettlementAmounts, paymentAmounts, toHalalas } from '../public/invoice-currency.js';
import { priceMatches, proposedMatches } from '../public/accounting-matching.js';
import { previewStatement } from '../public/accounting-statement.js';
import { render as renderBank } from '../public/accounting-banking.js';
import { render as renderFx } from '../public/accounting-fx.js';
import { invoiceAmount } from '../app/accounts/_components/ledger/forms.js';
import { isolate } from './fixtures/isolate.mjs';

const date = '2025-02-01', month = '2025-02', cashAccount = '111', party = 'Feed mill';
const capital = {type:'capital',ref:'OPEN',amount:'50.005'};
const wallet = {type:'fx_account',ref:'DOLLARS',currency:'USD',fxName:'Dollars',precision:2};
const rate = {type:'fx_rate',ref:'R',currency:'USD',purpose:'market',fxRate:'0.301'};
const purchase = {type:'purchase',ref:'PO',party,item:'F01',location:'MAIN',qty:'1',price:'10.01'};
const buy = {type:'fx_buy',ref:'BUY',cashAccount,fxAccount:wallet.ref,units:'10.01',rateRef:'R'};
function books(...events) {
  const data = {
    mode:'live', start:date, events:[capital,wallet,rate,...events].map(e => ({date,...e})),
    professional:[{kind:'company',currency:'KWD'}], barns:[], locations:[{code:'MAIN'}],
    items:[{code:'F01',group:'feed',name:'Feed',unit:'kg'}], closedThrough:'',
  };
  return {...data,...compute(data,month)};
}

test('Three-decimal carrying values, invoice tax, withholding and a cheque agree at a changed exchange rate', () => {
  assert.equal(toHalalas(50,2,301000,3),151);
  const invoice = {...purchase,taxRate:'5',invoiceRateRef:'R'};
  const [bill] = books(invoice).invoices;
  assert.deepEqual([bill.total,bill.tax,bill.foreign.total],[3164,151,1051]);
  const preview = cashSettlementAmounts(bill,1051,302000,1000,3);
  assert.deepEqual([preview.value,preview.tax,preview.paymentNet,preview.realized],[3174,317,2857,-10]);
  const state = books(invoice, {...rate,ref:'Q',purpose:'buy',fxRate:'0.302'},
    {type:'pay',ref:'PAY',invoice:'PO',cashAccount,settlementRateRef:'Q',amount:'10.51',withholdingRate:'10'},
    {type:'bank_profile',ref:'BANK',cashAccount,name:'Farm',accountTail:'0011',accountType:'Current'},
    {type:'cheque_template',ref:'PRINT',name:'Cheque',width:175,height:80,dateLeft:10,dateTop:10,
      payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27},
    {type:'cheque_issue',ref:'CH',paymentRef:'PAY',templateRef:'PRINT',payee:party,chequeNo:'12',chequeDate:date},
    {type:'remit_tax',ref:'REM',transactionRef:'PAY',cashAccount,amount:'0.317'});
  assert.deepEqual([state.balances.FX3,state.balances.WH1,state.balances['111']],[10,0,46831]);
  assert.equal(state.collections.remittances[0].paymentPrecision,3);
  const rows = renderBank({state,view:'cheques',tr:String,csv:(_,__,rows)=>rows,link:String,btn:String},true);
  assert.deepEqual(rows[0].slice(6,8),[2.857,2.857]);
  const csv = 'date,transactionRef,amount\n'+date+',REM,-0.317';
  const read = text => previewStatement(text,{state,tr:String,today:()=>date},cashAccount)[0];
  assert.equal(read(csv).error,'');
  assert(read(csv+'1').error);
});

test('Domestic KWD invoice paid from a USD wallet uses three decimals in both directions', () => {
  const invoice = {...purchase,price:'3.013'};
  const open = books(buy,invoice);
  assert.equal(invoiceAmount(open.invoices[0],open),'3.013');
  const preview = paymentAmounts(open.invoices[0],3013,1000000,2,301000,1000,false,3);
  assert.deepEqual([preview.paymentAmount,preview.tax,preview.paymentNet],[1001,301,901]);
  const state = books(buy,invoice,
    {type:'pay',ref:'PAY',invoice:'PO',fxAccount:wallet.ref,paymentRateRef:'R',amount:'3.013',withholdingRate:'10'},
    {type:'remit_tax',ref:'REM',transactionRef:'PAY',fxAccount:wallet.ref,paymentRateRef:'R',amount:'1'});
  assert.deepEqual([state.balances.FX1,state.balances.WH1,state.balances['111']],[0,0,46992]);
  const [settlement] = state.fx.settlements;
  assert.deepEqual([settlement.precision,settlement.amount,settlement.tax],[3,3013,301]);
  const rows = renderFx({state,view:'currency-ledger',TYPE:TYPES,month,params:new URLSearchParams(),tr:String,
    E:String,M:String,refText:String,btn:String,link:String,csv:(_,__,rows)=>rows},true);
  assert(rows.some(row => row.includes(-3.013)));
});

test('Cross-currency matching quantizes the two sides independently for KWD books', () => {
  const invoice = {...purchase,invoiceRateRef:'R'};
  const advance = {type:'advance',ref:'ADV',cashAccount,party,direction:'ap',amount:'3.013'};
  const state = books(invoice,advance);
  const [match] = proposedMatches(state);
  assert.deepEqual([match.amount,match.precision,match.invoiceAmount,match.invoicePrecision],[3013,3,1001,2]);
  assert.deepEqual(priceMatches(state,[match]),{applied:3013,value:3013,realized:0});
  assert.equal(books(invoice,advance,{type:'allocate_advance',ref:'MATCH',invoice:'PO',transactionRef:'ADV',
    amount:'3.013',invoiceAmount:'10.01',settlementRateRef:'R'}).invoices[0].balance,0);
  const fromWallet = {...advance,cashAccount:undefined,fxAccount:wallet.ref,paymentRateRef:'R',amount:'10.01'};
  const domestic = {...purchase,price:'3.013'};
  const [reverse] = proposedMatches(books(buy,domestic,fromWallet));
  assert.deepEqual([reverse.amount,reverse.precision,reverse.invoiceAmount,reverse.invoicePrecision],[1001,2,3013,3]);
  assert.equal(books(buy,domestic,fromWallet,{type:'allocate_advance',ref:'MATCH',invoice:'PO',transactionRef:'ADV',
    amount:'10.01',invoiceAmount:'3.013',paymentRateRef:'R'}).invoices[0].balance,0);
});

test('Base-currency bank feed and batch reconciliation keep the last thousandth through storage and replay', async t => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const tenant = 'kwd-import', origin = 'http://localhost:3000';
  let cookie = '', incoming = -50.005;
  const prior = process.env.FARM_BANK_CONNECTIONS;
  t.after(() => {
    if (prior === undefined) delete process.env.FARM_BANK_CONNECTIONS;
    else process.env.FARM_BANK_CONNECTIONS = prior;
  });
  process.env.FARM_BANK_CONNECTIONS = JSON.stringify([{
    tenant,mode:'live',provider:'plaid',clientId:'test-app',clientSecret:'test-secret',
    accessToken:'test-token',accountId:'cash',cashAccount,
  }]);
  t.mock.method(globalThis,'fetch',async url => {
    assert.equal(new URL(url).hostname,'production.plaid.com');
    return Response.json({total_transactions:1,transactions:[{
      transaction_id:'deposit',account_id:'cash',pending:false,amount:incoming,date,iso_currency_code:'KWD',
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
  const state = () => api('state?mode=live&month='+month);
  const submit = event => api('event?mode=live',{event:{date,...event}},201);
  await api('register',{tenant,username:'owner',password:'Temporary-owner-123',name:'مالك',farmName:'Farm',
    email:'kwd@example.test'},201);
  await api('settings?mode=live',{name:'Farm',start:date});
  await api('accounting/professional?mode=live',{
    kind:'company',code:'company',values:{name:'Farm',abbr:'F',currency:'KWD'},version:0,
  });
  await submit(capital);
  const sync = status => api('accounting/bank-sync?mode=live',{cashAccount,from:date,to:date},status);
  await sync(201);
  const [deposit] = (await state()).bankFeed.rows;
  assert.equal(deposit.amount,50005);
  incoming = -50.0051;
  await sync(400);
  await api('accounting/bank-match?mode=live',{cashAccount,id:deposit.id,ref:'CLEAR',transactionRef:capital.ref},201);
  await submit({...purchase,price:'3.013'});
  await submit({type:'advance',ref:'ADV',cashAccount,party,direction:'ap',amount:'3.013'});
  const [entry] = proposedMatches(await state());
  assert.equal(entry.amount,3013);
  await api('accounting/reconcile?mode=live',{date,entries:[{...entry,ref:'MATCH'}]},201);
  const result = await state();
  assert.equal(result.invoices[0].balance,0);
  assert.equal(result.events.find(e=>e.ref==='MATCH').amount,'3.013');
  assert.equal(result.bankFeed.rows[0].clearanceRef,'CLEAR');
});
