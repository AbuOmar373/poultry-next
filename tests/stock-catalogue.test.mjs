import assert from 'node:assert/strict';
import test from 'node:test';
import { createFields } from '../app/_components/fields.js';
import { createFormat } from '../app/_components/format.js';
import { createWidgets } from '../app/_components/controls.js';
import { createCatalogue, stockCatalogue } from '../app/stock/_components/catalogue.js';
import { stockURL } from '../public/stock-routes.js';
import { isolate } from './fixtures/isolate.mjs';
import { date, start, stockFixture } from './fixtures/stock-api.mjs';

const state = {
  baseCurrency:'KWD',
  itemGroups:[{ code:'feed', name:'الأعلاف' }],
  items:[
    { code:'F1', name:'علف بادئ', group:'feed', unit:'كجم', variantOf:'FT', brand:'العلامة القديمة', standardRate:'2.5431' },
    { code:'F2', name:'علف نامي', group:'feed', unit:'كجم', brand:'العلامة الحالية' },
    { code:'FT', name:'قالب العلف', group:'feed', unit:'كجم', hasVariants:true },
    { code:'OTHER', name:'خدمة', group:'other', isStockItem:false },
  ],
  inventory:[{ code:'F1', qty:3000, value:4500 }, { code:'F2', qty:0, value:0 }],
  materialMoves:[
    { date:'2025-03-01', type:'purchase', item:'F1', qty:1000, value:1000 },
    { date:'2025-03-05', type:'purchase', item:'F1', qty:2000, value:3500 },
    { date:'2025-03-06', type:'transfer', item:'F1', qty:0, value:0 },
  ],
  stockRecords:[
    { kind:'stock-brand', code:'B', name:'<علامة>' },
    { kind:'stock-attribute', code:'SIZE', name:'الحجم', options:['وسط','صغير'] },
    { kind:'stock-item', code:'F1', brand:'B', attribute:'SIZE', option:'وسط' },
  ],
};

function desk(financial) {
  const ui = {
    model:{ state }, permissions:{ finance:() => financial }, i18n:{ tr:String, locale:() => 'en' },
    routing:{ withPeriod:path => path },
    stock:{ link:(view, label, params) => `<a href="${stockURL(view, params)}">${ui.format.E(label)}</a>` },
  };
  ui.format = createFormat(ui);
  ui.fields = createFields(ui);
  ui.widgets = createWidgets(ui);
  ui.widgets.csv = (kind, headings, rows) => rows;
  return createCatalogue(ui);
}

test('يربط دليل المخزون القوالب والأصناف ويحافظ على العلامة القديمة ويحسب السعر بوحدة المخزون وعملة المزرعة', () => {
  const { rows } = stockCatalogue(state, true);
  assert.deepEqual(rows.map(row => row.code), ['F1','F2','FT']);
  assert.equal(rows[0].parentName, 'قالب العلف');
  assert.equal(rows[0].brand, '<علامة>');
  assert.equal(rows[0].attribute, 'الحجم · وسط');
  assert.equal(rows[1].brand, 'العلامة الحالية');
  const view = desk(true);
  const prices = view.action('stock-catalogue-export', 'item-prices?term=F1');
  assert.deepEqual(prices, [['علف بادئ','F1','كجم',undefined,'2.5431',1.75,'2025-03-05',1.5]]);
  const variants = view.render('item-variants', new URLSearchParams(), 'متغيرات الأصناف');
  assert.match(variants, /data-action="item-variant" data-value="FT"/);
  assert.match(variants, /&lt;علامة&gt;/);
  assert.doesNotMatch(variants, /<علامة>|علف نامي/);
  const linked = view.action('stock-catalogue-export', 'item?type=brand&ref=B');
  assert.deepEqual(linked.map(row => row[1]), ['F1']);
});

test('لا يعرض دليل الموظف الأسعار أو تعديل التعريفات أو روابط الإدارة', () => {
  const view = desk(false);
  const items = view.render('item');
  assert.match(items, /stock-balance\?item=F1/);
  assert.doesNotMatch(items, /2\.5431|item-edit|stock-catalogue-item|item-prices|قالب العلف/);
  assert.equal(view.render('brand'), '');
  assert.equal(view.action('stock-catalogue-export', 'item-prices'), '');
});

test('يمتد تصدير دليل المخزون إلى جميع النتائج المطابقة عبر الصفحات', () => {
  const items = Array.from({ length:101 }, (_, i) => ({ code:'F' + i, name:'علف ' + i, unit:'كجم' }));
  const container = { scrollIntoView() {} };
  const ui = {
    model:{ state:{ ...state, items, inventory:items.map(item => ({ code:item.code, qty:0, value:0 })) } },
    root:{ querySelector:() => container }, permissions:{ finance:() => false },
    i18n:{ tr:String, locale:() => 'en' }, stock:{ link:(_, label) => label },
  };
  ui.format = createFormat(ui);
  ui.fields = createFields(ui);
  ui.widgets = createWidgets(ui);
  ui.widgets.csv = (kind, headings, rows) => rows;
  const view = createCatalogue(ui);
  assert.doesNotMatch(view.render('item'), /F100/);
  assert.equal(view.action('stock-catalogue-export', 'item?term=').length, 101);
  view.action('stock-catalogue-page', '1');
  assert.match(container.innerHTML, /F100/);
  assert.doesNotMatch(container.innerHTML, /F99/);
});

test('لا تمنع بيانات التصنيف تعديل وحدة الصنف ومجموعته قبل التسجيل ويزول ارتباطها بعد المسح', async t => {
  await isolate(t);
  const { api, command, request, post, state:read } = await stockFixture('stock-classification');
  const create = code => api('items', { code, name:code, unit:'كجم', group:'other' }, 201);
  async function edit(code, changes, status = 200) {
    const item = (await read()).items.find(row => row.code === code);
    return api('items', { ...item, originalCode:code, ...changes }, status);
  }
  const convert = { isStockItem:false };
  const reclassify = { unit:'حبة', group:'packing' };
  await create('LABEL');
  await command('stock-brand', 'BR', 0, { name:'علامة' });
  await command('stock-attribute', 'SZ', 0, { name:'الحجم', options:'صغير،كبير' });
  const classify = (version, values, status) => command('stock-item', 'LABEL', version, values, status);
  await classify(0, { brand:'BR' });
  await edit('LABEL', convert, 400);
  const updated = await edit('LABEL', reclassify);
  assert.equal(updated.unit, reclassify.unit);
  assert.equal(updated.group, reclassify.group);
  await classify(1, { attribute:'SZ', option:'صغير' });
  await edit('LABEL', convert, 400);
  await classify(2, { brand:'', attribute:'', option:'' });
  await classify(2, { brand:'BR' }, 409);
  assert.equal((await edit('LABEL', convert)).isStockItem, false);

  await create('BATCH');
  await command('stock-batch', 'LOT', 0, { item:'BATCH', manufactured:start });
  await edit('BATCH', reclassify);
  await edit('BATCH', convert, 400);

  await create('QTY');
  const line = { item:'QTY', location:'MAIN', qty:2 };
  await command('stock-reorder', 'R', 0, { ...line, level:1, orderQty:2 });
  await edit('QTY', { unit:'حبة' }, 400);
  await command('stock-reorder', 'R', 1, { ...line, disabled:true });
  await request('MR', 0, { action:'submit', date, purpose:'purchase', lines:[line] });
  await edit('QTY', { group:'packing' }, 400);
  await request('MR', 1, { action:'cancel' });
  await edit('QTY', reclassify);
  await post({ type:'purchase', ref:'PO', party:'المورد', price:5, ...line });
  await edit('QTY', { unit:'كجم' }, 400);
  await edit('QTY', { group:'other' }, 400);
  await edit('QTY', convert, 400);
});
