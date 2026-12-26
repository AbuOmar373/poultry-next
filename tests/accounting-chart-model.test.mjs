import assert from 'node:assert/strict';
import test from 'node:test';
import { chartModel, showNode, treeOptions } from '../app/accounts/_components/ledger/chart-model.js';
import { chartContent, chartOfAccounts } from '../app/accounts/_components/ledger/chart-of-accounts.js';

function fixture() {
  return {
    view: 'chart-of-accounts', coa: treeOptions(), tr: String, E: String,
    M: amount => (amount / 1000).toFixed(3), F: (amount, digits) => amount.toFixed(digits),
    I: () => '', link: (_, text) => text, csv: (view, headings, rows) => ({ view, headings, rows }),
    state: {
      name: 'المزرعة', baseCurrency: 'KWD',
      professional: [{ kind: 'account-category', accounts: ['701'], name: 'احتياطي' }],
      chartOfAccounts: [
        { group: 'asset', code: '700', name: 'الودائع', isGroup: true },
        { group: 'asset', code: '701', parent: '700', number: '10', name: 'أَمـانَات' },
        { group: 'asset', code: '702', parent: '700', number: '2', name: 'وديعة' },
        { group: 'asset', code: '800', name: 'سابقة', isGroup: true, disabled: true, frozen: true },
        { group: 'asset', code: '801', parent: '800', name: 'أرشيف' },
        { group: 'asset', code: 'FX1', name: 'العملات' },
        { group: 'equity', code: '301', name: 'رأس المال' },
      ],
      balances: { 701: 1201, 702: 3100, 801: 948, FX1: 3751, 301: -9000 },
      fx: { accounts: [{ ref: '701', fxName: 'دولار', currency: 'USD', precision: 2, units: 12340, book: 3751 }] },
    },
  };
}

const visible = ctx => chartModel(ctx).rows.filter(n => n.visible).map(n => n.row.code);

test('الفرع يجمع الرصيد المعطّل ويحتسب محفظة العملات مرة واحدة بدقة الدينار', () => {
  const ctx = fixture();
  ctx.coa.expanded = new Set(['asset', 'FX1', '800']);
  const nodes = new Map(chartModel(ctx).rows.map(n => [n.row.code, n]));
  assert.equal(nodes.get('asset').balance, 9000);
  assert.equal(nodes.get('700').balance, 4301);
  assert.equal(nodes.get('FX1').balance, 3751);
  assert.equal(nodes.get('fx:701').balance, 3751);
  assert.equal(nodes.get('801').disabled, true);
  assert.equal(nodes.get('801').frozen, true);
  assert.equal(nodes.get('801').visible, false);
  assert.match(chartContent(ctx), /12\.34 USD.*?3\.751 KWD/);
  showNode(ctx.coa, ctx.state, '801');
  assert(visible(ctx).includes('801'));
  assert.equal(ctx.coa.disabled, true);
});

test('البحث بالتشكيل والأرقام العربية والتصنيف يفتح مسار الحساب دون تغيير حالة الفروع', () => {
  const ctx = fixture();
  for (const query of ['امانات', '١٠', 'احتياطي']) {
    ctx.coa.query = query;
    assert.deepEqual(visible(ctx), ['asset', '700', '701']);
    assert.equal(ctx.coa.expanded.size, 0);
  }
  ctx.coa.query = 'usd';
  assert.deepEqual(visible(ctx), ['asset', 'FX1', 'fx:701']);
  ctx.coa.display = 'list';
  assert.deepEqual(visible(ctx), ['fx:701']);
  ctx.coa.query = 'أرشيف';
  assert.deepEqual(visible(ctx), []);
});

test('ترتيب الأشقاء يستخدم الرقم المعروض أو الاسم مع بقاء كل مجموعة متصلة بأبنائها', () => {
  const ctx = fixture();
  ctx.coa.expanded = new Set(['asset', '700']);
  for (const [sort, order] of [['', ['702', '701']], ['asc', ['701', '702']], ['desc', ['702', '701']]]) {
    ctx.coa.sort = sort;
    const codes = visible(ctx);
    const start = codes.indexOf('700') + 1;
    assert.deepEqual(codes.slice(start, start + 2), order);
  }
});

test('تصدير الشجرة يحترم البحث وإخفاء الأرصدة ويعرض الأصل والأجنبي بعملتيهما', () => {
  const ctx = fixture();
  const output = chartOfAccounts(ctx, true);
  assert.equal(output.view, 'chart-of-accounts');
  const account = name => output.rows.find(row => row[1] === name);
  assert.deepEqual(account('دولار').slice(-4), ['USD', 12.34, 3.751, 'KWD']);
  assert.deepEqual(account('رأس المال').slice(-4), ['KWD', -9, -9, 'KWD']);
  assert.equal(account('أرشيف'), undefined);
  ctx.state.professional.push({ kind: 'policy', showBalances: false });
  ctx.coa.query = 'USD';
  const filtered = chartOfAccounts(ctx, true);
  assert.deepEqual(filtered.headings, output.headings.slice(0, -3));
  assert.deepEqual(filtered.rows, [account('دولار').slice(0, -3)]);
  assert.doesNotMatch(chartContent(ctx), /coa-balance|12\.34|3\.751/);
});
