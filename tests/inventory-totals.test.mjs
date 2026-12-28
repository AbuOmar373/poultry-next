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
    { date: '2026-03-01', item: 'B', type: 'purchase', enteredQty: '0.125', qty: 125, value: 250 },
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
    Array.from(row.matchAll(/<td>(.*?)<\/td>/g), ([, cell]) => cell.replace(/<[^>]+>/g, '')));
}

test('يظهر إجمالي قيمة مخزون المواد وحده في عمود القيمة بدقة عملة المزرعة', () => {
  assert.deepEqual(render(true), [
    ['إجمالي قيمة مخزون المواد', '', '', '', '', '14.250', '', ''],
  ]);
});

test('يبقى إجمالي الأرصدة ظاهرًا عند غياب حركات الشهر', () => {
  assert.deepEqual(render(true, '2026-04'), render(true));
});

test('لا يظهر صف إجمالي لأمين المستودع دون صلاحية مالية', () => {
  assert.deepEqual(render(false), []);
});
