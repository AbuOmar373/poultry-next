import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, TYPES } from '../lib/engine.mjs';
import { menu, render } from '../public/accounting-audit.js';

const start = '2024-06-01';
const barns = ['B1', 'B2', 'B3'].map(code => ({ code, name: '<' + code + '>' }));
const first = {
  type: 'asset', ref: 'BUY', date: start, code: 'A', name: '<Shared>', category: 'equipment',
  amount: '610', lifeMonths: '2', readyNow: 'yes', party: 'Vendor',
  allocationScope: 'multiple', allocations: [{ barn: 'B1', weight: 6000 }, { barn: 'B2', weight: 4000 }],
};
const edit = {
  type: 'asset_edit', ref: '<EDIT>', previousRef: 'BUY', asset: 'A', date: '2024-07-16',
  category: 'vehicle', amount: '626', lifeMonths: '2', residual: '0', allocationScope: 'single', barn: 'B3',
};
const opening = {
  type: 'open_asset', ref: 'OPEN', date: start, code: 'B', name: 'Pump', category: 'equipment',
  amount: '140', accumulated: '18', residual: '0', lifeMonths: '2', barn: 'B1',
};
const events = [first, edit, opening,
  { ...first, ref: 'BUILD', code: 'C', readyNow: 'no', amount: '500', date: '2024-07-01' },
  { type: 'asset_add', ref: 'ADD', asset: 'C', amount: '15', party: 'Vendor', date: '2024-07-06' },
];
const ledger = month => ({ events, barns, ...compute({ start, barns, events, items: [], locations: [] }, month) });
const july = ledger('2024-07');
const june = ledger('2024-06');
const get = (view, params, state = july, csv = true) => {
  const E = text => String(text).replaceAll('<', '&lt;');
  return render({
    state, view, params: new URLSearchParams(params), TYPE: TYPES, monthName: String, tr: String, E, M: String,
    link: (_, title) => E(title), btn: E, panel: (...args) => args.join(' '), table: (h, rows) => JSON.stringify(rows),
    csv: (_, heads, rows) => {
      for (const row of rows) assert.equal(row.length, heads.length);
      return rows;
    },
  }, csv);
};

test('Daily postings drill into both entries of a reclassification and cost adjustment', () => {
  const day = edit.date;
  const vouchers = get('voucher-wise-balance', { day, kind: 'asset_edit' });
  assert.deepEqual(vouchers[0].slice(3), [626, 626, 0]);
  const lines = get('day-book', { day, voucher: edit.ref });
  assert.equal(lines.length, 5);
  assert.deepEqual(lines.at(-1).slice(5), [626, 626]);
  assert.deepEqual(get('voucher-wise-balance', { variance: 'yes' }), []);
  const mismatch = { ...july, journal: [{ date: day, ref: 'X', lines: [{ debit: 10, credit: 4 }] }] };
  assert.deepEqual(get('voucher-wise-balance', { variance: 'yes' }, mismatch)[0].slice(3), [0.1, 0.04, 0.06]);
  const total = july.journal.filter(j => j.date.startsWith('2024-07')).flatMap(j => j.lines)
    .reduce((n, line) => n + line.debit, 0) / 100;
  assert.deepEqual(get('day-book').at(-1).slice(5), [total, total]);
  assert.deepEqual(get('voucher-wise-balance').at(-1).slice(3), [total, total, 0]);
});

test('Transferred assets keep all prior shares and the correct book value when filtered by barn', () => {
  const view = 'asset-depreciation-ledger';
  const rows = get(view, { asset: 'A' });
  assert.deepEqual(rows.slice(0, -1).map(r => [r[0], r[5], r[6], r[7]]), [
    ['2024-07-15', 90, 390, 220], ['2024-07-15', 60, 450, 160], ['2024-07-31', 176, 626, 0],
  ]);
  assert.deepEqual(get(view, { barn: 'B3' })[0].slice(3), [626, 450, 176, 626, 0]);
  assert.equal(get(view, { asset: 'B' }, june)[0][4], 18);
  assert.equal(get(view).at(-1)[5], (june.balances['139'] - july.balances['139']) / 100);
});

test('Opening, construction, reclassification and shared balances reconcile to asset control accounts', () => {
  const view = 'asset-depreciations-and-balances';
  assert.deepEqual(get(view, {}, june).at(-1).slice(2), [140, 610, 750, 18, 360, 378, 372]);
  const grouped = get(view, { groupBy: 'account' });
  assert.deepEqual(grouped.at(-1), get(view).at(-1));
  assert.deepEqual(grouped.at(-1).slice(2), [750, 531, 1281, 378, 388, 766, 515]);
  for (const row of grouped.slice(0, -1)) assert.equal(row[4] * 100, july.balances[row[1].slice(0, 3)]);
  assert.equal(grouped.at(-1)[7] * 100, -july.balances['139']);
  for (const key of Object.keys(menu(String)[2])) {
    assert.doesNotMatch(get(key, {}, july, false), /<Shared>|<EDIT>|<B1>|undefined|NaN/);
    assert.deepEqual(get(key, {}, { ...july, assets: [], journal: [], depreciationMoves: [] }), []);
  }
});
