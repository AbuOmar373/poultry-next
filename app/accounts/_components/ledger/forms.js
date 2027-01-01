import { mountTracking } from '../../../stock/_components/tracking.js';
import { paymentDueDate } from '../../../../public/stock-payment-terms.js';
import { postingCenter } from '../../../../public/center-options.js';
import { varianceInput } from '../reports/variance-controls.js';
import { adjustAccount, openChartForm } from './chart-dialog.js';
import { defaultAges } from '../../../../public/receivable-filters.js';
import { baseCurrency, currencyPrecision, currencyStep, moneyScale } from '../../../../public/base-currency.js';
import { accountLabel } from './account-scope.js';
import { restrictedAccounts } from '../../../../public/account-types.js';
import { bankMovements, budgetRows, settingsLabels } from './books.js';
import { allocationField } from '../banking/allocations.js';
import { chequeDates } from '../../../../public/cheque-dates.js';
import { journalIndices as indices } from '../../_api/ledger.js';
import { setupFields } from './templates.js';
import { applyPaymentCategory, paymentCategory, paymentCategoryFields } from '../payments/withholding.js';
import { quickInstallment } from '../payments/installments.js';
import { dimensionHeaders, rowDimensionFields, scopeLabel, updateRowDimensions } from './custom-dimensions.js';
import { dimensionKey, rowPrefix } from '../../../../public/accounting-dimensions.js';
import { cashSettlementAmounts, minorUnits, paymentAmounts, walletTransfer } from '../../../../public/invoice-currency.js';

const foreignOptions = (type, state) => (state.fx?.rates ?? [])
  .filter(r => r.purpose === 'market' || r.purpose === (['sale','receive'].includes(type) ? 'sell' : 'buy'))
  .map(r => [r.ref, [r.currency,r.fxRate,r.date,r.ref].join(' · ')]).reverse();

export function invoiceAmount(invoice, state) {
  const f = invoice.foreign;
  return f ? (f.balance / 10 ** f.precision).toFixed(f.precision) : (invoice.balance / moneyScale(state)).toFixed(currencyPrecision(state));
}

const walletHint = tr => tr('اختر حساب العملة للتسوية من رصيده أو إليه.');
const helpFor = field => field.closest('.field').querySelector('small');

export function baseOption(tr, base, settlement = false) {
  const label = settlement ? tr('تسوية بالريال') : tr('ريال');
  return label.includes(base) ? label : label + ' · ' + base;
}

function toggleField(field, visible) {
  if (!field) return;
  field.closest('.field').hidden = field.disabled = !visible;
  if (!visible) field.setCustomValidity('');
}

export function selectQuote(field, rates, currency, initial, tr, base = baseCurrency()) {
  if (!field) return;
  toggleField(field, !!currency);
  field.required = !!currency;
  if (!currency) { field.value = ''; return; }
  const available = rate => rate && rate.currency === currency;
  let latest;
  for (const option of field.options) {
    const quote = rates.get(option.value);
    const valid = available(quote);
    option.hidden = option.disabled = !!option.value && !valid;
    if (valid && (!latest || quote.date > latest.date)) latest = quote;
  }
  if (initial !== undefined) field.value = initial || latest?.ref || '';
  const rate = rates.get(field.value);
  if (!available(rate)) {
    // If the date changed, require a fresh selection. Never silently use a
    // different rate for a quote the operator already selected.
    field.value = '';
    const message = tr('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.');
    field.setCustomValidity(message);
    helpFor(field).textContent = message;
    return;
  }
  field.setCustomValidity('');
  helpFor(field).textContent = '1 ' + currency + ' = ' + rate.fxRate + ' ' + base;
  return minorUnits(rate.fxRate,6);
}

// Recompute on every invoice, date, wallet, rate or withholding change. Domestic
// invoices only need a wallet quote, matching currencies share one quote.
export function settlementInput(form, {state, tr, F, month, monthName}, changed) {
  const source = form?.elements.cashAccount;
  if (source && ['pay', 'receive'].includes(form.dataset?.type)) {
    const policy = state.professional?.find(r => r.kind === 'policy' && !r.disabled);
    const value = policy?.showBalances === false ? null : state.balances?.[source.value];
    const balance = value == null ? '' : [tr('الرصيد الدفتري'), month && monthName?.(month),
      F(value / moneyScale(state), currencyPrecision(state)) + ' ' + baseCurrency(state)].filter(Boolean).join(' · ');
    const hint = source.options.length <= 2 ? tr('يمكنك إضافة حساب بنك أو صندوق من القائمة.') : '';
    helpFor(source).textContent = [balance, hint].filter(Boolean).join(' · ');
  }
  const field = form?.elements.settlementRateRef;
  const quickPay = form?.dataset?.type==='pay';
  if (!field && !quickPay && !form?.elements.installmentNo) return;
  const { invoice, date, amount, fxAccount, cashAccount, paymentRateRef, withholdingRate } = form.elements;
  const bill = state.invoices.find(row => row.ref === invoice.value);
  const f = bill?.foreign;
  const options = form.querySelector?.('details.acc-options');
  if (options && f && (!changed || changed==='invoice')) options.open = true;
  const basePrecision = currencyPrecision(state);
  const precision = f?.precision ?? basePrecision;
  const base = baseCurrency(state);
  const currency = f?.currency ?? base;
  const installment=quickInstallment(form,{state,tr,F},bill,changed);
  let category;
  if (quickPay) {
    const inputs = form.elements;
    // Invoice-level withholding (including a zero tax below threshold)
    // already consumed the basis. Do not withhold on the same bill twice.
    if (bill?.withholding) {
      for (const input of [inputs.withholdingCategory,inputs.withholdingGroup,withholdingRate,inputs.taxTemplate]) {
        if (input) input.value='';
        toggleField(input,false);
      }
    } else {
      if (!inputs.withholdingCategory && withholdingRate?.disabled) {
        toggleField(withholdingRate,true);
        toggleField(inputs.taxTemplate,true);
      }
      category = paymentCategory(form,state,tr,bill?.party,changed,bill?.account==='211');
    }
    if (bill && !f && !fxAccount?.value && category && !category.error && amount.value) {
      const value = installment?.net ?? minorUnits(amount.value,basePrecision);
      const result = value && applyPaymentCategory(category,bill,{paymentAmount:value});
      const message = result ? '' : tr('راجع المبلغ ودقة العملة ونسبة الاستقطاع.');
      inputs.withholdingCategory.setCustomValidity(message);
      const format = n => F(n / moneyScale(state),basePrecision)+' '+base;
      category.help.textContent += ' · '+(message || tr('الاستقطاع')+' '+format(result.tax)+
        ' · '+tr('صافي السداد')+' '+format(result.paymentNet));
    }
  }
  if (!field) return;
  amount.step = String(10 ** -precision);
  amount.closest('.field').querySelector('label').textContent =
    (f ? tr('المبلغ') + ' · ' + currency : tr('المبلغ (ريال)')) + ' *';

  const purpose = bill?.side === 'ar' ? 'sell' : 'buy';
  const eligible = state.fx.rates.filter(q => q.date <= date.value && (q.purpose === 'market' || q.purpose === purpose));
  const rates = new Map(eligible.map(q => [q.ref,q]));
  const currencies = new Set(eligible.map(q => q.currency));
  const invoiceRate = selectQuote(field,rates,f?.currency,
    f && (changed === 'invoice' || (!changed && !field.value)) ? f.rateRef : undefined,tr,base);
  if (!bill || changed === 'invoice') fxAccount.value = '';
  toggleField(fxAccount,!!bill);
  fxAccount.setCustomValidity('');
  const accounts = new Map(state.fx.accounts.map(a => [a.ref,a]));
  const available = a => a && a.date <= date.value && currencies.has(a.currency);
  for (const option of fxAccount.options) {
    if (!option.value) continue;
    // A backdated voucher must never fall back to a domestic payment silently.
    option.hidden = option.disabled = !available(accounts.get(option.value)) && !option.selected;
  }
  const account = accounts.get(fxAccount.value);
  toggleField(cashAccount,!fxAccount.value);
  const output = helpFor(fxAccount);
  output.textContent = walletHint(tr);
  const cross = account && account.currency !== currency;
  const walletRate = selectQuote(paymentRateRef,rates,cross && account.currency,
    changed === 'fxAccount' || (!changed && !paymentRateRef?.value) ? '' : undefined,tr,base);
  if (!bill) return;
  if (fxAccount.value && !available(account)) {
    output.textContent = tr('اختر حسابًا له سعر صرف صالح في تاريخ السند.');
    fxAccount.setCustomValidity(output.textContent);
    return;
  }
  if ((!f && !account) || (f && !invoiceRate) || (cross && !walletRate)) return;
  const minor = installment?.net ?? minorUnits(amount.value,precision);
  const adjusted = installment?.bill ?? bill;
  const withholding = minorUnits(withholdingRate?.value || '0',2);
  const gross = minor && withholding != null && withholding < 10000 && (account
    ? paymentAmounts(adjusted, minor, invoiceRate ?? 1_000_000, account.precision,
      walletRate ?? invoiceRate, withholding, !cross, basePrecision)
    : cashSettlementAmounts(adjusted, minor, invoiceRate, withholding, basePrecision));
  if (category?.error) return;
  const amounts = applyPaymentCategory(category,bill,gross);
  if (!amounts) {
    if (amount.value) {
      output.textContent = tr('راجع المبلغ ودقة العملة ونسبة الاستقطاع.');
      fxAccount.setCustomValidity(output.textContent);
    }
    return;
  }
  const book = n => F(n / moneyScale(state),basePrecision) + ' ' + base;
  const paymentPrecision = account?.precision ?? basePrecision;
  const format = n => F(n / 10 ** paymentPrecision,paymentPrecision) + ' ' + (account?.currency ?? base);
  const parts = [tr('إجمالي السداد') + ' ' + format(amounts.paymentAmount)];
  if (bill.side === 'ap') parts.push(tr('الاستقطاع') + ' ' + format(amounts.paymentTax));
  parts.push(tr('صافي السداد') + ' ' + format(amounts.paymentNet));
  if (account) {
    parts.push(tr('المقابل بالريال') + ' ' + book(amounts.value - amounts.tax));
    if (amounts.tax) parts.push(tr('الاستقطاع') + ' ' + book(amounts.tax));
  }
  parts.push(tr('فرق صرف الفاتورة') + ' ' + book(amounts.realized));
  if (account) {
    const last = state.fx.movements.findLast(m => m.fxAccount === account.ref && m.date <= date.value);
    const before = { units:last?.balance ?? 0, book:last?.book ?? 0, cost:last?.cost ?? 0 };
    const units = amounts.paymentNet * 10 ** (3 - account.precision) * (bill.side === 'ar' ? 1 : -1);
    const after = walletTransfer(before, units, amounts.value - amounts.tax);
    const walletBalance = n => F(n / 1000,account.precision) + ' ' + account.currency;
    parts.push(tr('رصيد العملة') + ' ' + walletBalance(before.units));
    if (after) {
      parts.push(tr('الرصيد بعد السند') + ' ' + walletBalance(after.units));
      parts.push(tr('فرق صرف الحساب') + ' ' + book(after.realized));
      if (after.revaluation) parts.push(tr('تغير الفرق غير المحقق') + ' ' + book(after.revaluation));
    } else {
      const message = tr('راجع المبلغ ورصيد حساب العملة.');
      fxAccount.setCustomValidity(message);
      parts.push(message);
    }
  }
  output.textContent = parts.join(' · ');
}

export function suggestDueDate(form, settings, setup = []) {
  const term = form.elements.termRef?.value;
  const template = term ? setup.find(row => row.ref === term) : {days:settings?.[form.dataset.type + 'Days']};
  const { date, dueDate, billDate } = form.elements;
  const origin = billDate?.value || date?.value;
  if ((!template?.days && !(term && template?.days === 0)) || !origin || !dueDate || dueDate.dataset.edited) return;
  dueDate.value = paymentDueDate(template,origin);
}

export function extraAccountingFields(type, { state, tr, df, nf, sf }) {
  const fields = [];
  const settings = state.accountingSettings;
  if (['sale','purchase','pay','receive'].includes(type)) {
    const rates = foreignOptions(type,state);
    const base = baseCurrency(state);
    if (rates.length && ['sale','purchase'].includes(type)) {
      fields.push({ ...sf('invoiceRateRef', tr('عملة الفاتورة وسعر الصرف'), rates, '', false,
        tr('أدخل سعر الوحدة والنقل بعملة الفاتورة. تُرحّل القيود بالريال.')),
        emptyLabel:baseOption(tr,base) });
    } else if (rates.length && state.invoices.some(i => i.balance)) {
      fields.push(sf('settlementRateRef',tr('سعر صرف السداد'),rates,'',false,tr('أدخل مبلغًا بعملة الفاتورة.')));
      const accounts = state.fx.accounts.map(a => [a.ref,[a.currency,a.fxName,a.ref].join(' · ')]);
      fields.push({ ...sf('fxAccount',tr('حساب العملة'),accounts,'',false,walletHint(tr)),
        emptyLabel:baseOption(tr,base,true) });
      fields.push(sf('paymentRateRef',tr('سعر صرف حساب السداد'),rates,'',false,tr('ريال لكل وحدة')));
    }
  }
  if (['sale','purchase','asset','asset_add','flock','expense','dispose','open_due'].includes(type))
    fields.push({ ...df('dueDate', tr('تاريخ الاستحقاق'), '', false),
      help: tr('إذا تُرك فارغًا يُستخدم تاريخ المستند.') });
  if (['sale', 'purchase'].includes(type))
    fields.push({ ...nf('taxRate', tr('ضريبة القيمة المضافة (%)'), settings?.[type + 'Tax'] ?? '', '0.01'), max: 100, required: false,
      help: tr('تضاف إلى المبلغ قبل الضريبة، شاملًا نقل المشتريات.') });
  const setup = setupFields(type,{state,tr,sf});
  const mode = setup.find(field => field.name === 'paymentMode')?.value;
  const selected = mode && state.setup.find(row => row.ref === mode)?.defaultAccount;
  const preferred = type === 'receive' ? '111' : selected || settings?.cashAccount || '111';
  if (type === 'pay') {
    fields.push(...paymentCategoryFields({state,tr,sf}));
    fields.push({ ...nf('withholdingRate', tr('نسبة الاستقطاع'), '', '0.01'), max:99.99, required:false,
      help: tr('للموردين فقط. أدخل مبلغ السداد قبل الاستقطاع. يُدفع الصافي ويُثبت الفرق كمستحق.') });
  }
  if (type === 'pay' || type === 'receive') {
    const label = type === 'receive' ? tr('حساب التحصيل') : tr('حساب الدفع');
    const blocked = restrictedAccounts(state.chartOfAccounts);
    const cash = state.chartOfAccounts.filter(a => a.cash && !a.isGroup && !blocked.has(a.code))
      .map(a => [a.code, accountLabel(a)]);
    // A blocked default requires a new choice, never a silent switch to another ledger.
    fields.unshift({ ...sf('cashAccount', label, cash,
      cash.some(([code]) => code === preferred) ? preferred : '', true, tr('الرصيد الدفتري')), full: true });
  } else if (['capital','draw','open_cash'].includes(type)) {
    const cash = state.chartOfAccounts.filter(a => a.cash).map(a => [a.code, accountLabel(a)]);
    if (cash.length > 1) fields.push(sf('cashAccount', tr('حساب نقدي'), cash, preferred));
  }
  return fields.concat(setup);
}

function journalRow({ field, sf, nf, btn, tr, state }, index) {
  const choices = state.chartOfAccounts.filter(a => a.manual).map(a => [a.code, accountLabel(a)]);
  const amount = (name, label) => field({ ...nf(name + index, label), required: false, max: '10000000000' });
  return `<div class="acc-line" data-line="${index}">
    ${field(sf('account' + index, tr('الحساب'), choices))}
    ${amount('debit', tr('مدين'))}${amount('credit', tr('دائن'))}
    ${btn(tr('حذف'), 'acc-remove', '', 'small ghost danger')}
    ${rowDimensionFields({ state, field, sf, tr },index)}</div>`;
}

function updateLines(form, { M, tr, E, state }) {
  updateRowDimensions(form, { state, tr });
  let debit = 0, credit = 0;
  const lines = indices(form);
  for (const index of lines) {
    debit += Math.round(Number(form.elements['debit' + index].value) * moneyScale(state));
    credit += Math.round(Number(form.elements['credit' + index].value) * moneyScale(state));
  }
  for (const button of form.querySelectorAll('[data-action="acc-remove"]')) button.disabled = lines.length <= 2;
  form.querySelector('[data-action="acc-add"]').disabled = lines.length >= 100;
  form.querySelector('.acc-line-totals').innerHTML = `<span>${E(tr('مدين'))} ${M(debit)}</span>
    <span>${E(tr('دائن'))} ${M(credit)}</span>
    <strong class="${debit !== credit ? 'bad' : 'good'}">${E(tr('الفرق'))} ${M(debit-credit)}</strong>`;
}

export function accountingInput(el, ctx) {
  if (el.form?.id==='acc-bv-filters') return varianceInput(el,ctx);
  if (el.id === 'f-statement') {
    const output = el.closest('.acc-check').querySelector('[data-acc-difference]');
    const digits=Number(output.dataset.precision);
    const scale=Number.isInteger(digits)?10**digits:moneyScale(ctx.state);
    const diff = Math.round(Number(el.value) * scale) - Number(output.dataset.accDifference);
    if (Number.isInteger(digits)) output.textContent=el.value && el.validity.valid && Number.isSafeInteger(diff)?
      ctx.F(diff/scale,digits):'—';
    else output.innerHTML = el.value && el.validity.valid ? ctx.M(diff) : '—';
    output.className = diff && el.value ? 'bad' : 'good';
  }
  if (el.form?.id === 'acc-account') adjustAccount(el.form, ctx, el.name);
  if (el.form?.id === 'acc-journal' && !el.form.journalEditor) updateLines(el.form, ctx);
  if (el.form?.id === 'acc-transfer') {
    const { source, destination } = el.form.elements;
    if (source.value === destination.value) destination.value = '';
    for (const option of destination.options)
      option.disabled = Boolean(source.value) && option.value === source.value;
  }
}

export function accountingDialog(context, action, value, previous) {
  const ctx = context();
  const { state, tr, E, M, btn, dialog, formHTML, nf, tf, sf, df, defaultDate, newRef, month, monthName } = ctx;
  if (action === 'acc-add' || action === 'acc-remove') {
    const form = document.getElementById('acc-journal');
    if (form.journalEditor) return form.journalEditor.changeRows(action,value);
    const lines = indices(form);
    if (action === 'acc-add' && lines.length < 100) {
      const index = Math.max(...lines) + 1;
      form.querySelector('.acc-lines').insertAdjacentHTML('beforeend', journalRow(ctx, index));
      form.elements['account' + index].focus();
    } else if (action === 'acc-remove' && lines.length > 2) value.closest('[data-line]').remove();
    updateLines(form, ctx);
    return;
  }
  const d = document.getElementById('dialog');
  let fields = [], extra = '', attrs = '', title, subtitle = state.name + ' · ' + monthName(month);
  if (action === 'acc-settings') {
    title = tr('إعدادات المحاسبة');
    const values = state.accountingSettings;
    const cash = state.chartOfAccounts.filter(a => a.cash).map(a => [a.code, accountLabel(a)]);
    const labels = settingsLabels(tr);
    fields = [
      { ...sf('cashAccount', labels.cashAccount, cash, values.cashAccount), full: true },
      ...['saleDays','purchaseDays'].map(name => ({ ...nf(name, labels[name], values[name], '1'), max: 3650 })),
      ...['saleTax','purchaseTax'].map(name => ({ ...nf(name, labels[name], values[name], '0.01'), max: 100, required: false })),
      { ...tf('ageingRange',tr('حدود أعمار الذمم الافتراضية بالأيام'),values.ageingRange || defaultAges.join(', '),false,
        tr('أدخل حدودًا متزايدة للأعمار وافصل بينها بفواصل.')),maxLength:96,full:true },
      ...(ctx.isOwner ? [{...df('periodicFrom',tr('بداية الجرد الدوري للمواد'),values.periodicFrom,false),full:true,
        help:tr('اتركه فارغًا للجرد المستمر. من هذا التاريخ تُسجّل حركات المواد في المصروفات ويجب تسوية المخزون قبل الإقفال. لا يمكن تغيير الطريقة بعد استخدامها.')}] : []),
    ];
  } else if (action === 'acc-account') {
    return openChartForm(ctx,action,value);
  } else if (action === 'acc-budget') {
    title = tr('تعديل الموازنة');
    fields = budgetRows(state).map(row => ({
      ...nf('target-' + row.account, row.account + ' · ' + row.name,
        row.target == null ? '' : (row.target / moneyScale(state)).toFixed(currencyPrecision(state))), required: false,
    }));
    extra = `<p class="callout">${tr('اترك الحساب بلا قيمة لاستبعاده من الموازنة. الصفر هدف صريح.')}</p>`;
  } else {
    const type = { 'acc-journal': 'journal', 'acc-reverse': 'reverse_journal', 'acc-clear': 'clearance',
      'acc-transfer': 'journal', 'acc-return': 'return_item' }[action];
    if (!type) return;
    const [account, ref, lineNo] = action === 'acc-clear' ? JSON.parse(value) : ['', value];
    const source = state.events.find(e => e.ref === ref);
    title = ctx.TYPE[type];
    const date = defaultDate(type);
    fields = [
      { ...df('date', action === 'acc-clear' ? tr('تاريخ المطابقة') : tr('تاريخ الحركة'),
        source && date < source.date ? source.date : date), min: source?.date ?? state.start },
      { ...tf('ref', tr('رقم المستند'), newRef(type)), maxLength: 80 },
    ];
    if (action === 'acc-journal') {
      const template = value.startsWith('use:') && state.setup.find(r => r.type === 'journal_template' && r.ref === value.slice(4));
      if (value === 'template') {
        title = ctx.TYPE.journal_template;
        fields.push(tf('name',tr('الاسم')));
      } else fields.push(...dimensionHeaders(setupFields(type,ctx),tr));
      if (template) subtitle += ' · ' + template.name;
      const lines = previous ? indices(previous) : template ? template.lines.map((_,i) => i) : [0,1];
      const tagged = state.setup?.some(row => row.type === 'finance_book' || postingCenter(row)) ||
        state.professional?.some(row => row.kind === 'custom-dimension' && !row.disabled);
      extra = `<div class="acc-lines">${lines.map(i => journalRow(ctx, i)).join('')}</div>
        ${btn(tr('إضافة سطر'), 'acc-add', '', 'small', 'plus')}
        <div class="acc-line-totals" aria-live="polite"></div>
        <p class="caption">${tr('يمكن تكرار الحساب النقدي ومطابقة كل بند على حدة. يجب أن يتساوى مجموع المدين والدائن.')}
          ${tagged ? tr('لتكرار حساب غير نقدي، اختر دفترًا ماليًا أو أبعادًا مختلفة لكل بند.') : ''}</p>`;
    } else if (action === 'acc-transfer') {
      title = tr('تحويل داخلي');
      fields.push(...setupFields(type, ctx));
      const cash = state.chartOfAccounts.filter(a => a.cash).map(a => [a.code, accountLabel(a)]);
      fields.push(sf('source', tr('من حساب'), cash), sf('destination', tr('إلى حساب'), cash),
        nf('amount', tr('المبلغ (ريال)'), '', currencyStep(state), 1 / moneyScale(state)));
    } else if (action === 'acc-return') {
      const invoice = state.invoices.find(i => i.ref === ref);
      if (!source || !invoice || invoice.lines?.length) return;
      subtitle += ' · ' + ref + ' · ' + source.item;
      fields.push({ ...nf('qty', tr('الكمية') + ' · ' + (source.uom || ctx.stockUnits.stockLabel(source.item)), '', '0.001', 0.001),
        max: (Math.round(Number(source.qty) * 1000) - Math.round(Number(invoice.returnedQty || 0) * 1000)) / 1000,
        help: tr('يُخصم المرتجع من الرصيد غير المسدد للفاتورة.') });
      if (invoice.paid) {
        const f = invoice.foreign;
        const scale = 10 ** (f?.precision ?? currencyPrecision(state));
        fields.push({ ...nf('refundAmount', tr('المبلغ المسترد') + (f ? ' · ' + f.currency : '')),
          required:false, step:1/scale, min:1/scale, max:((f ?? invoice).paid-((f ?? invoice).discounted ?? 0)) / scale,
          help: f ? tr('يُرد المبلغ بالريال على أساس سعر الفاتورة الأصلي.') :
            tr('أدخل الجزء المردود نقدًا فقط. سينخفض صافي المسدد بهذا المبلغ.') },
          sf('cashAccount', tr('حساب نقدي'), state.chartOfAccounts.filter(a => a.cash)
            .map(a => [a.code, accountLabel(a)]), state.accountingSettings.cashAccount));
      }
      const remaining = invoice.foreign
        ? E(invoiceAmount(invoice, state) + ' ' + invoice.foreign.currency) + ' · ' + M(invoice.balance) + ' ' + tr('ر.س')
        : M(invoice.balance);
      extra = `<div class="callout">${tr('المتبقي')} ${remaining}</div>`;
    } else {
      if (!source) return;
      subtitle += ' · ' + ref;
      const rows = state.journal.filter(j => j.ref === ref && j.date === source.date).flatMap(j =>
        j.lines.filter(l => !account || (l.account === account && l.lineNo === lineNo)).map(l => [
          E([l.lineNo && tr('رقم البند') + ' ' + l.lineNo, state.accounts[l.account][0],
            scopeLabel(state,j,l)].filter(Boolean).join(' · ')), M(l.debit), M(l.credit),
        ]));
      if (account && rows.length !== 1) return;
      extra = ctx.table([tr('الحساب'), tr('مدين'), tr('دائن')], rows, { compact: true });
      if (!account) extra += `<div class="callout">${tr('سيُرحّل قيد معاكس بهذه المبالغ مع الاحتفاظ بالقيد الأصلي.')}</div>`;
      else {
        const movement = bankMovements(state).find(row =>
          row.account === account && row.ref === ref && row.lineNo === lineNo);
        if (!movement || movement.clearance) return;
        const due = chequeDates(state).get(ref);
        if (due > fields[0].min) {
          fields[0].min = due;
          if (fields[0].value < due) fields[0].value = due;
        }
        fields[0].max = ctx.today();
        attrs = allocationField(ctx, fields, movement, movement.debit + movement.credit,
          currencyPrecision(state), baseCurrency(state));
      }
    }
    fields.push(ctx.noteField(action !== 'acc-clear' && !(action === 'acc-journal' && value === 'template')));
  }
  dialog(title, subtitle, formHTML(action, fields, extra, attrs));
  const form = d.querySelector('form');
  form.dataset.value = value;
  if (action==='acc-return') mountTracking(form,ctx,()=>state.events.find(e=>e.ref===value)?.item);
  if (!previous && action === 'acc-journal' && value.startsWith('use:')) {
    const template = state.setup.find(r => r.type === 'journal_template' && r.ref === value.slice(4));
    template.lines.forEach((line,i) => {
      for (const key of ['account','debit','credit']) form.elements[key+i].value = line[key];
      const prefix = rowPrefix(i);
      for (const key of ['center','book','project'])
        if (line[key] && form.elements[prefix+key]) form.elements[prefix+key].value = line[key];
      for (const [code, value] of Object.entries(line.dimensions ?? {})) {
        const select = form.elements.namedItem(prefix + dimensionKey(code));
        if (select) select.value = value;
      }
    });
    form.elements.note.value = template.note || template.name;
  }
  d.reopen = () => accountingDialog(context, action, value, form);
  if (action === 'acc-settings') form.dataset.version = previous?.dataset.version ?? state.accountingSettings.version;
  if (action === 'acc-budget')
    form.dataset.version = previous?.dataset.version ?? state.budgets.find(b => b.code === month)?.version ?? 0;
  accountingInput(form.elements[0], ctx);
}

export { accountingPayload } from '../../_api/ledger.js';
