import { linkedMasterKind } from './linked-masters.js';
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
  itemGroup: (code) => '/item-groups?code=' + encodeURIComponent(code),
  unit: unitURL,
  unitCategory: categoryURL,
};

function target(kind, row) {
  if (!row) return;
  const { code, name } = row;
  return links[kind] ? { kind, code, name, href: links[kind](code) } : { kind, code, name: name || code };
}

// Resolve against the current farm snapshot. A search term, a draft-only unit
// or a choice deleted since the form opened must never become a record URL.
export function recordTarget(data, control) {
  if (!data || !control?.value) return;
  const { id, name, value, form } = control;
  const kind = linkedMasterKind(control);
  if (kind === 'item' || kind === 'template')
    return target('item', data.items?.find((row) => row.code === value));
  if (kind === 'location') return target(kind, data.locations?.find((row) => row.code === value));
  if (kind === 'barn') return target(kind, data.barns?.find((row) => row.code === value));

  const item = form?.dataset?.kind === 'item' || form?.id === 'item-form';
  if (id === 'item-group' || (item && name === 'group') || (name === 'parent' && form?.id?.startsWith('group-'))) {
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
  if (name === 'invoice') {
    const invoice = data.invoices?.find((row) => row.ref === value);
    if (invoice) return target('invoice', { code: invoice.ref });
  }
  if (name === 'uom') {
    const code = control.selectedOptions?.[0]?.dataset?.code;
    return target('unit', findUnit(data, code ? '' : value, code));
  }
  if (name === 'eggUnit' && value !== 'custom')
    return target('unit', findUnit(data, '', eggPackages.get(value) ?? value));
}
