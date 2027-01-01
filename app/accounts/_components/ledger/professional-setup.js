import { postingCenterOptions } from '../../../../public/center-options.js';
import { exchangeSettings } from '../banking/foreign-currency.js';
import { accountGroups } from './books.js';
import { splitEntry } from '../../../../public/center-allocation.js';
import { dimensionEntries } from '../../../../public/accounting-dimensions.js';
import { fiscalYear, open as openFiscal, payload as fiscalPayload } from './fiscal-years.js';
import { companyPage, open as openCompany, payload as companyPayload } from './company.js';
import { customDimensionPanel, dimensionPayload, openDimension } from './custom-dimensions.js';

const records = (state, kind) => (state.professional ?? []).filter(row => row.kind === kind);
const edit = (btn, tr, row) => btn(tr('تعديل'), 'acc-pconfig-' + row.kind, row.code, 'small', 'edit');
const status = (tr, row) => row.disabled ? tr('معطّل') : tr('نشط');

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
    const rows = state.setup.filter(row => row.type === type && !row.isGroup);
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

function categories({ state, tr, E, M, panel, table, link, btn }) {
  const groups = accountGroups(tr);
  const rows = Object.entries(groups).map(([group, label]) => {
    const accounts = state.chartOfAccounts.filter(row => row.group === group);
    const parents = accounts.filter(row => row.isGroup).length;
    return [E(label), parents, accounts.length - parents,
      btn(tr('إضافة تصنيف'), 'acc-pconfig-account-category', 'group:' + group, 'small', 'plus'),
      btn(tr('إضافة حساب'), 'acc-account', group, 'small', 'plus')];
  });
  const accounts = new Map(state.trial.map(row => [row.account, row]));
  const classifications = records(state, 'account-category').map(row => {
    const assigned = row.accounts.map(code => accounts.get(code)).filter(Boolean);
    const balance = assigned.reduce((sum, a) => sum + a.debit - a.credit, 0);
    const scope = row.disabled ? {} : { category: row.code };
    const names = assigned.map(a => link('general-ledger', a.account + ' · ' + a.name, {account: a.account, ...scope}));
    const label = assigned.length && !row.disabled ? link('general-ledger', row.name, scope) : E(row.name);
    return [E(row.code), label + (row.description ? '<br><small>' + E(row.description) + '</small>' : ''),
      E(groups[row.group]), names.join('<br>') || '—', row.disabled ? '—' : M(balance),
      E(status(tr, row)), edit(btn, tr, row)];
  });
  return panel(tr('دليل الحسابات'), '',
    table([tr('التصنيف'), tr('المجموعات'), tr('الحسابات'), '', ''], rows),
    link('chart-of-accounts', tr('دليل الحسابات'), {}, 'btn small')) +
    panel(tr('تصنيف الحساب'), tr('صافي رصيد الحسابات المرتبطة يساوي المدين ناقص الدائن.'),
      table([tr('الرمز'), tr('الاسم'), tr('النوع'), tr('الحسابات'), tr('الرصيد'), tr('الحالة'), ''], classifications,
        { empty: tr('أضف تصنيفًا من نوع الحساب المطلوب.'), hint: '' }));
}

export function professionalSetup(ctx) {
  switch (ctx.params.get('section')) {
    case 'company': return companyPage(ctx);
    case 'fiscal-year': return fiscalYear(ctx);
    case 'accounting-dimension': return customDimensionPanel(ctx) + dimensions(ctx);
    case 'account-category': return categories(ctx);
    case 'currency-exchange-settings': return exchangeSettings(ctx);
    default: return null;
  }
}

export function open(ctx, action, value = '') {
  const { state, tr, E, dialog, formHTML, sf, tf } = ctx;
  const kind = action.slice('acc-pconfig-'.length);
  const row = records(state, kind).find(record => record.code === value);
  if (kind === 'custom-dimension') return openDimension(ctx, action, row);
  const code = (initial = '') => ({ ...tf('code', tr('الرمز'), row?.code ?? initial), maxLength: 50, readOnly: !!row });
  const flag = (key, label, help) => sf(key, label, [['no',tr('لا')],['yes',tr('نعم')]], row?.[key] ? 'yes' : 'no', true, help);
  let title, fields, extra = '', group = '';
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
  } else if (kind === 'account-category') {
    group = row?.group ?? value.slice('group:'.length);
    title = tr('تصنيف الحساب') + ' · ' + accountGroups(tr)[group];
    fields = [code(), tf('name', tr('الاسم'), row?.name),
      { ...tf('description', tr('الوصف'), row?.description, false), type: 'textarea', maxLength: 300 },
      flag('disabled', tr('تعطيل التصنيف'))];
    const assigned = new Set(records(state, kind).filter(r => r.code !== value && !r.disabled).flatMap(r => r.accounts));
    const accounts = state.chartOfAccounts.filter(a => !a.isGroup && a.group === group && (!assigned.has(a.code) || row?.accounts.includes(a.code)));
    extra = `<fieldset class="acc-choices"><legend>${E(tr('الحسابات'))}</legend>` +
      accounts.map(a => `<label class="checkbox-row"><input type="checkbox" name="accounts" value="${E(a.code)}"
        ${row?.accounts.includes(a.code) ? 'checked' : ''}>${E(a.code + ' · ' + a.name)}</label>`).join('') + '</fieldset>';
  } else return;
  dialog(title, state.name, formHTML(action, fields, extra,
    `data-version="${row?.version ?? 0}" data-code="${E(value)}" data-group="${E(group)}"`));
}

export function payload(form, raw) {
  const kind = form.id.slice('acc-pconfig-'.length);
  if (kind==='company') return companyPayload(form,raw);
  if (kind==='fiscal-year') return fiscalPayload(form,raw);
  if (kind === 'custom-dimension') return ['accounting/professional', {
    kind, code:raw.code, version:Number(form.dataset.version), values:dimensionPayload(raw),
  }];
  const { code = form.dataset.code, ...values } = raw;
  for (const flag of ['disabled', 'required']) if (flag in values) values[flag] = values[flag] === 'yes';
  if (kind === 'account-category') {
    values.group = form.dataset.group;
    values.accounts = [...form.querySelectorAll('[name="accounts"]:checked')].map(el => el.value);
  }
  return ['accounting/professional', { kind, code, version: Number(form.dataset.version), values }];
}
