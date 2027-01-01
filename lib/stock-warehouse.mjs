import { code, fail, quantity, scale, today, txt } from './engine.mjs';
import { checkItemMovement } from './items.mjs';
import { translator } from './server-locales.mjs';

function text(value, label, length, optional = true) {
  const result = txt(value, label, length, optional);
  if (/\p{Cc}/u.test(result)) fail('راجع {label}', { label });
  return result;
}

function assertFields(values, fields) {
  if (Object.keys(values).some(key => !fields.includes(key))) fail('تعريف غير صالح');
}

// Capacity applies to a single stock unit, never the sum of unrelated items
// stored at a site. A planning rule must not rewrite existing stock history.
export function stockPutawayRecord({ values }, data, previous, ledger) {
  assertFields(values, ['item', 'location', 'capacity', 'priority', 'disabled']);
  const { disabled = false } = values;
  if (typeof disabled !== 'boolean') fail('تعريف غير صالح');
  if (disabled && previous) return { ...previous, disabled };
  const item = code(values.item, 'الصنف');
  const location = code(values.location, 'المستودع');
  if (!data.locations.some(row => row.code === location))
    fail('{label} غير موجود: {key}', { label:'المستودع', key:location });
  if (data.professional.some(row => row.kind === 'stock-putaway' && row.code !== previous?.code &&
      row.item === item && row.location === location)) fail('توجد قاعدة تخزين لهذا الصنف في المستودع.');
  const capacity = quantity(values.capacity, 'الكمية', false);
  const priority = scale(values.priority, 0, 'الأولوية', false, 1000000);
  checkItemMovement({ type:'transfer', date:today(), item, qty:String(capacity / 1000) }, data, {});
  const balance = ledger().inventory.find(row => row.code === item)?.locations[location] ?? 0;
  if (!disabled && capacity < balance) fail('لا يمكن أن تقل السعة عن الرصيد الحالي للصنف في المستودع.');
  return { item, location, capacity, priority, disabled };
}

function parentGroup(records, id, parent) {
  const groups = new Map(records.filter(row => row.kind === 'stock-warehouse' && row.isGroup)
    .map(row => [row.code, row]));
  const seen = new Set([id]);
  let current = parent;
  while (current) {
    if (seen.has(current)) fail('لا يمكن نقل المجموعة إلى نفسها أو إلى أحد فروعها.');
    seen.add(current);
    const group = groups.get(current);
    if (!group) fail('اختر مجموعة رئيسية تقبل مجموعات فرعية.');
    current = group.parent;
  }
  return parent;
}

// A group is a directory node only. Posting, item defaults, invoices and
// legacy APIs still resolve exclusively against the location master.
export function stockWarehouseRecord(body, data, previous) {
  const { kind, values } = body;
  const id = code(body.code);
  if (['__proto__', 'constructor', 'prototype'].includes(id)) fail('تعريف غير صالح');
  const types = data.professional.filter(row => row.kind === 'stock-warehouse-type');
  const name = text(values.name, 'الاسم', 160, false);
  if (kind === 'stock-warehouse-type') {
    assertFields(values, ['name', 'description']);
    if (types.some(row => row.code !== id && row.name.toLowerCase() === name.toLowerCase()))
      fail('راجع {label}', { label: 'الاسم' });
    return { name, description: text(values.description, 'الوصف', 160) };
  }
  if (kind !== 'stock-warehouse') fail('تعريف غير صالح');
  const isGroup = values.isGroup ?? false;
  if (typeof isGroup !== 'boolean' || (previous && previous.isGroup !== isGroup))
    fail('تعريف غير صالح');
  const parent = parentGroup(data.professional, id, values.parent ? code(values.parent) : '');
  const current = data.locations.find(location => location.code === id);
  if (isGroup) {
    assertFields(values, ['name', 'parent', 'isGroup']);
    if (current) fail('الرمز مستخدم');
    return { name, parent, isGroup };
  }
  assertFields(values, ['name', 'originalName', 'parent', 'isGroup', 'warehouseType', 'isRejected',
    'city', 'address', 'email', 'phone']);
  // Attaching metadata to a legacy location must be an explicit edit.
  if (current && !values.originalName) fail('الرمز مستخدم');
  if (!current && (values.originalName || previous)) fail('تعريف غير صالح');
  const warehouseType = values.warehouseType ? code(values.warehouseType) : '';
  if (warehouseType && !types.some(row => row.code === warehouseType)) fail('تعريف غير صالح');
  const isRejected = values.isRejected ?? false;
  if (typeof isRejected !== 'boolean') fail('تعريف غير صالح');
  const phone = text(values.phone, 'الهاتف', 30);
  if (phone && !/^\+?[0-9٠-٩][0-9٠-٩ ()-]{4,28}$/.test(phone)) fail('راجع رقم الهاتف.');
  const email = text(values.email, 'البريد الإلكتروني', 254);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('راجع البريد الإلكتروني.');
  return {
    parent, isGroup, warehouseType, isRejected, phone, email,
    city: text(values.city, 'العنوان', 80), address: text(values.address, 'العنوان', 160),
  };
}

// Run in the same tenant transaction as the versioned warehouse record.
// Existing names can have translations changed independently of its version.
export async function saveWarehouseLocation({ record, mode, actor, body, language, data, putMaster, texts, audit }) {
  const { code } = record;
  const name = body.values.name.trim();
  const current = data.locations.find(location => location.code === code);
  if (current) {
    const displayed = await texts.translatedName(mode, 'location', code, language) ??
      (code === 'MAIN' ? translator(language)(current.name) : current.name);
    if (body.values.originalName !== displayed)
      fail('تغيّر المستند. أعد فتحه وراجع القيم قبل الحفظ.');
    if (name !== displayed) await texts.editText(mode, 'location', code, { name }, language, actor);
  } else {
    const location = { code, name };
    await putMaster(mode, 'location', location);
    await texts.saveOriginal(mode, 'location', code, location, language);
    await audit(mode, 'master', actor, 'location ' + code);
  }
}
