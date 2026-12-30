import assert from 'node:assert/strict';
import test from 'node:test';
import { compute } from '../lib/engine.mjs';
import { defaultCostItems } from '../lib/cost-items.mjs';
import { buildMonthlyReport } from '../lib/monthly-report.mjs';
import { exportCostCards, renderCostCards } from '../app/reports/_components/cost-card.js';
import { createFormat } from '../app/_components/format.js';
import { createWidgets } from '../app/_components/controls.js';
import referenceLedger from './fixtures/reference-ledger.json' with { type: 'json' };

function farm(events) {
  return {
    start: '2026-01-01', barns: ['H1', 'H2'].map(code => ({ code, name: code })),
    items: [], locations: [], costItems: defaultCostItems(),
    events: events.map(e => ({ date: '2026-01-01', ...e })),
  };
}
const find = (card, id) => card.items.find(item => item.costItemId === id);
const opening = { type: 'open_flock', ref: 'OF', code: 'A', barn: 'H1', count: 10, amount: 300, producing: 'no' };
const wage = { type: 'expense', ref: 'W', flock: 'A', category: 'أجور', wages: 'yes', party: 'عامل', amount: 40 };

test('بطاقة الشهر تفصل الشراء والنقل وتطابق تقريري يناير وفبراير دون المساس بالإقفال', () => {
  const data = { ...referenceLedger, costItems: defaultCostItems() };
  for (const month of ['2026-01', '2026-02']) {
    const result = compute(data, month);
    const [card] = result.costCards;
    const previous = buildMonthlyReport(referenceLedger, month);
    assert.deepEqual(buildMonthlyReport(data, month, result), previous);
    for (const key of ['opening', 'additions', 'closing', 'transferred'])
      assert.equal(card[key], previous.flocks[0].rearing[key]);
    assert.equal(card.opening + card.additions - card.transferred, card.closing);
    assert.equal(card.unitCost, null);
    assert.equal(card.trayCost, null);
    if (month === '2026-01') {
      assert.equal(find(card, 'chicks').rearing, 800000);
      assert.equal(find(card, 'transport').rearing, 50000);
      for (const id of ['chicks', 'transport']) assert.equal(find(card, id).moves[0].ref, 'CH-001');
    } else {
      assert.equal(card.additions, 503998);
      assert.equal(card.rearingCost, 1808853);
      assert.equal(find(card, 'chicks'), undefined);
    }
  }
});

test('الرصيد الافتتاحي والتحويل والتحميل والأجور تعكس مرحلة كل حركة ولا تدخل الإدارة في تكلفة البيضة', () => {
  const data = farm([
    opening, wage, { type: 'ready', ref: 'RD', flock: 'A', date: '2026-01-16', lastDay: '2026-02-28' },
    { ...wage, ref: 'W2', date: '2026-01-16' }, { ...wage, ref: 'WA', admin: 'yes' },
    { ...wage, ref: 'VOID', voided: true },
    { type: 'daily', ref: 'D', date: '2026-01-16', flock: 'A', collected: 9, rejected: 9, dead: 0, waste: 0 },
  ]);
  const [card] = compute(data, '2026-01').costCards;
  assert.equal(card.phase, 'production');
  assert.equal(card.opening, 30000);
  assert.equal(card.additions, 4000);
  assert.equal(card.transferred, 34000);
  assert.equal(card.transferRef, 'RD');
  assert.equal(card.closing, 0);
  const wages = find(card, 'wages');
  assert.deepEqual([wages.rearing, wages.production, wages.admin], [4000, 4000, 4000]);
  assert.equal(card.productionCost, wages.production + find(card, 'flockLoad').production);
  assert.equal(card.unallocated, card.productionCost);
  assert.equal(card.unitCost, null);
  assert.equal(card.trayCost, null);
  data.events.push({ type: 'daily', ref: 'D2', date: '2026-02-01', flock: 'A', collected: 9, rejected: 2, dead: 0, waste: 0 });
  const [next] = compute(data, '2026-02').costCards;
  assert.deepEqual([next.opening, next.additions, next.transferred, next.closing], [0, 0, 0, 0]);
  assert.equal(next.unitCost, next.productionCost / 7 / 100);
  assert.equal(next.trayCost, next.unitCost * 30);
  assert.equal(find(next, 'flockLoad').moves[0].ref, 'RD');
});

test('حصص الإهلاك تتطابق مع المبلغ المرحل حتى الهللة دون تكرار قيد التجميع', () => {
  const data = farm([
    opening, { ...opening, ref: 'OF2', code: 'B', barn: 'H2' },
    { type: 'asset', ref: 'SHARED', code: 'X', name: 'أصل مشترك', category: 'equipment', readyNow: 'yes',
      allocationScope: 'farm', amount: '100.01', residual: '0', lifeMonths: '1', party: 'المورد' },
    { type: 'ready', ref: 'RD', flock: 'B', date: '2026-01-16', lastDay: '2026-02-28' },
  ]);
  const result = compute(data, '2026-01');
  const [a, b] = result.costCards.map(card => find(card, 'depreciation'));
  assert.equal(a.rearing, 5001);
  assert.equal(b.rearing + b.production, 5000);
  assert.ok(b.production && b.rearing);
  const moves = [...a.moves, ...b.moves];
  assert.equal(moves.reduce((n, move) => n + move.amount, 0), -result.balances['139']);
  assert.ok(moves.every(move => move.ref === 'SHARED' && result.journal.some(j => j.ref === move.journalRef)));
});

test('يتبع مرجع الإهلاك التعديل المالي من تاريخه فقط ولا تنسب الحصص إلى تعديل الاسم', () => {
  const data = farm([
    opening,
    { type: 'asset', ref: 'BUY', code: 'X', name: 'أصل', category: 'equipment', readyNow: 'yes',
      barn: 'H1', amount: '310', residual: '0', lifeMonths: '1', party: 'المورد' },
    { type: 'ready', ref: 'RD', flock: 'A', date: '2026-01-10', lastDay: '2026-02-28' },
    { type: 'asset_edit', ref: 'NAME', date: '2026-01-20', previousRef: 'BUY', asset: 'X', name: 'معدات' },
  ]);
  const sources = () => find(compute(data, '2026-01').costCards[0], 'depreciation').moves
    .map(move => [move.date, move.phase, move.ref]);
  assert.deepEqual(sources(), [['2026-01-09', 'rearing', 'BUY'], ['2026-01-31', 'production', 'BUY']]);
  data.events.push(
    { type: 'asset_edit', ref: 'VALUE', date: '2026-01-22', previousRef: 'NAME', asset: 'X', amount: '320' },
    { type: 'asset_edit', ref: 'NAME2', date: '2026-01-25', previousRef: 'VALUE', asset: 'X', name: 'معدات الحظيرة' },
  );
  assert.deepEqual(sources(), [
    ['2026-01-09', 'rearing', 'BUY'], ['2026-01-21', 'production', 'BUY'], ['2026-01-31', 'production', 'VALUE'],
  ]);
});

test('تستخدم الشاشة وملف التكلفة نفس البطاقة والمستندات مع الاحتفاظ بالبند المعطّل وسجل الخدمة القديمة', () => {
  const data = farm([
    opening, { ...opening, ref: 'OF2', code: 'B', barn: 'H2' },
    { ...wage, ref: 'SERVICE', category: 'خدمة قديمة', wages: 'no' },
    { ...wage, ref: 'ITEM', category: 'خدمة قديمة', wages: 'no', costItemId: 'electricity' },
  ]);
  data.costItems.find(item => item.id === 'electricity').active = false;
  const state = { ...data, ...compute(data, '2026-01') };
  const ui = { model: { state, flockFilter: 'A' }, i18n: { tr: String, locale: () => 'en' }, permissions: {} };
  ui.format = createFormat(ui);
  ui.widgets = { ...createWidgets(ui), csv: (name, heads, rows) => ({ name, heads, rows }) };
  const html = renderCostCards(ui);
  assert.match(html, /عرض الحركات/);
  assert.match(html, /الكهرباء/);
  assert.match(html, /data-action="detail" data-value="ITEM"/);
  assert.match(html, /خدمة قديمة/);
  assert.match(html, /غير منطبقة/);
  const { name, heads, rows } = exportCostCards(ui);
  assert.equal(name, 'cost');
  assert.equal(rows.length, 1);
  assert.equal(rows[0][heads.indexOf('تكلفة البيضة')], 'غير منطبقة');
  assert.equal(rows[0][heads.indexOf('إضافات التربية خلال الشهر')], 80);
  assert.equal(rows[0][heads.findIndex(key => key.endsWith('الكهرباء'))], 40);
  assert.equal(rows[0][heads.findIndex(key => key.endsWith('خدمات أخرى'))], 40);
});
