import { accountGroups, budgetRows, settingsLabels } from './accounting-books.js';
import { statementPayload } from './accounting-statement.js';
import { setupFields } from './accounting-setup.js';
import { cashSettlementAmounts, minorUnits, paymentAmounts, walletTransfer } from './invoice-currency.js';

const foreignOptions = (type, state) => (state.fx?.rates ?? [])
  .filter(r => r.purpose === 'market' || r.purpose === (['sale','receive'].includes(type) ? 'sell' : 'buy'))
  .map(r => [r.ref, [r.currency,r.fxRate,r.date,r.ref].join(' · ')]).reverse();

export function invoiceAmount(invoice) {
  const f = invoice.foreign;
  return f ? (f.balance / 10 ** f.precision).toFixed(f.precision) : (invoice.balance / 100).toFixed(2);
}

const walletHint = tr => tr('اختر حساب العملة للتسوية من رصيده أو إليه.');
const helpFor = field => field.closest('.field').querySelector('small');

function toggleField(field, visible) {
  if (!field) return;
  field.closest('.field').hidden = field.disabled = !visible;
  if (!visible) field.setCustomValidity('');
}

export function selectQuote(field, rates, currency, initial, tr) {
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
  helpFor(field).textContent = '1 ' + currency + ' = ' + rate.fxRate + ' SAR';
  return minorUnits(rate.fxRate,6);
}

// Recompute on every invoice, date, wallet, rate or withholding change. SAR
// invoices only need a wallet quote, matching currencies share one quote.
export function settlementInput(form, {state, tr, F}, changed) {
  const field = form?.elements.settlementRateRef;
  if (!field) return;
  const { invoice, date, amount, fxAccount, cashAccount, paymentRateRef, withholdingRate } = form.elements;
  const bill = state.invoices.find(row => row.ref === invoice.value);
  const f = bill?.foreign;
  const precision = f?.precision ?? 2;
  const currency = f?.currency ?? 'SAR';
  amount.step = String(10 ** -precision);
  amount.closest('.field').querySelector('label').textContent =
    (f ? tr('المبلغ') + ' · ' + currency : tr('المبلغ (ريال)')) + ' *';

  const purpose = bill?.side === 'ar' ? 'sell' : 'buy';
  const eligible = state.fx.rates.filter(q => q.date <= date.value && (q.purpose === 'market' || q.purpose === purpose));
  const rates = new Map(eligible.map(q => [q.ref,q]));
  const currencies = new Set(eligible.map(q => q.currency));
  const invoiceRate = selectQuote(field,rates,f?.currency,
    f && (changed === 'invoice' || (!changed && !field.value)) ? f.rateRef : undefined,tr);
  if (!bill || changed === 'invoice') fxAccount.value = '';
  toggleField(fxAccount,!!bill);
  fxAccount.setCustomValidity('');
  const accounts = new Map(state.fx.accounts.map(a => [a.ref,a]));
  const available = a => a && a.date <= date.value && currencies.has(a.currency);
  for (const option of fxAccount.options) {
    if (!option.value) continue;
    // A backdated voucher must never fall back to a SAR payment silently.
    option.hidden = option.disabled = !available(accounts.get(option.value)) && !option.selected;
  }
  const account = accounts.get(fxAccount.value);
  toggleField(cashAccount,!fxAccount.value);
  const output = helpFor(fxAccount);
  output.textContent = walletHint(tr);
  const cross = account && account.currency !== currency;
  const walletRate = selectQuote(paymentRateRef,rates,cross && account.currency,
    changed === 'fxAccount' || (!changed && !paymentRateRef?.value) ? '' : undefined,tr);
  if (!bill) return;
  if (fxAccount.value && !available(account)) {
    output.textContent = tr('اختر حسابًا له سعر صرف صالح في تاريخ السند.');
    fxAccount.setCustomValidity(output.textContent);
    return;
  }
  if ((!f && !account) || (f && !invoiceRate) || (cross && !walletRate)) return;
  const minor = minorUnits(amount.value,precision);
  const withholding = minorUnits(withholdingRate?.value || '0',2);
  const amounts = minor && withholding != null && withholding < 10000 && (account
    ? paymentAmounts(bill, minor, invoiceRate ?? 1_000_000, account.precision,
      walletRate ?? invoiceRate, withholding, !cross)
    : cashSettlementAmounts(bill, minor, invoiceRate, withholding));
  if (!amounts) {
    if (amount.value) {
      output.textContent = tr('راجع المبلغ ودقة العملة ونسبة الاستقطاع.');
      fxAccount.setCustomValidity(output.textContent);
    }
    return;
  }
  const sar = n => F(n / 100,2) + ' SAR';
  const format = n => F(n / 10 ** (account?.precision ?? 2),account?.precision ?? 2) + ' ' + (account?.currency ?? 'SAR');
  const parts = [tr('إجمالي السداد') + ' ' + format(amounts.paymentAmount)];
  if (bill.side === 'ap') parts.push(tr('الاستقطاع') + ' ' + format(amounts.paymentTax));
  parts.push(tr('صافي السداد') + ' ' + format(amounts.paymentNet));
  if (account) {
    parts.push(tr('المقابل بالريال') + ' ' + sar(amounts.value - amounts.tax));
    if (amounts.tax) parts.push(tr('الاستقطاع') + ' ' + sar(amounts.tax));
  }
  parts.push(tr('فرق صرف الفاتورة') + ' ' + sar(amounts.realized));
  if (account) {
    const last = state.fx.movements.findLast(m => m.fxAccount === account.ref && m.date <= date.value);
    const before = { units:last?.balance ?? 0, book:last?.book ?? 0, cost:last?.cost ?? 0 };
    const units = amounts.paymentNet * 10 ** (3 - account.precision) * (bill.side === 'ar' ? 1 : -1);
    const after = walletTransfer(before, units, amounts.value - amounts.tax);
    const walletBalance = n => F(n / 1000,account.precision) + ' ' + account.currency;
    parts.push(tr('رصيد العملة') + ' ' + walletBalance(before.units));
    if (after) {
      parts.push(tr('الرصيد بعد السند') + ' ' + walletBalance(after.units));
      parts.push(tr('فرق صرف الحساب') + ' ' + sar(after.realized));
      if (after.revaluation) parts.push(tr('تغير الفرق غير المحقق') + ' ' + sar(after.revaluation));
    } else {
      const message = tr('راجع المبلغ ورصيد حساب العملة.');
      fxAccount.setCustomValidity(message);
      parts.push(message);
    }
  }
  output.textContent = parts.join(' · ');
}

export function suggestDueDate(form, settings) {
  const days = settings?.[form.dataset.type + 'Days'];
  const { date, dueDate } = form.elements;
  if (!days || !date?.value || !dueDate || dueDate.dataset.edited) return;
  dueDate.value = new Date(Date.parse(date.value + 'T00:00:00Z') + days * 86400000).toISOString().slice(0,10);
}

export function extraAccountingFields(type, { state, tr, df, nf, sf }) {
  const fields = [];
  const settings = state.accountingSettings;
  if (['sale','purchase','pay','receive'].includes(type)) {
    const rates = foreignOptions(type,state);
    if (rates.length && ['sale','purchase'].includes(type)) {
      fields.push({ ...sf('invoiceRateRef', tr('عملة الفاتورة وسعر الصرف'), rates, '', false,
        tr('أدخل سعر الوحدة والنقل بعملة الفاتورة. تُرحّل القيود بالريال.')),
        emptyLabel:tr('ريال') + ' · SAR' });
    } else if (rates.length && state.invoices.some(i => i.balance)) {
      fields.push(sf('settlementRateRef',tr('سعر صرف السداد'),rates,'',false,tr('أدخل مبلغًا بعملة الفاتورة.')));
      const accounts = state.fx.accounts.map(a => [a.ref,[a.currency,a.fxName,a.ref].join(' · ')]);
      fields.push({ ...sf('fxAccount',tr('حساب العملة'),accounts,'',false,walletHint(tr)),
        emptyLabel:tr('تسوية بالريال') + ' · SAR' });
      fields.push(sf('paymentRateRef',tr('سعر صرف حساب السداد'),rates,'',false,tr('ريال لكل وحدة')));
    }
  }
  if (['sale','purchase','asset','asset_add','flock','expense','dispose','open_due'].includes(type))
    fields.push({ ...df('dueDate', tr('تاريخ الاستحقاق'), '', false),
      help: tr('إذا تُرك فارغًا يُستخدم تاريخ المستند.') });
  if (['sale', 'purchase'].includes(type))
    fields.push({ ...nf('taxRate', tr('ضريبة القيمة المضافة (%)'), settings?.[type + 'Tax'] ?? ''), max: 100, required: false,
      help: tr('تضاف إلى المبلغ قبل الضريبة، شاملًا نقل المشتريات.') });
  if (type === 'pay') fields.push({ ...nf('withholdingRate', tr('نسبة الاستقطاع')), max:99.99, required:false,
    help: tr('للموردين فقط. أدخل مبلغ السداد قبل الاستقطاع. يُدفع الصافي ويُثبت الفرق كمستحق.') });
  if (['capital','draw','open_cash','receive','pay'].includes(type)) {
    const cash = state.chartOfAccounts.filter(a => a.cash).map(a => [a.code, a.code + ' · ' + a.name]);
    if (cash.length > 1) fields.push(sf('cashAccount', tr('حساب نقدي'), cash, settings.cashAccount));
  }
  return fields.concat(setupFields(type,{state,tr,sf}));
}

function journalRow({ field, sf, nf, btn, tr, state }, index) {
  const choices = state.chartOfAccounts.filter(a => a.manual).map(a => [a.code, a.code + ' · ' + a.name]);
  const amount = (name, label) => field({ ...nf(name + index, label), required: false, max: '10000000000' });
  return `<div class="acc-line" data-line="${index}">
    ${field(sf('account' + index, tr('الحساب'), choices))}
    ${amount('debit', tr('مدين'))}${amount('credit', tr('دائن'))}
    ${btn(tr('حذف'), 'acc-remove', '', 'small ghost danger')}</div>`;
}

const indices = form => Array.from(form.querySelectorAll('[data-line]'), row => Number(row.dataset.line));

function updateLines(form, { M, tr, E }) {
  let debit = 0, credit = 0;
  const lines = indices(form);
  for (const index of lines) {
    debit += Math.round(Number(form.elements['debit' + index].value) * 100);
    credit += Math.round(Number(form.elements['credit' + index].value) * 100);
  }
  for (const button of form.querySelectorAll('[data-action="acc-remove"]')) button.disabled = lines.length <= 2;
  form.querySelector('[data-action="acc-add"]').disabled = lines.length >= 100;
  form.querySelector('.acc-line-totals').innerHTML = `<span>${E(tr('مدين'))} ${M(debit)}</span>
    <span>${E(tr('دائن'))} ${M(credit)}</span>
    <strong class="${debit !== credit ? 'bad' : 'good'}">${E(tr('الفرق'))} ${M(debit-credit)}</strong>`;
}

function adjustAccount(form, ctx) {
  const { group, parentCode, kind } = form.elements;
  const account = ctx.state.chartOfAccounts.find(a => a.code === parentCode.value);
  if (account) group.value = account.group;
  group.disabled = Boolean(account);
  const cash = kind.querySelector('[value="cash"]');
  if (group.value !== 'asset' && kind.value === 'cash') kind.value = 'ledger';
  cash.disabled = group.value !== 'asset';
}

export function accountingInput(el, ctx) {
  if (el.id === 'f-statement') {
    const output = el.closest('.acc-check').querySelector('[data-acc-difference]');
    const diff = Math.round(Number(el.value) * 100) - Number(output.dataset.accDifference);
    output.innerHTML = el.value && el.validity.valid ? ctx.M(diff) : '—';
    output.className = diff && el.value ? 'bad' : 'good';
  }
  if (el.form?.id === 'acc-account') adjustAccount(el.form, ctx);
  if (el.form?.id === 'acc-journal') updateLines(el.form, ctx);
}

export function accountingDialog(context, action, value, previous) {
  const ctx = context();
  const { state, tr, E, M, btn, dialog, formHTML, nf, tf, sf, df, defaultDate, newRef, month, monthName } = ctx;
  if (action === 'acc-add' || action === 'acc-remove') {
    const form = document.getElementById('acc-journal');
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
  let fields = [], extra = '', title, subtitle = state.name + ' · ' + monthName(month);
  if (action === 'acc-settings') {
    title = tr('إعدادات المحاسبة');
    const values = state.accountingSettings;
    const cash = state.chartOfAccounts.filter(a => a.cash).map(a => [a.code, a.code + ' · ' + a.name]);
    const labels = settingsLabels(tr);
    fields = [
      { ...sf('cashAccount', labels.cashAccount, cash, values.cashAccount), full: true },
      ...['saleDays','purchaseDays'].map(name => ({ ...nf(name, labels[name], values[name], '1'), max: 3650 })),
      ...['saleTax','purchaseTax'].map(name => ({ ...nf(name, labels[name], values[name]), max: 100, required: false })),
    ];
  } else if (action === 'acc-account') {
    title = tr('إضافة حساب');
    const groups = accountGroups(tr);
    const parent = value.startsWith('parent:') ? value.slice(7) : '';
    const parents = state.chartOfAccounts.filter(a => a.isGroup)
      .map(a => [a.code, groups[a.group] + ' · ' + a.code + ' · ' + a.name]);
    fields = [
      { ...tf('code', tr('رمز الحساب')), inputMode: 'numeric', maxLength: 12 },
      tf('name', tr('اسم الحساب')),
      sf('parentCode', tr('المجموعة الرئيسية'), parents, parent, false),
      sf('group', tr('التصنيف'), Object.entries(groups), Object.hasOwn(groups, value) ? value : 'asset'),
      sf('kind', tr('النوع'), [['ledger', tr('حساب فرعي')], ['group', tr('مجموعة')], ['cash', tr('حساب نقدي')]],
        value === 'cash' ? 'cash' : 'ledger'),
    ];
  } else if (action === 'acc-budget') {
    title = tr('تعديل الموازنة');
    fields = budgetRows(state).map(row => ({
      ...nf('target-' + row.account, row.account + ' · ' + row.name,
        row.target == null ? '' : (row.target / 100).toFixed(2)), required: false,
    }));
    extra = `<p class="callout">${tr('اترك الحساب بلا قيمة لاستبعاده من الموازنة. الصفر هدف صريح.')}</p>`;
  } else {
    const type = { 'acc-journal': 'journal', 'acc-reverse': 'reverse_journal', 'acc-clear': 'clearance',
      'acc-transfer': 'journal', 'acc-return': 'return_item' }[action];
    if (!type) return;
    const [account, ref] = action === 'acc-clear' ? JSON.parse(value) : ['', value];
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
      } else fields.push(...setupFields(type,ctx));
      if (template) subtitle += ' · ' + template.name;
      const lines = previous ? indices(previous) : template ? template.lines.map((_,i) => i) : [0,1];
      extra = `<div class="acc-lines">${lines.map(i => journalRow(ctx, i)).join('')}</div>
        ${btn(tr('إضافة سطر'), 'acc-add', '', 'small', 'plus')}
        <div class="acc-line-totals" aria-live="polite"></div>
        <p class="caption">${tr('اختر حسابًا مختلفًا لكل سطر وأدخل المبلغ في أحد الجانبين. يجب أن يتساوى المجموعان.')}</p>`;
    } else if (action === 'acc-transfer') {
      title = tr('تحويل داخلي');
      const cash = state.chartOfAccounts.filter(a => a.cash).map(a => [a.code, a.code + ' · ' + a.name]);
      fields.push(sf('source', tr('من حساب'), cash), sf('destination', tr('إلى حساب'), cash),
        nf('amount', tr('المبلغ (ريال)'), '', '0.01', 0.01));
    } else if (action === 'acc-return') {
      const invoice = state.invoices.find(i => i.ref === ref);
      if (!source || !invoice || invoice.lines?.length) return;
      subtitle += ' · ' + ref + ' · ' + source.item;
      fields.push({ ...nf('qty', tr('الكمية') + ' · ' + (source.uom || ctx.stockUnits.stockLabel(source.item)), '', '0.001', 0.001),
        max: (Math.round(Number(source.qty) * 1000) - Math.round(Number(invoice.returnedQty || 0) * 1000)) / 1000,
        help: tr('يُخصم المرتجع من الرصيد غير المسدد للفاتورة.') });
      if (invoice.paid) {
        const f = invoice.foreign;
        const scale = 10 ** (f?.precision ?? 2);
        fields.push({ ...nf('refundAmount', tr('المبلغ المسترد') + (f ? ' · ' + f.currency : '')),
          required:false, step:1/scale, min:1/scale, max:(f?.paid ?? invoice.paid) / scale,
          help: f ? tr('يُرد المبلغ بالريال على أساس سعر الفاتورة الأصلي.') :
            tr('أدخل الجزء المردود نقدًا فقط. سينخفض صافي المسدد بهذا المبلغ.') },
          sf('cashAccount', tr('حساب نقدي'), state.chartOfAccounts.filter(a => a.cash)
            .map(a => [a.code, a.code + ' · ' + a.name]), state.accountingSettings.cashAccount));
      }
      const remaining = invoice.foreign
        ? E(invoiceAmount(invoice) + ' ' + invoice.foreign.currency) + ' · ' + M(invoice.balance) + ' ' + tr('ر.س')
        : M(invoice.balance);
      extra = `<div class="callout">${tr('المتبقي')} ${remaining}</div>`;
    } else {
      if (!source) return;
      subtitle += ' · ' + ref;
      const journal = state.journal.find(j => j.ref === ref && j.date === source.date);
      const rows = journal?.lines.filter(l => !account || l.account === account) || [];
      extra = ctx.table([tr('الحساب'), tr('مدين'), tr('دائن')], rows.map(l =>
        [E(state.accounts[l.account][0]), M(l.debit), M(l.credit)]), { compact: true });
      if (!account) extra += `<div class="callout">${tr('سيُرحّل قيد معاكس بهذه المبالغ مع الاحتفاظ بالقيد الأصلي.')}</div>`;
    }
    fields.push(ctx.noteField(action !== 'acc-clear' && !(action === 'acc-journal' && value === 'template')));
  }
  dialog(title, subtitle, formHTML(action, fields, extra));
  const form = d.querySelector('form');
  form.dataset.value = value;
  if (!previous && action === 'acc-journal' && value.startsWith('use:')) {
    const template = state.setup.find(r => r.type === 'journal_template' && r.ref === value.slice(4));
    template.lines.forEach((line,i) => {
      for (const key of ['account','debit','credit']) form.elements[key+i].value = line[key];
    });
    form.elements.note.value = template.note || template.name;
  }
  d.reopen = () => accountingDialog(context, action, value, form);
  if (action === 'acc-settings') form.dataset.version = previous?.dataset.version ?? state.accountingSettings.version;
  if (action === 'acc-budget')
    form.dataset.version = previous?.dataset.version ?? state.budgets.find(b => b.code === month)?.version ?? 0;
  accountingInput(form.elements[0], ctx);
}

// Send decimal strings, never client-calculated balances or a trusted reversal amount.
export function accountingPayload(form, raw) {
  if (form.id === 'acc-settings') return ['accounting/settings', { ...raw, version: Number(form.dataset.version) }];
  if (form.id === 'acc-statement') return ['accounting/clearances', statementPayload(form)];
  if (form.id === 'acc-account') return ['master', { kind: 'account', value: {
    code: raw.code, name: raw.name, parent: raw.parentCode, group: form.elements.group.value,
    isGroup: raw.kind === 'group', cash: raw.kind === 'cash',
  } }];
  if (form.id === 'acc-budget') return ['accounting/budget', {
    version: Number(form.dataset.version),
    targets: Object.entries(raw).filter(([key, v]) => key.startsWith('target-') && v !== '')
      .map(([key, amount]) => ({ account: key.slice(7), amount })),
  }];
  const { ref, date, note } = raw;
  const event = { ref, date, note };
  const value = form.dataset.value;
  if (form.id === 'acc-journal') {
    event.type = value === 'template' ? 'journal_template' : 'journal';
    if (value === 'template') event.name = raw.name;
    if (value.startsWith('use:')) event.journalTemplate = value.slice(4);
    if (raw.center) event.center = raw.center;
    if (raw.book) event.book = raw.book;
    event.lines = indices(form).map(i => ({ account: raw['account' + i], debit: raw['debit' + i], credit: raw['credit' + i] }));
  } else if (form.id === 'acc-transfer') {
    event.type = 'journal';
    event.lines = [{ account: raw.destination, debit: raw.amount }, { account: raw.source, credit: raw.amount }];
  } else if (form.id === 'acc-reverse') {
    event.type = 'reverse_journal';
    event.journalRef = value;
  } else if (form.id === 'acc-return') {
    event.type = 'return_item';
    event.invoice = value;
    event.qty = raw.qty;
    if (raw.refundAmount) Object.assign(event, { refundAmount:raw.refundAmount, cashAccount:raw.cashAccount });
  } else if (form.id === 'acc-clear') {
    event.type = 'clearance';
    [event.cashAccount, event.transactionRef] = JSON.parse(value);
  }
  return ['event', { event }];
}
