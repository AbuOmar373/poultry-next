import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, TYPES } from '../lib/engine.mjs';
import { invoicePrint } from '../public/accounting-invoice.js';
import { priceMatches, proposedMatches } from '../public/accounting-matching.js';
import { consolidate, readSnapshot, snapshot } from '../public/accounting-consolidation.js';
import * as collections from '../public/accounting-collections.js';
import * as tax from '../public/accounting-tax.js';
import * as feed from '../public/accounting-feed.js';

const date = '2026-01-02', month = '2026-01';
function screen() {
  const events = [
    {type:'capital',ref:'OPEN',amount:200},
    {type:'fx_account',ref:'BANK',currency:'SAR',precision:2,fxName:'Riyal'},
    {type:'fx_rate',ref:'QUOTE',currency:'SAR',purpose:'market',fxRate:'0.25'},
    {type:'purchase',ref:'PO',qty:'1',price:'100',invoiceRateRef:'QUOTE',item:'F',location:'MAIN',party:'Supplier'},
    {type:'advance',ref:'ADV',amount:'25',direction:'ap',cashAccount:'111',party:'Supplier'},
  ].map(event=>({...event,date}));
  const data = {start:date,mode:'live',events,name:'Example',barns:[],
    items:[{code:'F',name:'Feed',unit:'kg',group:'feed'}],locations:[{code:'MAIN',name:'Store'}],
    professional:[{kind:'company',currency:'USD'}]};
  const state = {...data,...compute(data,month),closedThrough:''};
  const tr = (key,values) => key.replaceAll('{currency}',values?.currency);
  return {state,tr,month,tenant:'farm-us',params:new URLSearchParams(),today:()=>date,TYPE:TYPES,
    E:String,refText:String,M:n=>(n/100).toFixed(2),F:(n,d)=>Number(n).toFixed(d),
    list:rows=>rows.flat().join(' '),table:(_,rows)=>rows.flat().join(' '),
    panel:(...args)=>args.join(' '),link:String,pill:String,btn:(_,action,id)=>action+'/'+id,
    csv:(_,headers,rows)=>rows.map(row=>Object.fromEntries(headers.map((name,i)=>[name,row[i]])))};
}

test('Payment matching, printouts and exports use the company unit, including SAR as foreign',()=>{
  const ctx = screen();
  const {state} = ctx;
  const [proposal] = proposedMatches(state);
  assert.deepEqual([proposal.currency,proposal.amount,proposal.invoiceCurrency,proposal.invoiceAmount],
    ['USD',2500,'SAR',10000]);
  assert.equal(proposal.settlementRateRef,'QUOTE');
  assert.equal(proposal.paymentRateRef,undefined);
  assert.deepEqual(priceMatches(state,[proposal]),{value:2500,applied:2500,realized:0});
  assert.equal(priceMatches(state,[{...proposal,currency:'SAR'}]),null);
  assert.equal(proposedMatches({...state,fx:{rates:[]}}).length,0);
  ctx.view='process-payment-reconciliation';
  const [row] = collections.render(ctx,true);
  assert.equal(row['القيمة الدفترية · USD'],25);
  assert.equal(row['عملة الفاتورة'],'SAR');
  assert.equal(row['رمز العملة'],'USD');
  assert.match(invoicePrint(ctx,'PO'),/1 SAR = 0\.25 USD/);
  const reverse = {...state,collections:{advances:state.invoices},invoices:state.collections.advances};
  const [refund] = proposedMatches(reverse);
  assert.deepEqual([refund.currency,refund.amount,refund.invoiceCurrency,refund.invoiceAmount],
    ['SAR',10000,'USD',2500]);
  assert.equal(refund.paymentRateRef,'QUOTE');
});

test('Consolidation accepts matching base currencies and rejects mixed totals on import and calculation',()=>{
  const ctx = screen();
  const current = snapshot(ctx);
  const other = {...current,tenant:'another'};
  assert.equal(current.currency,'USD');
  const imported = readSnapshot(JSON.stringify(other),ctx);
  assert.equal(imported.currency,'USD');
  assert.equal(consolidate([current,imported],[],ctx.tr).separate.length,2);
  other.currency = 'SAR';
  assert.throws(()=>readSnapshot(JSON.stringify(other),ctx));
  assert.throws(()=>consolidate([current,other],[],ctx.tr));
});

test('Non-SAR books still have an external register, without Saudi issuance controls',()=>{
  const ctx = screen();
  for (const view of ['e-invoicing','zatca-archive']) {
    const html = tax.render({...ctx,view});
    assert.match(html,/SAR/);
    assert.match(html,/electronic-invoice-register/);
    assert.doesNotMatch(html,/acc-tax-/);
  }
  assert.equal(tax.open(ctx,'acc-tax-simplified','PO'),undefined);
});

test('A prior bank schedule cannot silently resume when the same cash account uses a different currency',()=>{
  const ctx = screen();
  const {state} = ctx;
  ctx.view='bank-feed';
  const cash = {cashAccount:'111',sandbox:false,provider:'plaid'};
  state.bankFeed = {
    connections:[{...cash,id:'C',baseCurrency:'USD'}],
    schedules:[{...cash,connectionId:'C',time:'06:00',enabled:true,lookback:7}],
    rows:[],
  };
  const paused = feed.render(ctx);
  assert.match(paused,/الربط غير متاح/);
  assert.match(paused,/acc-feed-disable\/C/);
  assert.doesNotMatch(paused,/acc-feed-schedule\/C/);
  state.bankFeed.schedules[0].baseCurrency='USD';
  assert.match(feed.render(ctx),/acc-feed-schedule\/C/);
});
