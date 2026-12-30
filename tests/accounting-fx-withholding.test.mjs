import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, FarmError, normalizeEvent, TYPES } from '../lib/engine.mjs';
import { render as credit } from '../public/accounting-credit.js';
import { open, render } from '../public/accounting-collections.js';

const date = m => '2026-0'+m+'-01';
const event = (type,ref,fields,m=1) => ({type,ref,date:date(m),...fields});
const report = (events,m=4) => compute({events,start:date(1),mode:'live',barns:[],
  items:[{code:'F01',group:'feed',name:'Feed'}],locations:[{code:'MAIN'}]},date(m).slice(0,7));
const account = (ref,currency='USD',precision=2) => event('fx_account',ref,{fxName:'Wallet '+ref,currency,precision});
const quote = (ref,m,fxRate,currency='USD',purpose='market') => event('fx_rate',ref,{fxRate,currency,purpose},m);
const buy = (ref,fxAccount,units,rateRef='JAN') => event('fx_buy',ref,{fxAccount,units,rateRef,cashAccount:'111'});
const cash = event('open_cash','CASH',{amount:'1000'});
const purchase = event('purchase','BILL',{party:'<Vendor>',price:'375',qty:'1',item:'F01',location:'MAIN'});
const payment = event('pay','PAY',{invoice:'BILL',fxAccount:'USD1',amount:'375',paymentRateRef:'JAN',withholdingRate:'10'});
const funds = [cash,account('USD1'),account('USD2'),quote('JAN',1,'3.75'),buy('A','USD1','120'),buy('B','USD2','10')];
const base = [...funds,purchase,payment];
const remit = (ref,m,amount,fxAccount,paymentRateRef) => event('remit_tax',ref,{transactionRef:'PAY',amount,
  ...(fxAccount ? {fxAccount,paymentRateRef} : {cashAccount:'111'})},m);
const first = [...base,quote('FEB',2,'4'),event('fx_revalue','MARK',{fxAccount:'USD1',rateRef:'FEB'},2),
  remit('R1',2,'3.33','USD1','FEB')];
const second = [...first,remit('R2',3,'3.75')];
const complete = [...second,quote('APR',4,'3.5','USD','buy'),remit('R3',4,'5.67','USD2','APR')];

test('Withholding follows the payment currency on SAR and cross-currency supplier bills',() => {
  const ledger = report(base);
  const w = ledger.collections.withheld[0];
  assert.deepEqual([w.fxAccount,w.paymentCurrency,w.paymentPrecision,w.paymentRateRef,w.paymentFxRate],
    ['USD1','USD',2,'JAN','3.75']);
  assert.deepEqual([w.amount,w.tax,w.net,w.balance],[37500,3750,33750,3750]);
  assert.deepEqual([w.paymentAmount,w.paymentTax,w.paymentNet,w.paymentBalance],[10000,1000,9000,1000]);
  assert.equal(ledger.balances.WH1,-3750);
  assert.equal(ledger.invoices[0].balance,0);
  assert.equal(ledger.fx.accounts[0].units,30000);
  const cross = report([...funds,account('EUR1','EUR'),quote('EU',1,'4.125','EUR'),
    {...purchase,price:'100',invoiceRateRef:'EU'},{...payment,amount:'100',settlementRateRef:'EU'}]);
  const tax = cross.collections.withheld[0];
  assert.equal(cross.invoices[0].foreign.currency,'EUR');
  assert.equal(tax.paymentCurrency,'USD');
  assert.equal(tax.paymentAmount,11000);
  assert.equal(tax.paymentTax,1100);
  assert.equal(tax.tax,4125);
});

test('Partial remittances across wallets and SAR clear both amounts at their own rates and release revaluation',() => {
  for (const e of complete) assert.deepEqual(normalizeEvent(normalizeEvent(e)),normalizeEvent(e));
  const feb = report(first), march = report(second), done = report(complete);
  assert.deepEqual(report(complete,2).collections,feb.collections);
  assert.deepEqual([feb.collections.withheld[0].paymentBalance,feb.collections.withheld[0].balance],[667,2501]);
  assert.equal(feb.balances.WH1,-2501);
  assert.equal(feb.fx.movements.at(-1).revaluation,-83);
  assert.equal(march.collections.withheld[0].paymentBalance,567);
  assert.equal(march.balances.WH1,-2126);
  assert.deepEqual(done.collections.remittances.map(r=>[r.ref,r.transactionRef,r.paymentCurrency,r.paymentAmount,
    r.originalAmount,r.originalCurrency,r.applied,r.value,r.realized]),[
    ['R1','PAY','USD',333,333,'USD',1249,1332,-83],
    ['R2','PAY','SAR',375,100,'USD',375,375,0],
    ['R3','PAY','USD',567,567,'USD',2126,1985,141],
  ]);
  assert.equal(done.collections.withheld[0].paymentBalance,0);
  assert.equal(done.collections.withheld[0].balance,0);
  assert.equal(done.balances.WH1,0);
  assert.equal(done.fx.accounts[1].units,4330);
  assert.equal(done.report.cash,report(base).report.cash-375);
  assert.deepEqual(done.journal.filter(j=>j.ref.startsWith('R')).map(j=>j.lines.find(l=>l.account==='WH1').debit),
    [1249,375,2126]);
  assert.throws(()=>report([...complete,remit('R4',4,'0.01')]),FarmError);
});

test('Three-decimal wallets retain payment precision and allocate the cumulative halala',() => {
  const events = [cash,account('KWD','KWD',3),quote('Q',1,'11.4','KWD'),buy('BUY','KWD','1','Q'),
    {...purchase,price:'1',invoiceRateRef:'Q'},
    {...payment,amount:'1',fxAccount:'KWD',paymentRateRef:'Q',settlementRateRef:'Q'},
    remit('A',1,'0.033','KWD','Q'),remit('B',1,'0.033','KWD','Q'),remit('C',1,'0.034','KWD','Q')];
  const ledger = report(events);
  assert.deepEqual(ledger.collections.remittances.map(r=>[r.paymentAmount,r.applied]),[[33,38],[33,37],[34,39]]);
  assert.equal(ledger.balances.WH1,0);
  assert.equal(ledger.fx.accounts[0].units,0);
});

test('Remittance rejects wrong accounts or quotes, overpayment, incompatible precision and one-sided rounding',() => {
  const tax = remit('R',1,'1','USD1','JAN');
  for (const invalid of [
    {...tax,cashAccount:'111'}, {...tax,settlementRateRef:'JAN'}, {...tax,paymentRateRef:''},
    {...tax,amount:'0'}, {...tax,amount:'1.001'}, {...tax,amount:'10.01'},
    {...tax,transactionRef:'BILL'}, {...tax,fxAccount:'missing'}, {...tax,paymentRateRef:'missing'},
    {...tax,paymentRateRef:'FEB'}, {...tax,paymentRateRef:'SELL'}, {...tax,fxAccount:'EUR',paymentRateRef:'EU'},
    {...tax,paymentRateRef:'EU'}, {...tax,fxAccount:'EMPTY'},
    remit('R',1,'0.01'),remit('R',1,'37.49'),remit('R',1,'37.51'),{...remit('R',1,'1'),paymentRateRef:'JAN'},
  ]) assert.throws(()=>report([...base,account('EMPTY'),account('EUR','EUR'),quote('EU',1,'4','EUR'),
    quote('SELL',1,'4','USD','sell'),quote('FEB',2,'4'),invalid]),FarmError,JSON.stringify(invalid));
  const local = {...payment,fxAccount:'',cashAccount:'111',paymentRateRef:''};
  assert.throws(()=>report([...funds,purchase,local,tax]),FarmError);
  const unlink = event('unlink_payment','UNDO',{transactionRef:'PAY',invoice:'BILL',note:'test'});
  const detached = report([...base,unlink]);
  assert.equal(detached.collections.advances[0].balance,37500);
  assert.equal(detached.collections.withheld[0].paymentBalance,1000);
  assert.equal(detached.balances.WH1,-3750);
  assert.deepEqual(detached.fx.movements,report(base).fx.movements);
  assert.throws(()=>report([...base,unlink,{...tax,transactionRef:'UNDO'}]),FarmError);
});

function screen(events,m) {
  const state = {...report(events,m),events,mode:'live',name:'<Farm>',closedThrough:''};
  const E = value => String(value).replaceAll('<','&lt;');
  const ctx = {state,month:date(m).slice(0,7),view:'tax-withholding',today:()=>date(m),tr:key=>key,TYPE:TYPES,
    E,M:n=>(n/100).toFixed(2),F:(n,d)=>n.toFixed(d),link:()=>'',eventBtn:()=>'',metrics:()=>'',btn:(_,a)=>a,
    panel:(title,hint,body)=>title+' '+hint+' '+body,table:(_,rows)=>JSON.stringify(rows),list:JSON.stringify,
    csv:(_,heads,rows)=>{for (const row of rows) assert.equal(row.length,heads.length);return rows;},
    dialog:(_,__,html)=>{ctx.html=html;}};
  return ctx;
}

test('Supplier summary carries the original denomination across periods and separates exchange differences',() => {
  const ctx = screen(second,3);
  const view = 'supplier-withholding-summary';
  const monthly = m=>credit({...ctx,month:date(m).slice(0,7),view},true);
  assert.deepEqual(monthly(1)[0],['<Vendor>','USD',0,100,10,0,10,0,375,37.5,0,37.5]);
  assert.deepEqual(monthly(2)[0],['<Vendor>','USD',10,0,0,3.33,6.67,37.5,0,0,12.49,25.01]);
  assert.deepEqual(monthly(3)[0],['<Vendor>','USD',6.67,0,0,1,5.67,25.01,0,0,3.75,21.26]);
  assert.match(credit({...ctx,view}),/25\.01.*3\.75.*21\.26/);
  assert.match(render(ctx),/acc-collections-remit_tax.*acc-collections-certificate/);
  assert.doesNotMatch(render({...screen(complete,4)}),/acc-collections-remit_tax/);
  assert.match(render({...screen(base,1),view:'unreconcile-payment'}),/acc-collections-unlink_payment/);
  const unlink = event('unlink_payment','UNDO',{transactionRef:'PAY',invoice:'BILL',note:'test'},3);
  const detached = screen([...second,unlink],3);
  assert.doesNotMatch(render({...detached,view:'unreconcile-payment'}),/acc-collections-unlink_payment/);
  assert.match(render(detached),/فُك الارتباط/);
  open(detached,'acc-collections-certificate','PAY');
  assert.match(detached.html,/فُك الارتباط/);
  assert.match(render({...screen([...funds,purchase,{...payment,withholdingRate:''}],1),view:'unreconcile-payment'}),
    /acc-collections-unlink_payment/);
  assert.ok(render(ctx,true)[0].includes('USD'));
  open(ctx,'acc-collections-certificate','PAY');
  assert.match(ctx.html,/USD.*100\.00.*10\.00.*90\.00.*4\.33.*5\.67/);
  assert.match(ctx.html,/R1.*3\.33 USD.*12\.49.*-0\.83/);
  assert.doesNotMatch(ctx.html,/<Farm>|<Vendor>|undefined/);
});

test('The same supplier can have several payment currencies without mixing original balances',()=>{
  const state = screen([...base,{...purchase,ref:'LOCAL',price:'100'},
    event('pay','LOCAL-PAY',{invoice:'LOCAL',amount:'100',cashAccount:'111',withholdingRate:'5'})],1);
  const ctx = {...state,view:'supplier-withholding-summary'};
  const csv = credit(ctx,true);
  assert.deepEqual(csv.map(row=>[row[0],row[1],row[6],row[11]]),
    [['<Vendor>','USD',10,37.5],['<Vendor>','SAR',5,5]]);
  assert.match(credit(ctx),/475\.00.*42\.50/);
});
