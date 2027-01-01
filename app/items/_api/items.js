import { itemAccountFields, itemCenterFields } from '../../../public/item-accounting.js';

export const unitDefaults = ['purchaseUom', 'salesUom'];

export function importItemRow(api, value) {
  return api('master', { method: 'POST', body: { kind: 'item', value } });
}

export function saveLinkedItem(save, form) {
  const value = itemValue(form);
  if (form.linkedControl?.name === 'assetItem') Object.assign(value, { isFixedAsset: true, isStockItem: false });
  if (form.linkedControl?.name === 'serviceItem') Object.assign(value, { isStockItem: false, isPurchaseItem: true });
  return save('master', { kind: 'item', value });
}

export function itemValue(form) {
  const data = Object.fromEntries(new FormData(form));
  form.partyPicker?.prepare(data);
  // Disabled controls are still part of the item, including immutable groups.
  data.group = form.elements.group.value;
  if (form.dataset.template === 'yes') data.hasVariants = true;
  for (const checkbox of form.querySelectorAll('[type=checkbox][name]')) data[checkbox.name] = checkbox.checked;
  if (!data.linkedToFlock) delete data.flockProduct;
  if (form.id === 'item-form') {
    const row = { company:data.itemDefaultCompany };
    delete data.itemDefaultCompany;
    for (const key of ['priceList', ...itemAccountFields, ...itemCenterFields]) {
      if (data[key]) row[key] = data[key];
      delete data[key];
    }
    if (data.isFixedAsset) {
      for (const key of ['enableDeferredExpense', 'deferredExpenseMonths', 'enableDeferredRevenue', 'deferredRevenueMonths'])
        delete data[key];
    } else data.itemDefaults = row.company ? [row] : [];
    const toggle = form.elements.enableSalePackaging;
    if (toggle?.checked && !toggle.disabled) {
      const { trayUnit, trayItem, cartonUnit, cartonItem } = data;
      data.salePackaging = { trayUnit, trayItem };
      if (cartonUnit || cartonItem) Object.assign(data.salePackaging, { cartonUnit, cartonItem });
    } else if (toggle?.defaultChecked) data.salePackaging = null;
    for (const key of ['enableSalePackaging', 'trayUnit', 'trayItem', 'cartonUnit', 'cartonItem']) delete data[key];
    for (const name of unitDefaults) data[name] = form.elements[name].value;
    delete data.altUnit;
    delete data.factor;
    data.uoms = [...form.querySelectorAll('#item-uoms .item-uom-row')].map((row) => ({
      unit: row.querySelector('[name=altUnit]').value.trim(),
      factor: row.querySelector('[name=factor]').value.replace(/^\./, '0.'),
    }));
    if (form.dataset.original) {
      data.modified = form.dataset.modified;
      data.originalName = form.elements.namedItem('name').defaultValue;
      data.originalUnit = form.elements.unit.defaultValue;
    }
  }
  return data;
}

export function saveItem(save, form) {
  return save('master', {
    kind: 'item', originalCode: form.dataset.original || undefined, value: itemValue(form),
  });
}
