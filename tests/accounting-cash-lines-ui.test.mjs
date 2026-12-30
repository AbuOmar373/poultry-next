import assert from 'node:assert/strict';
import test from 'node:test';
import { compute } from '../lib/engine.mjs';
import { accountingPayload } from '../app/accounts/_api/ledger.js';
import { accountingInput } from '../app/accounts/_components/ledger/forms.js';
import { bankMovements, bookView } from '../public/accounting-books.js';
import { clearanceSummary } from '../public/accounting-banking.js';
import { openStatement, previewStatement } from '../public/accounting-statement.js';
import { exportAccountingReport } from '../app/accounts/_components/reports/financial.js';

const date = '2026-06-01', month = '2026-06';
const journal = { date, ref: 'J,1', type: 'journal', note: 'Deposits', lines: [
  { account: '111', debit: '1.005' },
  { account: '301', credit: '2.010' },
  { account: '111', debit: '1.005' },
] };
const single = { date, type: 'capital', ref: 'S', amount: '3.001' };
const cleared = { date, type: 'clearance', cashAccount: '111', transactionRef: journal.ref, ref: 'C', lineNo: 1 };
function context(...events) {
  const data = { events, start: date, mode: 'live', closedThrough: '', items: [], locations: [], barns: [],
    professional: [{ kind: 'company', currency: 'KWD' }] };
  return {
    state: { ...data, ...compute(data, month) }, tr: String, month, today: () => date, params: new URLSearchParams({ account: '111' }),
    E: String, M: String, refText: String, csv: (_, heads, rows) => ({ heads, rows }),
  };
}

test('Cash book, journal, ledger and bank actions retain original line numbers after filtering', () => {
  const ctx = context(journal, cleared);
  const rows = bankMovements(ctx.state);
  assert.deepEqual(rows.map(r => [r.lineNo, r.clearance?.ref]), [[1, 'C'], [3, undefined]]);
  const [summary] = clearanceSummary(ctx.state);
  assert.deepEqual([summary.pending, summary.pendingAmount, summary.cleared, summary.received], [1, 1005, 1, 1005]);
  for (const view of ['bank-transactions', 'bank-reconciliation', 'journal-entry', 'general-ledger']) {
    const report = view === 'general-ledger' ? exportAccountingReport(view, ctx) : bookView({ ...ctx, view }, true);
    const index = report.heads.indexOf('رقم البند');
    assert.ok(index >= 0, view);
    assert.ok(report.rows.every(row => row.length === report.heads.length), view);
    assert.deepEqual(report.rows.map(row => Number(row[index])).filter(Boolean).sort(), [1, 3], view);
  }
  const view = 'bank-reconciliation';
  ctx.params.set('status', 'pending');
  assert.deepEqual(bookView({ ...ctx, view }, true).rows.map(r => r[2]), [3]);
  const buttons = [];
  bookView({ ...ctx, view, panel: String, list: String, field: String, table: String, link: String,
    btn: (_, action, value) => { if (action === 'acc-clear') buttons.push(value); },
  });
  assert.deepEqual(buttons.map(value => JSON.parse(value)), [['111', journal.ref, 3]]);
  const manual = value => accountingPayload({ id: 'acc-clear', dataset: { value } }, { ref: 'C2', date })[1].event;
  const event = manual(buttons[0]);
  assert.equal(event.lineNo, 3);
  assert.equal(clearanceSummary(context(journal, cleared, event).state)[0].pending, 0);
  assert.equal(Object.hasOwn(manual('["111","S"]'), 'lineNo'), false);
  assert.ok(!bookView({ ...context(single), view }, true).heads.includes('رقم البند'));
});

test('Cash reports show inherited and overridden finance books on the actual legs', () => {
  const books = ['B1','B2'].map(ref=>({type:'finance_book',date,ref,name:ref}));
  const ctx = context(...books,{...journal,book:'B1',lines:journal.lines.map((line,i)=>i===2 ? {...line,book:'B2'} : line)});
  assert.deepEqual(bankMovements(ctx.state).map(l=>[l.lineNo,l.book]),[[1,'B1'],[3,'B2']]);
  for (const view of ['bank-transactions','bank-reconciliation']) {
    const {heads,rows} = bookView({...ctx,view},true);
    assert.deepEqual(rows.map(row=>[row[heads.indexOf('رقم البند')],row[heads.indexOf('دفتر مالي')]]),[[3,'B2'],[1,'B1']]);
    assert(rows.every(r=>r.length===heads.length));
  }
});

test('Internal transfers still require distinct cash accounts', () => {
  const source = { value: '111' };
  const destination = { value: '111', options: ['', '111', '119'].map(value => ({ value })) };
  const form = { id: 'acc-transfer', elements: { source, destination } };
  accountingInput({ form });
  assert.equal(destination.value, '');
  assert.deepEqual(destination.options.map(option => option.disabled), [false, true, false]);
  source.value = '119';
  accountingInput({ form });
  assert.deepEqual(destination.options.map(option => option.disabled), [false, false, true]);
});

const header = 'date,transactionRef,amount,lineNo\n';
const line = date + ',"J,1",1.005';
test('Statement imports require an exact cash line and reject duplicate pairs and stray line numbers', () => {
  const ctx = context(journal, single);
  const read = (...rows) => previewStatement(header + rows.join('\n'), ctx, '111');
  const pair = read(line + ',3', line + ',1', date + ',S,3.001,');
  assert.deepEqual(pair.map(row => [row.lineNo, row.error]), [[3, ''], [1, ''], [undefined, '']]);
  const duplicate = read(line + ',1', line + ',1', line + ',3');
  assert.deepEqual(duplicate.map(row => !!row.error), [true, true, false]);
  for (const row of [line + ',2', line + ',', date + ',S,3.001,1', date + ',"J,1",1.000,3'])
    assert.ok(read(row)[0].error, row);
  for (const suffix of ['0', '-1', '01', '1.0', '101', '=3', '3,4']) assert.throws(() => read(line + ',' + suffix));
  const partiallyCleared = context(journal, cleared);
  const legacy = previewStatement('date,transactionRef,amount\n' + line, partiallyCleared, '111');
  assert.match(legacy[0].error, /lineNo/);
  assert.deepEqual(previewStatement(header + line + ',1\n' + line + ',3', partiallyCleared, '111')
    .map(row => !!row.error), [true, false]);
});

test('The CSV template and preview distinguish cash lines and submit only selected matches', async t => {
  const previous = globalThis.document;
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
  const ctx = context(journal, single);
  const source = header + line + ',1\n' + line + ',3\n' + date + ',S,3.001,';
  const file = { files: [{ size: source.length, text: async () => source }] };
  const boxes = [0, 1, 2].map(line => ({ dataset: { line }, checked: line > 0 }));
  const preview = { querySelectorAll: () => boxes }, template = {};
  const controls = { 'input[type=file]': file, '[data-preview]': preview, '[data-template]': template,
    'button[type=submit]': {}, '.form-error': {} };
  const form = { id: 'acc-statement', isConnected: true, querySelector: key => controls[key] };
  globalThis.document = { getElementById: () => form };
  openStatement({ ...ctx, defaultDate: () => date, dialog() {}, newRef: () => 'CL',
    table: (heads, rows) => ({ heads, rows }) }, '111');
  assert.equal(template.onclick().heads.join(',') + '\n', header);
  await file.onchange();
  const { heads, rows } = preview.innerHTML;
  assert.deepEqual(rows.map(row => row[heads.indexOf('رقم البند')]), ['1', '3', '—']);
  assert.deepEqual(accountingPayload(form, {}), ['accounting/clearances', { cashAccount: '111', entries: [
    { ref: 'CL-1', date, transactionRef: journal.ref, lineNo: 3, amount: 1005 },
    { ref: 'CL-2', date, transactionRef: single.ref, amount: 3001 },
  ] }]);
});
