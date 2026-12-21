import { itemGroupCode } from './item-groups.js';
import { unitSearchFields } from './search-text.js';
import { findUnit } from './units.js';

// Master lists are replaced on refresh, including after inline creation.
// Index each snapshot once so opening a large picker stays linear.
const indexes = new WeakMap();
function byCode(rows, code) {
  if (!rows || !code) return;
  if (!indexes.has(rows)) indexes.set(rows, new Map(rows.map((row) => [row.code, row])));
  return indexes.get(rows).get(code);
}

const hint = (...values) => [...new Set(values.filter(Boolean))].join(' · ');
function unitDetails(unit) {
  if (!unit) return {};
  return {
    hint: hint(unit.symbol, unit.commonCode, unit.category),
    keywords: [...unitSearchFields(unit), unit.category, unit.categoryCode].filter(Boolean),
  };
}

function itemDetails(data, item) {
  if (!item) return {};
  const group = byCode(data.itemGroups, itemGroupCode(item));
  const base = findUnit(data, item.unit, item.unitCode);
  const packs = [item.purchaseUom, item.salesUom, ...(item.uoms ?? []).map((row) => row.unit)];
  return {
    hint: hint(group?.name, item.unit),
    keywords: [item.code, item.name, item.barcode, item.brand, group?.name, item.unit, ...unitSearchFields(base),
      ...[...new Set(packs.filter(Boolean))].flatMap((name) => [name, ...unitSearchFields(findUnit(data, name))])]
      .filter(Boolean),
  };
}

const unitCodes = new Set([
  'calculator-from', 'calculator-to', 'conversion-from', 'conversion-to', 'conversion-fromCode', 'conversion-toCode', 'item-unit',
]);
const unitNames = new Set(['unit', 'altUnit', 'purchaseUom', 'salesUom', 'weightUom', 'uom']);
const eggCodes = new Map([['1', 'each'], ['30', 'tray'], ['360', 'carton']]);

// Bind metadata to the actual control, never to a coincidentally matching
// option in a different picker (e.g. a warehouse or account called "kg").
export function optionDetails(data, select, option) {
  const { value } = option;
  if (!data || !value) return {};
  const { id, name } = select;
  if (unitCodes.has(id)) return unitDetails(findUnit(data, '', value));
  if (unitNames.has(name)) return unitDetails(findUnit(data, value, option.dataset?.code));
  if (name === 'eggUnit') return unitDetails(findUnit(data, '', eggCodes.get(value) ?? value));
  if (id === 'calculator-item' || id === 'item-variantOf' || name === 'item' || name === 'variantOf')
    return itemDetails(data, byCode(data.items, value));
  if (id === 'unit-category-input') {
    const category = data.unitCategories?.find((row) => row.name === value);
    if (category) return { keywords: [category.code] };
  }
  if (id === 'item-group' || id === 'group-parent' || name === 'group') {
    const group = byCode(data.itemGroups, value);
    const parent = byCode(data.itemGroups, group?.parent);
    if (parent) return { hint: parent.name, keywords: [parent.name, parent.code] };
  }
  return {};
}

export function jumpOptions(data, nav) {
  const pages = nav.map(([page, label, icon]) => ({ page, label, icon }));
  const choices = [...pages];
  for (const { page, label: group, icon } of pages) {
    const add = (code, label, details = {}) => {
      if (code && label) choices.push({ page, group, icon, code, label, ...details });
    };
    if (page === 'items') {
      for (const item of data.items ?? []) {
        const details = itemDetails(data, item);
        details.hint = hint(item.code, details.hint);
        add(item.code, item.name, details);
      }
    } else if (page === 'item-groups') {
      for (const row of data.itemGroups ?? []) {
        if (row.code === 'all') continue;
        const parent = byCode(data.itemGroups, row.parent);
        add(row.code, row.name, { hint: parent?.name, keywords: [row.code, parent?.name].filter(Boolean) });
      }
    } else if (page === 'units') {
      for (const unit of data.units ?? []) add(unit.code, unit.name, unitDetails(unit));
    } else if (page === 'unit-categories') {
      for (const row of data.unitCategories ?? []) add(row.code, row.name, { keywords: [row.code] });
    } else if (page === 'unit-conversions') {
      for (const row of data.unitConversions ?? []) {
        const from = findUnit(data, '', row.fromCode), to = findUnit(data, '', row.toCode);
        if (!from || !to) continue;
        add(row.code, from.name + ' ⇄ ' + to.name, {
          hint: hint(row.code, from.category),
          keywords: [row.code, row.erpId, from.category, row.categoryCode, ...unitSearchFields(from), ...unitSearchFields(to)]
            .filter(Boolean),
        });
      }
    }
  }
  return choices;
}
