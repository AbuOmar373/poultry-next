import { randomBytes } from 'node:crypto';
import { code, fail, STOCK, txt } from './engine.mjs';
import { messages } from './server-messages.mjs';

const names = { feed: 'أعلاف', medicine: 'أدوية', packing: 'تعبئة', other: 'مواد أخرى' };
const defaults = ['defaultLocation', 'supplier', 'purchaseTaxCategory', 'salesTaxCategory'];

// The original stock categories are implicit leaves. A farm only needs a
// master row for one of them once it changes the label, parent or defaults.
export function itemGroups(records) {
  const groups = new Map();
  for (const [key, name] of Object.entries(names))
    groups.set(key, { code: key, name, parent: 'all', isGroup: false, builtIn: true, stockGroup: key, modified: '' });
  for (const group of records) groups.set(group.code, group);
  return [...groups.values()];
}

export function displayItemGroup(group, t) {
  return group.builtIn && group.name === names[group.code] ? { ...group, name: t(group.name) } : group;
}

function lineage(group, index) {
  const path = [group];
  const visited = new Set([group.code]);
  while (group.parent !== 'all') {
    if (visited.has(group.parent)) fail('لا يمكن نقل المجموعة إلى نفسها أو إلى أحد فروعها.');
    group = index.get(group.parent);
    if (!group?.isGroup) fail('اختر مجموعة رئيسية تقبل مجموعات فرعية.');
    path.push(group);
    visited.add(group.code);
  }
  return path;
}

const nameKey = (name) => name.normalize('NFC').replace(/\s+/gu, ' ').toLowerCase();
const aliases = ({ builtIn, name, code }) =>
  (builtIn && name === names[code] ? [name, ...messages[name]] : [name]).map(nameKey);

export function normalizeItemGroup(raw, originalCode, { itemGroups, items, locations }, t) {
  const index = new Map(itemGroups.map((group) => [group.code, group]));
  const current = index.get(originalCode);
  if (originalCode !== undefined && !current) fail('مجموعة غير صالحة');
  if (raw.code && raw.code !== originalCode) fail('لا يمكن تغيير رمز مجموعة الأصناف.');
  if (current && (raw.modified ?? '') !== current.modified) return false;
  if (typeof raw.isGroup !== 'boolean') fail('اختيار غير صالح');
  const group = {
    code: current?.code ?? 'IG-' + randomBytes(8).toString('hex').toUpperCase(),
    name: txt(raw.name, 'اسم مجموعة الأصناف'),
    parent: code(raw.parent, 'المجموعة الرئيسية'),
    isGroup: raw.isGroup,
    stockGroup: raw.stockGroup || (raw.isGroup ? 'other' : current?.stockGroup),
    builtIn: !!current?.builtIn,
    modified: new Date().toISOString(),
  };
  if (current && group.modified <= current.modified)
    group.modified = new Date(Date.parse(current.modified) + 1).toISOString();
  group.created = current?.created ?? group.modified;
  if (group.builtIn) {
    if (group.isGroup || group.stockGroup !== group.code) fail('يجب أن تبقى المجموعة الأساسية فرعية بنفس تصنيف المخزون.');
    if (group.name === displayItemGroup(current, t).name) group.name = current.name;
  }
  if (typeof group.stockGroup !== 'string' || !Object.hasOwn(STOCK, group.stockGroup)) fail('مجموعة غير صالحة');
  // A name must be unambiguous in every language, including after a rename.
  const keys = new Set(aliases(group));
  const root = 'كل مجموعات الأصناف';
  if ([root, ...messages[root]].some((label) => keys.has(nameKey(label)))) fail('اسم مجموعة الأصناف مستخدم.');
  for (const other of itemGroups) {
    if (other.code === group.code) continue;
    if (aliases(other).some((key) => keys.has(key))) fail('اسم مجموعة الأصناف مستخدم.');
    if (!group.isGroup && other.parent === group.code) fail('انقل المجموعات الفرعية أولًا.');
  }
  lineage(group, index);
  if (
    current && (group.isGroup || group.stockGroup !== current.stockGroup) &&
    items.some((item) => (item.itemGroup ?? item.group) === group.code)
  )
    fail('لا يمكن تغيير نوع المجموعة أو تصنيف مخزونها ما دامت مرتبطة بأصناف.');
  for (const field of defaults) {
    const value = txt(raw[field], 'المجموعة', 160, true);
    if (value) group[field] = value;
  }
  if (group.defaultLocation && !locations.some((x) => x.code === group.defaultLocation))
    fail('{label} غير موجود: {key}', { label: 'المستودع', key: group.defaultLocation });
  return group;
}

export function assignItemGroup(item, raw, groups, creating) {
  const index = new Map(groups.map((group) => [group.code, group]));
  // Forms send the leaf code in group. A record read back from state has
  // the accounting category in group and the custom leaf in itemGroup.
  const selected = txt(raw.group, 'المجموعة', 50);
  const saved = index.get(raw.itemGroup);
  if (raw.itemGroup && (!saved || saved.isGroup)) fail('اختر مجموعة أصناف فرعية.');
  const leaf = saved?.stockGroup === selected ? saved : index.get(selected);
  if (!leaf || leaf.isGroup) fail('اختر مجموعة أصناف فرعية.');
  item.group = leaf.stockGroup;
  if (!leaf.builtIn) item.itemGroup = leaf.code;
  if (creating) {
    for (const group of lineage(leaf, index))
      for (const field of defaults) if (!item[field] && group[field]) item[field] = group[field];
  }
}
