import { restrictedAccounts } from '../public/account-types.js';
import { dimensionFieldname, dimensionSources, linkedOptions, offsetAccount, resolveDimensionSources } from '../public/dimension-sources.js';
import { chart, code as validCode, fail, txt } from './engine.mjs';
import { dimensionDefinitions, dimensionPairs, dimensionTypes, validDimensionCode } from '../public/accounting-dimensions.js';

const invalid = () => fail('تعريف غير صالح');
const identity = text => text.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ');

function validateFields(row, keys) {
  if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(key => !keys.includes(key)) ||
      (row.disabled !== undefined && typeof row.disabled !== 'boolean')) invalid();
}

function customOptions(values, existing) {
  if (!Array.isArray(values.options) || !values.options.length || values.options.length > 500)
    fail('أدخل من قيمة واحدة إلى 500 قيمة للبعد المحاسبي.');
  const codes = new Set(), names = new Set();
  const options = values.options.map(row => {
    validateFields(row, ['code','name','disabled']);
    const key = validCode(row.code), label = txt(row.name, 'الاسم');
    if (/[\p{Cc}\uFFFD]/u.test(label)) invalid();
    if (codes.has(identity(key)) || names.has(identity(label))) fail('تكرّر رمز القيمة أو اسمها داخل البعد المحاسبي.');
    codes.add(identity(key));
    names.add(identity(label));
    return { code:key, name:label, disabled:row.disabled ?? false };
  });
  // Stable codes keep previously posted documents and their report links valid.
  const refs = new Set(options.map(option => option.code));
  if (existing?.options.some(option => !refs.has(option.code)))
    fail('لا يمكن حذف رمز قيمة محفوظة أو تغييره. عطّل القيمة بدلًا من ذلك.');
  return options;
}

const flags = ['disabled','required','mandatoryForBS','mandatoryForPL','autoBalance'];
const required = rule => rule.required || rule.mandatoryForBS || rule.mandatoryForPL;
const activePlan = (row,code) => row.dimension===code && !row.deleted &&
  (row.kind==='budget-document' && row.status!=='cancelled' || row.kind==='budget-commitment' && !row.closed);

function checkBalancingAccount(data, account) {
  const accounts = chart(data.customAccounts);
  if (!offsetAccount(accounts.find(row=>row.code===account)) || restrictedAccounts(accounts).has(account))
    fail('اختر حساب مقابلة نشطًا من الأصول أو الالتزامات يقبل الترحيل.');
}

export function normalizeDimension(code, values, data) {
  validateFields(values, ['name','options','defaultRef','documentType','fieldname','offsettingAccount',...flags]);
  if (!validDimensionCode(code) || flags.some(k => values[k]!==undefined && typeof values[k]!=='boolean') ||
      ['name','documentType','fieldname','offsettingAccount'].some(k=>values[k]!==undefined && typeof values[k]!=='string')) invalid();
  const definitions = dimensionDefinitions(data);
  const existing = definitions.find(row => row.code === code);
  const documentType = values.documentType ?? existing?.documentType ?? 'Custom';
  if (!dimensionSources.includes(documentType)) invalid();
  if (existing && (existing.documentType ?? 'Custom')!==documentType)
    fail('لا يمكن تغيير نوع المستند المرجعي بعد الحفظ.');
  const custom = documentType==='Custom';
  const name = txt(values.name ?? (custom ? '' : documentType), 'الاسم');
  if (/[\p{Cc}\uFFFD]/u.test(name)) invalid();
  const fieldname = existing?.fieldname || dimensionFieldname(existing?.name ?? name) || code;
  if (!validDimensionCode(fieldname) || (values.fieldname!==undefined && values.fieldname!==fieldname)) invalid();
  if (!custom && definitions.some(row=>row.code!==code && row.documentType===documentType))
    fail('نوع المستند المرجعي مستخدم بالفعل كبعد محاسبي.');
  if (definitions.some(r => r.code !== code && (identity(r.code) === identity(code) || identity(r.name) === identity(name) ||
      (r.fieldname || dimensionFieldname(r.name))===fieldname)))
    fail('رمز البعد المحاسبي أو اسمه مستخدم بالفعل.');
  if (!custom && values.options!==undefined && (!Array.isArray(values.options) || values.options.length)) invalid();
  const options = custom ? customOptions(values,existing) : linkedOptions(data,documentType,existing?.options);
  const active = new Set(options.filter(o=>!o.disabled).map(o=>o.code));
  const defaultRef = txt(values.defaultRef, 'المرجع', 50, true);
  const record = {name,fieldname,documentType,options,defaultRef};
  for (const key of flags) record[key] = values[key] ?? existing?.[key] ?? false;
  if (data.professional?.some(row=>activePlan(row,code) && (record.disabled || !active.has(row.target))))
    fail('يرتبط هذا التعريف بميزانية نشطة.');
  if ((defaultRef && !active.has(defaultRef)) || (!record.disabled && custom && !active.size))
    fail('فعّل قيمة واحدة على الأقل وتأكد من أن القيمة الافتراضية نشطة.');
  if (!record.disabled && !active.size && (required(record) || record.autoBalance))
    fail('أضف قيمة نشطة في السجل المرجعي قبل إلزام البُعد.');
  const account = values.offsettingAccount ?? (record.autoBalance ? existing?.offsettingAccount : undefined);
  if (!record.autoBalance && account) invalid();
  if (record.autoBalance) checkBalancingAccount(data,account);
  record.offsettingAccount = account || '';
  return record;
}

// A source may be renamed or retired without rewriting history, but an
// active plan or compulsory default must not become impossible to post.
export function checkDimensionSourceChange(data, documentType, code) {
  const rule = dimensionDefinitions(data).find(row=>!row.disabled && row.documentType===documentType);
  if (!rule) return;
  if (data.professional.some(row=>activePlan(row,rule.code) && row.target===code))
    fail('يرتبط هذا التعريف بميزانية نشطة.');
  if (rule.defaultRef===code)
    fail('القيمة مستخدمة كقيمة افتراضية لبُعد محاسبي. غيّر الإعداد أولًا.');
  if ((required(rule) || rule.autoBalance) && !linkedOptions(data,documentType,rule.options).some(o=>o.code!==code && !o.disabled))
    fail('أضف قيمة نشطة في السجل المرجعي قبل إلزام البُعد.');
}

function usesDimension(row,code) {
  if (!row || typeof row!=='object') return false;
  return Object.hasOwn(row.dimensions ?? {},code) || row.dimension===code ||
    row.postedDimensionOffsets?.some(offset=>offset.code===code) ||
    ['lines','entries','rows','postedSalesTax','postedPurchaseTax','draftSalesTax','draftPurchaseTax']
      .some(k=>Array.isArray(row[k]) && row[k].some(child=>usesDimension(child,code)));
}

export function dimensionCommand(values, previous, data) {
  if (!previous || previous.deleted) invalid();
  const {kind,code,version} = previous;
  if (values.action==='delete') {
    validateFields(values,['action']);
    // Voided entries and cancelled budgets retain their original links.
    const collections = ['events','professional','salesDrafts','purchaseDrafts','paymentDrafts','journalDrafts',
      'paymentEntries','journalEntries','budgets'];
    if (collections.some(key=>data[key]?.some(row=>usesDimension(row,code))))
      fail('لا يمكن حذف بُعد مرتبط بمستندات أو إعدادات محاسبية.');
    return {record:{kind,code,version:version+1,deleted:true}};
  }
  if (values.action!=='toggle' || typeof values.disabled!=='boolean') invalid();
  validateFields(values,['action','disabled']);
  if (values.disabled===!!previous.disabled) return null;
  const {name,defaultRef,fieldname,documentType,options} = previous;
  const record = normalizeDimension(code, {name,defaultRef,fieldname,documentType,disabled:values.disabled,
    ...(!documentType || documentType==='Custom' ? {options} : {})}, data);
  return {record:{...record,kind,code,version:version+1}};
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
  const rules = dimensionDefinitions({professional:resolveDimensionSources(data)}).filter(rule => !rule.disabled);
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
    const branch = rule.documentType==='Branch' && (type==='sale' || type==='purchase') && raw.branch;
    const value = selected.get(rule.code) || branch || rule.defaultRef;
    if (value) {
      if (!available.get(rule.code).has(value))
        fail('اختر قيمة نشطة للبعد المحاسبي {name}.', { name:rule.name });
      selected.set(rule.code, value);
    } else if (rule.required && (!lines.length || lines.some(line => !line?.dimensions?.[rule.code])))
      fail('اختر قيمة للبعد المحاسبي المطلوب {name}.', { name:rule.name });
  }
  return selected.size ? { ...raw, dimensions:Object.fromEntries(selected) } : raw;
}
