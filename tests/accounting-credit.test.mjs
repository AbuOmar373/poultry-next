import assert from 'node:assert/strict';
import test from 'node:test';
import { render } from '../public/accounting-credit.js';

const E = s => String(s).replaceAll('<', '&lt;');
const invoice = { date: '2024-05-01', dueDate: '2024-06-10', party: '<A>', partyKey: 'a', side: 'ar', balance: 10000 };
const state = {
  mode: 'demo', name: '<Farm>',
  invoices: [
    { ...invoice, ref: 'AR' }, { ...invoice, ref: 'AR2', partyKey: 'b', balance: 1200 },
    { ...invoice, ref: 'AP', side: 'ap', balance: 900 },
    { ...invoice, ref: 'PAID', balance: 0 },
  ],
  collections: {
    advances: [
      { ...invoice, ref: 'ADV', key: 'a', balance: 13000, total: 15000 },
      { ...invoice, ref: 'PRE', key: 'a', side: 'ap', balance: 200 },
      { ...invoice, ref: 'ADV2', party: 'Only', key: 'c', balance: 2000 },
    ],
    withheld: [
      { ref: 'W1', date: '2024-04-01', invoice: 'AP', amount: 10000, tax: 1000 },
      { ref: 'W2', date: '2024-06-01', invoice: 'AP', amount: 5000, tax: 250 },
    ],
  },
  events: ['2024-05-02','2024-06-04'].map((date, i) => ({ type: 'remit_tax', transactionRef: 'W1', date, ref: 'R' + i })),
  records: [{ ref: 'R0', value: 300 }, { ref: 'R1', value: 600 }],
};
const ctx = {
  state, tr: key => key, today: () => '2024-06-30', month: '2024-06', params: new URLSearchParams(),
  E, M: String, btn: E, panel: (title, sub, body) => E(title) + sub + body,
  table: (_, rows) => JSON.stringify(rows), empty: () => 'empty',
  csv: (_, heads, rows) => {
    for (const row of rows) assert.equal(row.length, heads.length);
    return rows;
  },
};

test('Credit is netted per original customer including advance-only balances and excluding paid invoices', () => {
  const view = 'customer-credit-balance';
  const rows = render({ ...ctx, view }, true);
  assert.deepEqual(rows.find(r => r[0] === '<A> · AR'), ['<A> · AR', 100, 100, 130, 0, 30]);
  assert.deepEqual(rows.at(-1).slice(1), [112, 112, 150, 12, 50]);
  assert.doesNotMatch(render({ ...ctx, view }), /<A>|undefined/);
});

test('Withholding follows the actual remittance month and rolls earlier unpaid tax forward', () => {
  const view = 'supplier-withholding-summary';
  assert.deepEqual(render({ ...ctx, view }, true)[0], ['<A>', 7, 50, 2.5, 6, 3.5]);
});

test('Batch statements break before each subsequent party and preserve negative net balances', () => {
  const view = 'statement-of-accounts';
  const html = render({ ...ctx, view });
  assert.equal(html.match(/break-before:page/g).length, 2);
  assert.doesNotMatch(html, /<A>|<Farm>|PAID|undefined/);
  const rows = render({ ...ctx, view }, true);
  assert.equal(rows.find(r => r[2] === 'ADV').at(-1), -30);
  assert.equal(rows.length, 4);
  const supplier = render({ ...ctx, view, params: new URLSearchParams('side=ap') }, true);
  assert.deepEqual(supplier.map(r => [r[2], r.at(-1)]), [['AP', 9], ['PRE', 7]]);
});
