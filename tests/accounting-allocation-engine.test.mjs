import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, FarmError, normalizeEvent } from '../lib/engine.mjs';

const date = '2026-01-01', due = '2026-01-20', later = '2026-02-02';
const event = (type, ref, fields = {}) => ({ type, ref, date, ...fields });
const ledger = (events, month = '2026-02', baseCurrency = 'SAR') => compute({
  start: date, mode: 'live', events, items: [], barns: [], locations: [], baseCurrency,
}, month);
const cash = event('clearance', 'C1', { transactionRef:'JV', cashAccount:'111', lineNo:3 });
const fx = event('fx_clearance', 'F1', { transactionRef:'BUY', fxAccount:'W' });
const cheque = event('cheque_clearance', 'Q1', { transactionRef:'CH', date:due });
const part = (e, allocatedAmount, overrides = {}) => ({ ...e, allocatedAmount, ...overrides });

test('Explicit allocations require positive integer account minor units and a server-only signed snapshot', () => {
  for (const e of [cash, fx, cheque]) {
    for (const amount of [0, -1, 0.5, '1', null, [], {}, true, Infinity, Number.MAX_SAFE_INTEGER + 1])
      assert.throws(() => normalizeEvent(part(e, amount)), FarmError);
    const normalized = normalizeEvent(part(e, 1, {postedBankAmount:-25}));
    assert.equal(normalized.allocatedAmount, 1);
    assert(!Object.hasOwn(normalized, 'postedBankAmount'));
    assert.deepEqual(normalizeEvent(normalized), normalized);
    assert(!Object.hasOwn(normalizeEvent(e), 'allocatedAmount'));
  }
  for (const e of [fx, cheque]) assert.throws(() => normalizeEvent({...e,lineNo:1}), FarmError);
});

test('Partial cash allocations track each repeated line across month boundaries, reversal and undo', () => {
  const journal = event('journal','JV',{note:'دفعتان',lines:[
    {account:'111',debit:'1.001'}, {account:'213',credit:'2.002'}, {account:'111',debit:'1.001'},
  ]});
  const reverse = event('reverse_journal','RV',{journalRef:'JV',date:due,note:'عكس'});
  const first = part(cash, 1000, {postedBankAmount:1001});
  const other = {...cash, ref:'C2', lineNo:1};
  const last = part(cash, 1, {ref:'C3', date:later, postedBankAmount:1001});
  const withdrawal = part(cash, 600, {ref:'C4', date:due, transactionRef:'RV', postedBankAmount:-1001});
  const data = [journal, reverse, first, other, last, withdrawal];
  const report = (events, month) => ledger(events, month, 'KWD');
  assert.deepEqual(report(data, '2026-01').clearances.map(c=>[c.ref,c.lineNo,c.allocatedAmount]),
    [['C1',3,1000],['C2',1,undefined],['C4',3,600]]);
  const result = report(data);
  assert.deepEqual(result.balances,report([journal,reverse]).balances);
  assert.deepEqual(result.journal,report([journal,reverse]).journal);
  assert.deepEqual(result.clearances.map(c=>c.ref),['C1','C2','C4','C3']);
  assert.throws(() => report([...data, part(cash, 1, {ref:'EXTRA',date:later})]), FarmError);
  for (const patch of [{allocatedAmount:2},{allocatedAmount:undefined},{postedBankAmount:-1001},
    {postedBankAmount:1000},{lineNo:undefined},{lineNo:2},{ref:'C1'}])
    assert.throws(() => report([journal,first,{...last,...patch}]), FarmError);
  assert.throws(() => report([journal, {...cash,ref:'FULL',date:later},first]), FarmError);
  assert.throws(() => report([{...journal,date:due},first]), FarmError);
  assert.throws(() => report([{...journal,voided:true},first]), FarmError);
  const revised = report(data.map(e=>e===first ? {...e,voided:true} : e).concat({...first,ref:'C5',date:later}));
  assert.deepEqual(revised.clearances.map(c=>c.ref),['C2','C4','C3','C5']);
});

const opening = event('open_cash','OPEN',{amount:1000});
const wallet = (currency, precision, units, fxRate) => [
  opening,
  event('fx_account','W',{currency,precision,fxName:'Wallet'}),
  event('fx_rate','RATE',{currency,fxRate,purpose:'market'}),
  event('fx_buy','BUY',{fxAccount:'W',cashAccount:'111',rateRef:'RATE',units}),
];

test('Wallet allocations use account precision, close only at zero, and can be undone out of order', () => {
  for (const [currency, precision, units, rate, amount] of [
    ['JPY',0,'101','0.025',101], ['USD',2,'1.01','3.75',101], ['KWD',3,'1.001','12.2',1001],
  ]) {
    const base = wallet(currency,precision,units,rate);
    const first = part(fx,amount-1,{postedBankAmount:amount});
    const last = part(fx,1,{ref:'F2',date:later,postedBankAmount:amount});
    const events = [...base,last,first];
    const movement = (e,m) => ledger(e,m).fx.movements[0];
    const partial = movement(events,'2026-01');
    assert.equal(partial.clearance,undefined);
    assert.deepEqual([partial.allocatedAmount,partial.remainingAmount],[amount-1,1]);
    const full = movement(events);
    assert.deepEqual(full.clearance,{ref:'F2',date:later});
    assert.deepEqual([full.allocatedAmount,full.remainingAmount],[amount,0]);
    assert.deepEqual(full.allocations,[
      {ref:'F1',date,allocatedAmount:amount-1},{ref:'F2',date:later,allocatedAmount:1},
    ]);
    const reopened = movement([...base,last,{...first,voided:true}]);
    assert.deepEqual([reopened.clearance,reopened.allocatedAmount,reopened.remainingAmount],[undefined,1,amount-1]);
    assert.deepEqual(ledger(events).balances,ledger(base).balances);
    assert.deepEqual(ledger(events).fx.accounts,ledger(base).fx.accounts);
    for (const patch of [{allocatedAmount:2},{allocatedAmount:undefined},{fxAccount:'OTHER'},{postedBankAmount:-amount}])
      assert.throws(() => ledger([...base,first,{...last,...patch}]),FarmError);
  }
});

const bill = event('open_due','INV',{direction:'ap',amount:'100',party:'Seller'});
const payment = event('pay','PAY',{invoice:'INV',amount:'10',withholdingRate:'7.5'});
const profile = event('bank_profile','BANK',{name:'Bank',accountTail:'0017',accountType:'Current'});
const template = event('cheque_template','PRINT',{name:'Cheque',width:175,height:80,dateLeft:10,dateTop:10,
  payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27});
const issue = event('cheque_issue','CH',{paymentRef:'PAY',templateRef:'PRINT',payee:'Seller',chequeNo:'007',chequeDate:due});

test('A foreign cheque and the wallet share one net allowance after withholding and enforce the due date', () => {
  const base = [...wallet('JPY',0,'1000','0.025'),bill,
    {...payment,fxAccount:'W',paymentRateRef:'RATE'},{...profile,fxAccount:'W'},template,issue];
  const first = part(cheque,350,{postedBankAmount:-370});
  const last = part(cheque,20,{postedBankAmount:-370,ref:'Q2',date:later});
  const before = ledger(base);
  for (const [entries, remaining] of [[[first],20],[[first,last],0],[[{...first,voided:true},last],350]]) {
    const state = ledger([...base,...entries]);
    const [check] = state.banking.cheques;
    const leg = state.fx.movements.find(m=>m.ref==='PAY');
    assert.equal(check.paymentNet,370);
    assert.equal(check.remainingAmount,remaining);
    assert.equal(leg.remainingAmount,remaining);
    assert.equal(leg.allocatedAmount,370-remaining);
    assert.deepEqual(leg.allocations,check.allocations);
    assert.equal(leg.clearance?.ref,remaining ? undefined : 'Q2');
    assert.equal(check.clearance?.ref,leg.clearance?.ref);
    assert.deepEqual(state.journal,before.journal);
    assert.deepEqual(state.collections,before.collections);
  }
  for (const entries of [
    [{...first,date}], [first,{...last,allocatedAmount:21}], [first,{...last,allocatedAmount:undefined}],
    [{...first,postedBankAmount:-925}], [part(fx,10,{transactionRef:'PAY',date:due})],
    [first,part(fx,10,{transactionRef:'PAY',date:later})],
  ]) assert.throws(()=>ledger([...base,...entries]),FarmError);
});

test('A base currency cheque uses its cash leg for new partial matches and preserves prior full matches', () => {
  const base = [opening,bill,payment,{...profile,cashAccount:'111'},template,issue];
  const row = event('clearance','CASH',{cashAccount:'111',transactionRef:'PAY'});
  assert.deepEqual(ledger([...base,row]).clearances,[{ref:'CASH',date,cashAccount:'111',transactionRef:'PAY'}]);
  assert.throws(()=>ledger([...base,part(row,300)]),FarmError);
  const first = part(row,300,{date:due,postedBankAmount:-925});
  const last = part(row,625,{ref:'LAST',date:later});
  assert.deepEqual(ledger([...base,first,last]).clearances.map(c=>c.allocatedAmount),[300,625]);
  assert.throws(()=>ledger([...base,first,{...last,allocatedAmount:626}]),FarmError);
});
