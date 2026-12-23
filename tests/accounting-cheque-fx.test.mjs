import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, FarmError, normalizeEvent } from '../lib/engine.mjs';
import { open, payload, render } from '../public/accounting-banking.js';

const date = '2026-01-01', next = '2026-01-02';
const event = (type,ref,fields) => ({type,ref,date,...fields});
function ledger(events) {
  const data = { start:date, mode:'demo', events, barns:[], locations:[{code:'MAIN',name:'Store'}],
    items:[{code:'F',group:'feed',name:'Feed',unit:'kg'}] };
  return { ...data, ...compute(data,'2026-01') };
}
const wallet = event('fx_account','111',{currency:'KWD',precision:3,fxName:'Current <K>'});
const rate = event('fx_rate','KD',{currency:'KWD',fxRate:'12.12',purpose:'market'});
const bank = event('bank_profile','BANK',{fxAccount:'111',name:'Bank <K>',accountTail:'0017',accountType:'Current'});
const template = event('cheque_template','PRINT',{name:'Cheque',width:175,height:80,dateLeft:10,dateTop:10,
  payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27});
const purchase = event('purchase','PO',{item:'F',location:'MAIN',qty:'1',price:'100',party:'Seller <X>',invoiceRateRef:'US'});
const payment = event('pay','PAID',{invoice:'PO',fxAccount:'111',amount:'10',withholdingRate:'5',
  settlementRateRef:'US',paymentRateRef:'KD'});
const cheque = event('cheque_issue','CH',{paymentRef:'PAID',templateRef:'PRINT',payee:'Seller <X>',
  chequeNo:'٠٠٧',chequeDate:next});
const base = [
  event('capital','CAP',{amount:'1000'}),
  wallet, rate, event('fx_buy','BUY',{fxAccount:'111',units:'10',cashAccount:'111',rateRef:'KD'}),
  event('fx_account','W',{currency:'USD',precision:2,fxName:'Dollars'}),
  event('fx_rate','US',{currency:'USD',fxRate:'3.75',purpose:'market'}),
  purchase,payment,bank,template,
];

test('USD payable paid in KWD produces exactly the net wallet cheque without another posting', () => {
  const before = ledger(base);
  const after = ledger([...base,{...cheque,fxAccount:'W',cashAccount:'111',paymentCurrency:'USD',
    paymentNet:99999,amount:'0.01',paymentRateRef:'US'}]);
  const [available] = before.banking.eligible, [issued] = after.banking.cheques;
  for (const row of [available,issued]) {
    assert.deepEqual([row.fxAccount,row.cashAccount,row.paymentCurrency,row.paymentPrecision],['111',undefined,'KWD',3]);
    assert.deepEqual([row.paymentAmount,row.paymentTax,row.paymentNet],[3094,155,2939]);
    assert.deepEqual([row.paymentRateRef,row.paymentFxRate,row.value],['KD','12.12',3562]);
    assert.equal(row.paymentNet,-after.fx.movements.at(-1).units);
    assert.equal(row.value,after.collections.withheld[0].net);
    assert.equal(row.paymentNet,after.collections.withheld[0].paymentNet);
  }
  assert.equal(issued.chequeNo,'007');
  assert.deepEqual(after.banking.eligible,[]);
  assert.deepEqual(after.journal,before.journal);
  assert.deepEqual(after.balances,before.balances);
  assert.deepEqual(after.fx,before.fx);
  assert.deepEqual(after.invoices,before.invoices);
  assert.deepEqual(after.collections,before.collections);
});

test('Numeric wallet reference and SAR ledger code have separate profiles and cheque books', () => {
  const cashProfile = {...bank,ref:'CASH',cashAccount:'111',fxAccount:undefined};
  const cashPayment = event('pay','PAY-SAR',{invoice:'PO',cashAccount:'111',amount:'10'});
  const cashCheque = {...cheque,ref:'CH-SAR',paymentRef:'PAY-SAR',chequeNo:'7'};
  assert.deepEqual(ledger([...base.filter(row=>row!==bank),cashProfile]).banking.eligible,[]);
  const both = ledger([...base,cashProfile,cashPayment,cheque,cashCheque]);
  assert.equal(both.banking.profiles.length,2);
  assert.deepEqual(both.banking.cheques.map(row=>row.paymentCurrency ?? 'SAR'),['KWD','SAR']);
  assert.equal(both.banking.cheques[1].value,3750);
  const second = {...payment,ref:'P2',date:next};
  const duplicate = {...cheque,ref:'CH2',date:next,paymentRef:'P2',chequeNo:'7'};
  assert.throws(()=>ledger([...base,cheque,second,duplicate]),/رقم الشيك مستخدم/);
  assert.throws(()=>ledger([...base,cheque,{...cheque,ref:'CH2',chequeNo:'8'}]),FarmError);
});

test('Profile and voucher must exist on the issue date and point to a single wallet', () => {
  assert.deepEqual(normalizeEvent(normalizeEvent(bank)),normalizeEvent(bank));
  for (const bad of [{...bank,cashAccount:'111'},{...bank,fxAccount:''}])
    assert.throws(()=>normalizeEvent(bad),FarmError);
  const without = (...omitted) => base.filter(row=>!omitted.includes(row));
  for (const wrong of [
    [bank], [bank,{...wallet,date:next}], [...base,{...bank,ref:'AGAIN'}],
    [...without(bank),{...bank,fxAccount:'W'},cheque],
    [...without(bank),{...bank,date:next},cheque],
    [...without(payment),{...payment,date:next},cheque],
    [...without(template),{...template,date:next},cheque],
    [...without(payment),cheque], [...base,{...cheque,paymentRef:'BUY'}],
  ]) assert.throws(()=>ledger(wrong),FarmError);
  const linked = payload({id:'acc-banking-profile'},{...bank,cashAccount:''})[1].event;
  assert.equal(linked.fxAccount,'111');
  assert.ok(!Object.hasOwn(linked,'cashAccount'));
});

function context(state,view) {
  const escape = s => String(s).replaceAll('<','&lt;');
  return { state,view,tr:s=>s,E:escape,M:n=>(n/100).toFixed(2),F:(v,d)=>v.toFixed(d),
    table:(heads,rows)=>[...heads,...rows.flat()].join(' '), panel:(title,sub,body)=>body,
    btn:escape,link:escape,csv:(_,heads,rows)=>rows.map(r=>Object.fromEntries(heads.map((h,i)=>[h,r[i]]))) };
}

test('The printed net, register, and export keep the payment denomination and the original quote', () => {
  const later = {...rate,ref:'LATER',date:next,fxRate:'13'};
  const state = ledger([...base,cheque,later]);
  const ctx = context(state,'cheque-register');
  const [exported] = render(ctx,true);
  assert.deepEqual([exported['صافي الشيك'],exported['رمز العملة'],exported['المقابل بالريال'],
    exported['مرجع سعر الصرف'],exported['سعر الصرف']],[2.939,'KWD',35.62,'KD','12.12']);
  assert.match(render(ctx),/2\.939 KWD.*35\.62/);
  assert.match(render({...ctx,view:'bank-profiles'}),/Current &lt;K>/);
  let print;
  ctx.dialog = (_,__,body) => { print = body; };
  open(ctx,'acc-banking-print','CH');
  assert.match(print,/data-cheque-amount[^>]+>2\.939 KWD</);
  assert.doesNotMatch(print,/3\.094|35\.62|<X>|NaN|undefined/);
  assert.match(print,/نموذج للتجربة/);
});

test('A SAR payable can issue a net cheque in a zero-decimal currency', () => {
  const events = [event('capital','C',{amount:'100'}),
    {...wallet,currency:'JPY',precision:0},{...rate,currency:'JPY',fxRate:'0.025'},
    event('fx_buy','BUY',{fxAccount:'111',cashAccount:'111',rateRef:'KD',units:'1000'}),
    {...purchase,invoiceRateRef:undefined},{...payment,settlementRateRef:undefined,withholdingRate:'7.5'},
    bank,template,cheque];
  const state = ledger(events);
  const [issued] = state.banking.cheques;
  assert.deepEqual([issued.paymentAmount,issued.paymentNet,issued.paymentTax,issued.value],[400,370,30,925]);
  assert.match(render(context(state,'cheque-register')),/>370 JPY<.*9\.25/);
});

const clear = event('cheque_clearance','CLR',{date:next,transactionRef:'CH',note:'Statement 42'});

test('Manual wallet cheque clearance records the bank date once and can be voided without moving funds', () => {
  const rows = [...base,cheque];
  const before = ledger(rows);
  const after = ledger([...rows,clear]);
  const {type,...record} = clear;
  assert.deepEqual(after.banking.cheques[0].clearance,record);
  assert.deepEqual(after.clearances,before.clearances);
  assert.deepEqual(after.journal,before.journal);
  const paymentMovement = after.fx.movements.find(row=>row.ref===payment.ref);
  assert.deepEqual(paymentMovement.clearance,{ref:clear.ref,date:clear.date});
  const expected = structuredClone(before.fx);
  expected.movements.find(row=>row.ref===payment.ref).clearance=paymentMovement.clearance;
  assert.deepEqual(after.fx,expected);
  assert.deepEqual(after.balances,before.balances);
  assert.equal(after.records.find(row => row.ref === clear.ref).value,0);
  const voided = [...rows,{...clear,voided:true}];
  assert.deepEqual(ledger(voided).banking,before.banking);
  const redone = ledger([...voided,{...clear,ref:'AGAIN',date:'2026-01-03'}]);
  assert.equal(redone.banking.cheques[0].clearance.ref,'AGAIN');
  const ui = state => ({...context(state,'cheque-register'),btn:(_,action,ref)=>action+'='+ref});
  assert.match(render(ui(before)),/acc-banking-clear=CH/);
  assert.doesNotMatch(render({...ui(before),today:()=>date,state:{...before,mode:'live'}}),/acc-banking-clear/);
  assert.doesNotMatch(render(ui(after)),/acc-banking-clear/);
  assert.match(render(ui(after)),/detail=CLR.*void=CLR/);
  assert.doesNotMatch(render(ui({...after,closedThrough:next})),/void=CLR/);
  const [exported] = render(ui(after),true);
  assert.equal(exported['تاريخ المطابقة'],next);
  assert.equal(exported['مرجع المطابقة'],'CLR');
  assert.deepEqual(payload({id:'acc-banking-clear'},record),['event',{event:{...record,type}}]);
});

test('Early, duplicate, missing and SAR cheque clearances are rejected', () => {
  const rows = [...base,cheque];
  for (const bad of [
    [...rows,{...clear,date}],
    [...rows,clear,{...clear,ref:'SECOND',date:'2026-01-03'}],
    [...rows,{...clear,transactionRef:payment.ref}],
    [...base,clear],
    [...base,{...cheque,date:'2026-01-03',chequeDate:'2026-01-03'},clear],
    [...base,{...cheque,voided:true},clear],
  ]) assert.throws(()=>ledger(bad),FarmError);
  const sar = [...base,{...bank,fxAccount:undefined,cashAccount:'111',ref:'CASH'},
    event('pay','PAY-SAR',{invoice:'PO',amount:'5',cashAccount:'111'}),{...cheque,paymentRef:'PAY-SAR'}];
  assert.throws(()=>ledger([...sar,clear]),FarmError);
  const cleared = ledger([...sar,event('clearance','SAR-CLR',{date:next,transactionRef:'PAY-SAR',cashAccount:'111'})]);
  const [row] = render(context(cleared,'cheque-register'),true);
  assert.equal(row['مرجع المطابقة'],'SAR-CLR');
  assert.equal(row['تاريخ المطابقة'],next);
});
