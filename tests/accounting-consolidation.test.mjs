import assert from 'node:assert/strict';
import test from 'node:test';
import { compute } from '../lib/engine.mjs';
import { consolidate, open, readSnapshot, render, snapshot } from '../public/accounting-consolidation.js';

const tr = key => key;
const date = '2026-01-01';
const month = '2026-01';
function farm(tenant, buyer = false) {
  const events = [
    { type: 'open_cash', ref: 'OPEN', date, amount: '100' },
    { type: 'open_due', ref: 'UNSHARED', date, amount: '10.01', direction: buyer ? 'ap' : 'ar', party: 'Private party' },
    { type: 'journal', ref: 'J', date, note: 'Private note', lines: [
      { account: buyer ? '513' : '111', debit: '5' }, { account: buyer ? '111' : '406', credit: '5' },
    ] },
  ];
  return { tenant, tr, month, today: () => '2026-01-31', sessionKey: {}, view: 'consolidated-trial-balance', state: {
    events, mode: 'live', name: tenant, ...compute({ start: date, items: [], barns: [], locations: [], events }, month),
  } };
}
const a = farm('farm-a'), b = farm('farm-b', true);
const files = [snapshot(a), snapshot(b)];
const debt = { dr: 'farm-b:211', cr: 'farm-a:112', amount: 1001, note: 'Debt' };
const sale = { dr: 'farm-a:406', cr: 'farm-b:513', amount: 500, note: 'Goods' };

test('Snapshots retain openings and movement in halalas without party or journal data', () => {
  const content = JSON.stringify(files[0]);
  assert.doesNotMatch(content, /Private|UNSHARED/);
  const local = readSnapshot(content, b);
  assert.deepEqual(local.rows, files[0].rows);
  const cash = local.rows.find(row => row.account === '111');
  assert.equal(cash.opening, 10000);
  assert.equal(cash.debit, 500);
  assert.equal(cash.credit, 0);
  assert.equal(snapshot(a).rows.find(row => row.account === '112').opening, 1001);
  assert.deepEqual(local.aging.ar, { count: 1, buckets: [0, 1001, 0, 0, 0, 0] });
});

test('Aging uses due dates, open balances, six buckets and the live cutoff', () => {
  const invoices = [0, 1, 30, 31, 60, 61, 90, 91, 120, 121].map(days => ({
    side: 'ar', balance: 5, date, dueDate: new Date(Date.parse(date) - days * 86400000).toISOString().slice(0, 10),
  }));
  invoices.push({ side: 'ap', date, balance: 9 }, { side: 'ar', date, balance: 0 });
  const aging = snapshot({ ...a, today: () => date, state: { ...a.state, invoices } }).aging;
  assert.equal(aging.cutoff, date);
  assert.deepEqual(aging.ar, { count: 10, buckets: [5, 10, 10, 10, 10, 5] });
  assert.deepEqual(aging.ap, { count: 1, buckets: [9, 0, 0, 0, 0, 0] });
  for (const patch of [{ cutoff: '2026-02-01' }, { ar: null }, { ar: { count: 1, buckets: [1,0,0,0,0,0] } },
    { ar: { count: 0, buckets: [1001,0,0,0,0,0] } }, { ar: { count: 1, buckets: [1002,-1,0,0,0,0] } }])
    assert.throws(() => readSnapshot(JSON.stringify({ ...files[0], aging: { ...files[0].aging, ...patch } }), a));
});

test('Reject wrong dates, currency, dataset, conflicting accounts, duplicates and malformed balances', () => {
  const first = files[0];
  const rows = first.rows;
  for (const invalid of [
    null, [], {}, { month: '2026-06' }, { mode: 'demo' }, { mode: undefined }, { currency: 'USD' }, { tenant: 'a:b' },
    { rows: [...rows, rows[0]] }, { rows: [null] }, { rows: rows.slice(1) },
    ...[{ account: '__proto__' }, { group: 'unknown' }, { name: {} }, { credit: -1 }, { credit: 0.5 },
      { credit: 10 }, { debit: Number.MAX_SAFE_INTEGER + 1 }, { cash: 'yes' }]
      .map(fields => ({ rows: [{ ...rows[0], ...fields }, ...rows.slice(1)] })),
  ]) {
    const candidate = invalid && Object.keys(invalid).length ? { ...first, ...invalid } : invalid;
    assert.throws(() => readSnapshot(JSON.stringify(candidate), a));
  }
  assert.throws(() => consolidate([first, first], [], tr));
  const other = structuredClone(files[1]);
  other.rows.find(row => row.account === '111').cash = false;
  assert.throws(() => consolidate([first, other], [], tr));
});

test('Balanced intercompany eliminations stay in the group report and cannot exceed the remaining balance', () => {
  const before = structuredClone(files);
  const model = consolidate(files, [debt, sale], tr);
  assert.equal(model.combined.income, 0);
  assert.equal(model.combined.expense, 0);
  assert.equal(model.combined.assets, 20000);
  assert.equal(model.combined.liabilities, 0);
  assert.equal(model.combined.equity, 20000);
  assert.equal(model.combined.cash, 20000);
  assert.equal(model.combined.net, 0);
  assert.deepEqual(model.separate.map(s => s.result), [500, -500]);
  assert.deepEqual(files, before);
  for (const fields of [{ amount: 1002 }, { amount: 0 }, { amount: -2 }, { amount: 0.4 }, { note: '' },
    { dr: 'farm-a:406' }, { cr: 'farm-a:111' }, { dr: 'farm-c:211' }])
    assert.throws(() => consolidate(files, [{ ...debt, ...fields }], tr));
  assert.throws(() => consolidate(files, [sale, { ...sale, amount: 1 }], tr));
});

test('Imports are atomic and isolated by authenticated session, farm, currency and month', async t => {
  const button = {}, error = {}, modal = { open: true, close() {} };
  const input = { files: [] };
  const el = { isConnected: true, closest: () => modal, querySelector: selector =>
    selector === 'input' ? input : selector === '[data-approve]' ? button : error };
  const prior = globalThis.document;
  globalThis.document = { getElementById: () => el };
  t.after(() => { if (prior) globalThis.document = prior; else delete globalThis.document; });
  const current = { ...a, dialog() {}, redraw() {}, E: String, csv: (view, heads, rows) => rows };
  const hasSupplier = ctx => render(ctx, true).some(([label]) => label.startsWith('211 ·'));
  open(current, 'acc-consolidation-import');
  input.files = files.map(file => new Blob([JSON.stringify(file)]));
  await button.onclick();
  assert(error.textContent);
  assert.equal(hasSupplier(current), false);
  input.files = input.files.slice(1);
  await button.onclick();
  assert.equal(hasSupplier(current), true);
  for (const patch of [{ tenant: 'farm-c' }, { month: '2026-02' }, { sessionKey: {} }, { state: { ...a.state, baseCurrency: 'USD' } }])
    assert.equal(hasSupplier({ ...current, ...patch }), false);
  const summary = render({ ...current, view: 'consolidated-report' }, true);
  assert.deepEqual(summary[0].slice(1), [5, 0, 0, 5]);
  for (const view of ['consolidated-receivables', 'consolidated-payables']) {
    const rows = render({ ...current, view }, true);
    assert.deepEqual(rows.at(-1).slice(3), [1, 0, 10.01, 0, 0, 0, 0, 0, 10.01]);
    assert.doesNotMatch(JSON.stringify(rows), /Private|UNSHARED/);
  }
  open(current, 'acc-consolidation-clear');
  assert.equal(hasSupplier(current), false);
  open(current, 'acc-consolidation-import');
  input.files = [new Blob([JSON.stringify({ ...files[1], aging: undefined })])];
  await button.onclick();
  const legacy = render({ ...current, view: 'consolidated-payables' }, true);
  assert.equal(legacy[1][2], 'ملف بلا أعمار');
  assert.equal(legacy.at(-1)[1], 'الأعمار غير مكتملة');
  assert.deepEqual(legacy.at(-1).slice(-2), [10.01, 10.01]);
  const join = (...args) => args.join(' ');
  const html = render({ ...current, view: 'consolidated-payables', M: String, F: String, btn: join,
    table: join, panel: join, link: join });
  assert.match(html, /الأعمار غير مكتملة/);
  assert.match(html, /قبل الاستبعادات/);
  assert.doesNotMatch(html, /Private|UNSHARED|NaN|undefined/);
});
