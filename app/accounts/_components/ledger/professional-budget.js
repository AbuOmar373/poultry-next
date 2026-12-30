import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';
import { budgetMonths, budgetYear, monthAmounts } from '../../../../public/budget-period.js';

const records = (state, kind) => (state.professional ?? []).filter(r => r.kind === kind);
const action = kind => 'acc-pbudget-' + kind;
const percentage = bps => (bps / 100).toFixed(2);
const centers = state => state.setup.filter(r => r.type === 'cost_center' && !r.isGroup);
const templateList = state => records(state, 'distribution').filter(r => !r.disabled);
const sourceName = row => row.ref + ' · ' + row.name;

function openMonths(state, month) {
  const year = budgetYear(state, month);
  return year.disabled ? [] : budgetMonths(year.from, year.to).filter(m =>
    m >= state.start.slice(0, 7) && m > (state.closedThrough ?? '').slice(0, 7));
}

export function distributionPanel(ctx, monthly) {
  const { state, tr, E, panel, table, pill, btn, month, monthName, link } = ctx;
  const kind = monthly ? 'distribution' : 'allocation';
  const names = new Map(centers(state).map(r => [r.ref, sourceName(r)]));
  const heads = [tr('الرمز'), tr('الاسم'), ...(monthly ? [] : [tr('مركز التكلفة الرئيسي'), tr('يسري من')]),
    tr('نسب التوزيع'), tr('الحالة'), ''];
  const rows = records(state, kind).map(row => {
    const values = monthly ? row.percentages.map((n, i) =>
      monthName(month.slice(0, 5) + String(i + 1).padStart(2, '0')) + ' · ' + percentage(n) + '%')
      : row.targets.map(t => (names.get(t.center) ?? t.center) + ' · ' + percentage(t.bps) + '%');
    return [E(row.code), E(row.name), ...(monthly ? [] : [E(names.get(row.source) ?? row.source), E(row.from)]),
      `<details><summary>${E(tr('عرض التفاصيل'))}</summary>${values.map(E).join('<br>')}</details>`,
      row.disabled ? pill(tr('معطّل')) : pill(tr('نشط'), 'closed'),
      btn(tr('تعديل'), action(kind), row.code, 'small', 'edit')];
  });
  const add = monthly || names.size >= 2 ? btn(monthly ? tr('قالب توزيع جديد') : tr('توزيع جديد'),
    action(kind), '', 'primary', 'plus') : link('cost-centers', tr('مراكز التكلفة'), {}, 'btn small');
  return panel(monthly ? tr('قوالب التوزيع الشهري') : tr('قواعد توزيع مراكز التكلفة'),
    monthly ? tr('استخدم القالب عند إنشاء ميزانية سنوية. تعديل القالب لا يغيّر الأهداف المحفوظة.') :
      tr('يسري أحدث توزيع نشط على القيود الجديدة للمركز الرئيسي. تحتفظ القيود السابقة بنسبها الأصلية.'),
    table(heads, rows, { hint: monthly || names.size >= 2 ? '' : tr('أضف مركزين على الأقل لبدء التوزيع.') }), add);
}

export function annualPanel(ctx) {
  const { state, month, monthName, tr, E, panel, table, M, btn, link } = ctx;
  const year = budgetYear(state, month);
  const months = openMonths(state, month);
  const rows = records(state, 'annual-budget').filter(row => row.from <= year.to && row.to >= year.from);
  const head = [tr('الرمز'), tr('الحساب'), tr('الفترة'), tr('التوزيع الشهري'), tr('المستهدف'), tr('الأهداف الشهرية'), ''];
  const targets=ctx.view==='budgets';
  const period=monthName(year.from) + ' – ' + monthName(year.to);
  return panel(targets?tr('الأهداف الشهرية'):tr('الميزانية السنوية'),
    targets?period+' · '+tr('توزيع سنوي للمقارنة فقط، دون رقابة على الصرف.'):period,
    table(head, rows.map(row => {
      const applied = budgetMonths(row.from, row.to).reduce((total, m) => total +
        (state.budgets.find(p => p.code === m)?.lines.find(l => l.account === row.account)?.amount ?? 0), 0);
      return [E(row.code), E(row.account + ' · ' + state.accounts[row.account][0]),
        E(monthName(row.from) + ' – ' + monthName(row.to)), E(row.distribution || tr('بالتساوي')),
        M(row.amount), M(applied), months.includes(row.from)
          ? btn(tr('تعديل'), action('annual-budget'), row.code, 'small', 'edit') : E(tr('مقفل'))];
    })), (months.length ? btn(targets?tr('توزيع هدف سنوي'):tr('ميزانية سنوية جديدة'), action('annual-budget'), '', targets?'small':'primary', 'plus') : '') +
      link('budget', tr('التوزيع الشهري'), {section:'monthly-distribution'}, 'btn small'));
}

function annualForm(ctx, row, fields) {
  const { state, tr, E, M, sf, nf, month, table, monthName } = ctx;
  const months = row ? budgetMonths(row.from, row.to) : openMonths(state, month);
  const plans = months.map(m => state.budgets.find(p => p.code === m));
  const templates = templateList(state);
  const accounts = state.trial.filter(a => ['income','expense'].includes(a.group))
    .map(a => [a.account, a.account + ' · ' + a.name]);
  fields.push(
    { ...sf('account', tr('الحساب'), accounts, row?.account), disabled: !!row, full: true },
    nf('amount', tr('المبلغ')+' · '+baseCurrency(state), row ? (row.amount / moneyScale(state)).toFixed(currencyPrecision(state)) : ''),
    { ...sf('distribution', tr('التوزيع الشهري'), templates.map(t => [t.code, t.code + ' · ' + t.name]),
      row?.distribution, false), emptyLabel: tr('بالتساوي') });
  const extra = `<p class="callout">${E(tr('تُوزّع الميزانية على الأشهر المفتوحة أدناه فقط بحسب أوزانها في القالب.'))}</p>
    <div data-annual-preview></div><div hidden><label class="checkbox-row"><input type="checkbox" name="replace">
      ${E(tr('استبدال الأهداف الشهرية السابقة لهذا الحساب'))}</label></div>`;
  const attrs = `data-months="${E(JSON.stringify(months))}" data-versions="${E(JSON.stringify(plans.map(p => p?.version ?? 0)))}"
    data-templates="${E(JSON.stringify(templates.map(t => [t.code, t.version])))}"`;
  function update(form) {
    const { amount, account, distribution, replace } = form.elements;
    const template = templates.find(row => row.code === distribution.value);
    const value = Math.round(Number(amount.value) * moneyScale(state));
    const shares = amount.value && amount.validity.valid && Number.isSafeInteger(value) ?
      monthAmounts(months, value, template?.percentages) : null;
    const current = plans.map(p => p?.lines.find(l => l.account === account.value)?.amount);
    const conflict = current.some((n, i) => n !== row?.amounts[i]);
    replace.closest('div').hidden = !conflict;
    replace.disabled = !conflict;
    replace.required = conflict;
    form.querySelector('[data-annual-preview]').innerHTML = table(
      [tr('الشهر'), tr('المستهدف الحالي'), tr('المستهدف الجديد')],
      months.map((m, i) => [E(monthName(m)), M(current[i]), M(shares?.[i])]), { compact:true });
  }
  return { extra, attrs, update };
}

export function open(ctx, id, value) {
  const { state, tr, E, tf, nf, df, sf, newRef, defaultDate, formHTML, dialog, monthName, month } = ctx;
  const kind = id.slice('acc-pbudget-'.length);
  const row = records(state, kind).find(record => record.code === value);
  const fields = [{ ...tf('code', tr('الرمز'), row?.code ?? newRef(kind)), readOnly:!!row, maxLength:50 }];
  let title, extra = '', attrs = '', update;
  if (kind === 'annual-budget') {
    title = tr('الميزانية السنوية');
    ({ extra, attrs, update } = annualForm(ctx, row, fields));
  } else {
    fields.push(tf('name', tr('الاسم'), row?.name));
    if (row) fields.push(sf('disabled', tr('الحالة'), [['no',tr('نشط')],['yes',tr('معطّل')]], row.disabled ? 'yes' : 'no'));
    if (kind === 'distribution') {
      title = tr('التوزيع الشهري');
      for (let i = 0; i < 12; i++) {
        const label = monthName(month.slice(0,5) + String(i+1).padStart(2,'0'));
        fields.push({ ...nf('percent'+i, label+' (%)', percentage(row?.percentages[i] ?? (i < 4 ? 834 : 833)), '0.01'), max:100 });
      }
    } else if (kind === 'allocation') {
      title = tr('توزيع مركز التكلفة');
      const items = centers(state);
      const refs = items.map(c => c.ref);
      attrs = `data-centers="${E(JSON.stringify(refs))}"`;
      fields.push(sf('source', tr('مركز التكلفة الرئيسي'), items.map(c => [c.ref, sourceName(c)]), row?.source),
        df('from', tr('يسري من'), row?.from ?? defaultDate('allocation')));
      items.forEach((c, i) => {
        const weight = row?.targets.find(t => t.center === c.ref);
        fields.push({ ...nf('percent'+i, sourceName(c)+' (%)', weight ? percentage(weight.bps) : '', '0.01'),
          required:false, min:0.01, max:100 });
      });
    } else return;
    extra = `<div class="callout">${E(tr('مجموع النسب'))} <output></output> / 100%</div>`;
    update = form => {
      const refs = form.dataset.centers && JSON.parse(form.dataset.centers);
      const total = [...form.querySelectorAll('input[name^=percent]')].reduce((sum, el) => {
        if (refs) {
          el.disabled = refs[Number(el.name.slice(7))] === form.elements.source.value;
          if (el.disabled) return sum;
        }
        return sum + Math.round(Number(el.value) * 100);
      }, 0);
      form.querySelector('output').value = percentage(total) + '%';
    };
  }
  dialog(title, state.name, formHTML(id, fields, extra, `data-version="${row?.version ?? 0}" ${attrs}`));
  const form = document.getElementById(id);
  const refresh = event => {
    if (event?.target.name === 'account') form.elements.replace.checked = false;
    update(form);
  };
  form.addEventListener('input', refresh);
  form.addEventListener('change', refresh);
  form.addEventListener('draft-restored', refresh);
  refresh();
}

export function payload(form, raw) {
  const { code, name, disabled } = raw;
  const kind = form.id.slice('acc-pbudget-'.length);
  const values = { name, disabled: disabled === 'yes' };
  if (kind === 'distribution') values.percentages = Array.from({length:12}, (_, i) => raw['percent'+i]);
  if (kind === 'allocation') {
    values.source = raw.source;
    values.from = raw.from;
    values.targets = JSON.parse(form.dataset.centers).flatMap((center, i) =>
      raw['percent'+i] ? [{ center, percent: raw['percent'+i] }] : []);
  }
  if (kind === 'annual-budget') {
    const months = JSON.parse(form.dataset.months);
    const versions = JSON.parse(form.dataset.versions);
    const distributionVersion = new Map(JSON.parse(form.dataset.templates)).get(raw.distribution) ?? 0;
    return ['accounting/professional', { kind, code, version:Number(form.dataset.version), values: {
      account:form.elements.account.value, from:months[0], to:months.at(-1), amount:raw.amount, versions,
      distribution:raw.distribution, distributionVersion, replace:raw.replace === 'on',
    }}];
  }
  return ['accounting/professional', { kind, code, version:Number(form.dataset.version), values }];
}
