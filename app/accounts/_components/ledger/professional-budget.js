import { compatibleDistribution, templateWeights } from '../../../../public/monthly-distribution.js';
import { minorUnits } from '../../../../public/invoice-currency.js';
import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';
import { budgetMonths, budgetYear, monthAmounts } from '../../../../public/budget-period.js';
import { fiscalEnd, fiscalMonthEnd, fiscalStart } from '../../../../public/fiscal-year.js';

const records = (state, kind) => (state.professional ?? []).filter(r => r.kind === kind);
const action = kind => 'acc-pbudget-' + kind;
export function openMonths(state, month) {
  const year = budgetYear(state, month);
  if (year.disabled || fiscalEnd(year)!==fiscalMonthEnd(year.to)) return [];
  return budgetMonths(year.from, year.to).filter(m => m+'-01'>=fiscalStart(year) &&
    m >= state.start.slice(0, 7) && m > (state.closedThrough ?? '').slice(0, 7));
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
        E(monthName(row.from) + ' – ' + monthName(row.to)), row.distribution ?
          link('budget', row.distribution, {section:'monthly-distribution',mdCode:row.distribution}) : E(tr('بالتساوي')),
        M(row.amount), M(applied), months.includes(row.from)
          ? btn(tr('تعديل'), action('annual-budget'), row.code, 'small', 'edit') : E(tr('مقفل'))];
    })), (months.length ? btn(targets?tr('توزيع هدف سنوي'):tr('ميزانية سنوية جديدة'), action('annual-budget'), '', targets?'small':'primary', 'plus') : '') +
      link('budget', tr('التوزيع الشهري'), {section:'monthly-distribution'}, 'btn small'));
}

function annualForm(ctx, row, fields, preferred) {
  const { state, tr, E, M, sf, nf, month, table, monthName } = ctx;
  const months = row ? budgetMonths(row.from, row.to) : openMonths(state, month);
  const plans = months.map(m => state.budgets.find(p => p.code === m));
  const year = budgetYear(state,months[0]);
  const templates = records(state, 'distribution').filter(doc=>compatibleDistribution(doc,year));
  const snapshot=row?.distributionWeights && !templates.some(t=>t.code===row.distribution && t.version===row.distributionVersion);
  if (snapshot) templates.unshift({code:'#snapshot',name:tr('النسخة المحفوظة في الميزانية'),version:row.distributionVersion,
    source:row.distribution,weights:row.distributionWeights});
  const accounts = state.trial.filter(a => ['income','expense'].includes(a.group))
    .map(a => [a.account, a.account + ' · ' + a.name]);
  fields.push(
    { ...sf('account', tr('الحساب'), accounts, row?.account), disabled: !!row, full: true },
    nf('amount', tr('المبلغ')+' · '+baseCurrency(state), row ? (row.amount / moneyScale(state)).toFixed(currencyPrecision(state)) : ''),
    { ...sf('distribution', tr('التوزيع الشهري'), templates.map(t => [t.code, (t.source || t.code) + ' · ' + t.name]),
      snapshot?'#snapshot':row?.distribution || preferred, false), emptyLabel: tr('بالتساوي') });
  const extra = `<p class="callout">${E(tr('تُوزّع الميزانية على الأشهر المفتوحة أدناه فقط بحسب أوزانها في القالب.'))}</p>
    <div data-annual-preview></div><div hidden><label class="checkbox-row"><input type="checkbox" name="replace">
      ${E(tr('استبدال الأهداف الشهرية السابقة لهذا الحساب'))}</label></div>`;
  const attrs = `data-months="${E(JSON.stringify(months))}" data-versions="${E(JSON.stringify(plans.map(p => p?.version ?? 0)))}"
    data-templates="${E(JSON.stringify(templates.map(t => [t.code, [t.source || t.code,t.version]])))}"`;
  function update(form) {
    const { amount, account, distribution, replace } = form.elements;
    const template = templates.find(row => row.code === distribution.value);
    const value = minorUnits(amount.value || '0',currencyPrecision(state));
    const shares = amount.value && amount.validity.valid && Number.isSafeInteger(value) ?
      monthAmounts(months, value, template && templateWeights(template)) : null;
    distribution.setCustomValidity(template && value && !shares ? tr('لا توجد نسب توزيع في أشهر الميزانية المحددة.') : '');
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

export function open(ctx, id, value, preferred) {
  const {state,tr,E,tf,newRef,formHTML,dialog}=ctx;
  const kind='annual-budget';
  const row = records(state,kind).find(record=>record.code===value);
  if (!row && !openMonths(state,ctx.month).length) return;
  const fields=[{...tf('code',tr('الرمز'),row?.code ?? newRef(kind)),readOnly:!!row,maxLength:50}];
  const {extra,attrs,update}=annualForm(ctx,row,fields,preferred);
  const title=tr('الميزانية السنوية');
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
  const kind='annual-budget',code=raw.code;
  const months = JSON.parse(form.dataset.months);
  const versions = JSON.parse(form.dataset.versions);
  const [distribution,distributionVersion]=new Map(JSON.parse(form.dataset.templates)).get(raw.distribution) ?? ['',0];
  return ['accounting/professional', { kind, code, version:Number(form.dataset.version), values: {
    account:form.elements.account.value, from:months[0], to:months.at(-1), amount:raw.amount, versions,
    distribution, distributionVersion, replace:raw.replace === 'on',
  }}];
}
