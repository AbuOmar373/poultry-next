import { chart, code as itemCode, date, fail, scale, txt } from './engine.mjs';
import { itemTaxMatch, itemTaxRevision, itemTaxSources } from '../public/item-tax.js';
import { invoiceTax, taxRevision, taxRuleGroupKey } from '../public/professional-tax.js';
import { taxAddressFields as taxRuleAddressFields, taxGroupField } from '../public/tax-rule-details.js';
import { invoiceTemplates, taxCategoryKey } from '../public/sales-tax-templates.js';

// Validity includes both endpoints. Distinct filters may overlap and are
// ranked at invoice time. Normal invoices don't restrict the cart flag.
function conflicts(row, other, kind, code) {
  if (other.kind !== kind || other.code === code || other.disabled || other.deleted || other.appliesTo !== row.appliesTo) return false;
  if ((row.toDate && row.toDate < other.fromDate) || (other.toDate && other.toDate < row.fromDate)) return false;
  if (kind === 'item-tax') return other.item === row.item;
  const group = taxGroupField(row.appliesTo);
  return other.priority === row.priority && row.party === (other.party ?? '') && row.item === (other.item ?? '') &&
    taxRuleGroupKey(row[group]) === taxRuleGroupKey(other[group]) &&
    ['taxCategory',...taxRuleAddressFields].every(key=>taxCategoryKey(row[key]) === taxCategoryKey(other[key]));
}

function removeRule(previous, values, data) {
  if (!previous || Object.keys(values).length !== 1) fail('تعريف غير صالح');
  const {code,name,appliesTo} = previous;
  const linked = line => line.taxRule === code || String(line.taxRevision ?? '').startsWith('tax-rule/'+code+'/');
  const used = doc => linked(doc) || doc.lines?.some(linked) || doc.postedTaxRules?.some(rule=>rule.code === code);
  if (data.events?.some(used) || data.salesDrafts?.some(used) || data.purchaseDrafts?.some(used))
    fail('القاعدة الضريبية مرتبطة بفاتورة أو مسودة. يمكنك تعطيلها.');
  return {name,appliesTo,deleted:true,disabled:true};
}

function ruleFilters(row, values) {
  const { useForShoppingCart = true } = values;
  if (typeof useForShoppingCart !== 'boolean') fail('تعريف غير صالح');
  row.useForShoppingCart = useForShoppingCart;
  row.taxCategory = txt(values.taxCategory,'الفئة الضريبية',160,true);
  for (const key of taxRuleAddressFields) row[key] = txt(values[key],'بيانات الفاتورة',120,true);
  const group = taxGroupField(row.appliesTo);
  for (const key of ['customerGroup','supplierGroup']) {
    const value = txt(values[key],'الطرف',120,true);
    row[key] = '';
    if (!value || row.party || key !== group) continue;
    const parts = value.split('/').map(part=>part.trim());
    if (parts.some(part=>!part)) fail('تعريف غير صالح');
    row[key] = txt(parts.join(' / '),'الطرف',120);
  }
}

export function normalizeTax({ kind, code, values }, data) {
  const byItem = kind === 'item-tax';
  if ((!byItem && kind !== 'tax-rule') || !values || typeof values !== 'object' || Array.isArray(values))
    fail('تعريف غير صالح');
  if (!byItem) {
    const previous = data.professional.find(t=>t.kind === kind && t.code === code);
    if (previous?.deleted) fail('الرمز مستخدم');
    if (values.deleted === true) return removeRule(previous,values,data);
  }
  const fields = ['name','appliesTo','item','fromDate','toDate','disabled',
    ...(byItem ? ['percent'] : ['party','priority','template','customerGroup','supplierGroup',
      'taxCategory','useForShoppingCart',...taxRuleAddressFields])];
  const template = byItem ? null : txt(values.template, 'المرجع', 80);
  const source = byItem ? null : invoiceTemplates(data).find(e => e.ref === template);
  const appliesTo = values.appliesTo ?? source?.appliesTo;
  if (Object.keys(values).some(key => !fields.includes(key)) ||
      !['sale','purchase'].includes(appliesTo) ||
      (values.disabled !== undefined && typeof values.disabled !== 'boolean')) fail('تعريف غير صالح');
  const row = {
    name: txt(values.name, 'الاسم'),
    appliesTo,
    item: byItem || (values.item != null && values.item !== '') ? itemCode(values.item, 'الصنف') : '',
    fromDate: values.fromDate == null || values.fromDate === '' ? '' : date(values.fromDate),
    toDate: values.toDate == null || values.toDate === '' ? '' : date(values.toDate),
    disabled: values.disabled ?? false,
  };
  if (row.item && !data.items.some(item => item.code === row.item && (row.disabled || !item.disabled)))
    fail('تعريف غير صالح');
  if (row.toDate && row.fromDate > row.toDate) fail('راجع فترة سريان الضريبة.');
  if (byItem) {
    row.percent = (scale(values.percent, 2, 'نسبة الضريبة', true, 10000) / 100).toFixed(2);
  } else {
    row.template = template;
    row.party = txt(values.party, 'الطرف', 160, true);
    ruleFilters(row,values);
    row.priority = scale(values.priority ?? 1, 0, 'الأولوية', true, 9999);
    if (!source || source.appliesTo !== row.appliesTo) fail('تعريف غير صالح');
    if ((row.fromDate && row.fromDate < source.date) || (row.toDate && row.toDate < source.date))
      fail('راجع فترة سريان الضريبة.');
    row.fromDate ||= source.date;
  }
  if (!row.disabled && data.professional.some(other => conflicts(row, other, kind, code)))
    fail('تتداخل هذه الضريبة مع تعريف ساري بنفس الأولوية والشروط.');
  return row;
}

export function applyTax(raw, data) {
  if (!['sale', 'purchase'].includes(raw?.type)) return raw;
  let rules,items;
  function resolve(line) {
    if (!line || typeof line !== 'object' || Array.isArray(line)) return line;
    const hasRate = line.taxRate !== undefined && line.taxRate !== '';
    if (!line.taxTemplate && hasRate && !line.taxRevision && !line.itemTaxTemplate &&
        (!line.itemTaxRevision || line.itemTaxRevision==='off')) return line;
    rules ??= {professional:data.professional,items:data.items,taxSources:invoiceTemplates(data)};
    const automatic=typeof line.taxRevision==='string' && /^(tax-rule|automatic)\//.test(line.taxRevision);
    const match = line.taxTemplate && !automatic ? rules.taxSources.find(t=>t.ref===line.taxTemplate &&
      t.appliesTo===raw.type && t.date<=raw.date) : invoiceTax(rules, raw, line);
    if (line.taxTemplate && !match) fail('التعريف غير متاح بتاريخ المستند.');
    if (line.taxTemplate && hasRate &&
        scale(line.taxRate,2,'نسبة الضريبة',true,10000)!==scale(match.percent,2,'نسبة الضريبة'))
      fail('النسبة لا تطابق القالب المحدد.');
    if (line.taxRevision && (!match || taxRevision(match) !== line.taxRevision || !hasRate ||
        (line.taxTemplate && automatic && match.template!==line.taxTemplate) ||
        scale(line.taxRate, 2, 'نسبة الضريبة', true, 10000) !== scale(match.percent, 2, 'نسبة الضريبة')))
      fail('تغيّرت ضريبة الفاتورة. حدّث الصفحة وراجع النسبة قبل الحفظ.');
    const result=match ? { ...line, taxRate:hasRate ? line.taxRate : match.percent,
      ...(match.kind==='tax-rule' && {taxRule:match.code}),
      ...((line===raw || raw.type==='sale' || match.source?.version) && match.template ? {taxTemplate:match.template} : {}) } : line;
    if (line.itemTaxRevision==='off' && !line.itemTaxTemplate) return result;
    if (!line.itemTaxTemplate && !line.itemTaxRevision &&
        !data.professional.some(t=>t.kind==='item-tax-template' && !t.disabled)) return result;
    items ??= itemTaxSources({professional:data.professional,chartOfAccounts:chart(data.customAccounts)},raw.type);
    const auto=!line.itemTaxTemplate || String(line.itemTaxRevision).startsWith('auto/');
    const base=match?.source ?? (line.taxTemplate ? match : undefined);
    const choice=itemTaxMatch(data,raw,line,base,items,auto?undefined:line.itemTaxTemplate);
    if (line.itemTaxTemplate && (!choice || !items.some(t=>t.code===line.itemTaxTemplate)))
      fail('التعريف غير متاح بتاريخ المستند.');
    if (line.itemTaxRevision && (!choice || itemTaxRevision(choice,auto)!==line.itemTaxRevision ||
        (line.itemTaxTemplate && line.itemTaxTemplate!==choice.code)))
      fail('تغيّرت ضريبة الفاتورة. حدّث الصفحة وراجع النسبة قبل الحفظ.');
    if (!choice) return result;
    return {...result,itemTaxTemplate:choice.code,...(match?.template && {taxTemplate:match.template})};
  }
  if (raw.lines === undefined) return resolve(raw);
  if (!Array.isArray(raw.lines) || raw.lines.length > 50) return raw;
  return { ...raw, lines: raw.lines.map(resolve) };
}
