export const unitDefaults = ['purchaseUom', 'salesUom'];

export function importItemRow(api, value) {
  return api('master', { method: 'POST', body: { kind: 'item', value } });
}

export function saveLinkedItem(save, form) {
  const value = itemValue(form);
  if (form.linkedControl?.name === 'assetItem') Object.assign(value, { isFixedAsset: true, isStockItem: false });
  if (form.linkedControl?.name === 'expenseItem') Object.assign(value, { isStockItem: false, isPurchaseItem: true });
  return save('master', { kind: 'item', value });
}

export function itemValue(form) {
  const data = Object.fromEntries(new FormData(form));
  form.partyPicker?.prepare(data);
  // Disabled controls are still part of the item, including immutable groups.
  data.group = form.elements.group.value;
  if (form.dataset.template === 'yes') data.hasVariants = true;
  for (const checkbox of form.querySelectorAll('[type=checkbox]')) data[checkbox.name] = checkbox.checked;
  if (form.id === 'item-form') {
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
