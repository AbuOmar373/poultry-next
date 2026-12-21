import assert from 'node:assert/strict';
import test from 'node:test';
import { unitCatalog, unitCategoryCatalog } from '../lib/units.mjs';
import { unitConversions } from '../lib/unit-conversions.mjs';
import { jumpOptions, optionDetails } from '../public/search-options.js';
import { matchesSearch } from '../public/search-text.js';

function catalog() {
  const units = unitCatalog([], []);
  const unitCategories = unitCategoryCatalog([], units);
  return {
    units, unitCategories, unitConversions: unitConversions([], units),
    itemGroups: [{ code: 'feed', name: 'أعلاف', parent: 'all' }],
    items: [{ code: 'F01', name: 'بياض', group: 'feed', barcode: '0356', unit: 'Kilograms', unitCode: 'kg',
      uoms: [{ unit: 'كيس علف 20 كجم', factor: '20' }] }],
  };
}

test('تتبع مفاتيح البحث نوع القائمة ورمز الوحدة حتى مع ترجمة اسم وحدة المخزون', () => {
  const data = catalog();
  for (const [field, option] of [
    [{ id: 'calculator-from' }, { value: 'kg' }],
    [{ id: 'conversion-toCode' }, { value: 'kg' }],
    [{ id: 'item-unit' }, { value: 'kg' }],
    [{ name: 'altUnit' }, { value: 'كجم' }],
    [{ name: 'uom' }, { value: 'Kilograms', dataset: { code: 'kg' } }],
  ]) {
    const { keywords, hint } = optionDetails(data, field, option);
    assert.match(hint, /KGM/);
    assert(matchesSearch('كيلوغرام Kilogram كجم KGM', keywords));
  }
  assert(matchesSearch('Carton', optionDetails(data, { name: 'eggUnit' }, { value: '360' }).keywords));
  assert.deepEqual(optionDetails(data, { name: 'location' }, { value: 'kg' }), {});
  assert.deepEqual(optionDetails(null, { id: 'calculator-from' }, { value: 'kg' }), {});
});

test('يعرض البحث السريع الصفحات المسموحة ثم سجلاتها بمفاتيح قابلة للفتح', () => {
  const data = catalog();
  const limited = [['inventory', 'المخزون', 'stock']];
  assert.deepEqual(jumpOptions(data, limited), [{ page: 'inventory', label: 'المخزون', icon: 'stock' }]);
  const nav = [...limited, ['items', 'الأصناف', 'box'], ['unit-conversions', 'معاملات التحويل', 'convert']];
  const results = jumpOptions(data, nav);
  assert.deepEqual(results.slice(0, nav.length).map((row) => row.page), nav.map(([page]) => page));
  assert(results.every((row) => nav.some(([page]) => row.page === page)));
  const item = results.find((row) => row.code === 'F01');
  assert(matchesSearch('٠٣٥٦ كيس ٢٠ KGM', item.keywords));
  const pair = results.find((row) => row.code === 'MAT-UOM-CNV-00001');
  assert.equal(pair.page, 'unit-conversions');
  assert(matchesSearch('KGM GRM', pair.keywords));
  data.items = [{ ...data.items[0], name: 'اسم جديد' }];
  assert(optionDetails(data, { id: 'calculator-item' }, { value: 'F01' }).keywords.includes('اسم جديد'));
});
