import { invoiceTax, taxRevision } from '../../../../public/professional-tax.js';
import { invoiceTemplates,templateLabel } from '../../../../public/sales-tax-templates.js';

const title = (kind, tr) => kind === 'item-tax' ? tr('قالب ضريبة الصنف') : tr('القاعدة الضريبية');
const templates = state => invoiceTemplates(state).filter(t=>['sale','purchase'].includes(t.appliesTo));

export function taxDefinitions(ctx, kind, exporting) {
  const { state, TYPE, tr, E, table, panel, btn, csv, link } = ctx;
  const byItem = kind === 'item-tax';
  const ref=!byItem && ctx.params?.get('stRef');
  const records = (state.professional ?? []).filter(row => row.kind === kind && (!ref || row.template===ref));
  const sources = new Map(templates(state).map(t => [t.ref, t]));
  const heads = [tr('الرمز'), tr('الاسم'), tr('العملية'), tr('الصنف'),
    ...(byItem ? [] : [tr('الطرف'), tr('الأولوية'), tr('قالب ضريبة')]),
    tr('ضريبة القيمة المضافة (%)'), tr('من تاريخ'), tr('إلى تاريخ'), tr('الحالة')];
  const rows = records.map(row => [row.code, row.name, TYPE[row.appliesTo], row.item || '—',
    ...(byItem ? [] : [row.party || '—', row.priority, row.template]),
    byItem ? row.percent : sources.get(row.template)?.complex ? tr('الضرائب والرسوم') : sources.get(row.template)?.percent ?? '—',
    row.fromDate || '—', row.toDate || '—', row.disabled ? tr('معطل') : tr('نشط')]);
  if (exporting) return csv(kind, heads, rows);
  const hint = byItem ? tr('تسري نسبة الصنف على بنود الفواتير الجديدة قبل قواعد الضريبة. يمكن تعديلها عند إدخال الفاتورة.') :
    tr('تُطبّق القاعدة الأكثر تحديدًا للصنف والطرف، ثم الأعلى أولوية. اترك الشرط فارغًا ليشمل الجميع.');
  const actions = !byItem && !sources.size ?
    btn(tr('قالب ضريبة المبيعات'), 'acc-setup-tax_template', 'sale', 'small', 'plus') +
    btn(tr('قالب ضريبة المشتريات'), 'acc-setup-tax_template', 'purchase', 'small', 'plus') :
    btn(tr('إضافة'), 'acc-ptax-' + kind, '', 'primary', 'plus');
  const clear=ref ? link('tax-templates',tr('مسح الفلاتر'),{section:'tax-rule'},'btn small') : '';
  return panel(title(kind, tr)+(ref?' · '+ref:''), hint, table([...heads, ''], rows.map(row =>
    [...row.map(E), btn(tr('تعديل'), 'acc-ptax-' + kind, row[0], 'small', 'edit')])), actions+clear);
}

export function open(ctx, action, code) {
  const { state, TYPE, tr, dialog, formHTML, sf, tf, df, nf, newRef } = ctx;
  const kind = action.slice('acc-ptax-'.length);
  const byItem = kind === 'item-tax';
  const row = (state.professional ?? []).find(r => r.kind === kind && r.code === code);
  if (!['item-tax','tax-rule'].includes(kind) || (code && !row)) return;
  const items = state.items.filter(i => !i.disabled || i.code === row?.item).map(i => [i.code, i.code + ' · ' + i.name]);
  const choices = templates(state).map(t => [t.ref, [TYPE[t.appliesTo],templateLabel(t,tr),t.ref,t.date].join(' · ')]);
  const fields = [
    { ...tf('code', tr('الرمز'), row?.code ?? newRef(kind)), readOnly: !!row, maxLength: 50 },
    tf('name', tr('الاسم'), row?.name),
    byItem ? sf('appliesTo', tr('العملية'), [['sale', TYPE.sale], ['purchase', TYPE.purchase]], row?.appliesTo ?? 'sale') :
      sf('template', tr('قالب ضريبة'), choices, row?.template ?? ctx.params?.get('stRef')),
    sf('item', tr('الصنف'), items, row?.item, byItem),
    ...(byItem ? [{ ...nf('percent', tr('ضريبة القيمة المضافة (%)'), row?.percent, '0.01'), max: 100 }] :
      [{ ...tf('party', tr('الطرف'), row?.party, false), partyType: kind, partyKey: row?.partyKey },
        { ...nf('priority', tr('الأولوية'), row?.priority ?? 1, '1'), max: 9999 }]),
    df('fromDate', tr('من تاريخ'), row?.fromDate, false),
    df('toDate', tr('إلى تاريخ'), row?.toDate, false),
    sf('disabled', tr('الحالة'), [['no',tr('نشط')],['yes',tr('معطل')]], row?.disabled ? 'yes' : 'no'),
  ];
  dialog(title(kind, tr), state.name, formHTML(action, fields, '', `data-version="${row?.version ?? 0}"`));
}

export function payload(form, { code, disabled, ...values }) {
  return ['accounting/professional', {
    kind: form.id.slice('acc-ptax-'.length), code, version: Number(form.dataset.version),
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
  const hintContainer=field ?? rate.parentElement;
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
  const match = invoiceTax(state, { type, date: form.elements.date.value, party: form.elements.party.value,
    partyKey: form.partyPicker?.selected()?.key },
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
