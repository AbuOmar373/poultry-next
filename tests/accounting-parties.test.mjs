import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compute, interpolate, TYPES } from '../lib/engine.mjs';
import { partyExport, partyView } from '../public/accounting-parties.js';
import { invoicePrint } from '../public/accounting-invoice.js';

const escape = (s) => String(s).replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const html = (...args) => args.join(' ');
const sum = (rows, key) => rows.reduce((total, row) => total + Math.round(row[key] * 100), 0);
const referenceLedger = JSON.parse(readFileSync(new URL('./fixtures/reference-ledger.json', import.meta.url)));
const data = { ...referenceLedger, ...compute(referenceLedger, '2026-06'), mode: 'live' };

function context(state, view, params) {
  return {
    state, view, month: state.month, params: new URLSearchParams(params), tr: interpolate, TYPE: TYPES,
    today: () => '2026-06-20', monthName: String, F: String, M: (amount) => (amount / 100).toFixed(2),
    E: escape, refText: escape, metrics: html, eventBtn: html, panel: (title, sub, body) => html(escape(title), sub, body),
    btn: (label, action, ref) => html(action, escape(ref)), link: (page, label) => html(page, escape(label)),
    pill: escape, table: (heads, rows) => html(...heads, ...rows.flat()), list: (rows) => html(...rows.flat()),
    csv(name, heads, rows) {
      assert.equal(name, view);
      assert.ok(!heads.includes(''));
      assert.equal(new Set(heads).size, heads.length);
      return rows.map((cells) => Object.fromEntries(heads.map((head, i) => [head, cells[i]])));
    },
  };
}

function report(state, view, params) {
  return partyExport(context(state, view, params));
}

test('Party statements, payment filters and opening and closing balances reconcile to the ledger', () => {
  const trial = report(data, 'party-trial-balance');
  for (const [page, side, key, amount] of [
    ['customers', 'ar', 'آخر المدة مدين', data.report.receivables],
    ['suppliers', 'ap', 'آخر المدة دائن', data.report.payables],
  ]) {
    assert.equal(sum(trial, key), amount);
    const parties = report(data, page);
    const name = side === 'ar' ? 'العميل' : 'الطرف';
    assert.equal(sum(parties, 'الباقي'), amount);
    const payments = report(data, 'payments', { side, period: 'all' });
    assert.equal(sum(payments, side === 'ar' ? 'قبض' : 'دفع'), sum(parties, 'المسدد'));
    for (const row of parties) {
      const statement = report(data, page, { party: row[name], period: 'month' });
      assert.equal(statement.at(-1)['الرصيد'], row['الباقي']);
      assert.equal(statement[0]['نوع الحركة'], 'رصيد افتتاحي');
    }
  }
  assert.equal(report(data, 'sales-invoices', { status: 'paid' }).length, 2);
  assert.equal(report(data, 'sales-invoices', { status: 'partial' })[0]['الفاتورة'], 'SL-002');
  assert.equal(report(data, 'sales-invoices', { status: 'unpaid' })[0]['الفاتورة'], 'SL-003');
  const html = partyView({ ...context(data, 'receivables', { status: 'overdue' }), today: () => '2026-06-30' });
  assert.match(html, /settle SL-002/);
  assert.doesNotMatch(html, /settle SL-003/);
});

test('Opening dues stay out of statement turnover for both the first month and all periods', () => {
  const start = '2026-05-10';
  const events = [
    { type: 'open_due', ref: 'AR', party: 'X', date: start, amount: '100.05', direction: 'ar' },
    { type: 'open_due', ref: 'AP', party: 'Y', date: start, amount: '30', direction: 'ap' },
    { type: 'receive', ref: 'R', invoice: 'AR', amount: '50.03', date: start },
    { type: 'pay', ref: 'P', invoice: 'AP', amount: '10', date: start },
  ];
  for (const [month, period] of [['2026-05', 'month'], ['2026-06', 'all']]) {
    const state = { start, events, ...compute({ ...referenceLedger, start, events }, month) };
    for (const [view, party, side, closing] of [
      ['customers', 'X', 'مدين', 50.02], ['suppliers', 'Y', 'دائن', 20],
    ]) {
      const [trial] = report(state, 'party-trial-balance', { party, period });
      const rows = report(state, view, { party, period });
      assert.equal(rows.length, 2);
      assert.equal(rows[0]['التاريخ'], start);
      assert.equal(rows[0]['نوع الحركة'], 'رصيد افتتاحي');
      assert.equal(rows[0]['الرصيد'], trial['أول المدة ' + side]);
      for (const key of ['مدين', 'دائن']) {
        assert.equal(rows[0][key], undefined);
        assert.equal(rows[1][key], trial[key]);
      }
      assert.equal(rows[1]['الرصيد'], closing);
    }
  }
});

test('Aging buckets use due dates, live cutoff, outstanding halalas and stable party keys', () => {
  const start = '2026-01-01';
  const dates = ['2026-02-19', '2026-02-20', '2026-03-22', '2026-04-21', '2026-05-21', '2026-06-20', '2026-06-21'];
  const events = dates.map((dueDate, i) => ({
    type: 'open_due', ref: 'I' + i, party: '<shop>', date: start, dueDate, amount: '100.05', direction: 'ar',
  }));
  events.push({ type: 'receive', ref: 'R', invoice: 'I0', amount: '50.03', date: '2026-06-12' });
  const state = {
    start, mode: 'live', events, ...compute({ start, events, barns: [], items: [], locations: [] }, '2026-06'),
  };
  for (const [i, inv] of state.invoices.entries()) inv.partyKey = i ? 'B' : 'A';
  const aging = report(state, 'receivables');
  assert.deepEqual(aging.map((row) => row['أيام التأخير']), [121, 120, 90, 60, 30, 0, 0]);
  assert.equal(new Set(aging.map((row) => row['العمر'])).size, 6);
  assert.equal(sum(aging, 'الباقي'), state.report.receivables);
  assert.equal(report(state, 'receivables', { status: 'overdue' }).length, 5);
  assert.equal(report(state, 'receivables', { party: 'A' })[0]['الباقي'], 50.02);
  assert.equal(report(state, 'customers').length, 2);
  const trial = report(state, 'party-trial-balance', { party: 'A', period: 'all' });
  assert.equal(trial[0]['أول المدة مدين'], 100.05);
  assert.equal(trial[0]['مدين'], 0);
  assert.equal(trial[0]['دائن'], 50.03);
  const rendered = partyView(context(state, 'customers', { party: 'A' }));
  assert.match(rendered, /&lt;shop> · I0/);
  assert.doesNotMatch(rendered, /<shop>/);
  assert.equal(report(state, 'receivables', { party: 'stale' }).length, 0);
});

test('Supplier statements retain dated asset adjustments and separate wages from purchases and taxes', () => {
  const start = '2026-05-01';
  const events = [
    { type: 'asset', ref: 'A', code: 'T', party: 'X', name: 'Truck', date: start, category: 'vehicle',
      amount: '500', residual: '0', lifeMonths: '60', barn: 'H01', readyNow: 'yes' },
    { type: 'asset_edit', ref: 'E', previousRef: 'A', asset: 'T', date: '2026-06-01', amount: '490' },
    { type: 'expense', ref: 'W', date: '2026-06-12', party: 'X', category: 'Wages', amount: '50', admin: 'yes', wages: 'yes' },
    { type: 'purchase', ref: 'P', date: '2026-06-14', item: 'F01', location: 'MAIN', party: 'X',
      qty: '10', price: '2.11', taxRate: '15' },
    { type: 'sale', ref: 'S', date: '2026-06-14', item: 'F01', location: 'MAIN', product: 'item',
      party: 'X', qty: '1', price: '0' },
  ];
  const state = { start, events, ...compute({ ...referenceLedger, start, events }, '2026-06') };
  const statement = report(state, 'suppliers', { party: 'X', period: 'month' });
  assert.equal(statement[0]['الرصيد'], 500);
  assert.equal(statement[1]['مدين'], 10);
  assert.equal(statement[1]['الفاتورة'], 'A');
  assert.equal(statement.at(-1)['الرصيد'], 564.27);
  const trial = report(state, 'party-trial-balance', { party: 'X' });
  assert.deepEqual(trial.map((row) => row['آخر المدة دائن']), [514.27, 50]);
  const purchase = report(state, 'purchase-invoices');
  assert.equal(purchase.length, 1);
  assert.equal(purchase[0]['الضريبة'], 3.17);
  assert.equal(purchase[0]['الإجمالي'], 24.27);
  assert.equal(report(state, 'expenses')[0]['الإجمالي'], 50);
  assert.equal(report(state, 'sales-invoices', { status: 'free' }).length, 1);
  assert.equal(report(state, 'customers').length, 0);
});

test('Returns reduce outstanding balances without appearing as cash payments on statements and printed invoices', () => {
  const start = '2026-05-01';
  const events = [
    { type: 'purchase', ref: 'PO', date: start, item: 'F01', location: 'MAIN', party: 'X',
      qty: '10', price: '2.11', taxRate: '15', freight: '2.55' },
    { type: 'sale', ref: 'SI', date: start, item: 'F01', location: 'MAIN', product: 'item',
      party: '<buyer>', qty: '2', price: '10', taxRate: '15', note: '<note>', dueDate: '2026-07-01' },
    { type: 'receive', ref: 'PAY', date: '2026-05-16', invoice: 'SI', amount: '5' },
    { type: 'return_item', ref: 'RETURN', date: '2026-06-01', invoice: 'SI', qty: '1', note: 'Damage' },
    { type: 'purchase', ref: 'PO2', date: start, item: 'F01', location: 'MAIN', party: 'Y', qty: '3', price: '3' },
    { type: 'return_item', ref: 'RETURN2', date: '2026-06-01', invoice: 'PO2', qty: '3', note: 'Damage' },
  ];
  const state = { ...referenceLedger, start, events, mode: 'live', ...compute({ ...referenceLedger, start, events }, '2026-06') };
  const filters = { period: 'all', status: 'returned' };
  const sale = report(state, 'sales-invoices', filters)[0];
  assert.equal(sale['المرتجعات'], 11.5);
  assert.equal(sale['المسدد'], 5);
  assert.equal(sale['الباقي'], 6.5);
  assert.equal(report(state, 'purchase-invoices', filters)[0]['الحالة'], 'مرتجعة بالكامل');
  assert.equal(report(state, 'purchase-invoices', { ...filters, status: 'paid' }).length, 0);
  assert.equal(report(state, 'customers', { party: '<buyer>' }).at(-1)['الرصيد'], 6.5);
  assert.equal(report(state, 'suppliers', { party: 'Y' }).at(-1)['الرصيد'], 0);
  assert.equal(report(state, 'payments', { period: 'all' }).length, 1);
  const ctx = context(state, 'sales-invoices', filters);
  assert.match(partyView(ctx), /acc-return SI/);
  assert.doesNotMatch(partyView(context(state, 'purchase-invoices', filters)), /acc-return/);
  const copy = invoicePrint(ctx, 'SI');
  assert.doesNotMatch(copy, /وضع التدريب/);
  assert.match(copy, /مسددة جزئيًا/);
  assert.match(copy, /2026-07-01/);
  assert.match(copy, /الضريبة \(15%\) 3\.00/);
  assert.match(copy, /المرتجعات 11\.50 المسدد 5\.00/);
  assert.match(copy, /RETURN مرتجع صنف 1 1\.50 11\.50/);
  assert.doesNotMatch(copy, /<buyer>|<note>|NaN|undefined|Infinity/);
  assert.match(invoicePrint(ctx, 'PO'), /النقل — — — 2\.55/);
  assert.equal(invoicePrint(ctx, 'PAY'), '');
});
