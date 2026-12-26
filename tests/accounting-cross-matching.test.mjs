import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceRate, crossAdvanceAllocation, maxAdvanceAllocation } from '../public/invoice-currency.js';
import { matchableAdvances, priceMatches, proposedMatches } from '../public/accounting-matching.js';

const start = '2026-01-01', day = '2026-02-02';
const quote = (ref,currency,fxRate,purpose='market',date=day) => ({ref,currency,fxRate,purpose,date});
const rates = [
  quote('OLD','USD','3.75','market',start), quote('USD-S','USD','4','sell'),
  quote('USD-B','USD','3','buy'), quote('USD-M','USD','3.6'),
  quote('EU','EUR','5'), quote('FUTURE','USD','5','market','2026-03-01'),
];
const row = (ref,currency,precision,amount,balance,extra={}) => ({ref,date:start,side:'ar',party:'P',balance,
  ...(currency !== 'SAR' && {foreign:{currency,precision,balance:amount}}), ...extra});
const usd = row('A','USD',2,10000,37500);
const eur = row('B','EUR',2,10000,50000);
const sar = row('C','SAR',2,10000,10000);

test('Dated quotes use the correct side, validate explicit references and preserve both historical values',()=>{
  assert.equal(advanceRate(rates,'USD','ar',start).ref,'OLD');
  assert.equal(advanceRate(rates,'USD','ar',day).ref,'USD-S');
  assert.equal(advanceRate(rates.toReversed(),'USD','ap',day).ref,'USD-B');
  assert.deepEqual(crossAdvanceAllocation(usd,eur,10000,rates,day),{
    value:37500,applied:40000,realized:-2500,invoiceAmount:8000,paymentRateRef:'USD-S',settlementRateRef:'EU'});
  const supplier = {...usd,side:'ap'}, bill = {...eur,side:'ap'};
  assert.deepEqual(crossAdvanceAllocation(supplier,bill,10000,rates,day),{
    value:37500,applied:30000,realized:-7500,invoiceAmount:6000,paymentRateRef:'USD-B',settlementRateRef:'EU'});
  assert.deepEqual(crossAdvanceAllocation(usd,eur,10000,rates,day,{paymentRateRef:'OLD'}),{
    value:37500,applied:37500,realized:0,invoiceAmount:7500,paymentRateRef:'OLD',settlementRateRef:'EU'});
  for (const paymentRateRef of ['FUTURE','EU','USD-B','missing'])
    assert.equal(crossAdvanceAllocation(usd,eur,1,rates,day,{paymentRateRef}),null);
  assert.equal(crossAdvanceAllocation(usd,eur,10000,rates,start),null);
  assert.equal(crossAdvanceAllocation(usd,bill,10000,rates,day),null);
  assert.equal(crossAdvanceAllocation(usd,eur,10001,rates,day),null);
  assert.equal(crossAdvanceAllocation(usd,eur,0.5,rates,day),null);
});

test('Domestic legs omit the rate and a full invoice never consumes an unnecessary advance unit',()=>{
  assert.deepEqual(maxAdvanceAllocation(usd,sar,rates,day),{
    amount:2500,value:9375,applied:10000,invoiceAmount:10000,realized:-625,paymentRateRef:'USD-S'});
  assert.deepEqual(maxAdvanceAllocation(sar,eur,rates,day),{
    amount:10000,value:10000,applied:10000,invoiceAmount:2000,realized:0,settlementRateRef:'EU'});
  assert.equal(maxAdvanceAllocation(sar,eur,rates,day,{paymentRateRef:'USD-S'}),null);
  const smallBill = row('D','USD',2,1,4);
  const max = maxAdvanceAllocation(sar,smallBill,rates,day);
  assert.equal(max.amount,4);
  assert.equal(max.invoiceAmount,1);
  // 5 halalas also round to one cent, but would overdraw the fair equivalent.
  assert.equal(crossAdvanceAllocation(sar,smallBill,5,rates,day),null);
  const coarse = maxAdvanceAllocation(usd,sar,rates,start);
  assert.deepEqual([coarse.amount,coarse.invoiceAmount],[2666,9998]);
  assert.equal(crossAdvanceAllocation(usd,sar,2667,rates,start),null);
});

test('Direct conversion between three and zero decimals does not round through halalas',()=>{
  const quotes = [quote('K','KWD','12.5'),quote('J','JPY','0.025')];
  const a = row('A','KWD',3,3,4), i = row('I','JPY',0,2,5);
  assert.deepEqual(crossAdvanceAllocation(a,i,1,quotes,day),{
    value:1,applied:3,realized:-2,invoiceAmount:1,paymentRateRef:'K',settlementRateRef:'J'});
  assert.deepEqual(maxAdvanceAllocation(a,i,quotes,day),{
    amount:3,value:4,applied:5,realized:-1,invoiceAmount:2,paymentRateRef:'K',settlementRateRef:'J'});
  assert.equal(crossAdvanceAllocation({...a,balance:1},i,2,quotes,day),null);
  assert.equal(crossAdvanceAllocation(a,{...i,balance:1},1,quotes,day),null);
  assert.equal(crossAdvanceAllocation(a,i,1,[quote('K','KWD','1'),quotes[1]],day),null);
});

test('Partial matches stay available when the nominal limit rounds away the final book halala',()=>{
  const cash = row('A','SAR',2,99,99), yen = row('J','JPY',0,100,4);
  const quotes = [quote('JPY-R','JPY','0.01')];
  for (const [advance,bill] of [[cash,yen],[yen,cash]]) {
    const state = {month:'2026-02',fx:{rates:quotes},collections:{advances:[advance]},invoices:[bill]};
    assert.equal(crossAdvanceAllocation(advance,bill,99,quotes,day),null);
    assert.equal(crossAdvanceAllocation(advance,bill,88,quotes,day),null);
    assert.equal(crossAdvanceAllocation(advance,bill,80,quotes,day).invoiceAmount,80);
    const price = maxAdvanceAllocation(advance,bill,quotes,day);
    assert.deepEqual([price.amount,price.invoiceAmount],[87,87]);
    assert.equal(advance===yen ? price.value : price.applied,3);
    assert.deepEqual(matchableAdvances(state),new Set([advance.ref]));
    const proposals = proposedMatches(state);
    assert.deepEqual(proposals.map(p=>[p.amount,p.invoiceAmount]),[[87,87]]);
    assert.equal(priceMatches(state,proposals).realized,price.realized);
  }
});

test('Suggested maximum agrees with representable manual amounts despite rounding of either ledger',()=>{
  for (let source=1;source<=8;source++) for (let target=1;target<=8;target++) {
    for (const book of [1,2,4,15]) {
      const a = row('A','USD',2,source,book), b = row('B','EUR',2,target,book);
      let max = null;
      for (let n=1;n<=source;n++) {
        const match = crossAdvanceAllocation(a,b,n,rates,day);
        if (match) max = {amount:n,...match};
      }
      assert.deepEqual(maxAdvanceAllocation(a,b,rates,day),max);
    }
  }
});

test('Batch suggestions reserve exact currencies first, use remaining balances in due order and isolate parties',()=>{
  const state = {month:'2026-02',fx:{rates},collections:{advances:[usd,{...sar,date:day}]},invoices:[
    {...eur,ref:'I2',dueDate:'2026-01-20'}, {...sar,ref:'DOMESTIC'},
    {...eur,ref:'I1',foreign:{...eur.foreign,balance:6000},balance:30000,dueDate:'2026-01-10'},
    {...eur,ref:'WRONG-PARTY',partyKey:'other'}, {...eur,ref:'FUTURE',date:'2026-03-01'},
    {...eur,ref:'WRONG-SIDE',side:'ap'},
  ]};
  const original = structuredClone(state);
  const list = proposedMatches(state);
  assert.deepEqual(list.map(p=>[p.transactionRef,p.invoice,p.amount,p.invoiceAmount]),[
    ['C','DOMESTIC',10000,undefined], ['A','I1',7500,6000], ['A','I2',2500,2000],
  ]);
  assert.deepEqual(list[1],{transactionRef:'A',invoice:'I1',party:'P',dueDate:'2026-01-10',
    amount:7500,currency:'USD',precision:2,invoiceAmount:6000,invoiceCurrency:'EUR',invoicePrecision:2,
    paymentRateRef:'USD-S',settlementRateRef:'EU'});
  assert.deepEqual(priceMatches(state,list),{value:47500,applied:50000,realized:-2500});
  assert.deepEqual(priceMatches(state,[list[2]]),{value:9375,applied:10000,realized:-625});
  assert.deepEqual(matchableAdvances(state,day),new Set(['A','C']));
  for (const changed of [{invoiceCurrency:'CHF'},{precision:3},{invoiceAmount:30},{paymentRateRef:'USD-B'}])
    assert.equal(priceMatches(state,[{...list[1],...changed}]),null);
  assert.deepEqual(state,original);
  const early = proposedMatches(state,false,start);
  assert.equal(early.length,1);
  assert.equal(early[0].paymentRateRef,'OLD');
  assert.equal(early[0].invoiceCurrency,'SAR');
  assert.equal(proposedMatches({...state,fx:{rates:[]}}).length,1);
});
