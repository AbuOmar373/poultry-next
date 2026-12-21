import assert from 'node:assert/strict';
import test from 'node:test';
import { recordTarget } from '../public/record-target.js';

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
