import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, TYPES } from '../lib/engine.mjs';
import * as feed from '../public/accounting-feed.js';
import * as banking from '../public/accounting-banking.js';
import * as fx from '../public/accounting-fx.js';

const start = '2026-01-01', month = '2026-02', today = '2026-02-14';
const event = (date,type,ref,fields) => ({date,type,ref,...fields});
const cash = {cashAccount:'111'};
const account = {fxAccount:'111',currency:'KWD',precision:3};
const exchange = {fxAccount:'111',cashAccount:'111',rateRef:'Q'};
const events = [
  event(start,'capital','CAP',{amount:'1000'}),
  event(start,'fx_account','111',{currency:'KWD',precision:3,fxName:'Wallet <B>'}),
  event(start,'fx_rate','Q',{currency:'KWD',fxRate:'12',purpose:'market'}),
  event('2026-01-04','fx_buy','BUY5',{...exchange,units:'5'}),
  event('2026-01-06','fx_buy','BUY1',{...exchange,units:'1'}),
  event('2026-01-08','fx_clearance','CLOSED',{fxAccount:'111',transactionRef:'BUY1'}),
  event('2026-01-09','fx_buy','BUY2',{...exchange,units:'2'}),
  event('2026-02-03','fx_clearance','OPEN',{fxAccount:'111',transactionRef:'BUY5'}),
  event('2026-02-04','fx_sell','SALE',{...exchange,units:'1.123'}),
  event('2026-02-05','fx_rate','Q2',{currency:'KWD',fxRate:'13',purpose:'market'}),
  event('2026-02-05','fx_revalue','MARK',{fxAccount:'111',rateRef:'Q2'}),
];
function context(view,params={}) {
  const data = {start,events,mode:'live',items:[],locations:[],barns:[]};
  const state = {...data,...compute(data,month),closedThrough:'2026-01-31'};
  state.bankFeed = {
    connections:[{...account,sandbox:false,provider:'lean'},{...cash,sandbox:false,provider:'plaid'}],
    rows:[
      {...account,id:'done',amount:5000,date:'2026-02-03',description:'Incoming',clearanceRef:'OPEN'},
      {...account,id:'fx',amount:-1123,date:'2026-02-05',description:'Payment <B>'},
      {...cash,id:'sar',amount:1348,date:'2026-02-05',description:'Riyal'},
      {...account,id:'wrong',currency:'USD',amount:-1123,date:'2026-02-05',description:'Wrong currency'},
    ],
  };
  const E = value => String(value).replaceAll('<','&lt;').replaceAll('"','&quot;');
  const field = (name,label,value)=>({name,label,value});
  const ctx = {
    state,month,today:()=>today,params:new URLSearchParams(params),view,TYPE:TYPES,tr:String,E,refText:E,
    M:value=>(value/100).toFixed(2), F:(value,d)=>Number(value).toFixed(d),
    pill:E,link:(_,text)=>E(text),btn:(label,action,value)=>[E(label),action,E(value)].join('/'),
    panel:(title,hint,body,tools='')=>[E(title),E(hint),body,tools].join(' '),
    table:(heads,rows)=>{ for (const row of rows) assert.equal(row.length,heads.length); return rows.flat().join(' '); },
    csv:(_,heads,rows)=>rows.map(row=>{
      assert.equal(heads.length,row.length);
      assert.equal(new Set(heads).size,heads.length);
      return Object.fromEntries(heads.map((h,i)=>[h,row[i]]));
    }),
    df:field,tf:field,sf:(name,label,options)=>({name,label,options}),newRef:()=> 'REF',
    formHTML:(id,fields,body,attrs)=>({id,fields,body,attrs}),dialog:(_,hint,form)=>{ctx.form=form;},
  };
  return ctx;
}

test('Feed separates an FX wallet from a SAR ledger with the same code and displays only compatible rows', () => {
  const ctx = context('bank-feed',{fxAccount:'111'});
  const html = feed.render(ctx);
  assert.match(html,/acc-feed-sync\/fx:111/);
  assert.match(html,/acc-feed-auto\/fx:111/);
  assert.match(html,/acc-feed-match\/fx/);
  assert.match(html,/1\.123 KWD/);
  assert.match(html,/detail\/OPEN.*2026-02-03.*void\/OPEN/);
  assert.doesNotMatch(html,/<B>|Wrong currency|acc-feed-match\/sar/);
  const exported = feed.render(ctx,true);
  assert.equal(exported.length,2);
  assert.equal(exported[0]['دفع'],1.123);
  assert.equal(exported[1]['قبض'],5);
  assert.equal(exported[1]['رمز العملة'],'KWD');
  assert.equal(exported[1]['تاريخ المطابقة'],'2026-02-03');
  ctx.params = new URLSearchParams({account:'111'});
  assert.deepEqual(feed.render(ctx,true).map(r=>r['قبض']),[13.48]);
  assert.equal(Object.keys(feed.render(ctx,true)[0]).length,6);
  for (const connection of ctx.state.bankFeed.connections) connection.sandbox = true;
  assert.deepEqual(feed.render(ctx,true),[]);
  assert.doesNotMatch(feed.render(ctx),/acc-feed-sync/);
});

test('FX sync defaults to automatic review, can opt out and supports local re-matching and exact manual selection', () => {
  const ctx = context('bank-feed');
  const dates = {from:'2026-02-01',to:'2026-02-28'};
  feed.open(ctx,'acc-feed-sync','fx:111');
  assert.deepEqual(ctx.form.fields.map(f=>f.name),['fxAccount','from','to']);
  assert.match(ctx.form.body,/name="autoMatch" checked/);
  assert.doesNotMatch(ctx.form.body,/<B>/);
  for (const checked of [false,true]) {
    ctx.form.elements = {autoMatch:{checked}};
    assert.deepEqual(feed.payload(ctx.form,{...dates,fxAccount:'111',cashAccount:'111'}),
      ['accounting/bank-sync',{...dates,fxAccount:'111',autoMatch:checked}]);
  }
  feed.open(ctx,'acc-feed-auto','fx:111');
  assert.deepEqual(feed.payload(ctx.form,{...dates,fxAccount:'111'}),['accounting/bank-auto',{fxAccount:'111',...dates}]);
  feed.open(ctx,'acc-feed-match','fx');
  assert.match(ctx.form.attrs,/data-bank-row="fx"/);
  assert.deepEqual(ctx.form.fields[2].options.map(([ref])=>ref),['SALE']);
  assert.match(ctx.form.body,/1\.123 KWD/);
  assert.doesNotMatch(ctx.form.body,/<B>/);
  const raw = {ref:'REF',fxAccount:'111',transactionRef:'SALE'};
  assert.deepEqual(feed.payload({...ctx.form,dataset:{bankRow:'fx'}},raw),['accounting/bank-match',{...raw,id:'fx'}]);
  feed.open(ctx,'acc-feed-sync','111');
  assert.doesNotMatch(ctx.form.body,/autoMatch/);
  assert.deepEqual(feed.payload(ctx.form,{...dates,...cash,autoMatch:true}),['accounting/bank-sync',{...cash,...dates}]);
  ctx.state.closedThrough = '2026-02-28';
  assert.doesNotMatch(feed.render(ctx),/acc-feed-match|acc-feed-auto|void\/OPEN/);
});

test('Wallet clearance summary follows clearance month, includes previous pending units and excludes revaluation', () => {
  const ctx = context('bank-clearance-summary');
  const [a] = banking.walletClearanceSummary(ctx.state);
  assert.deepEqual([a.cleared,a.received,a.paid,a.pending,a.pendingAmount,a.balance],[1,5000,0,2,877,6877]);
  const rows = banking.render(ctx,true);
  assert.equal(rows.length,2);
  assert.equal(rows[1]['الرصيد المتوقع في كشف البنك'],6);
  assert.equal(rows[1]['صافي غير المطابق'],0.877);
  assert.equal(rows[1]['رصيد الدفاتر'],6.877);
  const html = banking.render(ctx);
  assert.match(html,/6\.877 KWD/);
  assert.doesNotMatch(html,/<B>|undefined|NaN/);
  ctx.view = 'currency-ledger';
  const ledger = fx.render(ctx);
  assert.match(ledger,/detail\/OPEN.*void\/OPEN/);
  assert.match(ledger,/detail\/CLOSED/);
  assert.doesNotMatch(ledger,/void\/CLOSED|<B>|undefined|NaN/);
  assert.equal(fx.render(ctx,true).find(r=>r['المرجع']==='BUY5')['تاريخ المطابقة'],'2026-02-03');
});

test('Daily rates are opt-in, show status and publication date and never submit dates outside the open range', () => {
  const ctx = context('exchange-rates');
  ctx.state.exchangeRates = {provider:'Frankfurter',enabled:false,lastSync:'2026-02-10T18:00:00Z',
    lastAttempt:'2026-02-11T18:00:00Z',failed:true,missing:['<B>']};
  Object.assign(ctx.state.fx.rates[1],{provider:'Frankfurter',sourceDate:'2026-02-01'});
  const rates = fx.render(ctx);
  assert.match(rates,/acc-fx-sync/);
  assert.match(rates,/acc-fx-schedule/);
  assert.match(rates,/Frankfurter.*2026-02-10.*2026-02-11.*&lt;B>/);
  assert.doesNotMatch(rates,/<B>|undefined|NaN/);
  const [automatic,manual] = fx.render(ctx,true);
  assert.equal(automatic['تاريخ النشر'],'2026-02-01');
  assert.equal(automatic['مصدر السعر'],'Frankfurter');
  assert.equal(manual['تاريخ النشر'],'');
  fx.open(ctx,'acc-fx-schedule');
  assert.doesNotMatch(ctx.form.body,/ checked/);
  assert.match(ctx.form.body,/بتوقيت الرياض/);
  assert.deepEqual(fx.payload(ctx.form,{enabled:'on'}),['accounting/rate-settings',{enabled:true}]);
  ctx.state.exchangeRates.enabled = true;
  fx.open(ctx,'acc-fx-schedule');
  assert.match(ctx.form.body,/ checked/);
  assert.deepEqual(fx.payload(ctx.form,{}),['accounting/rate-settings',{enabled:false}]);
  fx.open(ctx,'acc-fx-sync');
  const [date] = ctx.form.fields;
  assert.deepEqual([date.min,date.max,date.value],['2026-02-01',today,today]);
  assert.deepEqual(fx.payload(ctx.form,{date:today,provider:'bad'}),['accounting/rate-sync',{date:today}]);
  ctx.state.closedThrough = '2026-02-28';
  assert.doesNotMatch(fx.render(ctx),/acc-fx-sync/);
  delete ctx.state.exchangeRates;
  assert.doesNotMatch(fx.render(ctx),/undefined|NaN/);
});
