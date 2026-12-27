import assert from 'node:assert/strict';
import test from 'node:test';
import { createWidgets } from '../app/_components/controls.js';
import { createFormat } from '../app/_components/format.js';
import { createInventory } from '../app/inventory/_components/inventory.js';

function render(financial, month = '2026-03') {
  const items = [
    { code: 'A', unit: 'كجم', qty: 2500, value: 5000 },
    { code: 'B', unit: 'kg', qty: 125, value: 250 },
    { code: 'C', unit: 'عبوة', qty: 3000, value: 9000 },
  ];
  const materialMoves = [
    { date: '2026-02-01', item: 'A', type: 'purchase', enteredQty: '3', qty: 3000, value: 6000 },
    { date: '2026-03-01', item: 'B', type: 'purchase', enteredQty: '0.125', qty: 125, value: 250 },
    { date: '2026-03-02', item: 'A', type: 'transfer', enteredQty: '1', qty: 1000, value: 0 },
    { date: '2026-03-03', item: 'A', type: 'waste', enteredQty: '500', uom: 'جرام', qty: -500, value: -1000 },
  ];
  const state = {
    items, materialMoves, locations: [], baseCurrency: 'KWD', unitConversions: [],
    units: [{ code: 'kg', name: 'كجم', aliases: ['kg'] }],
    inventory: items.map(item => ({ ...item, locations: {} })),
  };
  const ui = {
    model: { state, month, GROUP: {}, TYPE: {} },
    permissions: { finance: () => financial, wh: () => !financial, eventTypes: () => [] },
    i18n: { tr: String, locale: () => 'en' }, routing: { navURL: () => '/items' },
    masters: { groupDesk: new Map() },
  };
  ui.format = createFormat(ui);
  ui.widgets = createWidgets(ui);
  const html = createInventory(ui).render();
  return Array.from(html.matchAll(/<tr class="total">(.*?)<\/tr>/g), ([, row]) =>
    Array.from(row.matchAll(/<td>(.*?)<\/td>/g), ([, cell]) => cell.replaceAll('<br>', '|').replace(/<[^>]+>/g, '')));
}

test('مجموع الأرصدة يفصل الوحدات ويجمع الأسماء البديلة ويراعي دقة عملة المزرعة', () => {
  const [stock] = render(true);
  assert.deepEqual(stock, ['المجموع', '', '', '2.625 كجم|3 عبوة', '', '14.250', '', '']);
});

test('مجاميع الشهر تفرق بين المدخل والصافي وتستبعد النقل من أثر المخزون', () => {
  const [, moves] = render(true);
  assert.deepEqual(moves, ['المجموع', '', '', '', '', '', '500 جرام|1.125 كجم', '-0.375 كجم', '', '-0.750']);
  assert.equal(render(true, '2026-01').length, 1);
});

test('مجاميع المستودع تحافظ على محاذاة الأعمدة دون إظهار القيم المالية', () => {
  const [stock, moves] = render(false);
  assert.deepEqual(stock, ['المجموع', '', '', '2.625 كجم|3 عبوة', '', '']);
  assert.deepEqual(moves, ['المجموع', '', '', '', '', '', '500 جرام|1.125 كجم', '-0.375 كجم', '']);
});
