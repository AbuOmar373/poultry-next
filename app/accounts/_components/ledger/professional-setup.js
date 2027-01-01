import { postingCenterOptions } from '../../../../public/center-options.js';
import { exchangeSettings } from '../banking/foreign-currency.js';
import { categoryDirectory } from './category-directory.js';
import { openCategory, categoryPayload } from './category-editor.js';
import { splitEntry } from '../../../../public/center-allocation.js';
import { dimensionEntries } from '../../../../public/accounting-dimensions.js';
import { fiscalYear, open as openFiscal, payload as fiscalPayload } from './fiscal-years.js';
import { companyPage, open as openCompany, payload as companyPayload } from './company.js';
import { dimensionDirectory } from './dimension-directory.js';
import { dimensionPayload, openDimension } from './custom-dimensions.js';

const records = (state, kind) => (state.professional ?? []).filter(row => row.kind === kind);
function dimensions({ state, tr, E, panel, table, link, btn, periodRows }) {
  const entries = periodRows(state.journal);
  return [
    ['cost_center', 'center', 'cost-centers', tr('مراكز التكلفة'), tr('مركز تكلفة')],
    ['finance_book', 'book', 'finance-books', tr('الدفاتر المالية'), tr('دفتر مالي')],
  ].map(([type, field, view, label, add]) => {
    const rule = records(state, 'dimension').find(row => row.code === field);
    const counts = new Map();
    for (const entry of entries.flatMap(field === 'center' ? splitEntry : dimensionEntries)) {
      const ref = entry[field];
      if (ref) counts.set(ref, (counts.get(ref) ?? 0) + 1);
    }
    const rows = state.setup.filter(row => row.type === type && !row.isGroup && !row.mergedInto);
    const settings = rule && !rule.disabled
      ? [rule.name, rule.defaultRef && tr('القيمة الافتراضية') + ' · ' + rule.defaultRef,
        rule.required && tr('إلزامي في قيود اليومية')].filter(Boolean).join(' · ')
      : rule ? tr('معطّل') : '';
    return panel(label, settings, table([tr('المرجع'), tr('الاسم'), tr('قيود الشهر')],
      rows.map(row => [E(row.ref), link('general-ledger', row.name, { [field]: row.ref }), counts.get(row.ref) ?? 0])),
      btn(tr('إعداد البعد'), 'acc-pconfig-dimension', field, 'small', 'settings') +
      btn(add, 'acc-setup-' + type, '', 'small', 'plus') + link(view, label, {}, 'btn small'));
  }).join('');
}

export function professionalSetup(ctx) {
  switch (ctx.params.get('section')) {
    case 'company': return companyPage(ctx);
    case 'fiscal-year': return fiscalYear(ctx);
    case 'accounting-dimension': return dimensionDirectory(ctx) + dimensions(ctx);
    case 'account-category': return categoryDirectory(ctx);
    case 'currency-exchange-settings': return exchangeSettings(ctx);
    default: return null;
  }
}

export function open(ctx, action, value = '') {
  const { state, tr, E, dialog, formHTML, sf, tf } = ctx;
  const kind = action.slice('acc-pconfig-'.length);
  const row = records(state, kind).find(record => record.code === value);
  if (kind === 'custom-dimension') return openDimension(ctx, action, row);
  if (kind==='account-category') return openCategory(ctx,action,row,value.startsWith('group:')?value.slice(6):'');
  const flag = (key, label, help) => sf(key, label, [['no',tr('لا')],['yes',tr('نعم')]], row?.[key] ? 'yes' : 'no', true, help);
  let title, fields;
  if (kind === 'company') return openCompany(ctx,action,value);
  if (kind==='fiscal-year') return openFiscal(ctx,action,value);
  if (kind === 'dimension') {
    const center = value === 'center';
    title = center ? tr('مركز تكلفة') : tr('دفتر مالي');
    const options = center ? postingCenterOptions(state) : state.setup.filter(r => !r.isGroup && r.type === 'finance_book')
      .map(r => [r.ref, r.name + ' · ' + r.ref]);
    if (!center && row?.defaultRef && !options.some(([ref]) => ref === row.defaultRef)) options.push([row.defaultRef, row.defaultRef]);
    fields = [tf('name', tr('الاسم'), row?.name ?? title),
      sf('defaultRef', tr('القيمة الافتراضية'), options, row?.defaultRef, false,
        tr('تُطبّق على الحركات الجديدة بدءًا من تاريخ التعريف.')),
      flag('required', tr('إلزامي في قيود اليومية')), flag('disabled', tr('تعطيل قواعد البعد'))];
  } else return;
  dialog(title, state.name, formHTML(action, fields, '',
    `data-version="${row?.version ?? 0}" data-code="${E(value)}"`));
}

export function payload(form, raw) {
  const kind = form.id.slice('acc-pconfig-'.length);
  if (kind==='company') return companyPayload(form,raw);
  if (kind==='fiscal-year') return fiscalPayload(form,raw);
  if (kind==='account-category') return categoryPayload(form,raw);
  if (kind === 'custom-dimension') return ['accounting/professional', {
    kind, code:raw.code, version:Number(form.dataset.version), values:dimensionPayload(raw),
  }];
  const { code = form.dataset.code, ...values } = raw;
  for (const flag of ['disabled', 'required']) if (flag in values) values[flag] = values[flag] === 'yes';
  return ['accounting/professional', { kind, code, version: Number(form.dataset.version), values }];
}
