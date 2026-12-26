import { exchangeSettings } from '../banking/foreign-currency.js';
import { accountGroups } from './books.js';
import { splitEntry } from '../../../../public/center-allocation.js';
import { dimensionEntries } from '../../../../public/accounting-dimensions.js';
import { fiscalYearAt } from '../../../../public/fiscal-year.js';
import { baseCurrencies, baseCurrency, currencyPrecision } from '../../../../public/base-currency.js';
import { customDimensionPanel, dimensionPayload, openDimension } from './custom-dimensions.js';

const records = (state, kind) => (state.professional ?? []).filter(row => row.kind === kind);
const edit = (btn, tr, row) => btn(tr('تعديل'), 'acc-pconfig-' + row.kind, row.code, 'small', 'edit');
const status = (tr, row) => row.disabled ? tr('معطّل') : tr('نشط');

function companyFields(tr) {
  return [
    ['name', tr('الاسم القانوني'), 160], ['abbr', tr('اختصار الشركة'), 12],
    ['registration', tr('السجل التجاري'), 50], ['taxId', tr('الرقم الضريبي'), 32],
    ['phone', tr('الهاتف'), 30], ['email', tr('البريد الإلكتروني'), 254], ['address', tr('العنوان'), 300],
  ];
}

function currencyNames() {
  const names = new Intl.DisplayNames(globalThis.document?.documentElement.lang || 'ar', { type:'currency' });
  return code => code + ' · ' + names.of(code);
}

function company({ state, tenant, isOwner, tr, E, panel, list, btn, link }) {
  const profile = records(state, 'company')[0];
  const details = profile ? companyFields(tr).filter(([key]) => profile[key])
    .map(([key, label]) => [label, E(profile[key])]) : [];
  return panel(tr('بيانات المزرعة'), tr('تُحفظ بيانات الشركة مع الفواتير الجديدة وتظهر عند طباعة النسخة الإدارية.'), list([
    [tr('اسم المزرعة'), E(state.name)],
    [tr('رمز المزرعة'), E(tenant)],
    ...details,
    [tr('تاريخ بداية التسجيل'), E(state.start)],
    [tr('العملة الأساسية'), E(currencyNames()(baseCurrency(state)))],
    [tr('منازل العملة العشرية'), currencyPrecision(state)],
  ]), (isOwner ? btn(tr('تعديل'), 'acc-pconfig-company', 'company', 'primary', 'edit') +
    btn(tr('الإعدادات العامة'), 'nav', 'settings', 'small') : '') +
    link('settings', tr('إعدادات المحاسبة'), {}, 'btn small'));
}

function fiscalYear({ state, month, monthName, tr, E, M, panel, table, pill, link, btn }) {
  const years = records(state, 'fiscal-year').sort((a, b) => b.from.localeCompare(a.from));
  const year = fiscalYearAt(state, month);
  const start = year?.from ?? month.slice(0, 4) + '-01';
  const months = state.history.filter(row => start <= row.month && row.month <= month);
  const from = months[0]?.month ?? month;
  const heading = (year ? year.name + ' · ' : '') + monthName(from) + ' – ' + monthName(month);
  return panel(tr('السنة المالية'), tr('يبدأ التقرير من أول شهر في السنة المحددة. عند تعطيل السنة يتوقف تسجيل الحركات خلالها.'),
    table([tr('الرمز'), tr('الاسم'), tr('من شهر'), tr('إلى شهر'), tr('الحالة'), ''],
      years.map(row => [E(row.code), E(row.name), E(monthName(row.from)), E(monthName(row.to)),
        pill(status(tr, row), row.disabled ? 'closed' : 'open'), edit(btn, tr, row)]),
      { empty: tr('تُستخدم السنة الميلادية عند عدم تحديد سنة مالية.'), hint: '' }),
    btn(tr('إضافة سنة مالية'), 'acc-pconfig-fiscal-year', '', 'primary', 'plus')) +
    panel(heading, tr('ريال'),
    table([tr('الشهر'), tr('الحالة'), tr('الإيرادات'), tr('المصروفات'), tr('النتيجة')],
      months.map(row => [E(monthName(row.month)), state.closedThrough >= row.month + '-01'
        ? pill(tr('مقفل'), 'closed') : pill(tr('لم يتم الإقفال'), 'open'),
        M(row.income), M(row.expense), M(row.result)])),
    link('profit-and-loss', tr('الأرباح والخسائر'), { from }, 'btn small') +
      link('period-closing', tr('إقفال الشهر'), {}, 'btn small'));
}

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
    case 'company': return company(ctx);
    case 'fiscal-year': return fiscalYear(ctx);
    case 'accounting-dimension': return customDimensionPanel(ctx) + dimensions(ctx);
    case 'account-category': return categories(ctx);
    case 'currency-exchange-settings': return exchangeSettings(ctx);
    default: return null;
  }
}

function nextYear(state, month) {
  const last = records(state, 'fiscal-year').map(row => row.to).sort().at(-1);
  const offset = last ? Number(last.slice(5)) : 0;
  const y = Number((last || month).slice(0, 4));
  const date = n => new Date(Date.UTC(y, offset + n, 1)).toISOString().slice(0, 7);
  const from = date(0), to = date(11);
  return { from, to, code: 'FY-' + from, name: from.slice(0, 4) === to.slice(0, 4) ? from.slice(0, 4) : from + ' – ' + to };
}

export function open(ctx, action, value = '') {
  const { state, tr, E, month, dialog, formHTML, sf, tf } = ctx;
  const kind = action.slice('acc-pconfig-'.length);
  const row = records(state, kind).find(record => record.code === value);
  if (kind === 'custom-dimension') return openDimension(ctx, action, row);
  const code = (initial = '') => ({ ...tf('code', tr('الرمز'), row?.code ?? initial), maxLength: 50, readOnly: !!row });
  const flag = (key, label, help) => sf(key, label, [['no',tr('لا')],['yes',tr('نعم')]], row?.[key] ? 'yes' : 'no', true, help);
  let title, fields, extra = '', group = '';
  if (kind === 'company') {
    if (!ctx.isOwner) return;
    title = tr('الشركة');
    fields = companyFields(tr).map(([key, label, maxLength]) => ({
      ...tf(key, label, row?.[key] ?? (key === 'name' ? state.name : ''), ['name','abbr'].includes(key)),
      maxLength, type: key === 'address' ? 'textarea' : key === 'email' ? 'email' : 'text', full: key === 'address',
    }));
    const currency = baseCurrency(state);
    const label = currencyNames();
    const help = state.currencyLocked
      ? tr('العملة ثابتة لوجود حركات أو مبالغ مسجلة أو تقارير مؤرشفة.')
      : tr('اختر العملة قبل تسجيل المبالغ. يوضح المثال دقة كل عملة. تتطلب الفوترة الإلكترونية السعودية دفاتر بعملة SAR.');
    const choices = state.currencyLocked ? [currency] : baseCurrencies;
    const options = choices.map(code => [code, label(code) + ' · ' + (1).toFixed(currencyPrecision(code))]);
    fields.splice(2, 0, { ...sf('currency', tr('العملة الأساسية'), options, currency, true, help),
      full:true, disabled:!!state.currencyLocked });
  } else if (kind === 'fiscal-year') {
    title = tr('السنة المالية');
    const year = row ?? nextYear(state, month);
    const monthField = (key, label) => ({
      ...tf(key, label, year[key]), type: 'month', min: '2000-01', max: '2099-12',
    });
    fields = [code(year.code), tf('name', tr('الاسم'), year.name),
      monthField('from', tr('من شهر')), monthField('to', tr('إلى شهر')),
      flag('disabled', tr('تعطيل السنة المالية'), tr('يُمنع تسجيل حركات جديدة في السنة المعطّلة.'))];
  } else if (kind === 'dimension') {
    const center = value === 'center';
    title = center ? tr('مركز تكلفة') : tr('دفتر مالي');
    const options = state.setup.filter(r => !r.isGroup && r.type === (center ? 'cost_center' : 'finance_book'))
      .map(r => [r.ref, r.name + ' · ' + r.ref]);
    if (row?.defaultRef && !options.some(([ref]) => ref === row.defaultRef)) options.push([row.defaultRef, row.defaultRef]);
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
