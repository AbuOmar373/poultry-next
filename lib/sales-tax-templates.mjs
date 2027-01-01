import { chart, code, date, fail, scale, txt } from './engine.mjs';
import { applyCustomDimensions } from './custom-dimensions.mjs';
import { dimensionPairs } from '../public/accounting-dimensions.js';
import { postingCenter } from '../public/center-options.js';
import { purchaseTaxAccounts, salesTaxAccounts } from '../public/sales-tax-accounts.js';
import { purchaseTemplates, salesTemplates, taxCategoryKey as nameKey } from '../public/sales-tax-templates.js';
import { validateSalesCharges } from '../public/sales-charges.js';
import { validatePurchaseCharges } from '../public/purchase-charges.js';

const invalid = () => fail('تعريف غير صالح');
export const isTaxTemplate = kind => kind === 'sales-tax-template' || kind === 'purchase-tax-template';
const rowFields = ['chargeType','rowId','account','description','rate','amount','includedInPrintRate',
  'includedInPaidAmount','center','project','dimensions'];
const purchaseFields = [...rowFields, 'category','addDeductTax','allocateFullAmountToStockItems'];

function fields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !keys.includes(key))) invalid();
}

function flag(value = false) {
  if (typeof value !== 'boolean') invalid();
  return value;
}

// Drafts and direct submissions must make the same choice for each line.
// A separately selected line template keeps its own preview and revision.
export function applyHeaderTemplate(event) {
  if (!['sale','purchase'].includes(event.type) || !event.taxTemplate ||
      !Array.isArray(event.lines) || !event.lines.length || event.lines.length > 50) return event;
  const {taxTemplate,taxRevision,lines,...header} = event;
  return {...header,lines:lines.map(line => {
    if (!line || typeof line !== 'object' || Array.isArray(line) || line.taxTemplate) return line;
    return {...line,taxTemplate,...(taxRevision && !line.taxRevision && {taxRevision})};
  })};
}

// Legacy event references permitted spaces and punctuation. Only an existing
// voucher on the same side can supply such a code, never a new master.
export function taxTemplateCode(value, data, kind) {
  const ref = txt(value, 'المرجع', 80);
  const side = kind === 'purchase-tax-template' ? 'purchase' : 'sale';
  if (data.events.some(e => !e.voided && e.type === 'tax_template' &&
      e.appliesTo === side && e.ref === ref)) return ref;
  return code(ref);
}

function purchaseOptions(row, position) {
  const { category = 'Total', addDeductTax = 'Add' } = row;
  const allocatable = row.chargeType === 'Actual' && category !== 'Total';
  const allocateFullAmountToStockItems = row.allocateFullAmountToStockItems === undefined
    ? allocatable : flag(row.allocateFullAmountToStockItems);
  if (!['Total','Valuation','Valuation and Total'].includes(category) || !['Add','Deduct'].includes(addDeductTax) ||
      (allocateFullAmountToStockItems && !allocatable))
    fail('راجع فئة الرسم وطريقة إضافته أو خصمه وتوزيعه على المخزون في البند {row}.', {row:position});
  // ERPNext's document validation accepts deductions on combined valuation
  // and total rows, but never on valuation-only charges.
  if (category === 'Valuation' && (addDeductTax === 'Deduct' || row.includedInPrintRate || row.includedInPaidAmount))
    fail('لا يمكن خصم رسم التقييم فقط أو تضمينه في السعر أو المبلغ المدفوع في البند {row}.', {row:position});
  return { category, addDeductTax, allocateFullAmountToStockItems };
}

function chargeRows(rows, data, effective, purchase) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 50)
    fail('أدخل من بند واحد إلى 50 بندًا للضرائب والرسوم.');
  const eligible = purchase ? purchaseTaxAccounts : salesTaxAccounts;
  const accounts = new Map(eligible(chart(data.customAccounts)).map(a => [a.code,a]));
  const centers = new Set(data.events.filter(e => postingCenter(e) && e.date <= effective).map(e => e.ref));
  const result = rows.map((row, i) => {
    fields(row, purchase ? purchaseFields : rowFields);
    const account = accounts.get(row.account);
    if (!account && purchase) fail('اختر حسابًا متاحًا لضريبة المشتريات أو الرسوم أو الإيرادات أو مصروفات التقييم للبند {row}.', {row:i + 1});
    if (!account) fail('اختر حساب ضريبة أو رسم أو مصروف متاحًا للبند {row}.', {row:i + 1});
    const center = txt(row.center, 'مركز التكلفة', 80, true);
    if (center && !centers.has(center)) fail('اختر مركز تكلفة فرعيًا متاحًا بتاريخ القالب للبند {row}.', {row:i + 1});
    const rowId = row.rowId === '' ? 0 : scale(row.rowId ?? 0, 0, 'رقم البند', true, 50);
    const actual = row.chargeType === 'Actual';
    const rate = actual ? '0' : row.rate === '' || row.rate == null ? account.taxRate : row.rate;
    const amount = actual ? row.amount : '0';
    scale(rate, 6, 'نسبة الضريبة');
    scale(amount, 3, 'المبلغ');
    const pairs = dimensionPairs(row.dimensions);
    if (!pairs) invalid();
    return {
      ...(purchase && purchaseOptions(row,i + 1)),
      chargeType:row.chargeType, rowId, account:account.code,
      description:txt(row.description ?? account.name, 'الوصف', 300),
      rate:String(rate).trim(), amount:String(amount).trim(),
      includedInPrintRate:flag(row.includedInPrintRate), includedInPaidAmount:flag(row.includedInPaidAmount),
      center, project:txt(row.project, 'المشروع', 160, true),
      ...(pairs.length && {dimensions:Object.fromEntries(pairs)}),
    };
  });
  // Reuse the template validator. Dimensions here are optional overrides,
  // while required values and company defaults belong to the invoice itself.
  applyCustomDimensions({type:'journal_template',lines:result}, data);
  try {
    if (purchase) validatePurchaseCharges(result, 3);
    else validateSalesCharges(result, 3);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    fail('راجع نوع الرسم ومرجع البند السابق وخيارات شمول الضريبة في السعر أو السداد.');
  }
  return result;
}

// Revalidate account availability at posting time, never on ledger replay.
function validateTemplate(record, data, postingDate, kind) {
  if (record?.kind !== kind || record.deleted || record.disabled || record.date > postingDate)
    fail('التعريف غير متاح بتاريخ المستند.');
  return chargeRows(record.rows, data, postingDate, kind === 'purchase-tax-template');
}

export const validateSalesTaxTemplate = (record, data, postingDate) =>
  validateTemplate(record, data, postingDate, 'sales-tax-template');
export const validatePurchaseTaxTemplate = (record, data, postingDate) =>
  validateTemplate(record, data, postingDate, 'purchase-tax-template');

function assertUnused(ref, data) {
  const uses = e => e.taxTemplate === ref || e.lines?.some(l => l.taxTemplate === ref) ||
    e.postedTaxRules?.some(rule => rule.template === ref) ||
    e.postedSalesTax?.some(t => t.code === ref) || e.postedPurchaseTax?.some(t => t.code === ref);
  if (data.events.some(uses) || data.salesDrafts?.some(uses) || data.purchaseDrafts?.some(uses) ||
      data.professional.some(r => r.kind === 'tax-rule' && !r.deleted && r.template === ref))
    fail('القالب مرتبط بفاتورة أو مسودة أو قاعدة ضريبية. يمكنك تعطيله.');
}

export function checkTaxTemplateLink(data, event) {
  if (event.type === 'tax_template' && ['sale','purchase'].includes(event.appliesTo)) assertUnused(event.ref, data);
  if (data.professional.some(row => isTaxTemplate(row.kind) && !row.deleted &&
      ((event.type === 'cost_center' && row.rows.some(line => line.center === event.ref)) ||
       (event.type === 'tax_template' && row.code === event.ref))))
    fail('التعريف مرتبط بإعداد محاسبي. عدّل الإعداد قبل الإلغاء.');
}

export function normalizeTaxTemplate({kind, code:ref, values}, data) {
  const purchase = kind === 'purchase-tax-template';
  const templates = purchase ? purchaseTemplates(data) : salesTemplates(data);
  const current = templates.find(t => t.code === ref);
  // A tombstone also shadows the original single-rate voucher. Never restore
  // it by reusing the same code or by editing an unrelated type of template.
  if (!current && (data.professional.some(t => isTaxTemplate(t.kind) && t.code === ref) ||
      data.events.some(e => e.type === 'tax_template' && e.ref === ref))) fail('الرمز مستخدم');
  if (values.deleted === true) {
    fields(values, ['deleted']);
    if (!current) invalid();
    assertUnused(ref, data);
    return {name:current.name, date:current.date, deleted:true, disabled:true, isDefault:false, rows:[]};
  }
  fields(values, ['name','date','taxCategory','isDefault','disabled','rows']);
  const name = txt(values.name, 'اسم القالب');
  const effective = date(values.date);
  const taxCategory = txt(values.taxCategory, 'الفئة الضريبية', 160, true);
  const disabled = flag(values.disabled), isDefault = flag(values.isDefault);
  if (disabled && isDefault) fail('لا يمكن تعيين قالب ضريبة معطّل كقالب افتراضي.');
  for (const t of templates) {
    if (t.code === ref) continue;
    if (nameKey(t.name) === nameKey(name))
      fail(purchase ? 'اسم قالب ضريبة المشتريات مستخدم بالفعل.' : 'اسم قالب ضريبة المبيعات مستخدم بالفعل.');
    if (!disabled && !t.disabled && taxCategory && nameKey(t.taxCategory) === nameKey(taxCategory))
      fail(purchase ? 'يوجد قالب مشتريات نشط لهذه الفئة الضريبية.' : 'يوجد قالب مبيعات نشط لهذه الفئة الضريبية.');
  }
  if (!disabled && data.professional.some(r => r.kind === 'tax-rule' && !r.disabled &&
      r.template === ref && r.fromDate < effective)) fail('راجع فترة سريان الضريبة.');
  return { name, date:effective, taxCategory, isDefault, disabled, rows:chargeRows(values.rows,data,effective,purchase) };
}

export function displacedDefaults(record, data) {
  return isTaxTemplate(record.kind) && record.isDefault
    ? data.professional.filter(t => t.kind === record.kind && t.code !== record.code && t.isDefault)
      .map(t => ({...t,isDefault:false,version:t.version + 1}))
    : [];
}
