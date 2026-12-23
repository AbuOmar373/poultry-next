import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, normalizeEvent, FarmError, TYPES } from '../lib/engine.mjs';
import { menu, render, types } from '../public/accounting-fx.js';

const start = '2026-01-01';
const report = (events, month = '2026-05') => compute({ start, events, barns: [], items: [], locations: [] }, month);
const capital = { type: 'capital', date: start, ref: 'C', amount: '500' };
const account = { date: start, type: 'fx_account', ref: 'F', currency: 'usd', fxName: 'Bank <B>' };
const rate = (ref, date, fxRate, purpose = 'market') => ({ type: 'fx_rate', date, ref, fxRate, purpose, currency: 'USD' });
const quote = rate('Q', start, '3.75');
const buy = { type: 'fx_buy', date: start, ref: 'B', fxAccount: 'F', cashAccount: '111', rateRef: 'Q', units: '100' };
const sale = { ...buy, type: 'fx_sell', date: '2026-03-01', ref: 'S', units: '40', rateRef: 'Q3' };
const revalue = { type: 'fx_revalue', ref: 'V', date: '2026-02-01', fxAccount: 'F', rateRef: 'Q2' };
const events = [
  capital, account, quote, buy, rate('Q2', revalue.date, '4'), revalue, rate('Q3', sale.date, '4.2', 'sell'), sale,
  rate('Q4', '2026-04-01', '3.5'), { ...revalue, ref: 'V2', date: '2026-04-01', rateRef: 'Q4' },
  rate('Q5', '2026-05-01', '3.4'), { ...sale, ref: 'S2', date: '2026-05-01', units: '60', rateRef: 'Q5' },
];

test('Revaluation and partial sale release prior FX gains once and clear every halala on final disposal', () => {
  for (const event of events) {
    const stored = normalizeEvent(event);
    assert.deepEqual(normalizeEvent(stored), stored);
  }
  const march = report(events, '2026-03');
  assert.deepEqual(march.history.map(m => m.result), [0, 2500, 800]);
  assert.equal(march.report.cash, 29300);
  assert.equal(march.balances.FX1, 24000);
  assert.equal(march.balances.FX2, -1800);
  assert.equal(march.balances.FX4, -1500);
  assert.equal(march.fx.accounts[0].cost, 22500);
  const may = report(events);
  assert.deepEqual(may.history[2], march.report);
  assert.deepEqual(may.history.map(m => m.result), [0, 2500, 800, -3000, -600]);
  assert.equal(may.earnings, -300);
  assert.equal(may.netAssets, 49700);
  assert.equal(may.fx.accounts[0].realized, -300);
  assert.equal(may.fx.accounts[0].units, 0);
  for (const code of ['FX1', 'FX4', 'FX5']) assert.equal(may.balances[code], 0);
});

test('Account precision, available funds, direction, currency and quote dates are enforced during replay', () => {
  for (const currency of ['SAR', 'sar', 'XX', '123', 'دول']) assert.throws(() => report([{ ...account, currency }]), FarmError);
  const first = events.slice(0, 4);
  for (const invalid of [
    [{ ...account, ref: 'Y', precision: 3 }],
    [{ ...quote, ref: 'QX' }],
    [{ ...quote, ref: 'QX', date: '2026-02-01', fxRate: '0.0000001' }],
    [{ ...quote, ref: 'QX', date: '2026-02-01', fxRate: '0' }],
    [{ ...buy, ref: 'Z', units: '0.001' }],
    [{ ...buy, ref: 'Z', cashAccount: '211' }],
    [{ ...buy, ref: 'Z' }],
    [{ ...buy, ref: 'Z', type: 'fx_sell', units: '100.01' }],
    [{ ...sale, rateRef: 'QX' }, rate('QX', '2026-04-01', '4')],
    [rate('QX', sale.date, '4', 'buy'), { ...sale, rateRef: 'QX' }],
    [{ ...account, ref: 'Y', currency: 'EUR' }, { ...buy, fxAccount: 'Y', ref: 'Z' }],
    [{ ...revalue, rateRef: 'Q' }],
    [rate('QX', start, '4', 'sell'), { ...revalue, rateRef: 'QX' }],
  ]) assert.throws(() => report([...first, ...invalid]), FarmError);
});

test('Three-decimal units and six-decimal quotes use exact halala rounding, including partial disposals', () => {
  const batch = [capital, { ...account, precision: 3 }, { ...quote, fxRate: '1.234567' },
    { ...buy, units: '1.005' }, rate('Q3', sale.date, '5'), { ...sale, units: '0.333' },
    { ...sale, units: '0.672', ref: 'S2' }];
  const result = report(batch);
  assert.equal(result.fx.movements[0].book, 124);
  assert.equal(result.balances.FX1, 0);
  assert.equal(result.earnings, 167 + 336 - 124);
  assert.equal(result.fx.accounts[0].cost, 0);
});

test('FX views escape user data, honor the selected account and export the displayed monetary units', () => {
  const tr = s => s, E = s => String(s).replaceAll('<', '&lt;');
  const state = { start, ...report(events, '2026-03') };
  state.invoices.push({ ref:'INV',date:start,side:'ar',party:'<B>',total:375,balance:375,
    foreign:{ precision:2,currency:'USD',rateRef:'Q',fxRate:'3.75',total:100,balance:100 } });
  const ctx = {
    state, tr, E, F: String, M: String, TYPE: TYPES, params: new URLSearchParams(),
    refText: E, btn: E, link: (_, label) => E(label), table: (heads, rows) => JSON.stringify(rows),
    panel: (...values) => values.join(' '),
    csv: (_, heads, rows) => { for (const row of rows) assert.equal(heads.length, row.length); return rows; },
  };
  for (const [key, text] of Object.entries(types(tr))) assert.equal(TYPES[key], text);
  for (const view of Object.keys(menu(tr)[2])) {
    const html = render({ ...ctx, view }, false);
    assert.doesNotMatch(html, /<B>|undefined|NaN/);
    assert.ok(render({ ...ctx, view }, true).length);
  }
  const ledger = params => render({ ...ctx, view: 'currency-ledger', params: new URLSearchParams(params) }, true);
  assert.deepEqual(ledger({ fxAccount: 'F' }).at(-1).slice(5, 11), [-40, 60, 168, 240, 18, -10]);
  assert.deepEqual(ledger({ fxAccount: 'other' }), []);
});
