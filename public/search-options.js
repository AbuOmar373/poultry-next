import { itemGroupCode } from './item-groups.js';
import { linkedMasterKind } from './linked-masters.js';
import { unitSearchFields } from './search-text.js';
import { findUnit } from './units.js';

// Master lists are replaced on refresh, including after inline creation.
// Index each snapshot once so opening a large picker stays linear.
function lookup(key) {
  const indexes = new WeakMap();
  return (rows, value) => {
    if (!rows || !value) return;
    if (!indexes.has(rows)) indexes.set(rows, new Map(rows.map((row) => [row[key], row])));
    return indexes.get(rows).get(value);
  };
}
const byCode = lookup('code'), byName = lookup('name'), byRef = lookup('ref');

const hint = (...values) => [...new Set(values.filter(Boolean))].join(' · ');
function unitDetails(unit) {
  if (!unit) return {};
  return {
    hint: hint(unit.symbol, unit.commonCode, unit.category),
    keywords: [...unitSearchFields(unit), unit.category, unit.categoryCode].filter(Boolean),
  };
}

function itemUnits(data, item) {
  const base = findUnit(data, item.unit, item.unitCode);
  const packs = [item.purchaseUom, item.salesUom, ...(item.uoms ?? []).map((row) => row.unit)];
  const terms = [item.unit, ...unitSearchFields(base)];
  for (const name of new Set(packs)) {
    if (name) terms.push(name, ...unitSearchFields(findUnit(data, name)));
  }
  return [...new Set(terms.filter(Boolean))];
}

function itemDetails(data, item) {
  if (!item) return {};
  const group = byCode(data.itemGroups, itemGroupCode(item));
  return {
    hint: hint(group?.name, item.unit),
    keywords: [item.code, item.name, item.barcode, item.brand, group?.name, ...itemUnits(data, item)]
      .filter(Boolean),
  };
}

const unitCodes = new Set([
  'calculator-from', 'calculator-to', 'conversion-from', 'conversion-to', 'conversion-fromCode', 'conversion-toCode', 'item-unit',
]);
const unitNames = new Set(['unit', 'altUnit', 'purchaseUom', 'salesUom', 'weightUom', 'uom']);
const eggCodes = new Map([['1', 'each'], ['30', 'tray'], ['360', 'carton']]);
const categoryCodes = new Set(['unit-category', 'item-unitCategory', 'conversion-category', 'conversion-categoryCode']);
const categoryNames = new Set(['unit-category-input', 'linked-unit-category-input']);

function unitFor(data, select, option) {
  if (unitCodes.has(select.id)) return findUnit(data, '', option.value);
  if (select.name === 'eggUnit') return findUnit(data, '', eggCodes.get(option.value) ?? option.value);
  return findUnit(data, option.value, option.dataset?.code);
}

const isUnit = ({ id, name }) => unitCodes.has(id) || unitNames.has(name) || name === 'eggUnit';
const isItem = (control) => control.id === 'item-variantOf' || control.name === 'item' || control.name === 'eggItem' ||
  (control.form?.id === 'acc-lines-sale' && /^eggItem_[1-9]\d*$/.test(control.name)) ||
  control.name === 'variantOf' || linkedMasterKind(control) === 'item';
const isGroup = ({ id, name }) => id === 'item-group' || id === 'group-parent' || name === 'group' || name === 'parent';

// An edited draft in the calculator can reuse the saved item's code.
function itemFor(data, select, option) {
  if (select.id === 'calculator-item' && option.dataset?.draft !== undefined) return;
  return byCode(data.items, option.value);
}

// Bind metadata to the actual control, never to a coincidentally matching
// option in a different picker (e.g. a warehouse or account called "kg").
export function optionDetails(data, select, option) {
  const { value } = option;
  if (!data || !value) return {};
  if (isUnit(select)) return unitDetails(unitFor(data, select, option));
  if (isItem(select)) return itemDetails(data, itemFor(data, select, option));
  if (categoryNames.has(select.id)) {
    const category = byName(data.unitCategories, value);
    if (category) return { keywords: [category.code] };
  }
  if (isGroup(select)) {
    const group = byCode(data.itemGroups, value);
    const parent = byCode(data.itemGroups, group?.parent);
    if (parent) return { hint: parent.name, keywords: [parent.name, parent.code] };
  }
  return {};
}

// Describe the field's existing options only. The caller keeps the original
// option as its identity, even for a translated unit or a draft-only choice.
export function recordSearch(data, control) {
  if (!data || !control) return;
  const { id, name, form } = control;
  const record = (fields, describe) => ({
    fields,
    describe(option) {
      const { value } = option;
      if (!value || (name === 'eggUnit' && value === 'custom')) return;
      return describe(value, option) ?? { name: option.label || value };
    },
  });
  const identity = (row) => row && { code: row.code, name: row.name };
  const labels = (rows, code) => [byCode(rows, code)?.name, code].filter(Boolean);

  if (isItem(control)) return record(['code', 'name', 'group', 'unit', 'barcode', 'brand', 'description', 'location'], (value, option) => {
    const item = itemFor(data, control, option);
    if (!item) return;
    return {
      ...identity(item), group: labels(data.itemGroups, itemGroupCode(item)), unit: itemUnits(data, item),
      barcode: item.barcode || '', brand: item.brand || '', description: item.description || '',
      location: labels(data.locations, item.defaultLocation),
    };
  });
  if (isUnit(control)) return record(['code', 'name', 'category', 'symbol', 'commonCode', 'alias', 'description'], (value, option) => {
    const unit = unitFor(data, control, option);
    if (!unit) return;
    const category = unit.category || byCode(data.unitCategories, unit.categoryCode)?.name;
    const keywords = unitSearchFields(unit);
    if (unitNames.has(name)) keywords.push(value);
    // Preserve a translated stock label and the number of eggs per package.
    const display = name === 'eggUnit' ? option.label : name === 'uom' ? value : '';
    return {
      code: unit.code, name: display && display !== unit.name ? [display, unit.name] : unit.name,
      category: [category, unit.categoryCode].filter(Boolean), description: unit.description || '',
      symbol: unit.symbol || '', commonCode: unit.commonCode || '',
      alias: [...new Set(keywords)].filter((term) => ![unit.name, unit.code, unit.symbol, unit.commonCode].includes(term)),
    };
  });
  if (isGroup(control)) return record(['code', 'name', 'parent'], (value) => {
    const group = byCode(data.itemGroups, value);
    if (group && value !== 'all')
      return { ...identity(group), parent: group.parent === 'all' ? [] : labels(data.itemGroups, group.parent) };
  });
  if (categoryNames.has(id) || categoryCodes.has(id)) {
    const category = categoryNames.has(id) ? byName : byCode;
    return record(['code', 'name'], (value) => identity(category(data.unitCategories, value)));
  }

  const kind = linkedMasterKind(control);
  if (kind === 'location' || kind === 'barn')
    return record(['code', 'name'], (value) => identity(byCode(kind === 'location' ? data.locations : data.barns, value)));
  if (id === 'ledgerAccount')
    return record(['code', 'name'], (value, option) => ({ code: value, name: data.accounts?.[value]?.[0] || option.label }));
  if (id === 'flockFilter' || (form?.id === 'event-form' && name === 'flock'))
    return record(['code', 'location', 'date'], (value) => {
      const flock = byCode(data.flocks, value);
      if (flock) return { code: value, location: labels(data.barns, flock.barn), date: flock.start || '' };
    });
  if (form?.partyPicker?.input === control)
    return record(['name', 'ref'], value => {
      const row = form.partyPicker.choices.get(value);
      if (row) return { name: row.party, ref: row.ref };
    });
  if (form?.id !== 'event-form') return;
  if (name === 'costItemId') return record(['code', 'name'], value =>
    identity(data.costItems.find(row => row.id === value)));
  if (name === 'asset') return record(['code', 'name', 'location'], (value) => {
    const asset = byCode(data.assets, value);
    if (!asset) return;
    const barns = asset.allocations?.map((row) => row.barn) ?? [asset.barn];
    return { ...identity(asset), location: barns.flatMap((code) => labels(data.barns, code)) };
  });
  if (name === 'invoice') return record(['ref', 'party', 'date'], (value) => {
    const invoice = byRef(data.invoices, value);
    if (invoice) return { ref: value, party: invoice.party, date: invoice.date };
  });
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
