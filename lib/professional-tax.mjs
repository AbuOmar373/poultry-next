import { code as itemCode, date, fail, scale, txt } from './engine.mjs';
import { invoiceTax, taxRevision } from '../public/professional-tax.js';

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
  const source = byItem ? null : data.events.find(e => !e.voided && e.type === 'tax_template' && e.ref === template);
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
    if (line.taxTemplate || (hasRate && !line.taxRevision)) return line;
    // Filter the ledger once for all invoice lines, and only for automatic VAT.
    rules ??= {
      professional: data.professional,
      setup: data.professional.some(row => row.kind === 'tax-rule' && !row.disabled && row.appliesTo === raw.type)
        ? data.events.filter(row => row.type === 'tax_template' && !row.voided) : [],
    };
    const match = invoiceTax(rules, raw, line);
    if (line.taxRevision && (!match || taxRevision(match) !== line.taxRevision || !hasRate ||
        scale(line.taxRate, 2, 'نسبة الضريبة', true, 10000) !== scale(match.percent, 2, 'نسبة الضريبة')))
      fail('تغيّرت ضريبة الفاتورة. حدّث الصفحة وراجع النسبة قبل الحفظ.');
    if (!match) return line;
    return { ...line, taxRate: match.percent, ...(line === raw && match.template ? { taxTemplate: match.template } : {}) };
  }
  if (raw.lines === undefined) return resolve(raw);
  if (!Array.isArray(raw.lines) || raw.lines.length > 50) return raw;
  return { ...raw, lines: raw.lines.map(resolve) };
}

// Only restore the fields a rule supplied on the first submission. Retrying
// an invoice must never consult a newly added or changed rule.
const empty = value => value == null || value === '';
export function prepareTaxEvent(raw, data, original) {
  if (!['sale', 'purchase'].includes(raw?.type)) return { event: raw };
  if (original) {
    const event = { ...raw };
    for (const key of original.defaulted ?? []) {
      if (typeof key === 'number') {
        if (Array.isArray(event.lines) && event.lines[key] && empty(event.lines[key].taxRate)) {
          event.lines = event.lines.slice();
          event.lines[key] = { ...event.lines[key], taxRate: original.lines[key].taxRate };
        }
      } else if (empty(event[key])) event[key] = original[key];
    }
    return { event };
  }
  const event = applyTax(raw, data);
  const defaulted = ['taxTemplate', 'taxRate'].filter(key => empty(raw[key]) && !empty(event[key]));
  if (Array.isArray(event.lines)) event.lines.forEach((line, i) => {
    if (empty(raw.lines[i]?.taxRate) && !empty(line?.taxRate)) defaulted.push(i);
  });
  return { event, defaulted };
}
