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
export function farmName({ name }, t) {
  return name === 'مزرعتي' ? t(name) : name;
}

// These defaults already have curated translations in both target languages.
export function hasBuiltInTranslation(kind, key, text) {
  if (!Object.hasOwn(messages, text)) return false;
  if (kind === 'farm') return farmName({ name: text }, translator('en')) !== text;
  if (kind === 'location') return key === 'MAIN' && text === 'المستودع الرئيسي';
  if (kind === 'barn' && key === 'H01' && text === 'الحظيرة الأولى') return true;
  if (kind === 'item') {
    const seed = seedItems.get(key);
    return !!seed && (text === seed.name || text === seed.unit);
  }
  return false;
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
// notes entered by users must not be interpreted as messages.
export function displayDataset(data, t) {
  const lookup = unitIndex(data.units ?? []);
  // Use source labels to bind stock units before applying any per-item
  // translation. A translation correction must never change stock rules.
  const items = data.items.map((x) => ({ ...displayItem(x, t), unitCode: lookup(x.unit)?.code }));
  if (t === interpolate) return { ...data, items };
  return {
    ...data,
    name: farmName(data, t),
    barns: data.barns.map((x) =>
      x.code === 'H01' && x.name === 'الحظيرة الأولى' ? { ...x, name: t(x.name) } : x,
    ),
    locations: data.locations.map((x) => (x.code === 'MAIN' ? { ...x, name: t(x.name) } : x)),
    items,
    unitCategories: data.unitCategories?.map((category) => displayUnitCategory(category, t)),
    units: data.units?.map((unit) => displayUnit(unit, t)),
    itemGroups: data.itemGroups?.map((x) => displayItemGroup(x, t)),
    costItems: data.costItems?.map((x) => displayCostItem(x, t)),
    customAccounts: data.customAccounts?.map((x) => x.starterName ? { ...x, name: t(x.name) } : x),
    events: data.events.map((e) => e.uom === 'كجم' ? { ...e, uom: t(e.uom) } : e),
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

const stockKinds = {
  'stock-subcontract-purchase':'أمر شراء خدمات التعاقد',
  'stock-purchase-order':'أمر شراء','stock-sales-order':'أمر بيع',
  'stock-standard-cost':'التكلفة المعيارية للصنف','stock-bom':'قائمة مواد','stock-supplier-quote':'عرض سعر مورّد',
  'stock-voucher':'قيد مخزون متعدد البنود',
  'stock-landed-cost': 'سند تكلفة الوصول', 'stock-closing': 'قيد إقفال المخزون',
  'stock-repost': 'إعادة ترحيل تقييم الصنف', 'stock-reposting-settings': 'إعدادات إعادة الترحيل',
  'stock-product': 'حزمة منتجات', 'stock-price': 'سعر الصنف', 'stock-split': 'تقسيم دفعة',
  'stock-coverage': 'ضمان الرقم التسلسلي وعقد الخدمة',
  'stock-manufacturer': 'الشركة المصنّعة', 'stock-item-manufacturer': 'مصنّع الصنف',
  'stock-customs-tariff-number': 'رقم التعرفة الجمركية', 'stock-entry-type': 'نوع قيد المخزون',
  'stock-quality-inspection-parameter': 'معيار فحص الجودة', 'stock-quality-inspection-template': 'قالب فحص الجودة',
  'stock-shipping-rule': 'قاعدة شحن', 'stock-shipment-parcel-template': 'قالب طرد الشحن',
  'stock-delivery-settings': 'إعدادات التسليم', 'stock-item-variant-settings': 'إعدادات متغيرات الأصناف',
  'stock-shipment': 'شحنة', 'stock-trip': 'رحلة تسليم',
  'stock-carrier-settings': 'إعدادات شركة الشحن',
  'stock-putaway': 'قواعد التخزين', 'stock-alternative': 'بدائل الأصناف',
  'stock-warehouse': 'مستودع', 'stock-warehouse-type': 'نوع المستودع', 'stock-request': 'طلب مواد',
  'stock-reorder': 'حد إعادة الطلب', 'stock-settings': 'إعدادات المخزون', 'stock-brand': 'العلامة التجارية',
  'stock-attribute': 'سمة الصنف', 'stock-item': 'بيانات الصنف', 'stock-batch': 'دفعة مخزون',
  'stock-bundle': 'حزمة الدفعات والأرقام التسلسلية', 'stock-quality': 'فحص الجودة', 'stock-packing': 'إشعار تعبئة',
};
const stockActions = {
  stop:'إيقاف الطلب',resume:'استئناف الطلب',allocate:'تخصيص الكميات',reorder:'إنشاء طلبات إعادة التوريد',
  receive:'استلام النقل',
  route:'حساب مسار التسليم', optimize:'تحسين مسار التسليم',
  notifycontact:'تسجيل بريد إشعارات الشحنة',
  notifyqueued:'جدولة إشعار الشحن', notifysent:'إرسال إشعار الشحن', notifyfailed:'تعذّر إرسال إشعار الشحن',
  notifyskipped:'تخطّي إشعار شحن قديم', notifyunknown:'تعذّر تأكيد إرسال إشعار الشحن',
  disable:'تعطيل', test:'اختبار الاتصال',
  quote:'جلب عروض الشحن', buying:'بدء شراء بوليصة الشحن', buy:'شراء بوليصة الشحن',
  sync:'مزامنة حالة الشحنة', refunding:'بدء طلب استرداد رسوم الشحن', refund:'تسجيل نتيجة طلب الاسترداد',
  pickupquote:'طلب عروض استلام الشحنة', pickupbuying:'بدء حجز موعد الاستلام', pickupbuy:'تأكيد حجز موعد الاستلام',
  pickupcanceling:'بدء إلغاء موعد الاستلام', pickupcancel:'تأكيد إلغاء موعد الاستلام',
  pickupsync:'مزامنة حالة موعد الاستلام', pickuprejected:'رفض الناقل طلب الاستلام أو الإلغاء',
  rejected:'رفض مزوّد الشحن الطلب',
  dispatch:'انطلاق الرحلة', deliver:'اكتمال التسليم', deliverstop:'تأكيد تسليم شحنة',
  save: 'حفظ', draft: 'مسودة', submit: 'اعتماد', cancel: 'إلغاء', reserve: 'حجز المخزون',
  release: 'فك الحجز', fulfill: 'ربط حركة', unlink: 'فصل حركة',
  pick: 'تم الانتقاء', unpick: 'التراجع عن الانتقاء',
};
function stockAudit(detail, t) {
  return detail.replace(/^(stock-[a-z-]+):([^ ]+) · ([a-z]+) · (\d+)/, (match, kind, id, action, version) =>
    Object.hasOwn(stockKinds, kind) && Object.hasOwn(stockActions, action)
      ? [t(stockKinds[kind]) + ' ' + id, t(stockActions[action]), t('إصدار {version}', {version})].join(' · ')
      : match);
}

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
      case 'add':
        detail = detail.replace(/ · ([a-z_]+)$/, (all, type) =>
          Object.hasOwn(TYPES, type) ? ' · ' + t(TYPES[type]) : all,
        );
        break;
      case 'translation':
      case 'master':
        if (action === 'master' && detail.startsWith('stock-')) {
          detail = stockAudit(detail, t);
          break;
        }
        // Farm translations use the internal dataset key instead of a user-facing code.
        if (action === 'translation') detail = detail.replace(/^farm live · /, 'farm · ');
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
