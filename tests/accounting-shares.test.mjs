import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compute, FarmError, normalizeEvent } from '../lib/engine.mjs';
import { menu, payload, render, types } from '../public/accounting-shares.js';

const start = '2026-06-01';
const events = [
  { date: start, type: 'shareholder', ref: 'A', code: 'H1', name: '<أحمد>' },
  { date: start, type: 'shareholder', ref: 'B', code: 'H2', name: 'سلطان' },
  { date: start, type: 'share_type', ref: 'T', code: 'S', name: 'عادي', price: '10.01' },
  { date: start, type: 'share_issue', ref: 'I', shareType: 'S', firstShare: '1', count: '10',
    toHolder: 'H1', cashAccount: '119' },
];
const issue = events.at(-1);
const transfer = { date: '2026-06-07', type: 'share_transfer', ref: 'T1', shareType: 'S',
  fromHolder: 'H1', toHolder: 'H2', firstShare: 4, count: 5 };
const redeem = { date: '2026-07-01', type: 'share_redeem', ref: 'R', shareType: 'S',
  firstShare: 5, count: 2, fromHolder: 'H2', cashAccount: '119' };
const computeBooks = (extra = [], month = '2026-07') => compute({
  start, barns: [], items: [], locations: [], events: [...events, ...extra],
  customAccounts: [{ code: '119', name: 'Bank', group: 'asset', cash: true }],
}, month);
const blocks = state => state.shares.lots.map(lot => [lot.holder, lot.first, lot.last]);

test('Share issues and redemptions post at nominal value. Transfers preserve company balances.', () => {
  for (const event of [...events, transfer, redeem]) {
    const normalized = normalizeEvent(event);
    assert.deepEqual(normalizeEvent(normalized), normalized);
  }
  const june = computeBooks([transfer, redeem], '2026-06');
  assert.deepEqual(blocks(june), [['H1', 1, 3], ['H2', 4, 8], ['H1', 9, 10]]);
  assert.equal(june.shares.capital, 10010);
  assert.equal(june.shares.count, 10);
  assert.deepEqual(june.journal.map(j => j.ref), ['I']);
  const july = computeBooks([transfer, { ...redeem, amount: '4000', price: '100', value: 0 }]);
  assert.deepEqual(blocks(july), [['H1', 1, 3], ['H2', 4, 4], ['H2', 7, 8], ['H1', 9, 10]]);
  assert.equal(july.shares.count, 8);
  assert.equal(july.shares.capital, 8008);
  assert.equal(july.shares.capital, -july.balances.SH1);
  assert.equal(july.balances['119'], 8008);
  assert.equal(july.balances['111'], 0);
  assert.equal(july.equity, 8008);
  assert.equal(july.report.cashChange, -2002);
  assert.equal(july.report.result, 0);
  assert.deepEqual(july.history[0], june.report);
  assert.deepEqual(july.journal.map(j => j.ref), ['I', 'R']);
  assert.deepEqual(computeBooks([transfer, { ...redeem, voided: true }]).shares, june.shares);
});

test('Overlaps, gaps, invalid parties, non-cash accounts and unsupported precision fail on replay', () => {
  for (const event of [
    { ...events[0], ref: 'DUP' }, { ...events[2], ref: 'DUP' },
    { ...issue, ref: 'OVER', firstShare: 10 }, { ...issue, ref: 'OVER', firstShare: 2, count: 1 },
    ...[{ firstShare: 0 }, { firstShare: 9 }, { firstShare: 11 }, { count: 0 }, { count: '0.5' },
      { fromHolder: 'H2' }, { fromHolder: 'X' }, { toHolder: 'X' }, { toHolder: 'H1' },
      { shareType: 'Missing' }].map(fields => ({ ...transfer, ...fields })),
  ]) assert.throws(() => computeBooks([event]), FarmError);
  for (const event of [
    { ...redeem, cashAccount: '111' }, { ...redeem, cashAccount: '112' }, { ...redeem, count: 8 },
    { ...redeem, date: '2026-06-06' }, { ...transfer, ref: 'T2', firstShare: 1, count: 4 },
  ]) assert.throws(() => computeBooks([transfer, event]), FarmError);
  assert.throws(() => computeBooks([{ ...transfer, voided: true }, redeem]), FarmError);
  assert.throws(() => computeBooks([{ ...issue, ref: 'BIG', firstShare: 11, count: 1e12 }]), FarmError);
  assert.throws(() => computeBooks([
    { ...events[2], ref: 'CX', code: 'X', price: '10000000' },
    { ...issue, ref: 'BIG', count: 1e8, shareType: 'X' },
  ]), FarmError);
});

test('Serial ranges merge after transfers, stay separate by class and do not expand individual shares', () => {
  const back = { ...transfer, ref: 'T2', fromHolder: 'H2', toHolder: 'H1' };
  const more = { ...issue, ref: 'I2', firstShare: 11, count: 5 };
  const moreClass = { ...events[2], ref: 'T3', code: 'S2', price: '0.01' };
  const large = { ...issue, ref: 'I3', shareType: 'S2', count: 1e12 };
  const state = computeBooks([transfer, back, more, moreClass, large]);
  assert.deepEqual(blocks(state), [['H1', 1, 15], ['H1', 1, 1e12]]);
  assert.equal(state.shares.capital, 1e12 + 15015);
  assert.deepEqual(blocks(computeBooks([transfer, back, more, { ...redeem, fromHolder: 'H1', firstShare: 1, count: 15 }])), []);
});

test('Share reports escape names, carry running balances across months and export filtered values', () => {
  const state = computeBooks([transfer, redeem]);
  const tr = text => text;
  const escape = text => String(text).replaceAll('<', '&lt;');
  const join = (...args) => args.join(' ');
  const show = (view, exporting, params = {}) => render({
    view, state, params: new URLSearchParams(params), month: state.month, tr, E: escape, F: String, M: String,
    btn: escape, refText: escape, link: (_, name) => escape(name), metrics: join, table: join, panel: join,
    csv: (name, heads, rows) => {
      assert.equal(name, view);
      assert(rows.every(row => row.length === heads.length));
      return rows;
    },
  }, exporting);
  for (const view of Object.keys(menu(tr)[2])) {
    assert.doesNotMatch(show(view, false), /<أحمد>|undefined|NaN/);
    assert(show(view, true).length);
  }
  assert.deepEqual(show('share-ledger', true, { party: 'H2', period: 'month' })[0].slice(5), [0, 2, 3, 20.02]);
  assert.deepEqual(show('share-balance', true, { party: 'H1' })[0].slice(-3), [5, 50.05, '62.50%']);
  assert.deepEqual(payload({ id: 'acc-shares-transfer' }, { ...transfer, type: 'wrong' }), ['event', { event: transfer }]);
  assert.equal(types(tr).share_transfer, 'نقل ملكية أسهم');
});
