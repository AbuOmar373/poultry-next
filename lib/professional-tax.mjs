import { code as itemCode, date, fail, scale, txt } from './engine.mjs';
import { invoiceTax, taxRevision } from '../public/professional-tax.js';
import { invoiceTemplates } from '../public/sales-tax-templates.js';

// Conditions conflict only when one invoice could match both at the same
// specificity and priority. Validity dates include both endpoints.
function conflicts(row, other, kind, code) {
  if (other.kind !== kind || other.code === code || other.disabled || other.appliesTo !== row.appliesTo) return false;
  if ((row.toDate && row.toDate < other.fromDate) || (other.toDate && other.toDate < row.fromDate)) return false;
  if (kind === 'item-tax') return other.item === row.item;
  const specificity = record => Number(!!record.party) + Number(!!record.item);
  return other.priority === row.priority && specificity(row) === specificity(other) &&
    (!row.party || !other.party || row.party === other.party) &&
    (!row.item || !other.item || row.item === other.item);
}

export function normalizeTax({ kind, code, values }, data) {
  const byItem = kind === 'item-tax';
  if ((!byItem && kind !== 'tax-rule') || !values || typeof values !== 'object' || Array.isArray(values))
    fail('تعريف غير صالح');
  const fields = ['name','appliesTo','item','fromDate','toDate','disabled',
    ...(byItem ? ['percent'] : ['party','priority','template'])];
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
  let rules;
  function resolve(line) {
    if (!line || typeof line !== 'object' || Array.isArray(line)) return line;
    const hasRate = line.taxRate !== undefined && line.taxRate !== '';
    if (!line.taxTemplate && hasRate && !line.taxRevision) return line;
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
    if (!match) return line;
    return { ...line, taxRate:hasRate ? line.taxRate : match.percent,
      ...((line===raw || raw.type==='sale' || match.source?.version) && match.template ? {taxTemplate:match.template} : {}) };
  }
  if (raw.lines === undefined) return resolve(raw);
  if (!Array.isArray(raw.lines) || raw.lines.length > 50) return raw;
  return { ...raw, lines: raw.lines.map(resolve) };
}
