import { fiscalYear } from './fiscal-years.mjs';
import { chart, code as validCode, fail, txt } from './engine.mjs';
import { fiscalYearAt } from '../public/fiscal-year.js';
import { applyCustomDimensions, normalizeDimension } from './custom-dimensions.mjs';
import { company, companyDefaults } from './company.mjs';
import { baseCurrency } from '../public/base-currency.js';
import { postingCenter } from '../public/center-options.js';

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

function dimension(code, values, data) {
  checkKeys(values, ['name', 'defaultRef', 'required', 'disabled']);
  if (!Object.hasOwn(dimensions, code)) fail('تعريف غير صالح');
  const defaultRef = txt(values.defaultRef, 'المرجع', 80, true);
  if (defaultRef && !data.events.some(e => e.ref === defaultRef &&
      (code === 'center' ? postingCenter(e) : e.type === dimensions[code].type && !e.isGroup && !e.voided)))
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
  raw=companyDefaults(raw,data);
  if (!data.professional?.length) return applyCustomDimensions(raw, data);
  const date = raw.date.trim();
  const type = raw.type.trim();
  if (fiscalYearAt(data, date)?.disabled) fail('السنة المالية معطّلة. راجع تاريخ الحركة.');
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
  const branch=event.branch && profile.branches?.find(b=>b.code===event.branch);
  const terms=event.type==='sale'?profile.defaultSellingTerms:profile.defaultBuyingTerms;
  event.postedCompany = { name, abbr, taxId, registration, currency:baseCurrency(data),
    address:branch?.address || address,email:branch?.email || email,phone:branch?.phone || phone,
    ...(branch && {branch:branch.name}), ...(terms && !event.terms && {terms}),
    ...(profile.defaultLetterHead && {letterHead:profile.defaultLetterHead}), ...(profile.website && {website:profile.website}) };
}
