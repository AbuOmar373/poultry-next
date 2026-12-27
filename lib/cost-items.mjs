import { randomUUID } from 'node:crypto';
import { code, date, fail, scale, txt } from './engine.mjs';
import { COST_SOURCE_GROUPS, isAccrualCostItem } from '../public/cost-items.js';
import { isExpenseItem } from '../public/expense-items.js';

// These identifiers and codes also identify the original sources when reading
// old documents. Never derive them from a translated name or a row position.
const defaults = [
  ['chicks', 10, 'شراء الصيصان', 'receipt'],
  ['transport', 20, 'نقل الصيصان', 'receipt'],
  ['feed', 30, 'الأعلاف', 'consumption'],
  ['medicine', 40, 'الأدوية', 'consumption'],
  ['packing', 50, 'مواد التعبئة', 'consumption'],
  ['other', 60, 'مواد أخرى', 'consumption'],
  ['wages', 70, 'أجور عمال المزرعة', 'wages'],
  ['electricity', 80, 'الكهرباء', 'service'],
  ['water', 90, 'المياه', 'service'],
  ['veterinary', 100, 'الخدمات البيطرية', 'service'],
  ['maintenance', 110, 'الصيانة', 'service'],
  ['services', 120, 'خدمات أخرى', 'service'],
  ['depreciation', 130, 'إهلاك الأصول', 'depreciation'],
  ['flockLoad', 140, 'تحميل تكلفة القطيع المنتج', 'flockLoad'],
];
const names = new Map(defaults.map(([id, , name]) => [id, name]));
const itemCode = number => 'CI-' + String(number).padStart(4, '0');

export function defaultCostItems() {
  return defaults.map(([id, sortOrder, name, source]) => ({
    id, code: itemCode(sortOrder), name, source, group: COST_SOURCE_GROUPS[source],
    sortOrder, active: true, builtIn: true, version: 1,
  }));
}

export function displayCostItem(item, t) {
  return item.builtIn && names.get(item.id) === item.name ? { ...item, name: t(item.name) } : item;
}

export function normalizeCostItem(raw, originalCode, data, t) {
  const current = data.costItems.find(row => row.code === originalCode);
  if (originalCode !== undefined && !current) fail('بند التكلفة غير موجود.');
  if (current && raw.version !== current.version) return false;
  if (raw.remove || raw.delete || (raw.id !== undefined && raw.id !== current?.id) ||
      (raw.code !== undefined && raw.code !== current?.code)) fail('تعريف غير صالح');
  const { source, group, active = true } = raw;
  if (typeof active !== 'boolean' || typeof source !== 'string' ||
      !Object.hasOwn(COST_SOURCE_GROUPS, source) || group !== COST_SOURCE_GROUPS[source] ||
      (current ? source !== current.source : !['wages', 'service'].includes(source)))
    fail('راجع مجموعة بند التكلفة ومصدره.');

  let name = txt(raw.name, 'الاسم');
  if (current && name === displayCostItem(current, t).name) name = current.name;
  // saveMaster runs under the farm lock. The composite master PK is the final
  // uniqueness check, including when two accountants create items together.
  let next = 1000;
  if (!current) {
    const used = new Set(data.costItems.map(row => row.code));
    while (used.has(itemCode(next))) next++;
  }
  const record = {
    id: current?.id ?? randomUUID(), code: current?.code ?? itemCode(next),
    name, source, group, active, builtIn: !!current?.builtIn,
    sortOrder: scale(raw.sortOrder ?? 500, 0, 'ترتيب العرض', true, 9999),
    version: (current?.version ?? 0) + 1,
  };
  if (raw.serviceItem) {
    const key = code(raw.serviceItem, 'الصنف');
    if (source !== 'service' || (key !== current?.serviceItem &&
        !data.items.some(row => row.code === key && isExpenseItem(row, data.start))))
      fail('اختر خدمة متاحة للشراء لبند المصروف.');
    record.serviceItem = key;
  }
  return record;
}

// Resolve the immutable posting snapshot before normalizing a new document.
// Replaying or retrying an earlier expense never depends on today's catalog.
export function prepareExpense(raw, data, prior) {
  const previous = prior?.type === 'expense' && prior.costItemId === raw.costItemId ? prior : null;
  if (previous && !previous.costItemId) {
    return previous.expenseItem && previous.expenseItem === raw.expenseItem
      ? { ...raw, category: previous.category } : raw;
  }
  const item = data.costItems.find(row => row.id === raw.costItemId);
  if (!previous && !isAccrualCostItem(item, data.items, date(raw.date)))
    fail('اختر بند أجور أو خدمة نشطًا ومتاحًا للاستحقاق في تاريخ الحركة.');
  const expenseItem = previous ? previous.expenseItem : item.serviceItem;
  const wages = previous ? previous.wages : item.source === 'wages' ? 'yes' : 'no';
  if ((raw.expenseItem && raw.expenseItem !== expenseItem) || (wages === 'yes' && raw.supplierBill) ||
      raw.invoice || raw.sourceRef || raw.lineNo != null || raw.lines != null)
    fail('راجع مصدر الاستحقاق. لا يمكن تحميل فاتورة شراء مرة أخرى.');
  return { ...raw, expenseItem, category: previous?.category ?? item.name, wages };
}
