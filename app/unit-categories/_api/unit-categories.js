const canonical = (name) => name.normalize().trim().replace(/\s+/gu, ' ').toLowerCase();
export function categoryByName(farm, name) {
  const key = canonical(name);
  return key ? farm.unitCategories.find((row) => canonical(row.name) === key) : undefined;
}

export function saveUnitCategory(save, form, raw) {
  return save('master', {
    kind: 'unitCategory', originalCode: form.dataset.original || undefined,
    value: { name: raw.name, modified: form.dataset.original ? form.dataset.modified : undefined },
  });
}
