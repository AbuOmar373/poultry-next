import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compute, TYPES } from '../lib/engine.mjs';
import { accountingReport, exportAccountingReport } from '../public/accounting-reports.js';
import { analyticsView } from '../public/accounting-analytics.js';
import { bookView } from '../public/accounting-books.js';
import { render as setupView } from '../public/accounting-setup.js';

const referenceLedger = JSON.parse(readFileSync(new URL('./fixtures/reference-ledger.json', import.meta.url), 'utf8'));
const stateOf = (data) => ({ ...compute(data, '2026-06'), events: data.events, items: data.items });
const context = (state, filters) => ({
  state, params: new URLSearchParams(filters), tr: (key) => key, TYPE: TYPES,
  csv: (name, heads, rows) => {
    assert.ok(rows.every((row) => row.length === heads.length));
    return rows;
  },
});
const csv = (view, state, filters) => exportAccountingReport(view, context(state, filters));
const analysis = (view, state, filters) => analyticsView({ ...context(state, filters), view }, true);

test('تصدير روابط الضرائب يقتصر على قوالب العملية المحددة ويحافظ على العرض الشامل', () => {
  const operations = ['sale', 'purchase', 'pay'];
  const state = { setup: operations.map(appliesTo => ({
    type: 'tax_template', ref: appliesTo, name: appliesTo, appliesTo, percent: '5', date: '2026-06-01',
  })) };
  const rows = section => setupView({ ...context(state, section ? { section } : {}), view: 'tax-templates' }, true)
    .map(row => row[0]);
  assert.deepEqual(rows(), operations);
  assert.deepEqual(rows('sales-tax-template'), ['sale']);
  assert.deepEqual(rows('purchase-tax-template'), ['purchase']);
  assert.deepEqual(rows('tax-withholding-category'), ['pay']);
  const filtered = () => setupView({ ...context(state, {section:'tax-withholding-category',stRef:'missing'}), view:'tax-templates' }, true);
  assert.deepEqual(filtered(), []);
  state.accounts = {WH1:['استقطاع']};
  state.professional = [{kind:'tax-withholding-category',code:'CAT',name:'محلي',account:'WH1',basis:'net',
    rates:[{fromDate:'2026-01-01',toDate:'2026-12-31',rate:'5',group:'',singleThreshold:'0',cumulativeThreshold:'0'}]}];
  assert.deepEqual(rows('tax-withholding-category'), ['CAT']);
  assert.deepEqual(filtered(), []);
});

test('تفصل روابط الميزانية أهداف السنة عن حركة مراكز التكلفة الفعلية في الشهر', () => {
  const state = {
    accounts: { 401: ['بيع', 'income'], 501: ['تكلفة', 'expense'] },
    setup: [{ type: 'cost_center', ref: 'C1', name: 'المزرعة' }],
    budgets: ['2025-12', '2026-06'].map(code => ({
      code, lines: [{ account: '401', amount: 15000 }, { account: '501', amount: 8000 }],
    })),
    journal: [
      { date: '2026-05-01', center: 'C1', lines: [{ account: '401', debit: 0, credit: 9000 }] },
      { date: '2026-06-01', center: 'C1', lines: [{ account: '401', debit: 0, credit: 12000 }] },
      { date: '2026-06-05', lines: [{ account: '501', debit: 3500, credit: 0 }] },
    ],
  };
  const rows = section => bookView({ ...context(state, { section }), month: '2026-06', view: 'budget' }, true);
  assert.deepEqual(rows('monthly-distribution'), [['2026-06', 150, 80, 70]]);
  assert.deepEqual(rows('cost-center-allocation'), [['C1 · المزرعة', 120, 0, 120], ['غير موزع', 0, 35, -35]]);
});

test('Trial balance, general ledger and financial statements reconcile with the cost engine', () => {
  const state = stateOf(referenceLedger);
  const june = csv('trial-balance', state);
  const total = june.at(-1);
  const may = compute(referenceLedger, '2026-05');
  assert.equal(total[1], may.trialTotal / 100);
  assert.equal(total[1], total[2]);
  assert.equal(total[3], total[4]);
  assert.equal(total[5], state.trialTotal / 100);
  assert.equal(total[5], total[6]);
  assert.equal(june.find(([label]) => label.startsWith('501 ·'))[3], state.report.productionCost / 100);
  const ledger = csv('general-ledger', state);
  assert.deepEqual(ledger.at(-1).slice(5), total.slice(3));
  assert.ok(ledger.some((row) => row[1] === 'COGS-2026-06-F001'));
  const profit = csv('profit-and-loss', state);
  assert.deepEqual(profit.at(-1).slice(1), [state.report.result / 100, state.earnings / 100]);
  const balance = csv('balance-sheet', state);
  assert.deepEqual(balance.find(([label]) => label === 'إجمالي الأصول').slice(1), balance.at(-1).slice(1));
  assert.equal(balance.at(-1)[3], state.netAssets / 100);
  const cash = csv('cash-flow', state);
  assert.equal(cash.find(([label]) => label === 'صافي التغير')[3], state.report.cashChange / 100);
  assert.equal(cash.at(-1)[3], state.report.cash / 100);
  const comparison = csv('comparison', state, { from: '2026-05' });
  assert.equal(comparison.length, 3);
  assert.equal(comparison[1][4], (state.report.result - may.report.result) / 100);
  assert.equal(comparison.at(-1)[5], state.report.cash / 100);
});

const sample = {
  start: '2026-05-01', barns: [], items: [], locations: [],
  customAccounts: [{ code: '119', name: 'Bank <B>', group: 'asset', cash: true }],
  events: [
    { type: 'open_cash', ref: 'O1', date: '2026-05-01', amount: '100.05' },
    { type: 'journal', ref: 'J1', date: '2026-05-03', note: 'Transfer', lines: [
      { account: '111', credit: '40' }, { account: '119', debit: '40' },
    ] },
    { type: 'journal', ref: 'J2', date: '2026-05-04', note: 'Fee', lines: [
      { account: '119', credit: '0.05' }, { account: '513', debit: '0.05' },
    ] },
    { type: 'journal', ref: 'J3', date: '2026-06-02', note: 'Other <income>', lines: [
      { account: '119', debit: '80.01' }, { account: '406', credit: '80.01' },
    ] },
  ],
};

test('Opening documents, transfers and manual entries stay distinct over arbitrary month ranges', () => {
  const state = stateOf(sample);
  assert.equal(state.history[0].cashChange, -5);
  assert.throws(() => compute({ ...sample, events: [...sample.events, {
    type: 'clearance', date: '2026-06-04', ref: 'CLEAR', transactionRef: 'O1', cashAccount: '111',
  }] }, '2026-06'), /غير متاحة للمطابقة/);
  const filters = { from: '2026-05' };
  assert.deepEqual(csv('trial-balance', state, filters).at(-1).slice(1),
    [100.05, 100.05, 120.06, 120.06, 180.06, 180.06]);
  const cash = csv('cash-flow', state, filters);
  assert.equal(cash[0][3], 100.05);
  assert.deepEqual(cash.find(([label]) => label === 'صافي التغير').slice(1), [80.01, 0.05, 79.96]);
  assert.equal(cash.at(-1)[3], 180.01);
  const account = csv('general-ledger', state, { account: '119' });
  assert.deepEqual(account[0].slice(7), [39.95, 0]);
  assert.equal(account[1][1], 'J3');
  assert.deepEqual(account[1].slice(7), [119.96, 0]);
  assert.deepEqual(account.at(-1).slice(5), [80.01, 0, 119.96, 0]);
  assert.deepEqual(csv('profit-and-loss', state).at(-1).slice(1), [80.01, 79.96]);
  assert.deepEqual(csv('profit-and-loss', state, filters).at(-1).slice(1), [79.96, 79.96]);
  assert.deepEqual(csv('financial-ratios', state).map((row) => row[3]), [null, '100.00%', null, null, '0.00%', '0.00%']);
});

test('All financial views escape account names and notes and preserve the ledger drill-down period', () => {
  const state = stateOf(sample);
  const E = (s) => String(s).replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const ctx = {
    ...context(state, { from: '2026-05', account: '119' }),
    F: String, M: String, E, monthName: String,
    panel: (...parts) => parts.join(' '), table: (...parts) => JSON.stringify(parts),
    link: (view, label, params) => [view, E(label), params.account, params.from].join('|'),
    btn: (label) => E(label),
  };
  for (const view of ['general-ledger', 'trial-balance', 'cash-flow', 'profit-and-loss', 'balance-sheet',
    'financial-ratios', 'comparison']) {
    const html = accountingReport(view, ctx);
    assert.match(html, /data-acc-filter="from"/);
    assert.doesNotMatch(html, /<B>|<income>|undefined|NaN|Infinity/);
    if (view === 'general-ledger') {
      assert.match(html, /data-acc-filter="account"/);
      assert.ok(html.includes('general-ledger|119 · Bank &lt;B&gt;|119|2026-05'));
      assert.ok(html.includes('Other &lt;income&gt;'));
    }
  }
});

test('Flock profitability and item analysis use the actual egg count and allocated cost', () => {
  const state = stateOf(referenceLedger);
  const eggs = analysis('item-sales', state).find(([name]) => name === 'بيض');
  assert.equal(eggs[2], 21000);
  assert.equal(eggs[7], state.report.cogs / 100);
  assert.equal(analysis('profitability', state)[0][7], state.report.flocks[0].result / 100);
  const trends = analysis('invoice-trends', state);
  assert.equal(trends[0][5], 6); // Includes purchases of fixed assets and birds.
  assert.equal(trends.at(-2)[1], 4);
  assert.ok(analysis('ledger-health', state).every((row) => row[3] === 0));
  state.inventory[0].value += 25;
  assert.deepEqual(analysis('ledger-health', state).filter((row) => row[3] !== 0).map((row) => row.slice(3)),
    [[-0.25, 'فرق']]);
});

test('يعرض تقرير مبيعات الأصناف السماد بوحدة الصنف بعد التحويل دون حركة مستودع', () => {
  const data = structuredClone(referenceLedger);
  data.items.push({ code: 'MNR', name: 'سماد عضوي', unit: 'كجم', group: 'other',
    linkedToFlock: true, flockProduct: 'manure' });
  const sale = data.events.find(e => e.product === 'manure');
  delete sale.pack;
  Object.assign(sale, { manureItem: 'MNR', qty: '2', uom: 'كيس', factor: '20', stockQty: '40', price: '100' });
  const report = analysis('item-sales', stateOf(data));
  assert.deepEqual(report.find(([name]) => name === 'MNR · سماد عضوي').slice(1), [1, 40, 'كجم', 200, 0, 200, 0, 200]);
});

test('VAT, return dates and stock values stay consistent across tax, sales and purchase reports', () => {
  const stock = { item: 'M', location: 'L', taxRate: '15' };
  const state = stateOf({
    start: '2026-05-01', barns: [], locations: [{ code: 'L' }],
    items: [{ code: 'M', name: 'Material', unit: 'kg', group: 'feed' }],
    events: [
      { ...stock, type: 'purchase', ref: 'P', date: '2026-05-01', party: 'Supplier', qty: '100', price: '2' },
      { ...stock, type: 'sale', product: 'item', ref: 'S', date: '2026-05-02', party: 'Buyer', qty: '40', price: '5' },
      { type: 'return_item', ref: 'RS', invoice: 'S', qty: '5', date: '2026-06-02', note: 'Correction' },
      { type: 'return_item', ref: 'RP', invoice: 'P', qty: '10', date: '2026-06-03', note: 'Correction' },
      { type: 'journal', ref: 'J', date: '2026-06-04', note: 'Adjustment', lines: [
        { account: '113', debit: '0.15' }, { account: '519', credit: '0.15' },
      ] },
    ],
  });
  const all = { from: '2026-05' };
  assert.deepEqual(analysis('item-sales', state, all)[0].slice(1), [1, 35, 'kg', 175, 26.25, 201.25, 70, 105]);
  assert.deepEqual(analysis('item-purchases', state, all)[0].slice(1), [1, 90, 'kg', 180, 27, 207]);
  assert.deepEqual(analysis('item-sales', state)[0].slice(1), [0, -5, 'kg', -25, -3.75, -28.75, -10, -15]);
  assert.deepEqual(analysis('tax-register', state).at(-1).slice(-3), [-3.75, -2.85, -0.9]);
  assert.deepEqual(analysis('tax-register', state, all).at(-1).slice(-3), [26.25, 27.15, -0.9]);
  assert.deepEqual(analysis('invoice-trends', state)[1], ['2026-06', 0, 0, 28.75, -28.75, 0, 0, 23, -23]);
  assert.ok(analysis('ledger-health', state).every((row) => row[3] === 0));
});
