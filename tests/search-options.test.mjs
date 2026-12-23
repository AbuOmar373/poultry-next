import assert from 'node:assert/strict';
import test from 'node:test';
import { unitCatalog, unitCategoryCatalog } from '../lib/units.mjs';
import { unitConversions } from '../lib/unit-conversions.mjs';
import { jumpOptions, optionDetails, recordSearch } from '../public/search-options.js';
import { matchesSearch } from '../public/search-text.js';
import { indexRecords, searchRecords } from '../public/advanced-search.js';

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

test('يجمع البحث المتقدم شروط الحقول مع المطابقة ويعيد الخيار الأصلي فقط', () => {
  const data = catalog();
  data.items.push(
    { code: 'F010', name: 'بياض', group: 'feed', unit: 'جرام', barcode: '03561' },
    { code: 'F03', name: 'مستبعد', group: 'feed', unit: 'جرام' },
  );
  const schema = recordSearch(data, { name: 'item' });
  const rows = ['', 'F01', 'F010', 'F03'].map((value) => ({
    option: { value }, label: 'بياض', disabled: value === 'F03',
  }));
  const records = indexRecords(rows, schema);
  const find = (text, mode, filters = {}) =>
    searchRecords(records, text, mode, filters).map(({ option }) => option.value);
  assert.deepEqual(find('', 'contains'), ['F01', 'F010']);
  assert.deepEqual(find('F٠١', 'prefix'), ['F01', 'F010']);
  assert.deepEqual(find('٠١', 'prefix'), []);
  assert.deepEqual(find('F०१', 'exact'), ['F01']);
  assert.deepEqual(find('٠١', 'contains', { group: 'اعلاف', unit: 'كيس ٢٠', barcode: '٠٣٥٦' }), ['F01']);
  assert.deepEqual(find('KGM', 'exact', { code: 'F010' }), []);
  assert.deepEqual(find('بيّـاض', 'exact', { group: 'F01' }), []);
  assert.equal(searchRecords(records, 'بياض', 'exact', { barcode: '3561' })[0].option, rows[2].option);
});

test('يفصل البحث المتقدم بيانات الصنف والمجموعة ويتبع تحديثات السجلات', () => {
  const data = catalog();
  data.locations = [{ code: 'L', name: 'المخزن' }];
  data.itemGroups.push({ code: 'layers', name: 'علف البياض', parent: 'feed' });
  Object.assign(data.items[0], { itemGroup: 'layers', defaultLocation: 'L', brand: 'الريف', standardRate: '50' });
  const picker = recordSearch(data, { id: 'calculator-item' });
  const row = picker.describe({ value: 'F01' });
  assert.deepEqual(row.group, ['علف البياض', 'layers']);
  assert.deepEqual(row.location, ['المخزن', 'L']);
  assert(matchesSearch('كيس ٢٠ KGM', row.unit));
  assert.equal(row.barcode, '0356');
  assert.equal(row.brand, 'الريف');
  assert(!('standardRate' in row));
  assert.deepEqual(recordSearch(data, { id: 'item-variantOf' }).describe({ value: 'F01' }), row);
  assert.deepEqual(picker.describe({ value: '@draft', label: 'صنف جديد' }), { name: 'صنف جديد' });
  const draft = { value: 'F01', label: 'صنف معدّل', dataset: { draft: 'true' } };
  assert.deepEqual(picker.describe(draft), { name: 'صنف معدّل' });
  assert.deepEqual(optionDetails(data, { id: 'calculator-item' }, draft), {});
  data.items = [{ code: 'F01', name: 'اسم جديد', unit: 'كجم' }];
  const updated = picker.describe({ value: 'F01' });
  assert.equal(updated.name, 'اسم جديد');
  assert.equal(updated.barcode, '');
  const group = recordSearch(data, { name: 'parent', form: { id: 'group-parent-form' } });
  assert.deepEqual(group.describe({ value: 'layers' }).parent, ['أعلاف', 'feed']);
  assert.deepEqual(group.describe({ value: 'all', label: 'الكل' }), { name: 'الكل' });
});

test('يبحث بالوحدة وفئتها ومرادفاتها في الحاسبة وحركات المخزون والحقول المتداخلة', () => {
  const data = catalog();
  const unit = recordSearch(data, { name: 'uom' }).describe({ value: 'Kilograms', dataset: { code: 'kg' } });
  assert.equal(unit.commonCode, 'KGM');
  assert.deepEqual(unit.name, ['Kilograms', 'كجم']);
  assert.deepEqual(unit.category, ['الكتلة', 'mass']);
  assert(matchesSearch('Kilograms كيلوجرام', unit.alias));
  for (const control of [{ id: 'calculator-to' }, { id: 'conversion-fromCode' }, { id: 'item-unit' }]) {
    const picker = recordSearch(data, control);
    assert.equal(picker.describe({ value: 'kg' }).symbol, 'kg');
    assert.deepEqual(picker.describe({ value: '@draft-1', label: 'كيس خاص' }), { name: 'كيس خاص' });
  }
  for (const name of ['unit', 'altUnit', 'weightUom', 'purchaseUom', 'salesUom'])
    assert.equal(recordSearch(data, { name }).describe({ value: 'جرام' }).code, 'gram');
  const egg = recordSearch(data, { name: 'eggUnit' });
  assert.equal(egg.describe({ value: '30' }).code, 'tray');
  assert(matchesSearch('٣٠', egg.describe({ value: '30', label: 'طبق 30 بيضة' }).name));
  assert.equal(egg.describe({ value: 'custom' }), undefined);
  const category = recordSearch(data, { id: 'linked-unit-category-input' }).describe({ value: 'الكتلة' });
  assert.deepEqual(category, { code: 'mass', name: 'الكتلة' });
  assert.deepEqual(recordSearch(data, { id: 'conversion-categoryCode' }).describe({ value: 'mass' }), category);
});

test('يتبع البحث المتقدم حقل السجل عند تشابه الرموز ولا يعرض الأرصدة أو القوائم الثابتة', () => {
  const data = {
    locations: [{ code: 'kg', name: 'مستودع' }], barns: [{ code: 'kg', name: 'حظيرة' }],
    flocks: [{ code: 'F01', barn: 'kg', start: '2026-01-01' }],
    assets: [{ code: 'A01', name: 'مبنى', cost: 123, allocations: [{ barn: 'kg' }] }],
    invoices: [{ ref: 'P01', party: 'مورد', date: '2026-02-01', balance: 500 }],
    accounts: { 111: ['النقدية', 'assets'] },
  };
  const movement = (name) => ({ name, form: { id: 'event-form' } });
  const describe = (control, value) => recordSearch(data, control).describe({ value });
  for (const control of [movement('to'), movement('location'), { name: 'defaultLocation', form: { id: 'item-form' } }])
    assert.deepEqual(describe(control, 'kg'), { code: 'kg', name: 'مستودع' });
  assert.equal(describe(movement('barn'), 'kg').name, 'حظيرة');
  assert.deepEqual(describe(movement('asset'), 'A01'), { code: 'A01', name: 'مبنى', location: ['حظيرة', 'kg'] });
  assert.deepEqual(describe(movement('invoice'), 'P01'), { ref: 'P01', party: 'مورد', date: '2026-02-01' });
  assert.deepEqual(describe({ id: 'ledgerAccount' }, '111'), { code: '111', name: 'النقدية' });
  for (const control of [movement('flock'), { id: 'flockFilter' }])
    assert.deepEqual(describe(control, 'F01'), { code: 'F01', location: ['حظيرة', 'kg'], date: '2026-01-01' });
  for (const control of [movement('category'), movement('product'), { id: 'language' }, { id: 'item-status' }])
    assert.equal(recordSearch(data, control), undefined);
  assert.equal(recordSearch(null, movement('invoice')), undefined);
});
