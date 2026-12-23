import assert from 'node:assert/strict';
import test from 'node:test';
import { farmRecordPreview, recordTarget } from '../public/record-target.js';

const event = { id: 'event-form' };
const item = { id: 'item-form', dataset: { kind: 'item', original: 'علف-01' } };
const quick = { id: 'linked-master-form', dataset: { kind: 'item' } };
const data = {
  items: [{ code: 'علف-01', name: 'علف', unit: 'Translated stock label', unitCode: 'kg' },
    { code: 'BASE', name: 'قالب', hasVariants: true }],
  itemGroups: [{ code: 'feed', name: 'أعلاف' }, { code: 'parent', name: 'رئيسية', isGroup: true }],
  units: [{ code: 'kg', name: 'كجم', aliases: ['Kilogram'] }, { code: 'gram', name: 'جرام' },
    { code: 'tray', name: 'طبق' }, { code: 'carton', name: 'كرتون' }, { code: 'each', name: 'حبة' },
    { code: 'PACK', name: 'عبوة خاصة' }],
  unitCategories: [{ code: 'mass', name: 'الكتلة' }],
  barns: [{ code: 'kg', name: 'حظيرة' }],
  locations: [{ code: 'kg', name: 'مستودع' }],
  flocks: [{ code: 'F01' }],
  invoices: [{ ref: 'INV-02', party: 'مورد' }],
  assets: [{ code: 'A01', name: 'مبنى' }],
};
const select = (name, value, form = event) => recordTarget(data, { form, name, value });
const byId = (id, value) => recordTarget(data, { id, value });

test('تفتح الأصناف والقوالب والمجموعات من القوائم والنماذج بالرمز المحفوظ', () => {
  const reference = { kind: 'item', code: 'علف-01', name: 'علف', href: '/items?code=' + encodeURIComponent('علف-01') + '#details' };
  assert.deepEqual(select('item', reference.code), reference);
  assert.deepEqual(byId('calculator-item', reference.code), reference);
  assert.equal(byId('item-variantOf', 'BASE').href, '/items?code=BASE#details');
  assert.deepEqual(select('variantOf', 'BASE', item), byId('item-variantOf', 'BASE'));
  const group = byId('item-group', 'feed');
  assert.equal(group.href, '/item-groups?code=feed');
  assert.deepEqual(recordTarget(data, { form: item, name: 'group', value: 'feed', disabled: true }), group);
  assert.deepEqual(select('group', 'feed', quick), group);
  assert.equal(select('parent', 'parent', { id: 'group-inline-form' }).kind, 'itemGroup');
  assert.equal(select('parent', 'all', { id: 'group-parent-form' }), undefined);
});

test('تتبع روابط الوحدات والفئات رمز الاختيار أو الاسم المطابق وتراعي تغير المسودة', () => {
  const kg = { kind: 'unit', code: 'kg', name: 'كجم', href: '/units?code=kg' };
  for (const id of ['item-unit', 'calculator-from', 'calculator-to', 'conversion-from', 'conversion-to',
    'conversion-fromCode', 'conversion-toCode']) assert.deepEqual(byId(id, 'kg'), kg);
  for (const name of ['altUnit', 'weightUom', 'purchaseUom', 'salesUom'])
    assert.deepEqual(select(name, 'Kilogram', item), kg);
  assert.deepEqual(select('unit', 'كجم', quick), kg);
  for (const control of [{ name: 'unit' }, { id: 'item-base-unit' }]) {
    const field = { ...control, form: item, value: data.items[0].unit, readOnly: true };
    assert.deepEqual(recordTarget(data, field), kg);
    assert.equal(recordTarget(data, { ...field, value: 'جرام' }).code, 'gram');
    assert.equal(recordTarget(data, { ...field, value: 'جرا' }), undefined);
  }
  const unit = { form: event, name: 'uom', value: 'Translated stock label', selectedOptions: [{ dataset: { code: 'kg' } }] };
  assert.deepEqual(recordTarget(data, unit), kg);
  for (const [size, code] of [['1', 'each'], ['30', 'tray'], ['360', 'carton'], ['PACK', 'PACK']])
    assert.equal(select('eggUnit', size).code, code);
  for (const id of ['item-unitCategory', 'unit-category', 'conversion-category', 'conversion-categoryCode'])
    assert.equal(byId(id, 'mass').href, '/unit-categories?code=mass');
  for (const id of ['unit-category-input', 'linked-unit-category-input'])
    assert.equal(byId(id, '  الكتلة ').kind, 'unitCategory');
});

test('تفتح المراجع التشغيلية حسب نوع الحقل حتى عند تطابق رموزها', () => {
  const location = { kind: 'location', code: 'kg', name: 'مستودع' };
  assert.deepEqual(select('location', 'kg'), location);
  assert.deepEqual(select('to', 'kg'), location);
  assert.deepEqual(select('defaultLocation', 'kg', item), location);
  assert.deepEqual(select('defaultLocation', 'kg', { id: 'group-form' }), location);
  assert.equal(select('barn', 'kg').kind, 'barn');
  assert.equal(select('flock', 'F01').kind, 'flock');
  assert.deepEqual(select('flock', 'F01'), byId('flockFilter', 'F01'));
  assert.deepEqual(select('invoice', 'INV-02'), { kind: 'invoice', code: 'INV-02', name: 'INV-02' });
  assert.equal(select('asset', 'A01').name, 'مبنى');
});

test('لا تظهر وجهة فتح لسجل غير متاح أو مسودة أو حقل غير مرتبط', () => {
  for (const field of [
    { id: 'item-unit', value: '' }, { id: 'calculator-item', value: '@draft' },
    { id: 'calculator-from', value: '@draft-1' }, { id: 'unit-category-input', value: 'الكت' },
    { form: event, name: 'eggUnit', value: 'custom' }, { form: event, name: 'category', value: 'الكتلة' },
    { form: item, name: 'altUnit', value: 'اسم جديد' }, { form: event, name: 'product', value: 'kg' },
    { id: 'item-sort', value: 'feed' }, { id: 'language', value: 'kg' },
  ]) assert.equal(recordTarget(data, field), undefined);
  const field = { form: event, name: 'invoice', value: 'INV-02' };
  assert.equal(recordTarget({ ...data, invoices: undefined }, field), undefined);
  assert.equal(recordTarget(null, field), undefined);
});

const preview = (control, snapshot = data, finance = true) =>
  farmRecordPreview(snapshot, control, { finance, tr: (key) => key });
const movement = (name, value) => ({ form: event, name, value });

test('تعرض المعاينة بيانات الصنف بحسب الصلاحية وتقرأ أحدث نسخة عند تغيير السجل', () => {
  const field = movement('item', 'علف-01');
  const snapshot = {
    ...data,
    items: [{
      ...data.items[0], itemGroup: 'feed', defaultLocation: 'kg', unit: 'كجم',
      purchaseUom: 'كيس 20 كجم', brand: 'علامة', barcode: '0456', description: 'علف بادئ',
      standardRate: '170', supplier: 'شركة خاصة', textOrigins: { name: 'ar' },
    }],
  };
  const basic = {
    type: 'الصنف', title: 'علف', code: 'علف-01', fields: [
      ['مجموعة الصنف', 'أعلاف'], ['وحدة المخزون', 'كجم'],
      ['وحدة الشراء الافتراضية', 'كيس 20 كجم'], ['المستودع الافتراضي', 'مستودع'],
    ],
  };
  assert.deepEqual(preview(field, snapshot, false), basic);
  assert.deepEqual(preview(field, snapshot), {
    ...basic, fields: [...basic.fields, ['العلامة التجارية', 'علامة'], ['الباركود', '0456'], ['الوصف', 'علف بادئ']],
  });
  snapshot.items = [{ ...snapshot.items[0], name: 'العلف المحدّث' }];
  assert.equal(preview(field, snapshot).title, 'العلف المحدّث');
  snapshot.items = [];
  assert.equal(preview(field, snapshot), undefined);
});

test('تتبع المعاينة مجموعة الصنف والوحدة المترجمة وفئتها في الحقول المخصصة للقراءة', () => {
  const snapshot = {
    ...data,
    itemGroups: [{ ...data.itemGroups[0], stockGroup: 'feed', defaultLocation: 'kg', parent: 'parent' }, data.itemGroups[1]],
    units: [{ ...data.units[0], symbol: 'kg', commonCode: 'KGM', categoryCode: 'mass' }],
  };
  assert.deepEqual(preview({ form: quick, name: 'group', value: 'feed' }, snapshot).fields,
    [['المجموعة الرئيسية', 'رئيسية'], ['تصنيف المخزون', 'أعلاف'], ['المستودع الافتراضي', 'مستودع']]);
  const base = { id: 'item-base-unit', form: item, value: data.items[0].unit, readOnly: true };
  const unit = preview(base, snapshot);
  assert.equal(unit.title, 'كجم');
  assert.equal(Object.fromEntries(unit.fields)['الرمز المشترك'], 'KGM');
  assert.equal(Object.fromEntries(unit.fields)['الفئة'], 'الكتلة');
  assert.deepEqual(unit, preview({ id: 'calculator-from', value: 'kg' }, snapshot));
  assert.deepEqual(unit, preview({
    ...movement('uom', 'Kilograms'), selectedOptions: [{ dataset: { code: 'kg' } }],
  }, snapshot));
  assert.deepEqual(preview({ id: 'unit-category-input', value: 'الكتلة', readOnly: true }, snapshot).fields,
    [['عدد الوحدات', '1']]);
  assert.equal(preview(movement('eggUnit', '30')).code, 'tray');
});

test('تظل مراجع القطعان والمخازن مستقلة وتقتصر معاينة الفاتورة والأصل والحساب على المصرح لهم', () => {
  const snapshot = {
    ...data,
    flocks: [{ code: 'F01', barn: 'kg', count: 0, disposed: '2026-02-01' }, { code: 'F02', barn: 'kg' }],
    invoices: [{ ...data.invoices[0], date: '2026-01-01', balance: 100 }],
    assets: [{ ...data.assets[0], category: 'building', cost: 300, barn: 'kg' }],
    accounts: { 111: ['النقدية', 'asset'] },
  };
  const invoice = movement('invoice', 'INV-02'), asset = movement('asset', 'A01');
  const account = { id: 'ledgerAccount', value: '111' };
  for (const field of [account, asset, invoice]) assert.equal(preview(field, snapshot, false), undefined);
  assert.deepEqual(preview(invoice, snapshot).fields, [['الطرف', 'مورد'], ['التاريخ', '2026-01-01']]);
  assert.deepEqual(preview(asset, snapshot).fields,
    [['نوع الأصل', 'حظيرة / مبنى'], ['الجاهزية', 'تحت التنفيذ'], ['الحظيرة', 'حظيرة']]);
  assert.equal(preview(account, snapshot).title, 'النقدية');
  assert.equal(preview(movement('location', 'kg'), snapshot, false).title, 'مستودع');
  assert.deepEqual(preview(movement('barn', 'kg'), snapshot, false).fields, [['القطيع', 'F02']]);
  assert.deepEqual(preview({ id: 'flockFilter', value: 'F01' }, snapshot, false).fields,
    [['الحظيرة', 'حظيرة'], ['المرحلة', 'مستبعد'], ['المتبقي', '0']]);
});

test('لا تُعاين المسودة حتى مع تطابق الرمز ولا تظهر معاينة أثناء البحث أو للقيم غير المرتبطة', () => {
  const calculator = { id: 'calculator-item', value: 'علف-01' };
  for (const field of [
    { ...calculator, selectedOptions: [{ dataset: { draft: 'true' } }] },
    { ...calculator, dataset: { choiceQuery: '' } },
    { ...calculator, getAttribute: () => 'true' },
    { ...calculator, selectedOptions: [{ disabled: true }] },
    { id: 'item-unit', value: '' }, { id: 'item-group', value: 'all' }, { id: 'item-sort', value: 'feed' },
    { id: 'calculator-from', value: '@draft-1' }, { id: 'unit-category-input', value: 'الكت' },
    { form: item, name: 'altUnit', value: 'وحدة جديدة' }, movement('eggUnit', 'custom'),
  ]) assert.equal(preview(field), undefined);
});
