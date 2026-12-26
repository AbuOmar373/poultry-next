import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, FarmError, normalizeEvent } from '../lib/engine.mjs';
import { clearanceSummary, menu, open, render } from '../public/accounting-banking.js';

const date = '2024-01-01';
const stateOf = (events, month = '2024-01') => ({ events, ...compute({
  events, start: date, items: [], locations: [], barns: [],
  customAccounts: [{ code: '119', name: 'Other', group: 'asset', cash: true }],
}, month) });
const profile = { type: 'bank_profile', date, ref: 'A', name: 'Bank <B>', accountTail: '۰۰١٢',
  accountType: 'Current', cashAccount: '111' };
const template = { type: 'cheque_template', date, ref: 'T', name: 'Print <X>',
  width: 175, height: 80, dateLeft: 10, dateTop: 10, payeeLeft: 65, payeeTop: 26, amountLeft: 10, amountTop: 27 };
const issue = { type: 'cheque_issue', date, ref: 'M', paymentRef: 'P', templateRef: 'T',
  chequeDate: date, chequeNo: '٠٠٥', payee: 'Merchant <B>' };
const opening = [
  { type: 'open_cash', ref: 'O', date, amount: '100' },
  { type: 'open_due', ref: 'I', date, direction: 'ap', amount: '90', party: 'Merchant' },
];
const pay = { type: 'pay', ref: 'P', date, amount: '33.33', invoice: 'I' };
const base = [...opening, pay, profile, template];
const unlink = { type: 'unlink_payment', date, ref: 'U', transactionRef: pay.ref, invoice: 'I', note: 'Review' };

test('A cheque uses the posted net payment and does not duplicate the bank movement', () => {
  const list = [...base, { ...pay, ref: 'P2', withholdingRate: '10' }];
  const before = stateOf(list);
  assert.deepEqual(before.banking.eligible.map(row => row.value), [3333, 3000]);
  assert.equal(before.banking.profiles[0].accountTail, '0012');
  const after = stateOf([...list, { ...issue, paymentRef: 'P2', amount: '999', cashAccount: '119' }]);
  assert.deepEqual(after.journal, before.journal);
  assert.deepEqual(after.balances, before.balances);
  assert.equal(after.banking.cheques[0].value, 3000);
  assert.equal(after.banking.cheques[0].cashAccount, '111');
  assert.equal(after.banking.cheques[0].chequeNo, '005');
  assert.deepEqual(after.banking.eligible.map(row => row.ref), ['P']);
});

test('Bank profiles, cheque numbers and links are validated against their own cash account and date', () => {
  for (const bad of [
    [...base, { ...profile, ref: 'A2' }],
    [...base, { ...issue, paymentRef: 'O' }],
    [...base, issue, { ...issue, ref: 'M2', chequeNo: '6' }],
    [...base, issue, { ...pay, ref: 'P2' }, { ...issue, ref: 'M2', chequeNo: '5', paymentRef: 'P2' }],
    [...base, { ...issue, templateRef: 'missing' }],
    [...opening, pay, template, issue], [...opening, template, profile, issue, { ...pay, date: '2024-01-02' }],
    [...base, issue, unlink, { ...unlink, ref: 'U2' }], [...base, unlink, issue],
    [...base, { type: 'open_due', ref: 'AR', date, direction: 'ar', amount: '20', party: 'X' },
      { type: 'receive', date, ref: 'R', invoice: 'AR', amount: '10' }, { ...issue, paymentRef: 'R' }],
  ]) assert.throws(() => stateOf(bad), FarmError);
  const result = stateOf([...base, issue, { type: 'open_cash', date, cashAccount: '119', ref: 'OO', amount: '45' },
    { ...profile, ref: 'A2', cashAccount: '119' }, { ...pay, cashAccount: '119', ref: 'P2' },
    { ...issue, ref: 'M2', chequeNo: '5', paymentRef: 'P2' }]);
  assert.equal(result.banking.cheques.length, 2);
  for (const bad of [
    { ...template, dateLeft: -1 }, { ...template, amountLeft: 150 },
    { ...template, amountTop: 10 }, { ...template, height: 10 }, { ...template, payeeTop: '2;display:none' },
    { ...issue, chequeDate: '2023-12-31' }, { ...issue, chequeNo: 'ABC' }, { ...issue, payee: 'A\u202eB' },
    { ...profile, accountTail: '00000000' }, { ...profile, accountTail: 'test' },
  ]) assert.throws(() => normalizeEvent(bad), FarmError);
});

test('Unlinking an issued SAR cheque preserves the payment, its clearance and the exact advance', () => {
  const clearance = { type:'clearance', ref:'BC', date, cashAccount:'111', transactionRef:pay.ref };
  const issued = [...base, issue, clearance];
  const before = stateOf(issued);
  const after = stateOf([...issued, unlink]);
  assert.deepEqual(after.banking.cheques, before.banking.cheques);
  assert.deepEqual(after.clearances, before.clearances);
  assert.deepEqual(after.banking.eligible, []);
  assert.equal(after.report.cash, before.report.cash);
  assert.equal(after.invoices[0].balance, 9000);
  assert.equal(after.collections.advances[0].balance, 3333);
  assert.equal(after.collections.unlinks[0].cheque, issue.ref);
});

test('Clearance summary uses bank clearance month and includes carryover pending amounts', () => {
  const cleared = { type: 'clearance', ref: 'B', date: '2024-02-02', cashAccount: '111', transactionRef: 'P' };
  const events = [...base, issue, cleared];
  const [jan] = clearanceSummary(stateOf(events));
  assert.equal(jan.cleared, 0);
  assert.equal(jan.pending, 1);
  assert.equal(jan.balance - jan.pendingAmount, 10000);
  const [feb] = clearanceSummary(stateOf(events, '2024-02'));
  assert.equal(feb.paid, 3333);
  assert.equal(feb.cleared, 1);
  assert.equal(feb.pending, 0);
  const [mar] = clearanceSummary(stateOf(events, '2024-03'));
  assert.equal(mar.cleared, 0);
  assert.equal(mar.pending, 0);
});

test('Banking views escape party names and print a watermarked sample in training mode', () => {
  const tr = k => k;
  let print;
  const ctx = {
    tr, state: { ...stateOf([...base, issue]), mode: 'demo' },
    E: s => String(s).replaceAll('<', '&lt;'), M: String, F: String, panel: (_title, _sub, body) => body,
    table: (_heads, rows) => JSON.stringify(rows), btn: name => name, link: tr,
    csv: (_view, heads, rows) => {
      for (const row of rows) assert.equal(row.length, heads.length);
      return rows;
    },
    dialog: (_title, _sub, body) => { print = body; },
  };
  for (const view of Object.keys(menu(tr)[2])) {
    ctx.view = view;
    assert.ok(render(ctx, true).length > 0);
    assert.doesNotMatch(render(ctx), /<B>|<X>|NaN|undefined/);
  }
  open(ctx, 'acc-banking-print', 'M');
  assert.match(print, /نموذج للتجربة/);
  assert.match(print, /Merchant &lt;B>/);
  assert.match(print, /left:65mm;top:26mm/);
  assert.match(print, /33\.33/);
  ctx.state.mode = 'live';
  open(ctx, 'acc-banking-print', 'M');
  assert.doesNotMatch(print, /نموذج للتجربة|dashed/);
  assert.match(print, /dir="ltr"/);
});
