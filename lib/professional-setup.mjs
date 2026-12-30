import { chart, code as validCode, fail, monthEnd, txt } from './engine.mjs';
import { fiscalYearAt } from '../public/fiscal-year.js';
import { applyCustomDimensions, normalizeDimension } from './custom-dimensions.mjs';
import { baseCurrencies, baseCurrency, currencyLocked } from '../public/base-currency.js';

const dimensions = {
  center: { type: 'cost_center', events: ['sale','purchase','expense','journal','asset','asset_add','flock','dispose','pay','receive','advance'] },
  book: { type: 'finance_book', events: ['journal','sale','purchase','pay','receive','advance'] },
};

function checkKeys(values, keys) {
  if (Object.keys(values).some(key => !keys.includes(key))) fail('تعريف غير صالح');
}

function flag(value = false) {
  if (typeof value !== 'boolean') fail('تعريف غير صالح');
  return value;
}

function company(code, values, data) {
  if (code !== 'company') fail('تعريف غير صالح');
  checkKeys(values, ['name', 'abbr', 'taxId', 'registration', 'address', 'email', 'phone', 'currency']);
  const current = baseCurrency(data);
  const currency = values.currency === undefined ? current : values.currency;
  if (!baseCurrencies.includes(currency)) fail('اختر عملة أساسية مدعومة بمنزلتين أو ثلاث منازل عشرية.');
  if (currency !== current && currencyLocked(data))
    fail('لا يمكن تغيير العملة الأساسية مع وجود حركات أو مبالغ مسجلة أو تقارير مؤرشفة.');
  const fields = {
    currency,
    name: txt(values.name, 'الاسم'),
    abbr: txt(values.abbr, 'اختصار الشركة', 12),
    taxId: txt(values.taxId, 'الرقم الضريبي', 32, true),
    registration: txt(values.registration, 'السجل التجاري', 50, true),
    address: txt(values.address, 'العنوان', 300, true),
    email: txt(values.email, 'البريد الإلكتروني', 254, true),
    phone: txt(values.phone, 'الهاتف', 30, true),
  };
  if (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) fail('راجع البريد الإلكتروني.');
  if (fields.phone && !/^\+?[0-9٠-٩][0-9٠-٩ ()-]{4,28}$/.test(fields.phone)) fail('راجع رقم الهاتف.');
  return fields;
}

function fiscalYear(code, values, data) {
  checkKeys(values, ['name', 'from', 'to', 'disabled']);
  const { from, to } = values;
  monthEnd(from);
  monthEnd(to);
  const index = month => Number(month.slice(0, 4)) * 12 + Number(month.slice(5));
  if (from > to || index(to) - index(from) >= 12) fail('السنة المالية من شهر إلى اثني عشر شهرًا.');
  const records = data.professional ?? [];
  const years = records.filter(row => row.kind === 'fiscal-year');
  if (years.some(row => row.code !== code && from <= row.to && to >= row.from))
    fail('تتداخل الفترة مع سنة مالية أخرى.');
  // A plan may start after closing, but must still end with its fiscal year.
  const plans = records.filter(row => row.kind === 'annual-budget');
  if (plans.some(plan => from <= plan.to && to >= plan.from && (plan.from < from || plan.to !== to)))
    fail('لا يمكن تغيير حدود سنة مالية مستخدمة.');
  const old = years.find(row => row.code === code);
  const budgets=records.filter(row=>row.kind==='budget-document' && !row.deleted && row.status!=='cancelled');
  if (budgets.some(row=> (from<=row.to && to>=row.from && (values.disabled || row.from>from || row.to<to)) ||
      (old && old.from<=row.to && old.to>=row.from && (from!==old.from || to!==old.to))))
    fail('لا يمكن تغيير حدود سنة مالية مستخدمة.');
  if (old && (old.from !== from || old.to !== to)) {
    const affected = month => month >= old.from && month <= old.to;
    const closed = data.closedThrough?.slice(0, 7);
    if (old.from <= closed || from <= closed || data.events.some(e => affected(e.date.slice(0, 7))) ||
        plans.some(row => old.from <= row.to && old.to >= row.from))
      fail('لا يمكن تغيير حدود سنة مالية مستخدمة.');
  }
  return { name: txt(values.name, 'الاسم'), from, to, disabled: flag(values.disabled) };
}

function dimension(code, values, data) {
  checkKeys(values, ['name', 'defaultRef', 'required', 'disabled']);
  if (!Object.hasOwn(dimensions, code)) fail('تعريف غير صالح');
  const defaultRef = txt(values.defaultRef, 'المرجع', 80, true);
  if (defaultRef && !data.events.some(e => e.type === dimensions[code].type && !e.isGroup && e.ref === defaultRef))
    fail('التعريف غير متاح بتاريخ المستند.');
  return { name: txt(values.name, 'الاسم'), defaultRef, required: flag(values.required), disabled: flag(values.disabled) };
}

function category(code, values, data) {
  checkKeys(values, ['name', 'group', 'accounts', 'description', 'disabled']);
  const { group, accounts } = values;
  const disabled = flag(values.disabled);
  const categories = (data.professional ?? []).filter(r => r.kind === 'account-category');
  const old = categories.find(r => r.code === code);
  if (!['asset','liability','equity','income','expense'].includes(group) || (old && old.group !== group) ||
      !Array.isArray(accounts) || accounts.length > 500 || new Set(accounts).size !== accounts.length)
    fail('راجع حسابات التصنيف ونوعها.');
  const allowed = new Set(chart(data.customAccounts).filter(a => a.group === group && !a.isGroup).map(a => a.code));
  if (accounts.some(account => !allowed.has(account))) fail('راجع حسابات التصنيف ونوعها.');
  const selected = new Set(accounts);
  if (!disabled && categories.some(r => !r.disabled && r.code !== code && r.accounts.some(a => selected.has(a))))
    fail('أحد الحسابات مرتبط بتصنيف نشط آخر.');
  return {
    name: txt(values.name, 'الاسم'), group, accounts: accounts.slice(),
    description: txt(values.description, 'الوصف', 300, true), disabled,
  };
}

export function normalizeSetup({ kind, code, values }, data) {
  if (!values || typeof values !== 'object' || Array.isArray(values) || validCode(code) !== code) fail('تعريف غير صالح');
  switch (kind) {
    case 'company': return company(code, values, data);
    case 'fiscal-year': return fiscalYear(code, values, data);
    case 'dimension': return dimension(code, values, data);
    case 'custom-dimension': return normalizeDimension(code, values, data);
    case 'account-category': return category(code, values, data);
    default: fail('تعريف غير صالح');
  }
}

// Apply only at entry time. Replaying a journal must not use today's defaults.
export function applySetup(raw, data) {
  if (typeof raw?.date !== 'string' || typeof raw.type !== 'string') return raw;
  if (!data.professional?.length) return applyCustomDimensions(raw, data);
  const date = raw.date.trim();
  const type = raw.type.trim();
  if (fiscalYearAt(data, date.slice(0, 7))?.disabled) fail('السنة المالية معطّلة. راجع تاريخ الحركة.');
  const result = { ...raw };
  for (const rule of data.professional) {
    if (rule.kind !== 'dimension' || rule.disabled) continue;
    const field = rule.code;
    const spec = dimensions[field];
    if (!spec.events.includes(type) || result[field]) continue;
    if (rule.defaultRef && data.events.some(e => e.type === spec.type && !e.isGroup && e.ref === rule.defaultRef && e.date <= date))
      result[field] = rule.defaultRef;
    else if (rule.required && type === 'journal' && !(
        Array.isArray(raw.lines) && raw.lines.length && raw.lines.every(line => line?.[field])))
      fail('اختر البعد المحاسبي المطلوب للقيد.');
  }
  return applyCustomDimensions(result, data);
}

export function snapshotCompany(event, data) {
  if (!['sale', 'purchase'].includes(event.type)) return;
  const profile = data.professional?.find(r => r.kind === 'company');
  if (!profile) return;
  const { name, abbr, taxId, registration, address, email, phone } = profile;
  event.postedCompany = { name, abbr, taxId, registration, address, email, phone, currency:baseCurrency(data) };
}
