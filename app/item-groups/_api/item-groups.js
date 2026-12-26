export function itemGroupValue(form) {
  const data = Object.fromEntries(new FormData(form));
  form.partyPicker?.prepare(data);
  data.isGroup = !!form.elements.isGroup?.checked;
  data.stockGroup = form.elements.stockGroup.value;
  if (form.dataset.original) data.modified = form.dataset.modified;
  return data;
}

export function saveItemGroup(save, form) {
  return save('master', {
    kind: 'itemGroup', originalCode: form.dataset.original || undefined, value: itemGroupValue(form),
  });
}
