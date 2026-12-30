import { linkedMasterKind } from './linked-masters.js';
import { itemGroupCode } from './item-groups.js';
import { categoryByName, categoryURL } from './unit-categories.js';
import { findUnit, unitURL } from './units.js';

const unitSelectors = new Set([
  'item-unit', 'conversion-from', 'conversion-to', 'conversion-fromCode', 'conversion-toCode',
  'calculator-from', 'calculator-to',
]);
const categorySelectors = new Set(['unit-category', 'item-unitCategory', 'conversion-category', 'conversion-categoryCode']);
const itemUnitFields = new Set(['unit', 'altUnit', 'weightUom', 'purchaseUom', 'salesUom']);
const eggPackages = new Map([['1', 'each'], ['30', 'tray'], ['360', 'carton']]);
const links = {
  item: (code) => '/items?code=' + encodeURIComponent(code) + '#details',
  supplier: (code) => '/accounts/suppliers?party=' + encodeURIComponent(code),
  customer: (code) => '/accounts/customers?party=' + encodeURIComponent(code),
  itemGroup: (code) => '/item-groups?code=' + encodeURIComponent(code),
  unit: unitURL,
  unitCategory: categoryURL,
};

function target(kind, row) {
  if (row) return { kind, row, code: kind === 'invoice' ? row.ref : row.code };
}

// Opening a record and previewing it must agree on its identity, including
// when two record types share a code or a unit is displayed in translation.
function selectedRecord(data, control) {
  if (!data || !control?.value) return;
  const { id, name, value, form } = control;
  if (form?.partyPicker?.input === control) {
    const row = form.partyPicker.selected();
    if (row) return { kind: row.side === 'ar' ? 'customer' : 'supplier', row, code: row.key };
    return;
  }
  const kind = linkedMasterKind(control);
  if (kind === 'item' || kind === 'template' || (form?.id === 'event-form' && name === 'eggItem') ||
      (form?.id === 'acc-lines-sale' && /^eggItem_[1-9]\d*$/.test(name)))
    return target('item', data.items?.find((row) => row.code === value));
  if (kind === 'location') return target(kind, data.locations?.find((row) => row.code === value));
  if (kind === 'barn') return target(kind, data.barns?.find((row) => row.code === value));

  const item = form?.dataset?.kind === 'item' || form?.id === 'item-form';
  if (id === 'item-group' || id === 'group-parent' || (item && name === 'group') ||
      (name === 'parent' && form?.id?.startsWith('group-'))) {
    if (value === 'all') return;
    return target('itemGroup', data.itemGroups?.find((row) => row.code === value));
  }
  if (categorySelectors.has(id)) return target('unitCategory', data.unitCategories?.find((row) => row.code === value));
  if ((id === 'unit-category-input' || id === 'linked-unit-category-input') && data.unitCategories)
    return target('unitCategory', categoryByName(data, value));
  if (unitSelectors.has(id)) return target('unit', findUnit(data, '', value));
  if (id === 'item-base-unit' || (item && itemUnitFields.has(name))) {
    // Only the unchanged stock label can inherit the saved unit code across
    // translations. A partially typed replacement has no such identity.
    const original = (id === 'item-base-unit' || name === 'unit') && form?.dataset?.original;
    const saved = original && data.items?.find((row) => row.code === original);
    return target('unit', findUnit(data, value, saved?.unit === value ? saved.unitCode : undefined));
  }

  const movement = form?.id === 'event-form';
  if (id === 'flockFilter' || (movement && name === 'flock'))
    return target('flock', data.flocks?.find((row) => row.code === value));
  if (!movement) return;
  if (name === 'asset') return target('asset', data.assets?.find((row) => row.code === value));
  if (name === 'invoice') return target('invoice', data.invoices?.find((row) => row.ref === value));
  if (name === 'uom') {
    const code = control.selectedOptions?.[0]?.dataset?.code;
    return target('unit', findUnit(data, code ? '' : value, code));
  }
  if (name === 'eggUnit' && value !== 'custom')
    return target('unit', findUnit(data, '', eggPackages.get(value) ?? value));
}

export function recordTarget(data, control) {
  const selected = selectedRecord(data, control);
  if (!selected) return;
  const { kind, row, code } = selected;
  const name = row.name || code;
  if (!links[kind]) return { kind, code, name };
  const fields = control.form?.elements;
  const wages = kind === 'supplier' && (fields?.direction?.value === 'wages' || fields?.wages?.value === 'yes');
  return { kind, code, name, href: links[kind](code) + (wages ? '&csType=other' : '') };
}

// Only expose display fields from the current farm snapshot. A role may
// select stock for a movement without permission to open the item editor.
export function farmRecordPreview(data, control, { tr, finance }) {
  if (!data || !control?.value || control.dataset?.choiceQuery !== undefined ||
      control.getAttribute?.('aria-expanded') === 'true') return;
  const option = control.selectedOptions?.[0];
  if (option?.dataset?.draft !== undefined || option?.hidden || option?.disabled) return;
  if (control.id === 'ledgerAccount') {
    const title = finance && data.accounts?.[control.value]?.[0];
    if (title) return { type: tr('الحساب'), title, code: control.value, fields: [] };
    return;
  }
  const selected = selectedRecord(data, control);
  if (!selected) return;
  const { kind, row, code } = selected;
  const nameOf = (rows, key) => rows?.find((entry) => entry.code === key)?.name;
  const card = (type, ...fields) => ({
    type, title: row.name || code, code,
    fields: fields.filter(([, value]) => value != null && value !== '')
      .map(([label, value]) => [label, String(value)]),
  });
  switch (kind) {
    case 'item':
      return card(tr('الصنف'),
        [tr('مجموعة الصنف'), nameOf(data.itemGroups, itemGroupCode(row))],
        [tr('وحدة المخزون'), row.unit],
        [tr('وحدة الشراء الافتراضية'), row.purchaseUom],
        [tr('المستودع الافتراضي'), nameOf(data.locations, row.defaultLocation)],
        ...(finance ? [
          [tr('وحدة البيع الافتراضية'), row.salesUom],
          [tr('العلامة التجارية'), row.brand],
          [tr('الباركود'), row.barcode],
          [tr('الوصف'), row.description],
        ] : []));
    case 'itemGroup': {
      const stock = { feed: tr('أعلاف'), medicine: tr('أدوية'), packing: tr('تعبئة'), other: tr('مواد أخرى') };
      return card(tr('مجموعة الصنف'),
        [tr('المجموعة الرئيسية'), row.parent === 'all' ? tr('كل مجموعات الأصناف') : nameOf(data.itemGroups, row.parent)],
        [tr('تصنيف المخزون'), stock[row.stockGroup]],
        [tr('المستودع الافتراضي'), nameOf(data.locations, row.defaultLocation)]);
    }
    case 'unit':
      return card(tr('وحدة القياس'),
        [tr('الفئة'), nameOf(data.unitCategories, row.categoryCode) || row.category],
        [tr('الرمز'), row.symbol],
        [tr('الرمز المشترك'), row.commonCode],
        [tr('الكسور'), row.wholeUnit ? tr('أعداد صحيحة فقط') : tr('تقبل الكسور')],
        [tr('الحالة'), row.enabled === false ? tr('معطّلة') : tr('مفعّلة')],
        [tr('الوصف'), row.description]);
    case 'unitCategory':
      return card(tr('فئة وحدة القياس'),
        [tr('عدد الوحدات'), data.units?.filter((unit) => unit.categoryCode === code).length]);
    case 'location':
      return card(tr('المستودع / الصومعة'));
    case 'barn':
      return card(tr('الحظيرة'),
        [tr('القطيع'), data.flocks?.find((flock) => flock.barn === code && !flock.disposed)?.code]);
    case 'flock':
      return card(tr('القطيع'),
        [tr('الحظيرة'), nameOf(data.barns, row.barn)],
        [tr('تاريخ الاستقبال'), row.start],
        [tr('المرحلة'), row.disposed ? tr('مستبعد') : row.ready ? tr('منتج') : tr('تربية')],
        [tr('المتبقي'), row.count]);
    case 'asset': {
      if (!finance) return;
      const categories = {
        building: tr('حظيرة / مبنى'), land: tr('أرض'), equipment: tr('معدات'),
        vehicle: tr('سيارة'), other: tr('أصل ثابت آخر'),
      };
      return card(tr('الأصل'),
        [tr('نوع الأصل'), categories[row.category]],
        [tr('الجاهزية'), row.ready || tr('تحت التنفيذ')],
        [tr('الحظيرة'), nameOf(data.barns, row.barn)]);
    }
    case 'invoice':
      if (!finance) return;
      return card(tr('الفاتورة'), [tr('الطرف'), row.party], [tr('التاريخ'), row.date]);
    case 'customer':
    case 'supplier':
      if (!finance) return;
      return { type: kind === 'customer' ? tr('العميل') : tr('المورد'), title: row.party, code: row.ref, fields: [] };
  }
}
