import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, FarmError, normalizeEvent, settlementAllocation } from '../lib/engine.mjs';
import { paymentAmounts, cashSettlementAmounts } from '../public/invoice-currency.js';

const date = m => '2026-0'+m+'-01';
const entry = (type,ref,fields,month=1) => ({type,ref,date:date(month),...fields});
const account = (currency,precision=2) => entry('fx_account',currency,{currency,precision,fxName:currency});
const rate = (currency,fxRate,m=1,purpose='market') =>
  entry('fx_rate',currency+m,{currency,fxRate,purpose},m);
const run = (events,m=6) => compute({ start:date(1), mode:'demo', name:'Test', events,
  barns:[], locations:[{code:'MAIN'}], items:[{code:'F',group:'feed'}] },date(m).slice(0,7));
const stock = {item:'F',location:'MAIN',qty:'1',price:'100',invoiceRateRef:'USD1'};
const purchase = entry('purchase','P',{...stock,party:'Supplier'});
const sale = entry('sale','S',{...stock,party:'Customer',product:'item'});
const base = [account('USD'),account('EUR'),rate('USD','3.75'),rate('EUR','5'),purchase,sale];
const receipt = entry('receive','R',{invoice:'S',amount:'100',fxAccount:'EUR',paymentRateRef:'EUR1',settlementRateRef:'USD2'},2);
const funded = [...base,rate('USD','4',2,'sell'),receipt];
const payment = entry('pay','OUT',{invoice:'P',amount:'100',fxAccount:'EUR',paymentRateRef:'EUR3',
  settlementRateRef:'USD3',withholdingRate:'10'},3);
const paid = [...funded,rate('USD','4.2',3,'buy'),rate('EUR','6',3),
  entry('fx_revalue','REV',{fxAccount:'EUR',rateRef:'EUR3'},3),payment];

test('USD invoices collected and paid in EUR reconcile AR/AP, wallet valuation, withholding and SAR',()=>{
  for (const e of paid) assert.deepEqual(normalizeEvent(normalizeEvent(e)),normalizeEvent(e));
  const end = run(paid,3);
  assert.deepEqual(end.history[1],run(funded,2).report);
  assert.deepEqual(end.fx.settlements.map(s=>[s.currency,s.amount,s.applied,s.value,s.realized,
    s.paymentCurrency,s.paymentAmount,s.paymentNet,s.paymentTax,s.tax,s.walletRealized,s.walletRevaluation]),[
    ['USD',10000,37500,40000,2500,'EUR',8000,8000,0,0,0,0],
    ['USD',10000,37500,42000,-4500,'EUR',7000,6300,700,4200,6300,-6300],
  ]);
  assert.deepEqual(end.invoices.map(i=>[i.balance,i.foreign.balance]),[[0,0],[0,0]]);
  assert.deepEqual(end.fx.accounts.map(a=>[a.units,a.cost,a.book]),[[0,0,0],[17000,8500,10200]]);
  assert.deepEqual(['111','112','211','WH1','FX1','FX2','FX3','FX4','FX5'].map(k=>end.balances[k]),
    [0,0,0,-4200,10200,-8800,4500,-1700,0]);
  assert.equal(end.fx.movements.at(-1).equivalent,37800);
  assert.equal(end.report.cash,0);
  assert.equal(end.report.result,3500);
  assert.equal(end.collections.withheld[0].tax,4200);
  assert.throws(()=>run(paid.filter(e=>e.ref!=='R')),FarmError);
  assert.throws(()=>run(paid.filter(e=>e.ref!=='EUR3')),FarmError);
});

test('SAR invoices can be settled via a wallet with a single rate, without changing SAR cash',()=>{
  const domestic = [...base.slice(0,4),{...purchase,invoiceRateRef:''},{...sale,invoiceRateRef:''}];
  const collect = {...receipt,settlementRateRef:'',amount:'100'};
  const pay = {...payment,settlementRateRef:'',paymentRateRef:'EUR1',withholdingRate:'0'};
  const rows = [...domestic,collect,pay];
  const end = run(rows);
  assert.deepEqual(end.fx.settlements.map(s=>[s.currency,s.precision,s.paymentNet,s.applied,s.realized]),
    [['SAR',2,2000,10000,0],['SAR',2,2000,10000,0]]);
  assert.ok(end.invoices.every(i=>i.balance===0 && !i.foreign));
  assert.equal(end.fx.accounts[1].units,0);
  assert.equal(end.report.cash,0);
  const detached = run([...rows,entry('unlink_payment','U',{invoice:'P',transactionRef:'OUT',note:'Detach'},4)]);
  assert.equal(detached.collections.advances[0].balance,10000);
  assert.equal(detached.collections.advances[0].foreign,undefined);
  assert.deepEqual(detached.fx.movements,end.fx.movements);
  assert.throws(()=>run([...domestic,{...collect,settlementRateRef:'USD1'}]),FarmError);
  assert.throws(()=>run([...domestic,{...collect,amount:'0.001'}]),FarmError);
});

test('Stored allocations are verified on replay, including partial remittances and mixed rate rounding',()=>{
  const remit = entry('remit_tax','REMIT',{transactionRef:'OUT',amount:'3.5',fxAccount:'EUR',paymentRateRef:'EUR4'},4);
  const input = [...paid,rate('EUR','5.5',4),remit];
  const result = run(input);
  const rows = [...result.fx.settlements,...result.collections.remittances];
  const saved = input.map(e=>{
    const voucher=rows.find(r=>r.ref===e.ref);
    return voucher ? {...e,postedAllocation:settlementAllocation(voucher)} : e;
  });
  assert.deepEqual(run(JSON.parse(JSON.stringify(saved))).balances,result.balances);
  assert.equal(result.balances.WH1,-2100);
  assert.equal(result.collections.remittances[0].realized,175);
  for (const ref of ['R','OUT','REMIT']) {
    const copy = structuredClone(saved);
    const e = copy.find(r=>r.ref===ref);
    e.postedAllocation.applied++;
    assert.equal(normalizeEvent(e).postedAllocation,undefined);
    assert.throws(()=>run(copy),FarmError);
  }
});

test('Cross-currency vouchers reject missing, future, wrong-purpose and mismatched rates or double funding',()=>{
  for (const change of [
    {paymentRateRef:''},{paymentRateRef:'USD1'},{paymentRateRef:'MISSING'},{paymentRateRef:'EUR4'},
    {settlementRateRef:'EUR1'},{settlementRateRef:'USD2'},{fxAccount:''},{cashAccount:'111'},
    {paymentRateRef:'EUR2'},{fxAccount:'USD'},{amount:'100.01'},{amount:'0.01',withholdingRate:'1'},
    {amount:'1',withholdingRate:'99.99'},
  ]) {
    assert.throws(()=>run([...paid.slice(0,-1),rate('EUR','6',2,'sell'),rate('EUR','7',4),
      {...payment,...change}]),FarmError,JSON.stringify(change));
  }
  assert.throws(()=>run([...funded.slice(0,-1),{...receipt,withholdingRate:'5'}]),FarmError);
  assert.throws(()=>run([...base,rate('EUR','5',2,'buy'),{...receipt,settlementRateRef:'USD1',paymentRateRef:'EUR2'}]),FarmError);
});

test('Gross conversion rounds once between currencies and clears book remainders on the last installment',()=>{
  const bill = {side:'ap',balance:110,foreign:{balance:1003,precision:3,fxRate:'1.1'}};
  assert.deepEqual(paymentAmounts(bill,1003,1100000,3,1000000,0,false),
    {applied:110,value:110,realized:0,tax:0,paymentAmount:1103,paymentNet:1103,paymentTax:0});
  assert.equal(paymentAmounts(bill,1003,1100000,0,1000000,0,false).realized,10);
  assert.equal(paymentAmounts(bill,1003,1100000,0,5000000,0,false),null);
  assert.equal(paymentAmounts(bill,1003,1100000,3,1,10000,false),null);
  assert.equal(paymentAmounts(bill,1003,1100000,3,1,0,true),null);
  const rounded = {side:'ap',balance:111,foreign:{balance:1003,precision:3,fxRate:'1.1'}};
  assert.equal(cashSettlementAmounts(rounded,1003,1100000,1000).paymentNet,100);
  const rows = [account('KWD',3),account('JPY',0),rate('KWD','11.574031'),rate('JPY','0.025'),
    {...purchase,invoiceRateRef:'KWD1',price:'1.003'},{...sale,invoiceRateRef:'KWD1',price:'1.003'},
    ...['0.333','0.333','0.337'].map((amount,n)=>entry('receive','R'+n,
      {invoice:'S',amount,fxAccount:'JPY',paymentRateRef:'JPY1'}))];
  const result = run(rows);
  const balance = result.invoices.find(i=>i.ref==='S');
  assert.equal(balance.foreign.balance,0);
  assert.equal(balance.balance,0);
  assert.equal(result.fx.settlements.reduce((n,r)=>n+r.applied,0),balance.total);
  assert.equal(result.fx.accounts[1].units,464000);
  assert.equal(result.balances.FX1,1160);
  assert.equal(result.report.cash,0);
});
