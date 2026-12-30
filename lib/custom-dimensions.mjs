import { code as validCode, fail, txt } from './engine.mjs';
import { dimensionDefinitions, dimensionPairs, dimensionTypes, validDimensionCode } from '../public/accounting-dimensions.js';

const invalid = () => fail('تعريف غير صالح');
const identity = text => text.normalize('NFC').toLowerCase();

function validateFields(row, keys) {
  if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(key => !keys.includes(key)) ||
      (row.disabled !== undefined && typeof row.disabled !== 'boolean')) invalid();
}

export function normalizeDimension(code, values, data) {
  validateFields(values, ['name','options','defaultRef','required','disabled']);
  if (!validDimensionCode(code) || (values.required !== undefined && typeof values.required !== 'boolean')) invalid();
  const name = txt(values.name, 'الاسم');
  const definitions = dimensionDefinitions(data);
  if (definitions.some(r => r.code !== code && (identity(r.code) === identity(code) || identity(r.name) === identity(name))))
    fail('رمز البعد المحاسبي أو اسمه مستخدم بالفعل.');
  if (!Array.isArray(values.options) || !values.options.length || values.options.length > 500)
    fail('أدخل من قيمة واحدة إلى 500 قيمة للبعد المحاسبي.');
  const codes = new Set(), names = new Set();
  const options = values.options.map(row => {
    validateFields(row, ['code','name','disabled']);
    const key = validCode(row.code), label = txt(row.name, 'الاسم');
    if (codes.has(identity(key)) || names.has(identity(label))) fail('تكرّر رمز القيمة أو اسمها داخل البعد المحاسبي.');
    codes.add(identity(key));
    names.add(identity(label));
    return { code:key, name:label, disabled:row.disabled ?? false };
  });
  // Stable codes keep previously posted documents and their report links valid.
  const existing = definitions.find(row => row.code === code);
  const refs = new Set(options.map(option => option.code));
  if (existing?.options.some(option => !refs.has(option.code)))
    fail('لا يمكن حذف رمز قيمة محفوظة أو تغييره. عطّل القيمة بدلًا من ذلك.');
  if (data.professional?.some(row=>row.kind==='budget-document' && !row.deleted && row.status!=='cancelled' &&
      row.dimension===code && (values.disabled || !options.some(o=>o.code===row.target && !o.disabled))))
    fail('يرتبط هذا التعريف بميزانية نشطة.');
  const defaultRef = txt(values.defaultRef, 'المرجع', 50, true);
  if ((!values.disabled || defaultRef) && !options.some(o => !o.disabled && (!defaultRef || defaultRef === o.code)))
    fail('فعّل قيمة واحدة على الأقل وتأكد من أن القيمة الافتراضية نشطة.');
  return { name, options, defaultRef, required:values.required ?? false, disabled:values.disabled ?? false };
}

// Called only for new documents. Replaying old entries uses their posted codes.
export function applyCustomDimensions(raw, data) {
  const pairs = dimensionPairs(raw.dimensions);
  const type = raw.type.trim();
  const template = type === 'journal_template';
  const supported = dimensionTypes.has(type);
  const lines = (template || ['journal','sale','purchase'].includes(type)) && Array.isArray(raw.lines)
    ? raw.lines : [];
  if (!pairs || (!supported && raw.dimensions !== undefined)) invalid();
  if (!supported && !template) return raw;
  if (lines.length > (template || type === 'journal' ? 100 : 50)) invalid();
  const selected = new Map(pairs);
  const rules = dimensionDefinitions(data).filter(rule => !rule.disabled);
  const available = new Map(rules.map(rule => [rule.code, new Set(rule.options.filter(row => !row.disabled).map(row => row.code))]));
  const validate = values => {
    if (!values) invalid();
    for (const [code,value] of values) {
      if (!available.has(code)) fail('البعد المحاسبي غير موجود أو معطّل.');
      if (!available.get(code).has(value))
        fail('اختر قيمة نشطة للبعد المحاسبي {name}.', {name:rules.find(r => r.code === code).name});
    }
  };
  validate(pairs);
  for (const line of lines) validate(dimensionPairs(line?.dimensions));
  if (template) return raw;
  for (const rule of rules) {
    const value = selected.get(rule.code) || rule.defaultRef;
    if (value) {
      if (!available.get(rule.code).has(value))
        fail('اختر قيمة نشطة للبعد المحاسبي {name}.', { name:rule.name });
      selected.set(rule.code, value);
    } else if (rule.required && (!lines.length || lines.some(line => !line?.dimensions?.[rule.code])))
      fail('اختر قيمة للبعد المحاسبي المطلوب {name}.', { name:rule.name });
  }
  return selected.size ? { ...raw, dimensions:Object.fromEntries(selected) } : raw;
}
