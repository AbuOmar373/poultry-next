import test from 'node:test';
import assert from 'node:assert/strict';
import { previewImport, render } from '../public/accounting-import.js';

const state = {
  start: '2026-01-01', closedThrough: '', events: [{ ref: 'USED' }],
  chartOfAccounts: [{ code: '111', group: 'asset', builtIn: true },
    { code: '820', isGroup: true, group: 'expense', name: '<Group>' }],
};
const ctx = { state, tr: s => s };
const accounts = (...rows) => previewImport(['\uFEFF"code",name,group,parent,isGroup,cash', ...rows].join('\r\n'), 'account', ctx);
const opening = (...rows) => previewImport(['ref,party,direction,amount,dueDate,note', ...rows].join('\n'), 'opening', ctx);

test('Account imports respect existing groups and place new parents first without changing the chart', () => {
  const records = accounts('0118,"Bank, ""A""",asset,710,0,1', '710,Group,asset,,true,false', '824,Feed,expense,820,0,0');
  assert.deepEqual(records.map(r => r.code), ['710', '0118', '824']);
  assert.deepEqual(records[1], { code: '0118', name: 'Bank, "A"', group: 'asset', parent: '710', isGroup: false, cash: true });
  assert.equal(state.chartOfAccounts.length, 2);
  for (const batch of [
    ['111,Cash,asset,,0,1'], ['830,Bank,asset,111,0,1'], ['830,Bank,asset,820,0,1'],
    ['901,One,asset,902,1,0', '902,Two,asset,901,1,0'], ['903,Orphan,asset,999,0,0'],
    ['901,One,asset,,1,0', '901,Two,asset,,1,0'], ['901,Bank,income,,0,1'],
    ['901,Bank,asset,,1,1'], ['901,Test,asset,,yes,true'], ['902,Test,constructor,,0,0'],
    ['FX1,Bank,asset,,0,0'],
  ]) assert.throws(() => accounts(...batch));
});

test('Opening invoice imports preserve due dates and exact amounts, rejecting duplicate and malformed rows', () => {
  const lines = opening('INV,"عميل, ب",ar,80.05,2025-12-19,"سطر\nثان"', 'P,Company,ap,10,,', 'W,Worker,wages,10,,');
  assert.equal(lines[0].party, 'عميل, ب');
  assert.equal(lines[0].amount, '80.05');
  assert.equal(lines[0].dueDate, '2025-12-19');
  assert.equal(lines[0].note, 'سطر\nثان');
  assert.deepEqual(lines.map(r => r.direction), ['ar', 'ap', 'wages']);
  for (const row of ['USED,X,ar,5,,', 'A,X,ar,0,,', 'A,X,ar,5.101,,', 'A,X,ar,-1,,', 'A,X,ar,1e2,,',
    'A,X,ar,5,2026-02-29,', 'A,X,bad,5,,', 'A,,ar,5,,', 'A,X,ar,5,', 'A,X,ar,5,,,extra',
    'A,"X,ar,5,,', 'A,=5,ar,1,,', 'A, \t,ar,5,,']) assert.throws(() => opening(row));
  assert.throws(() => opening('A,X,ar,5,,', 'A,Y,ap,4,,'));
  assert.throws(() => opening());
  assert.throws(() => previewImport('wrong,order,of,columns,a,b\nA,X,ar,1,,', 'opening', ctx));
  const rows = Array.from({ length: 101 }, (_, n) => n + ',X,ar,4,,');
  assert.equal(opening(...rows.slice(1)).length, 100);
  assert.throws(() => opening(...rows));
  assert.throws(() => previewImport('ref,party,direction,amount,dueDate,note\nA,X,ar,5,,', 'opening',
    { ...ctx, state: { ...state, closedThrough: '2026-01-31' } }));
});

test('Import screen hides the opening action after close and lists custom accounts only', () => {
  const vars = {
    ...ctx, state: { ...state, closedThrough: '2026-01-31' }, link: () => '', btn: (_, action) => action,
    pill: String, panel: (...args) => args.join(' '), E: s => String(s).replaceAll('<', '&lt;'),
    table: (_, rows) => JSON.stringify(rows),
  };
  assert.doesNotMatch(render({ ...vars, view: 'opening-invoice-tool' }), /acc-import-opening/);
  const html = render({ ...vars, view: 'chart-import' });
  assert.match(html, /acc-import-account/);
  assert.match(html, /&lt;Group/);
  assert.doesNotMatch(html, /111|<Group>/);
});
