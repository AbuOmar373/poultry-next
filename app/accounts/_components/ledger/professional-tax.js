import { invoiceTax, taxRevision } from '../../../../public/professional-tax.js';
import { invoiceTemplates } from '../../../../public/sales-tax-templates.js';
import { taxHeader } from '../../../../public/tax-rule-details.js';
import * as rules from './tax-rules.js';

// Keep the original one-rate item definitions accessible separately from
// reusable item templates and conditional invoice rules.
export function taxDefinitions(ctx, kind, exporting) {
  if (kind === 'tax-rule') return rules.render(ctx,exporting);
  const { state, TYPE, tr, E, table, panel, btn, csv } = ctx;
  const heads = [tr('الرمز'), tr('الاسم'), tr('العملية'), tr('الصنف'),
    tr('ضريبة القيمة المضافة (%)'), tr('من تاريخ'), tr('إلى تاريخ'), tr('الحالة')];
  const rows = (state.professional ?? []).filter(row=>row.kind==='item-tax').map(row =>
    [row.code,row.name,TYPE[row.appliesTo],row.item,row.percent,row.fromDate || '—',row.toDate || '—',
      row.disabled ? tr('معطل') : tr('نشط')]);
  if (exporting) return csv(kind, heads, rows);
  return panel(tr('النسب المباشرة للأصناف'),
    tr('تسري نسبة الصنف على بنود الفواتير الجديدة قبل قواعد الضريبة. يمكن تعديلها عند إدخال الفاتورة.'),
    table([...heads,''],rows.map(row=>[...row.map(E),btn(tr('تعديل'),'acc-ptax-item-tax',row[0],'small','edit')])),
    btn(tr('إضافة'),'acc-ptax-item-tax','','primary','plus'));
}

export function open(ctx, action, code) {
  if (action === 'acc-ptax-tax-rule') return rules.open(ctx,action,code);
  if (action !== 'acc-ptax-item-tax') return;
  const { state, TYPE, tr, dialog, formHTML, sf, tf, df, nf, newRef } = ctx;
  const row = (state.professional ?? []).find(r => r.kind === 'item-tax' && r.code === code);
  if (code && !row) return;
  const items = state.items.filter(i => !i.disabled || i.code === row?.item).map(i => [i.code, i.code + ' · ' + i.name]);
  const fields = [
    { ...tf('code', tr('الرمز'), row?.code ?? newRef('item-tax')), readOnly: !!row, maxLength: 50 },
    tf('name', tr('الاسم'), row?.name),
    sf('appliesTo', tr('العملية'), [['sale', TYPE.sale], ['purchase', TYPE.purchase]], row?.appliesTo ?? 'sale'),
    sf('item', tr('الصنف'), items, row?.item),
    { ...nf('percent', tr('ضريبة القيمة المضافة (%)'), row?.percent, '0.01'), max: 100 },
    df('fromDate', tr('من تاريخ'), row?.fromDate, false),
    df('toDate', tr('إلى تاريخ'), row?.toDate, false),
    sf('disabled', tr('الحالة'), [['no',tr('نشط')],['yes',tr('معطل')]], row?.disabled ? 'yes' : 'no'),
  ];
  dialog(tr('النسب المباشرة للأصناف'), state.name, formHTML(action, fields, '', `data-version="${row?.version ?? 0}"`));
}

export function payload(form, raw) {
  if (form.id === 'acc-ptax-tax-rule') return rules.payload(form,raw);
  const {code, disabled, ...values} = raw;
  return ['accounting/professional', {
    kind:'item-tax', code, version: Number(form.dataset.version),
    values: { ...values, disabled: disabled === 'yes' },
  }];
}

// A manual rate, including an explicit zero, survives later item/party edits.
// Automatic choices include their revision to detect a concurrent rule change.
export function suggestTax(form, state, controls = form.elements, changed = '') {
  const rate = controls.taxRate;
  const type = form.dataset.type;
  if (!rate || !['purchase', 'sale'].includes(type)) return;
  if (changed === 'taxRate') rate.dataset.manualTax = 'yes';
  if (changed === 'taxTemplate') delete rate.dataset.manualTax;
  const field=rate.closest?.('.field');
  const hintContainer=controls.taxTemplate?.closest?.('.field') ?? field ?? rate.parentElement;
  if (changed!=='taxTemplate' && controls.taxTemplate?.value && rate.dataset.salesTemplate===controls.taxTemplate.value)
    controls.taxTemplate.value='';
  delete rate.dataset.salesTemplate;
  if (field) field.hidden=false;
  if (changed==='taxTemplate' && !controls.taxTemplate?.value) rate.dataset.manualTax='yes';
  if (rate.dataset.manualTax || controls.taxTemplate?.value) {
    delete rate.dataset.taxRevision;
    hintContainer.querySelector('[data-tax-origin]')?.remove();
    if (controls.taxTemplate?.value) {
      const template=invoiceTemplates(state).find(t=>t.appliesTo===type && t.ref===controls.taxTemplate.value);
      if (template) {
        rate.value=template.percent;
        rate.dataset.taxRevision=taxRevision(template);
        if (field) field.hidden=template.complex;
      }
    }
    return;
  }
  const item = controls.namedItem ? controls.namedItem('item') : controls.item;
  const match = invoiceTax(state, taxHeader(form),
    { item: item?.value, product: controls.product?.value });
  if (!match && !rate.dataset.taxRevision) return;
  hintContainer.querySelector('[data-tax-origin]')?.remove();
  if (match) {
    rate.value = match.percent;
    if (match.source?.version && controls.taxTemplate) {
      rate.dataset.salesTemplate=match.template;
      controls.taxTemplate.value=match.template;
      if (field) field.hidden=match.source.complex;
    }
    rate.dataset.taxRevision = taxRevision(match);
    const hint = document.createElement('small');
    hint.dataset.taxOrigin = '';
    hint.textContent = match.name + ' · ' + match.code;
    hintContainer.append(hint);
  } else {
    rate.value = state.accountingSettings?.[type + 'Tax'] || (rate.required ? '0' : '');
    delete rate.dataset.taxRevision;
  }
}
