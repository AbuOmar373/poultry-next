import { chart, code, date, fail, scale, txt } from './engine.mjs';
import { itemTaxAccounts } from '../public/item-tax-accounts.js';
import { taxCategoryKey } from '../public/sales-tax-templates.js';

const kind = 'item-tax-template';
const invalid = () => fail('تعريف غير صالح');

function fields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !keys.includes(key))) invalid();
}

function flag(value = false) {
  if (typeof value !== 'boolean') invalid();
  return value;
}

function rates(rows, data) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 50)
    fail('أدخل من بند واحد إلى 50 بندًا لضريبة الصنف.');
  const eligible = new Set(itemTaxAccounts(chart(data.customAccounts)).map(account => account.code));
  const seen = new Set();
  return rows.map((row, index) => {
    fields(row, ['account','rate','notApplicable']);
    const account = txt(row.account, 'الحساب', 12);
    if (!eligible.has(account)) fail('اختر حسابًا متاحًا لضريبة الصنف في البند {row}.', {row:index + 1});
    if (seen.has(account)) fail('تكرّر الحساب {account} في قالب ضريبة الصنف.', {account});
    seen.add(account);
    const notApplicable = flag(row.notApplicable);
    // Inapplicability skips the charge altogether, unlike a zero percentage.
    const value = notApplicable || row.rate == null || row.rate === '' ? '0' : row.rate;
    scale(value, 6, 'نسبة الضريبة', true, 100_000_000);
    return { account, rate:String(value).trim(), notApplicable };
  });
}

// Revalidate the selected override accounts at posting. Old documents use
// their snapshot even if the current template or chart changes afterwards.
export function validateItemTaxTemplate(record, data) {
  if (record?.kind !== kind || record.deleted || record.disabled)
    fail('التعريف غير متاح بتاريخ المستند.');
  return rates(record.rows, data);
}

const netRate = value => scale(value === '' ? 0 : value, 6, 'صافي سعر الوحدة', true, Number.MAX_SAFE_INTEGER);
const optionalCode = (value, label) => value == null || value === '' ? '' : code(value, label);

function assignments(rows = [], data, previous) {
  if (!Array.isArray(rows) || rows.length > 500) invalid();
  const items = new Map((data.items ?? []).map(item => [item.code,item]));
  const groups = new Set((data.itemGroups ?? []).map(group => group.code));
  groups.add('all');
  const seen = new Set();
  return rows.map((row, index) => {
    fields(row, ['item','itemGroup','taxCategory','validFrom','minimumNetRate','maximumNetRate']);
    const item = optionalCode(row.item, 'الصنف');
    const itemGroup = optionalCode(row.itemGroup, 'اسم مجموعة الأصناف');
    const current = items.get(item);
    if (!!item === !!itemGroup || (itemGroup && !groups.has(itemGroup)) ||
        (item && (!current || current.disabled && !previous?.assignments?.some(link => link.item === item))))
      fail('اختر صنفًا أو مجموعة أصناف للربط في السطر {row}.', {row:index + 1});
    const taxCategory = txt(row.taxCategory, 'الفئة الضريبية', 160, true);
    // One template may be linked once per target and category. Another
    // template can supply a newer effective date or a different rate band.
    const key = JSON.stringify([item,itemGroup,taxCategoryKey(taxCategory)]);
    if (seen.has(key)) fail('تكرّر ربط القالب بالصنف أو المجموعة لنفس الفئة الضريبية في السطر {row}.', {row:index + 1});
    seen.add(key);
    const validFrom = row.validFrom == null || row.validFrom === '' ? '' : date(row.validFrom);
    const minimum = row.minimumNetRate ?? '', maximum = row.maximumNetRate ?? '';
    if (netRate(maximum) < netRate(minimum))
      fail('الحد الأعلى لصافي سعر الوحدة أقل من الحد الأدنى في السطر {row}.', {row:index + 1});
    return {item,itemGroup,taxCategory,validFrom,
      minimumNetRate:String(minimum).trim(),maximumNetRate:String(maximum).trim()};
  });
}

function assertUnused(record, data) {
  const ref = record.code;
  if (record.assignments?.length) fail('أزل روابط الأصناف والمجموعات قبل حذف قالب ضريبة الصنف.');
  const matches = template => template.code === ref;
  const used = doc => doc.itemTaxTemplate === ref || doc.lines?.some(line => line.itemTaxTemplate === ref) ||
    doc.postedItemTax?.some(matches) || doc.draftItemTax?.some(matches);
  if (data.events.some(used) || data.salesDrafts?.some(used) || data.purchaseDrafts?.some(used))
    fail('قالب ضريبة الصنف مرتبط بفاتورة أو مسودة. يمكنك تعطيله.');
}

export function normalizeItemTaxTemplate({code:ref, values}, data) {
  const records = data.professional.filter(row => row.kind === kind);
  const previous = records.find(row => row.code === ref);
  if (previous?.deleted) fail('الرمز مستخدم');
  if (values.deleted === true) {
    fields(values,['deleted']);
    if (!previous) invalid();
    assertUnused(previous,data);
    return {name:previous.name,disabled:true,deleted:true,rows:[],assignments:[]};
  }
  fields(values,['name','disabled','rows','assignments']);
  const name = txt(values.name, 'اسم القالب');
  if (records.some(row => !row.deleted && row.code !== ref && taxCategoryKey(row.name) === taxCategoryKey(name)))
    fail('اسم قالب ضريبة الصنف مستخدم بالفعل.');
  return {
    name, disabled:flag(values.disabled), rows:rates(values.rows,data),
    assignments:assignments(values.assignments,data,previous),
  };
}
