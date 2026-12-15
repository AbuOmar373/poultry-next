import { interpolate, TYPES } from './engine.mjs';
import { messages } from './server-messages.mjs';

// Only the request's own translator is used. Concurrent users may choose different languages.
export function translator(language) {
  if (language !== 'en' && language !== 'hi') return interpolate;
  const index = language === 'en' ? 0 : 1;
  const lookup = (text) => (Object.hasOwn(messages, text) ? messages[text][index] : text);
  return (text, values) => {
    if (values?.label) values = { ...values, label: lookup(values.label) };
    if (values?.count === 1) {
      if (text === '{count} طائر' && language === 'en') return '1 bird';
      if (text === '{count} بيضة') return language === 'en' ? '1 egg' : '1 अंडा';
    }
    return interpolate(lookup(text), values);
  };
}

const seedItems = new Set(['F01', 'F02', 'F03', 'M01', 'P01', 'L01']);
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
  if (mode !== 'demo') return false;
  return (
    (kind === 'barn' && key === 'H01') ||
    (kind === 'item' && seedItems.has(key)) ||
    (kind === 'event' && author === 'المثال التعليمي')
  );
}

// Translate only built-in records and standard units. Names, codes, references and
// notes entered by users must not be interpreted as messages, even in demo mode.
export function displayDataset(data, t) {
  if (t === interpolate) return data;
  const demo = data.mode === 'demo';
  return {
    ...data,
    name: farmName(data, t),
    barns: data.barns.map((x) =>
      x.code === 'H01' && (demo || x.name === 'الحظيرة الأولى') ? { ...x, name: t(x.name) } : x,
    ),
    locations: data.locations.map((x) => (x.code === 'MAIN' ? { ...x, name: t(x.name) } : x)),
    items: data.items.map((x) => {
      if (demo && seedItems.has(x.code)) return { ...x, name: t(x.name), unit: t(x.unit) };
      return x.unit === 'كجم' ? { ...x, unit: t(x.unit) } : x;
    }),
    events: demo
      ? data.events.map((e) => {
          if (e.author !== 'المثال التعليمي') return e;
          const event = { ...e };
          for (const field of ['author', 'name', 'note', 'party', 'category']) {
            if (event[field]) event[field] = t(event[field]);
          }
          return event;
        })
      : data.events,
  };
}

const kinds = { barn: 'حظيرة', item: 'صنف', location: 'مستودع', user: 'مستخدم', event: 'مستند', farm: 'مزرعة' };
export const textLabels = {
  name: 'الاسم',
  note: 'الملاحظة',
  party: 'الطرف',
  category: 'بند المصروف',
  unit: 'الوحدة',
};
const roles = { owner: 'مالك / مدير', accountant: 'محاسب', warehouse: 'أمين مستودع', worker: 'عامل حظيرة' };

// Existing audit entries contain a mix of user text and fixed labels. Only
// translate the fixed parts of each known format. The backup keeps the originals.
export function displayAudit(entries, mode, t) {
  return entries.map(({ actor, action, detail, time }) => {
    switch (action) {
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
        detail = detail.replace(/^(barn|item|location|user|event|farm) /, (_, kind) => t(kinds[kind]) + ' ');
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
