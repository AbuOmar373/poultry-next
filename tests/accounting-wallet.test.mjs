import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, FarmError, normalizeEvent, TYPES } from '../lib/engine.mjs';
import { render } from '../public/accounting-fx.js';
import { extraAccountingFields, settlementInput } from '../public/accounting-forms.js';

const start = '2026-01-01';
const date = month => '2026-0' + month + '-01';
const event = (type, ref, values, month = 1) => ({ type, ref, date:date(month), ...values });
const report = (events, month = 5) => compute({
  events, start, mode:'demo', name:'Test', barns:[], locations:[{code:'MAIN',name:'Store'}],
  items:[{code:'F',group:'feed',name:'Feed',unit:'kg'}],
}, date(month).slice(0,7));
const rate = (month, fxRate) => event('fx_rate', 'Q' + month, {currency:'USD',purpose:'market',fxRate}, month);
const wallet = event('fx_account','USD-A',{currency:'USD',fxName:'USD <A>',precision:2});
const goods = {item:'F',location:'MAIN',qty:'1',price:'100',invoiceRateRef:'Q1'};
const purchase = event('purchase','PO',{...goods,party:'Supplier'});
const sale = event('sale','SO',{...goods,party:'Customer',product:'item'});
const base = [wallet,rate(1,'3.75'),purchase,sale];
const receive = event('receive','AR',{invoice:'SO',fxAccount:wallet.ref,amount:'100'});
const pay = event('pay','AP',{invoice:'PO',fxAccount:wallet.ref,amount:'100'});
const revalue = event('fx_revalue','MARK',{fxAccount:wallet.ref,rateRef:'Q3'},3);
const partial = [
  ...base,rate(2,'4'),{...receive,date:date(2),settlementRateRef:'Q2'},
  rate(3,'4.5'),revalue,rate(4,'4.25'),{...pay,date:date(4),amount:'40',settlementRateRef:'Q4'},
];
const closed = [...partial,rate(5,'3.5'),{...pay,ref:'FINAL',date:date(5),amount:'60',settlementRateRef:'Q5'}];

test('Partial wallet payment releases the revaluation once and separates invoice and wallet exchange results', () => {
  for (const e of closed) assert.deepEqual(normalizeEvent(normalizeEvent(e)), normalizeEvent(e));
  const march = report(closed,3), april = report(closed,4);
  assert.equal(march.balances.FX1,45000);
  assert.equal(march.balances.FX2,-2500);
  assert.equal(march.balances.FX4,-5000);
  assert.deepEqual(april.history[2],march.report);
  const a = april.fx.accounts[0];
  assert.deepEqual([a.units,a.book,a.cost,a.unrealized,a.realized],[60000,27000,24000,3000,1000]);
  assert.deepEqual(april.fx.settlements.map(r => [r.fxAccount,r.amount,r.applied,r.value,
    r.realized,r.walletRealized,r.walletRevaluation]),
  [['USD-A',10000,37500,40000,2500,0,0],['USD-A',4000,15000,17000,-2000,1000,-2000]]);
  assert.equal(april.invoices[0].foreign.balance,6000);
  assert.equal(april.report.payables,22500);
  assert.equal(april.report.receivables,0);
  assert.equal(april.report.result,-3000);
  assert.equal(april.report.cash,0);
  assert.equal(april.balances.FX4,-3000);
  assert.deepEqual(april.fx.movements.map(m => [m.type,m.units,m.balance,m.cash]),
    [['receive',100000,100000,0],['fx_revalue',0,100000,0],['pay',-40000,60000,0]]);
  const end = report(closed);
  assert.equal(end.earnings,0);
  assert.equal(end.balances.FX2,-5000);
  assert.equal(end.balances.FX3,5000);
  for (const account of ['111','112','211','FX1','FX4','FX5']) assert.equal(end.balances[account],0);
  assert.equal(end.fx.accounts[0].units,0);
  assert.equal(end.fx.accounts[0].cost,0);
  assert.equal(end.fx.accounts[0].book,0);
  assert.equal(end.fx.accounts[0].unrealized,0);
  assert.equal(end.fx.movements.at(-1).realized,-3000);
  assert.ok(end.journal.every(j=>!j.lines.some(l=>l.account==='111')));
});

test('Same-day partial receipts fund wallet payments in entry order, with separate SAR settlement still available', () => {
  const collected = {...receive,amount:'40'};
  const paid = {...pay,amount:'40'};
  const rows = [...base,collected,paid,{...receive,ref:'CASH',fxAccount:'',amount:'60',cashAccount:'111'}];
  const mixed = report(rows);
  assert.equal(mixed.fx.accounts[0].units,0);
  assert.deepEqual(mixed.fx.movements.map(m => m.ref),['AR','AP']);
  assert.equal(mixed.report.cash,22500);
  assert.equal(mixed.report.payables,22500);
  assert.equal(mixed.report.receivables,0);
  assert.equal(mixed.fx.settlements.at(-1).fxAccount,undefined);
  assert.deepEqual(mixed.invoices.map(b=>b.foreign.balance),[6000,0]);
  assert.throws(()=>report([...base,paid,collected]),FarmError);
  assert.throws(()=>report([...base,collected,{...paid,amount:'40.01'}]),FarmError);
  const settled = report([...rows,{...pay,ref:'SAR',fxAccount:'',amount:'60',cashAccount:'111'}]);
  assert.equal(settled.report.cash,0);
  assert.equal(settled.invoices[0].balance,0);
});

test('Three-decimal wallet purchases, mixed acquisition costs and a revaluation loss close without residual halalas', () => {
  const first = [
    {...wallet,precision:3},rate(1,'1.234567'),{...purchase,price:'12.345'},
    event('capital','START',{amount:'20'}),
    event('fx_buy','BUY1',{fxAccount:wallet.ref,units:'4.111',cashAccount:'111',rateRef:'Q1'}),
    rate(2,'1.1'),event('fx_buy','BUY2',{fxAccount:wallet.ref,units:'8.234',cashAccount:'111',rateRef:'Q2'},2),
    rate(3,'1'),revalue,
    {...pay,date:date(3),amount:'4.111',settlementRateRef:'Q3'},
  ];
  const open = report(first);
  assert.equal(open.fx.accounts[0].units,8234);
  assert.ok(open.balances.FX5 > 0);
  const final = report([...first,{...pay,ref:'LAST',date:date(3),amount:'8.234',settlementRateRef:'Q3'}]);
  assert.equal(final.fx.accounts[0].units,0);
  assert.equal(final.balances.FX5,0);
  assert.equal(final.balances.FX1,0);
  assert.equal(final.invoices[0].balance,0);
  assert.equal(final.invoices[0].foreign.balance,0);
  assert.equal(final.report.cash,2000-508-906);
  assert.equal(final.earnings,final.invoices[0].total-508-906);
});

test('Wallet settlements reject mismatched rates, double funding, incompatible bank profiles and repeated unlinking', () => {
  const profile = event('bank_profile','BANK',{name:'Bank',accountType:'Current',accountTail:'1234',cashAccount:'111'});
  const template = event('cheque_template','PRINT',{name:'Print',width:175,height:80,dateLeft:10,dateTop:10,
    payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27});
  const cheque = event('cheque_issue','CHECK',{paymentRef:'AP',templateRef:'PRINT',chequeDate:start,chequeNo:'01',payee:'Payee'});
  const events = [...base,profile,template,receive,pay];
  const state = report(events);
  assert.deepEqual(state.banking.eligible,[]);
  for (const scenario of [
    [...base,{...receive,fxAccount:'NO'}],
    [...base,{...wallet,ref:'EURO',currency:'EUR'},{...receive,fxAccount:'EURO'}],
    [...base,{...wallet,ref:'FUTURE',date:date(2)},{...receive,fxAccount:'FUTURE'}],
    [...base,receive,{...pay,withholdingRate:'100'}],
    [...base,receive,{...pay,cashAccount:'111'}],
    [...base,{...receive,cashAccount:'111'}],
    [...base.slice(0,3),{...sale,invoiceRateRef:''},receive],
    [...events,cheque],
    [...events,event('unlink_payment','DETACH',{invoice:'PO',transactionRef:'AP',note:'Correction'}),
      event('unlink_payment','DETACH-2',{invoice:'PO',transactionRef:'AP',note:'Correction'})],
    [...events,event('clearance','CLEAR',{cashAccount:'111',transactionRef:'AP'})],
  ]) assert.throws(()=>report(scenario),FarmError);
});

test('Wallet ledger CSV and screen distinguish the SAR equivalent, cash and both exchange differences', () => {
  const state = report(partial);
  const E = v => String(v).replaceAll('<','&lt;');
  const ctx = {
    state,view:'currency-ledger',tr:String,E,TYPE:TYPES,params:new URLSearchParams(),M:n=>n/100,F:String,
    refText:E,btn:E,link:(_,label)=>E(label),panel:(_,sub,html)=>html,table:(_,rows)=>JSON.stringify(rows),
    csv:(_,heads,rows)=>rows.map(row=>Object.fromEntries(heads.map((h,i)=>[h,row[i]]))),
  };
  const row = render(ctx,true).at(-1);
  assert.deepEqual(['الفاتورة','حركة العملة','رصيد العملة','حركة الريال','المقابل بالريال','فرق صرف الحساب','فرق صرف الفاتورة']
    .map(key=>row[key]),['PO',-40,60,0,170,10,-20]);
  assert.equal(row['حساب نقدي'],'');
  const html = render(ctx,false);
  assert.match(html,/&lt;A>/);
  assert.doesNotMatch(html,/<A>|undefined|NaN/);
});

test('The payment form filters accounts by currency and date and switches cleanly back to SAR', () => {
  const state = report([...base,{...wallet,ref:'EUR',currency:'EUR'},
    {...wallet,ref:'LATER',date:date(3)}, {...receive,amount:'40'}]);
  state.accountingSettings = {cashAccount:'111'};
  state.invoices.push({ref:'DOMESTIC',side:'ap',balance:100});
  const ctx = {state,tr:String,F:(v,d)=>v.toFixed(d),sf:(name,label,options)=>({name,label,options}),
    nf:(name,label)=>({name,label})};
  const fields = extraAccountingFields('pay',ctx);
  function control(name, value='') {
    const label = {}, help = {};
    const field = {querySelector:key=>key==='label' ? label : help};
    const options = fields.find(f=>f.name===name)?.options ?? [];
    return {name,value,help,closest:()=>field,setCustomValidity(message){this.message=message;},
      options:[['',''],...options].map(([value])=>({value}))};
  }
  const elements = Object.fromEntries(['fxAccount','settlementRateRef','paymentRateRef','amount','invoice','date','cashAccount',
    'withholdingRate','taxTemplate'].map(name=>[name,control(name)]));
  const update = changed => settlementInput({elements},ctx,changed);
  const {fxAccount,invoice,amount,settlementRateRef} = elements;
  const sar = [elements.cashAccount,elements.withholdingRate,elements.taxTemplate];
  invoice.value = 'PO';
  amount.value = '100';
  elements.date.value = start;
  update('invoice');
  assert.equal(settlementRateRef.value,'Q1');
  assert.equal(fxAccount.value,'');
  assert.deepEqual(fxAccount.options.filter(o=>!o.disabled).map(o=>o.value),['','USD-A']);
  fxAccount.value = 'USD-A';
  update('fxAccount');
  assert.ok(elements.cashAccount.disabled && elements.cashAccount.closest().hidden);
  assert.ok(sar.slice(1).every(f=>!f.disabled && !f.closest().hidden));
  assert.ok(fxAccount.message);
  amount.value = '30';
  update('amount');
  assert.equal(fxAccount.message,'');
  assert.match(fxAccount.help.textContent,/40\.00 USD.*10\.00 USD/);
  invoice.value = 'DOMESTIC';
  update('invoice');
  assert.ok(!fxAccount.disabled && settlementRateRef.disabled && elements.paymentRateRef.disabled);
  assert.equal(fxAccount.value,'');
  assert.ok(sar.every(f=>!f.disabled && !f.closest().hidden));
});
