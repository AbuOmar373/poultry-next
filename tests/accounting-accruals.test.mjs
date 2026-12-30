import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, normalizeEvent, FarmError } from '../lib/engine.mjs';
import { menu, render, payload } from '../public/accounting-accruals.js';

const start = '2024-01-01';
const state = (events, month = '2024-03') => compute({ events, start, items: [], barns: [], locations: [] }, month);
const deferred = {
  type: 'deferred_contract', date: start, ref: 'D', name: 'Contract <1>', flow: 'income',
  amount: '99.99', party: 'P <2>', cashAccount: '111', serviceStart: '2024-01-31', serviceEnd: '2024-03-01', basis: 'days',
};
const plan = { type: 'subscription_plan', ref: 'P', date: start, name: 'Monthly <1>', flow: 'income', amount: '10.35', interval: 1 };
const sub = { type: 'subscription', ref: 'S', date: start, planRef: 'P', party: 'X <2>', serviceStart: '2024-01-31', cycles: 4 };
const charge = { type: 'subscription_charge', ref: 'C', date: '2024-01-31', subscriptionRef: 'S', cycle: 1, cashAccount: '111' };

test('Deferred revenue uses actual service days including leap day and posts no extra cash', () => {
  const result = state([deferred]);
  assert.deepEqual(result.history.map(h => h.income), [323, 9353, 323]);
  assert.deepEqual(result.history.map(h => h.cashChange), [9999, 0, 0]);
  assert.equal(result.balances.AC2, 0);
  assert.equal(result.balances.AC4, -9999);
  assert.equal(result.accruals.contracts[0].remaining, 0);
  assert.deepEqual(result.accruals.recognition.map(r => r.date), ['2024-01-31', '2024-02-29', '2024-03-01']);
  const first = state([deferred], '2024-01');
  assert.equal(first.balances.AC2, -9676);
  assert.equal(first.accruals.contracts[0].remaining, 9676);
  assert.deepEqual(state([deferred], '2025-01').journal, result.journal);
});

test('Prepaid monthly expense clears every halala and protects cash and control accounts', () => {
  const cash = { type: 'capital', date: start, ref: 'C', amount: '100' };
  const prepaid = { ...deferred, amount: '100', basis: 'months', flow: 'expense' };
  const result = state([cash, prepaid]);
  assert.deepEqual(result.history.map(h => h.expense), [3333, 3334, 3333]);
  assert.equal(result.balances.AC1, 0);
  assert.equal(result.balances.AC3, 10000);
  assert.equal(result.report.cash, 0);
  assert.throws(() => state([prepaid]), FarmError);
  for (const bad of [{ amount: '0' }, { basis: 'bad' }, { cashAccount: '301' }, { flow: 'x' },
    { serviceStart: '2023-12-31' }, { serviceEnd: start }, { serviceEnd: '2034-01-01' }])
    assert.throws(() => state([cash, { ...prepaid, ...bad }]), FarmError);
  const tiny = state([{ ...deferred, amount: '0.01', serviceStart: '2024-02-01' }]);
  assert.deepEqual(tiny.history.map(h => h.income), [0, 1, 0]);
  assert.equal(tiny.journal.length, 2);
});

test('Cycles use an anchored month, a fixed plan amount and a single explicit settlement', () => {
  const base = [plan, sub];
  const schedule = state(base).accruals.subscriptions[0].schedule;
  assert.deepEqual(schedule.map(r => r.dueDate), ['2024-01-31', '2024-02-29', '2024-03-31', '2024-04-30']);
  assert.equal(state(base).journal.length, 0);
  const paid = state([...base, { ...charge, amount: '5000' }]);
  assert.equal(paid.report.cash, 1035);
  assert.equal(paid.balances.AC6, -1035);
  assert.equal(paid.accruals.subscriptions[0].schedule[0].ref, 'C');
  assert.throws(() => state([...base, charge, { ...charge, ref: 'D' }]), /مسبقًا/);
  assert.throws(() => state([...base, { ...charge, cycle: 2 }]), /غير مستحقة/);
  assert.throws(() => state([...base, { ...charge, cycle: 5 }]), /غير مستحقة/);
  assert.throws(() => state([sub, charge]), /الخطة|خطة/);
  assert.throws(() => state([plan, charge]), /الاشتراك/);
  for (const bad of [{ ...plan, interval: '0' }, { ...plan, interval: '1.5' }, { ...sub, cycles: 121 }])
    assert.throws(() => normalizeEvent(bad), FarmError);
});

test('Stopping a subscription cancels future cycles only and still permits a late payment', () => {
  const cash = { type: 'capital', date: start, ref: 'A', amount: '100' };
  const stop = { type: 'subscription_stop', date: '2024-02-29', ref: 'B', subscriptionRef: sub.ref, note: 'Stop' };
  const events = [cash, { ...plan, flow: 'expense' }, sub, stop, { ...charge, date: '2024-03-15' }];
  const result = state(events);
  assert.equal(result.balances.AC5, 1035);
  assert.equal(result.report.cash, 8965);
  assert.deepEqual(result.accruals.subscriptions[0].schedule.map(r => !!r.cancelled), [false, false, true, true]);
  assert.throws(() => state([...events, { ...charge, cycle: '3', date: '2024-03-31', ref: 'C2' }]), /أُوقفت/);
  assert.throws(() => state([...events, { ...stop, ref: 'B2' }]), /مستقبلية/);
});

test('Reports escape names and export the same schedule without action cells', () => {
  const tr = key => key;
  const events = [deferred, plan, sub, charge];
  const ctx = {
    tr, state: state(events), today: () => '2024-04-30', month: '2024-03', params: new URLSearchParams(), E: s => String(s).replaceAll('<', '&lt;'),
    M: String, monthName: String, panel: (...args) => args.join(' '), table: (_heads, rows) => JSON.stringify(rows),
    btn: (title, action, ref) => [title, action, ref].join(' '), link: tr, csv: (_name, heads, rows) => {
      for (const row of rows) assert.equal(row.length, heads.length);
      return rows;
    },
  };
  for (const view of Object.keys(menu(tr)[2])) {
    ctx.view = view;
    assert.doesNotMatch(render(ctx), /<1>|<2>|NaN|undefined/);
    assert.ok(render(ctx, true).length);
  }
  assert.deepEqual(render({ ...ctx, view: 'subscription-plans' }, true)[0].at(-1), 10.35);
  assert.match(render({ ...ctx, view: 'subscriptions' }), /acc-accruals-stop/);
  assert.doesNotMatch(render({ ...ctx, view: 'subscriptions', month: '2024-04' }), /acc-accruals-stop/);
  assert.deepEqual(payload({ id: 'acc-accruals-charge' }, { ref: 'C' }), ['event', { event: { type: 'subscription_charge', ref: 'C' } }]);
});
