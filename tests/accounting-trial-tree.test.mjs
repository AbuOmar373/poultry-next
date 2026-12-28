import assert from 'node:assert/strict';
import test from 'node:test';
import {trialTree} from '../app/accounts/_components/reports/trial-tree.js';

const chartOfAccounts = [
  {code:'120', number:'10', name:'بنك معطل', group:'asset', parent:'98', disabled:true},
  {code:'111', number:'2', name:'الصندوق', group:'asset', parent:'98'},
  {code:'98', number:'9000', name:'السيولة', group:'asset', isGroup:true, parent:'13'},
  {code:'13', name:'الأصول المتداولة', group:'asset', isGroup:true},
  {code:'211', name:'الموردون', group:'liability'},
  {code:'FX1', name:'العملات', group:'asset'},
  {code:'44', name:'مجموعة فارغة', group:'income', isGroup:true},
];
const state = {
  chartOfAccounts,
  trial:chartOfAccounts.filter(row=>!row.isGroup).map(({code, name, group}) => ({account:code, name, group})),
};
const amounts = new Map([
  ['111', [8500, 2000, 100, 5500]],
  ['120', [1000, 5000, 7000, 1000]],
  ['211', [0, 2500, 0, 600]],
]);

test('يجمع ميزان المراجعة أرصدة الحسابات مرة واحدة ويتبع علاقات الدليل بعد إعادة الترقيم', () => {
  const {rows, total} = trialTree(state, amounts);
  assert.deepEqual(rows.map(row => [row.code, row.parent, row.depth]), [
    ['asset', '', 0], ['13', 'asset', 1], ['98', '13', 2],
    ['111', '98', 3], ['120', '98', 3], ['liability', '', 0], ['211', 'liability', 1],
  ]);
  assert.equal(rows[3].label, '2 · الصندوق');
  assert.equal(rows[4].label, '10 · بنك معطل');
  assert.deepEqual(rows[3].values, [6500, 0, 100, 5500, 1100, 0]);
  assert.deepEqual(rows[4].values, [0, 4000, 7000, 1000, 2000, 0]);
  for (const parent of rows.slice(0, 3))
    assert.deepEqual(parent.values, [6500, 4000, 7100, 6500, 3100, 0]);
  assert.deepEqual(total, [6500, 6500, 7100, 7100, 3100, 3100]);
});

test('يثبت إجمالي الميزان عند إخفاء المجموعات سواء عُرضت الأرصدة صافية أو إجمالية', () => {
  for (const gross of [false, true]) {
    const tree = trialTree(state, amounts, {gross});
    const flat = trialTree(state, amounts, {flat:true, gross});
    assert.deepEqual(flat.total, tree.total);
    assert.deepEqual(flat.rows.map(row => row.code), ['111', '120', '211']);
    assert(flat.rows.every(row => row.depth===0 && !row.parent && !row.isGroup));
    if (gross) {
      assert.deepEqual(flat.rows[0].values, [8500, 2000, 100, 5500, 8600, 7500]);
      assert.deepEqual(flat.total, [9500, 9500, 7100, 7100, 16600, 16600]);
    }
  }
});

test('تظهر الحسابات والمجموعات الصفرية بالطلب مع إبقاء الحركات المتقابلة ظاهرة دائمًا', () => {
  const noActivity = new Map();
  assert.deepEqual(trialTree(state, noActivity), {rows:[], total:[0, 0, 0, 0, 0, 0]});
  const all = trialTree(state, noActivity, {zeros:true, tr:s=>'T '+s});
  assert.deepEqual(all.rows.filter(row=>row.depth===0).map(row=>row.code),
    ['asset', 'liability', 'equity', 'income', 'expense']);
  assert.equal(all.rows[0].label, '1 · T الأصول');
  assert.equal(all.rows.length, chartOfAccounts.length+5);
  const posted = trialTree(state, new Map([['FX1', [0, 0, 1, 1]]]));
  assert.deepEqual(posted.rows.map(row=>row.code), ['asset', 'FX1']);
  assert.deepEqual(posted.total, [0, 0, 1, 1, 0, 0]);
});

test('يدعم دليل الحسابات المختصر ويرفض إجماليات تتجاوز دقة الوحدات النقدية', () => {
  const simple = {trial:state.trial};
  assert.deepEqual(trialTree(simple, amounts).total, trialTree(state, amounts).total);
  const overflow = new Map([['111', [0, 0, Number.MAX_SAFE_INTEGER, 0]], ['120', [0, 0, 1, 0]]]);
  assert.throws(() => trialTree(simple, overflow), RangeError);
});
