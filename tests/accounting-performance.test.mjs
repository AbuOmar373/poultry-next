import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, TYPES } from '../lib/engine.mjs';
import { menu, render } from '../public/accounting-performance.js';

const start = '2026-01-01';
const event = (type, ref, data, date = start) => ({ type, ref, date, ...data });
const stock = { item: 'F', location: 'MAIN' };
const party = '<Store>';
const events = [
  event('capital', 'C', { amount: '500' }),
  event('purchase', 'PO', { ...stock, party: 'X', qty: '10', price: '10', dueDate: '2026-01-25' }),
  event('sale', 'I', { ...stock, party, product: 'item', qty: '8', price: '20', dueDate: '2026-04-30' }),
  event('pay', 'P', { invoice: 'PO', amount: '50', withholdingRate: '10' }, '2026-01-05'),
  event('receive', 'R', { invoice: 'I', amount: '45' }, '2026-01-05'),
  event('unlink_payment', 'U', { transactionRef: 'R', invoice: 'I', note: 'Apply part' }, '2026-01-06'),
  event('allocate_advance', 'A', { transactionRef: 'U', invoice: 'I', amount: '30' }, '2026-02-02'),
  event('refund_advance', 'RA', { transactionRef: 'U', cashAccount: '111', amount: '15' }, '2026-02-03'),
  event('receive', 'R2', { invoice: 'I', amount: '80' }, '2026-02-12'),
  event('return_item', 'RT', { invoice: 'I', qty: '1', note: 'damage', cashAccount: '111', refundAmount: '20' }, '2026-03-01'),
];
const state = { start, events, mode: 'demo',
  ...compute({ start, events, items: [{ code: 'F', group: 'feed' }], locations: [{ code: 'MAIN' }], barns: [] }, '2026-03') };

function run(view, params, csv = true, data = state) {
  const E = v => String(v).replaceAll('<', '&lt;');
  return render({ state:data, view, TYPE: TYPES, month: data.month, monthName: String,
    today: () => '2026-03-10', tr: String, E, F: String, M: String, params: new URLSearchParams(params),
    link: (_, title) => E(title), btn: E, panel: (...args) => args.join(' '), table: (h, rows) => JSON.stringify(rows),
    csv: (_, heads, rows) => {
      for (const row of rows) assert.equal(row.length, heads.length);
      return rows;
    },
  }, csv);
}

test('Payment periods use settlement dates, separate withholding and avoid duplicate advances and refunds', () => {
  const rows = run('payment-period', { period: 'all' });
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.find(r => r[1] === 'P').slice(7), [4, -20, 'حتى ٣٠ يومًا', 50, 45, 5]);
  assert.deepEqual(rows.find(r => r[1] === 'A').slice(7), [32, -87, '٣١–٦٠ يومًا', 30, 0, 0]);
  assert.deepEqual(run('payment-period', { period: 'all', side: 'ar' }).at(-1).slice(-3), [90, 60, 0]);
  assert.deepEqual(run('payment-period').at(-1).slice(-3), [-20, -20, 0]);
  assert.deepEqual(run('sales-payment-summary', { period: 'all' })[0], [party, 1, 160, 20, 80, 30, 20, 90, 50]);
  assert.deepEqual(run('sales-payment-summary'), []);
});

test('Wallet receipts and payments stay separate from SAR cash and signed value notes adjust the balance only', () => {
  const feb = '2026-02-01';
  const docs = [
    event('fx_account','USD',{currency:'USD',fxName:'Dollar'}),
    event('fx_rate','JAN',{currency:'USD',purpose:'market',fxRate:'3.75'}),
    event('purchase','P',{...stock,qty:'1',price:'40',party:'Supplier',invoiceRateRef:'JAN'}),
    event('sale','S',{...stock,product:'item',qty:'1',price:'100',taxRate:'15',party,invoiceRateRef:'JAN'}),
    event('credit_note','CR',{invoice:'S',amount:'20',note:'Discount'}),
    event('debit_note','DR',{invoice:'S',amount:'10',note:'Adjustment'}),
    event('fx_rate','FEB',{currency:'USD',purpose:'market',fxRate:'4'},feb),
    event('receive','W-IN',{invoice:'S',amount:'40',fxAccount:'USD',settlementRateRef:'FEB'},feb),
    event('receive','CASH',{invoice:'S',amount:'10',cashAccount:'111',settlementRateRef:'FEB'},feb),
    event('pay','W-OUT',{invoice:'P',amount:'20',fxAccount:'USD',settlementRateRef:'FEB'},feb),
  ];
  const data = {start,events:docs,mode:'demo',
    ...compute({start,events:docs,items:[{code:'F',group:'feed'}],locations:[{code:'MAIN'}],barns:[]},'2026-02')};
  const receipts = run('sales-payment-summary',{period:'all'},true,data);
  assert.deepEqual(receipts[0],[party,1,431.25,0,-43.12,40,160,0,0,200,200.63,12.5]);
  assert.deepEqual(receipts[1].slice(1),receipts[0].slice(1));
  assert.deepEqual(run('sales-payment-summary',{},true,data),[]);
  assert.equal(data.report.receivables,20063);
  assert.equal(data.report.cash,4000);
  assert.deepEqual(run('payment-period',{side:'ar'},true,data).at(-1).slice(10),[187.5,40,0,160]);
  assert.deepEqual(run('payment-period',{side:'ap'},true,data).at(-1).slice(10),[75,0,0,80]);
  assert.deepEqual(run('payment-period',{},true,data).at(-1).slice(10),[262.5,40,0,240]);
  const taxed = [...docs.slice(0,-1),{...docs.at(-1),withholdingRate:'10'}];
  const paid = {start,events:taxed,mode:'demo',
    ...compute({start,events:taxed,items:[{code:'F',group:'feed'}],locations:[{code:'MAIN'}],barns:[]},'2026-02')};
  assert.deepEqual(run('payment-period',{side:'ap'},true,paid).at(-1).slice(10),[75,0,8,72]);
  assert.equal(run('receivables-summary',{},true,data)[0].at(-1),data.report.receivables/100);
  assert.equal(run('gross-net-profit',{},true,data).at(-1)[6],data.earnings/100);
});

test('Aging and gross/net profit subtotals match GL balances, escapes user text', () => {
  assert.deepEqual(run('receivables-summary')[0], [party, 1, 50, 0, 0, 0, 0, 0, state.report.receivables / 100]);
  assert.deepEqual(run('payables-summary')[0], ['X', 1, 0, 0, 0, 50, 0, 0, state.report.payables / 100]);
  assert.deepEqual(run('gross-net-profit').at(-1).slice(1), [140, 70, 70, 0, 0, state.earnings / 100]);
  assert.equal(run('gross-net-profit', { from: '2026-03' }).at(-1)[6], -10);
  for (const view of Object.keys(menu(String)[2]))
    assert.doesNotMatch(run(view, { period: 'all' }, false), /<Store>|undefined|NaN/);
});

test('اختيار حسابات مجمل الربح يغيّر التصنيف ويحفظ صافي النتيجة ومردودات الفترة', () => {
  const exclude = code => ({...state,chartOfAccounts:state.chartOfAccounts.map(a=>
    a.code===code ? {...a,includeInGross:false} : a)});
  const gross = (data,params={})=>run('gross-net-profit',params,true,data).at(-1).slice(1);
  assert.deepEqual(gross(exclude('518')),[140,0,140,0,70,state.earnings/100]);
  assert.deepEqual(gross(exclude('405')),[0,70,-70,140,0,state.earnings/100]);
  assert.deepEqual(gross(exclude('518'),{from:'2026-03'}),[-20,0,-20,0,-10,-10]);
});
