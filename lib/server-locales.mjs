import { interpolate, TYPES } from './engine.mjs';
import { messages } from './server-messages.mjs';
import { displayItemGroup } from './item-groups.mjs';
import { displayCostItem } from './cost-items.mjs';
import { starterItems } from './starter-items.mjs';
import { displayUnit, displayUnitCategory, translatedUnitName, unitIndex } from './units.mjs';

// Only the request's own translator is used. Concurrent users may choose different languages.
export function translator(language) {
  if (language !== 'en' && language !== 'hi') return interpolate;
  const index = language === 'en' ? 0 : 1;
  const lookup = (text) => (Object.hasOwn(messages, text) ? messages[text][index] : text);
  const translate = (text, values) => {
    if (values?.label) values = { ...values, label: lookup(values.label) };
    if (values?.builtInUnit) values = { ...values, unit: translate.unit(values.unit) };
    if (values?.count === 1) {
      if (text === '{count} طائر' && language === 'en') return '1 bird';
      if (text === '{count} بيضة') return language === 'en' ? '1 egg' : '1 अंडा';
    }
    return interpolate(lookup(text), values);
  };
  translate.unit = (name) => translatedUnitName(name, language);
  return translate;
}

const seedItems = new Map(starterItems.map((item) => [item.code, item]));
export function farmName({ mode, name }, t) {
  const initial = mode === 'demo' ? 'مزرعة البيض — مثال تعليمي' : 'مزرعتي';
  return name === initial ? t(name) : name;
}

// These defaults already have curated translations in both target languages.
// A user-created record in the demo dataset still needs normal translation.
export function hasBuiltInTranslation(mode, kind, key, author, text) {
  if (!Object.hasOwn(messages, text)) return false;
  if (kind === 'farm') return farmName({ mode, name: text }, translator('en')) !== text;
  if (kind === 'location') return key === 'MAIN' && text === 'المستودع الرئيسي';
  if (kind === 'barn' && key === 'H01' && text === 'الحظيرة الأولى') return true;
  if (kind === 'item') {
    const seed = seedItems.get(key);
    return !!seed && (text === seed.name || text === seed.unit);
  }
  if (mode !== 'demo') return false;
  return (
    (kind === 'barn' && key === 'H01') ||
    (kind === 'event' && author === 'المثال التعليمي')
  );
}

export function displayItem(raw, t) {
  if (t === interpolate) return raw;
  const item = { ...raw };
  const seed = seedItems.get(item.code);
  if (seed && item.name === seed.name) item.name = t(item.name);
  if (seed && item.unit === seed.unit) item.unit = t(item.unit);
  if (seed?.salesUom && item.salesUom === seed.salesUom) item.salesUom = t(item.salesUom);
  for (const key of ['unit', 'salesUom', 'purchaseUom', 'weightUom'])
    if (item[key] === 'كجم') item[key] = t('كجم');
  if (item.uoms)
    item.uoms = item.uoms.map((row) => (row.unit === 'كجم' || seed?.uoms?.some(u => u.unit === row.unit)
      ? { ...row, unit: t(row.unit) } : row));
  return item;
}

// Translate only built-in records and standard units. Names, codes, references and
// notes entered by users must not be interpreted as messages, even in demo mode.
export function displayDataset(data, t) {
  const demo = data.mode === 'demo';
  const lookup = unitIndex(data.units ?? []);
  // Use source labels to bind stock units before applying any per-item
  // translation. A translation correction must never change stock rules.
  const items = data.items.map((x) => ({ ...displayItem(x, t), unitCode: lookup(x.unit)?.code }));
  if (t === interpolate) return { ...data, items };
  return {
    ...data,
    name: farmName(data, t),
    barns: data.barns.map((x) =>
      x.code === 'H01' && (demo || x.name === 'الحظيرة الأولى') ? { ...x, name: t(x.name) } : x,
    ),
    locations: data.locations.map((x) => (x.code === 'MAIN' ? { ...x, name: t(x.name) } : x)),
    items,
    unitCategories: data.unitCategories?.map((category) => displayUnitCategory(category, t)),
    units: data.units?.map((unit) => {
      const result = displayUnit(unit, t);
      // Keep the localized training example free of unused source labels.
      if (demo && unit.builtIn && !items.some((item) =>
        [item.weightUom, item.purchaseUom, item.salesUom].includes(unit.name) ||
          item.uoms?.some((row) => row.unit === unit.name)))
        result.aliases = unit.aliases.filter((label) => label !== unit.name);
      return result;
    }),
    itemGroups: data.itemGroups?.map((x) => displayItemGroup(x, t)),
    costItems: data.costItems?.map((x) => displayCostItem(x, t)),
    customAccounts: data.customAccounts?.map((x) => x.starterName ? { ...x, name: t(x.name) } : x),
    events: data.events.map((e) => {
      const event = e.uom === 'كجم' ? { ...e, uom: t(e.uom) } : e;
      if (!demo || e.author !== 'المثال التعليمي') return event;
      const example = { ...event };
      for (const field of ['author', 'name', 'note', 'party', 'category']) {
        if (example[field]) example[field] = t(example[field]);
      }
      return example;
    }),
  };
}

const kinds = {
  barn: 'حظيرة', item: 'صنف', itemGroup: 'مجموعة أصناف', costItem: 'بند تكلفة', unit: 'وحدة القياس',
  unitCategory: 'فئة وحدة القياس', unitConversion: 'معامل التحويل',
  location: 'مستودع', user: 'مستخدم', event: 'مستند', farm: 'مزرعة', account: 'حساب محاسبي',
};
export const textLabels = {
  name: 'الاسم',
  note: 'الملاحظة',
  party: 'الطرف',
  category: 'بند المصروف',
  unit: 'الوحدة',
};
const roles = { owner: 'مالك / مدير', accountant: 'محاسب', warehouse: 'أمين مستودع', worker: 'عامل حظيرة' };

const editLabels = {
  date:'التاريخ', qty:'الكمية', stockQty:'كمية المخزون', location:'الموقع', to:'الوجهة', flock:'القطيع',
  collected:'المجمع', rejected:'المرفوض', waste:'التالف', dead:'النفوق', count:'العدد',
  price:'سعر الوحدة', freight:'النقل', amount:'المبلغ', residual:'قيمة الاستبعاد', cashAccount:'الحساب النقدي',
  dueDate:'تاريخ الاستحقاق', lastDay:'آخر يوم إنتاج مقدر', note:'الملاحظة',
};

function displayEdit(detail, t) {
  // Older, manually recorded corrections can have a plain-text detail.
  let record;
  try { record = JSON.parse(detail); } catch { return {detail}; }
  if (!Array.isArray(record?.changes) || !Object.hasOwn(TYPES, record.type) ||
      !record.changes.every(row => typeof row?.field === 'string')) return {detail};
  const {ref, type, changes, reason, language} = record;
  const rows = changes.map(({field, before, after}) => {
    const [key, index, name] = field.split('.');
    const label = key === 'lines' ? t('رقم البند') + ' ' + (Number(index) + 1) + ' ' + t(editLabels[name])
      : t(editLabels[key]);
    return {field, label, before, after};
  });
  const lines = rows.map(row => t('{field} من {before} إلى {after}',
    {field:row.label, before:row.before || '—', after:row.after || '—'}));
  return {
    detail:[ref, t(TYPES[type]), ...lines, t('سبب التعديل') + ' — ' + reason].join(' · '),
    edit:{ref, type, language, changes:rows, reason},
  };
}

// Existing audit entries contain a mix of user text and fixed labels. Only
// translate the fixed parts of each known format. The backup keeps the originals.
export function displayAudit(entries, mode, t) {
  return entries.map(({ actor, action, detail, time }) => {
    switch (action) {
      case 'edit':
        return {actor, action, time, ...displayEdit(detail, t)};
      case 'seed':
        actor = t(actor);
        detail = t(detail);
        break;
      case 'add':
        detail = detail.replace(/ · ([a-z_]+)$/, (all, type) =>
          Object.hasOwn(TYPES, type) ? ' · ' + t(TYPES[type]) : all,
        );
        break;
      case 'translation':
      case 'master':
        detail = detail.replace(/^(barn|item|itemGroup|costItem|unit|unitCategory|unitConversion|location|user|event|farm|account) /, (_, kind) => t(kinds[kind]) + ' ');
        if (action === 'master') detail = detail.replace(/ · تعديل$/, () => ' · ' + t('تعديل'));
        if (action === 'translation') {
          detail = detail.replace(
            / · (name|note|party|category|unit) (?=· [a-z, ]+$)/,
            (_, field) => ' · ' + t(textLabels[field]) + ' ',
          );
        }
        break;
      case 'close':
        detail = detail
          .replace(' · نتيجة التشغيل (هللة): ', t(' · نتيجة التشغيل (هللة): '))
          .replace(' · نتيجة التشغيل (جزء من مئة): ', t(' · نتيجة التشغيل (جزء من مئة): '))
          .replace(' · نتيجة التشغيل (جزء من ألف): ', t(' · نتيجة التشغيل (جزء من ألف): '))
          .replace(' · ميزان: ', t(' · ميزان: '));
        break;
      case 'settings': {
        const delimiter = detail.lastIndexOf(' · ');
        if (delimiter >= 0)
          detail = farmName({ mode, name: detail.slice(0, delimiter) }, t) + detail.slice(delimiter);
        break;
      }
      case 'user':
        detail = detail
          .replace(/^(إضافة |تفعيل |تعطيل |تغيير لغة )/, (prefix) => t(prefix))
          .replace(/ \/ (owner|accountant|warehouse|worker)$/, (_, role) => ' / ' + t(roles[role]));
        break;
    }
    return { actor, action, detail, time };
  });
}
