import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';
import { bankingMenu as menu } from '../extension-menus.js';
import { bankMovements, cashMovementKey } from '../ledger/books.js';
import { allocationCells, allocationEvent, allocationField, allocationHeads } from './allocations.js';

export function types(tr) {
  return {
    bank_profile: tr('بيانات حساب مصرفي'),
    cheque_template: tr('قالب طباعة شيك'),
    cheque_issue: tr('تسجيل شيك صادر'),
    cheque_clearance: tr('مطابقة شيك بعملة أجنبية'),
  };
}

const availableAccounts = state => state.chartOfAccounts.filter(a =>
  a.cash && !state.banking.profiles.some(p => p.cashAccount === a.code));
const availableWallets = state => (state.fx?.accounts ?? []).filter(a =>
  !state.banking.profiles.some(p => p.fxAccount === a.ref));
const ledgerName = (state, account) => account + ' · ' + state.accounts[account][0];
const walletName = wallet => [wallet.currency, wallet.fxName, wallet.ref].join(' · ');
function accountName(state,row) {
  if (!row.fxAccount) return ledgerName(state,row.cashAccount);
  const wallet = state.fx?.accounts?.find(a => a.ref === row.fxAccount);
  return wallet ? walletName(wallet) : row.fxAccount;
}
const currency = (state,row) => row.paymentCurrency ?? baseCurrency(state);
const amount = (state, row, minor = row.paymentNet ?? row.value) => minor / 10 ** (row.paymentPrecision ?? currencyPrecision(state));
const denomination = ({F,state}, row, minor) => F(amount(state, row, minor), row.paymentPrecision ?? currencyPrecision(state)) + ' ' + currency(state,row);
const printedAmount = (ctx, row, minor) => '<bdi dir="ltr" class="num">' + ctx.E(denomination(ctx, row, minor)) + '</bdi>';

// Count completed vouchers once, but assign each part's cash to the month
// it cleared. The expected bank balance excludes only the outstanding part.
function summarize(row, movement, signed, month, factor = 1) {
  const direction = Math.sign(signed);
  if (!movement.clearance) {
    row.pending++;
    row.pendingAmount += signed - direction * (movement.allocatedAmount ?? 0) * factor;
    if (movement.allocatedAmount) row.partial = (row.partial ?? 0) + 1;
  } else if (movement.clearance.date.startsWith(month)) row.cleared++;
  const parts = movement.allocations ?? (movement.clearance ? [movement.clearance] : []);
  for (const part of parts) {
    if (!part.date.startsWith(month)) continue;
    const value = part.allocatedAmount ? part.allocatedAmount * factor : Math.abs(signed);
    if (direction > 0) row.received += value;
    else row.paid += value;
  }
}

export function clearanceSummary(state) {
  // A transfer clears independently on each statement. Current-month totals
  // follow clearance dates even for a payment posted in an earlier month.
  const accounts = new Map(state.chartOfAccounts.filter(a => a.cash).map(a => [a.code, {
    code: a.code, cleared: 0, received: 0, paid: 0, pending: 0, pendingAmount: 0,
    balance: state.balances[a.code],
  }]));
  for (const line of bankMovements(state))
    summarize(accounts.get(line.account), line, line.debit - line.credit, state.month);
  return [...accounts.values()];
}

// The wallet book is in thousandths of a unit regardless of currency. Only
// signed unit movements reach a bank statement. Revaluation only changes the book value.
export function walletClearanceSummary(state) {
  const accounts = new Map((state.fx?.accounts ?? []).map(a => [a.ref,{
    ...a, balance:a.units, cleared:0, received:0, paid:0, pending:0, pendingAmount:0,
  }]));
  for (const movement of state.fx?.movements ?? []) {
    if (!movement.units) continue;
    const row = accounts.get(movement.fxAccount);
    summarize(row, movement, movement.units, state.month, 10 ** (3 - row.precision));
  }
  return [...accounts.values()];
}

export function render(ctx, exporting) {
  const { state, tr, E, M, csv, view, panel, table, link, btn } = ctx;
  const { profiles, templates, cheques, eligible } = state.banking;
  const title = menu(tr)[2][view];
  const label = code => ledgerName(state, code);
  const detail = ref => btn(ref, 'detail', ref, 'small ghost');
  const addProfile = availableAccounts(state).length || availableWallets(state).length
    ? btn(tr('ربط حساب مصرفي'), 'acc-banking-profile', '', 'primary', 'plus')
    : link('bank-accounts', tr('إضافة حساب نقدي'), {}, 'btn small');
  const addTemplate = btn(tr('إضافة قالب'), 'acc-banking-template', '', 'primary', 'plus');
  if (view === 'bank-profiles') {
    const heads = [tr('المرجع'), tr('الحساب'), tr('اسم البنك'), tr('نوع الحساب المصرفي'),
      tr('النوع الفرعي'), tr('آخر أربعة أرقام'), tr('رمز العملة')];
    const rows = profiles.map(p => [p.ref, accountName(state,p), p.name, p.accountType, p.subtype, p.accountTail, p.currency ?? baseCurrency(state)]);
    if (exporting) return csv(view, heads, rows);
    return panel(title, state.fx?.accounts?.length ? tr('اربط البنك بحساب الريال أو حساب العملة الأجنبية باستخدام آخر أربعة أرقام فقط.') :
      tr('اربط البنك بالحساب النقدي باستخدام آخر أربعة أرقام فقط.'),
      table(heads, rows.map(([ref, ...rest]) => [detail(ref), ...rest.map(E)]),
        { empty: tr('اربط حسابًا نقديًا بالبنك أولًا.') }), addProfile);
  }
  if (view === 'bank-clearance-summary') {
    const heads = [tr('الحساب'), tr('الحركات المطابقة'), tr('قبض'), tr('دفع'), tr('قيد المطابقة'),
      tr('صافي غير المطابق'), tr('رصيد الدفاتر'), tr('الرصيد المتوقع في كشف البنك')];
    const rows = clearanceSummary(state);
    const wallets = walletClearanceSummary(state);
    const withPartial = [...rows,...wallets].some(r => r.partial);
    if (withPartial) heads.push(tr('منها مطابقة جزئية'));
    if (exporting) return csv(view, heads, [...rows,...wallets].map(r => {
      const scale = r.currency ? 1000 : moneyScale(state);
      return [r.currency ? walletName(r) : label(r.code), r.cleared, r.received / scale, r.paid / scale,
        r.pending, r.pendingAmount / scale, r.balance / scale, (r.balance - r.pendingAmount) / scale,
        ...(withPartial ? [r.partial ?? 0] : [])];
    }));
    const summary = panel(title, tr('القبض والدفع بحسب تاريخ المطابقة خلال الشهر. تشمل الحركات المعلقة كل الفترات السابقة.'),
      table(heads, rows.map(r => [
        link('bank-reconciliation', label(r.code), { account: r.code }), E(r.cleared), M(r.received), M(r.paid),
        link('bank-reconciliation', String(r.pending), { account: r.code, status: 'pending' }),
        M(r.pendingAmount), M(r.balance), M(r.balance - r.pendingAmount),
        ...(withPartial ? [r.partial ? link('bank-reconciliation', String(r.partial), { account:r.code, status:'partial' }) : '0'] : []),
      ])));
    if (!wallets.length) return summary;
    return summary + panel(tr('حسابات العملات الأجنبية'),tr('تظهر أرصدة كل حساب بعملته. لا تدخل إعادة التقييم في المطابقة.'),
      table(heads,wallets.map(r => {
        const units = value => '<bdi dir="ltr" class="num">' + E(ctx.F(value / 1000,r.precision)) +
          ' ' + E(r.currency) + '</bdi>';
        return [link('currency-ledger',walletName(r),{fxAccount:r.ref}), E(r.cleared), units(r.received), units(r.paid),
          E(r.pending), units(r.pendingAmount), units(r.balance), units(r.balance - r.pendingAmount),
          ...(withPartial ? [E(r.partial ?? 0)] : [])];
      })),link('bank-feed',tr('مزامنة الحركات البنكية ومطابقتها'),{},'btn small'));
  }
  if (view === 'cheque-templates') {
    const heads = [tr('المرجع'), tr('اسم القالب'), tr('عرض الشيك'), tr('ارتفاع الشيك'),
      tr('يسار التاريخ'), tr('أعلى التاريخ'), tr('يسار المستفيد'), tr('أعلى المستفيد'),
      tr('يسار المبلغ'), tr('أعلى المبلغ')];
    const rows = templates.map(p => [p.ref, p.name, p.width, p.height, p.dateLeft, p.dateTop,
      p.payeeLeft, p.payeeTop, p.amountLeft, p.amountTop]);
    if (exporting) return csv(view, heads, rows);
    return panel(title, tr('الأبعاد بالملليمتر من حافتي الورقة اليسرى والعليا.'),
      table([...heads, ''], rows.map(([ref, ...rest]) => [detail(ref), ...rest.map(E),
        btn(tr('معاينة'), 'acc-banking-sample', ref, 'small')])), addTemplate);
  }
  const heads = [tr('رقم الشيك'), tr('تاريخ الشيك'), tr('المستفيد من الشيك'), tr('الحساب'),
    tr('مرجع سند الصرف'), tr('الفاتورة'), tr('صافي الشيك'), tr('المقابل بالريال'), tr('تاريخ المطابقة'),tr('مرجع المطابقة')];
  // The instrument still refers to the original voucher after reclassification.
  // Its payment and bank clearance are independent of the new advance.
  const unlinks = new Map((state.collections?.unlinks ?? []).map(r=>[r.source,r]));
  const showLinks = cheques.some(c=>unlinks.has(c.paymentRef));
  if (showLinks) heads.push(tr('ارتباط السند بالفاتورة'),tr('مرجع الدفعة المقدمة'));
  function linkStatus(c) {
    if (!showLinks) return [];
    const row = unlinks.get(c.paymentRef);
    const label = row ? tr('فُك الارتباط') : tr('مرتبط');
    return exporting ? [label,row?.advance ?? ''] : [E(label),row ? detail(row.advance) : '—'];
  }
  const cash = new Map(cheques.some(c => c.cashAccount) ? bankMovements(state)
    .map(m => [cashMovementKey(m.account, m.ref, m.lineNo), m]) : []);
  const movement = c => c.fxAccount ? c : cash.get(cashMovementKey(c.cashAccount, c.paymentRef)) ?? c;
  const clearance = c => movement(c).clearance;
  const withParts = cheques.some(c => movement(c).allocations?.length);
  if (withParts) heads.push(...allocationHeads(tr));
  const cells = c => withParts ? allocationCells(ctx, movement(c), c.paymentNet ?? c.value,
    c.paymentPrecision ?? currencyPrecision(state), exporting) : [];
  if (exporting) return csv(view, [...heads,tr('رمز العملة'),tr('سعر الصرف'),tr('مرجع سعر الصرف')], cheques.map(c =>
    [c.chequeNo, c.chequeDate, c.payee, accountName(state,c), c.paymentRef, c.invoice,
      amount(state, c), c.value / moneyScale(state), clearance(c)?.date ?? '', clearance(c)?.ref ?? '',
      ...linkStatus(c), ...cells(c), currency(state,c), c.paymentFxRate ?? '', c.paymentRateRef ?? '']));
  const actions = !profiles.length ? addProfile : !templates.length ? addTemplate :
    link('payments', tr('سندات القبض والصرف'));
  const today = state.mode === 'live' && ctx.today?.();
  function clearButton(c) {
    if (!c.fxAccount || (c.clearance && c.allocations?.length)) return '';
    if (c.clearance) return c.clearance.date > (state.closedThrough || '')
      ? btn(tr('إلغاء المطابقة'),'void',c.clearance.ref,'small danger') : '';
    return today && c.chequeDate > today ? '' : btn(tr('مطابقة'),'acc-banking-clear',c.ref,'small');
  }
  const printed = table([...heads, ''], cheques.map(c => [
    E(c.chequeNo), E(c.chequeDate), E(c.payee), E(accountName(state,c)), detail(c.paymentRef), detail(c.invoice),
    printedAmount(ctx,c), M(c.value), E(clearance(c)?.date || '—'), clearance(c) ? detail(clearance(c).ref) : '—',
    ...linkStatus(c), ...cells(c),
    '<div class="actions">' + clearButton(c) + btn(tr('طباعة'), 'acc-banking-print', c.ref, 'small') + '</div>',
  ]), { hint: tr('اختر سند صرف من القائمة أدناه.') });
  const available = table([tr('مرجع سند الصرف'), tr('الحساب'), tr('الطرف'), tr('الفاتورة'), tr('صافي الشيك'), tr('المقابل بالريال'), ''],
    eligible.map(p => [detail(p.ref), E(accountName(state,p)), E(p.party), detail(p.invoice), printedAmount(ctx,p), M(p.value),
      templates.length ? btn(tr('تسجيل شيك'), 'acc-banking-issue', p.ref, 'small') : '—']),
    { hint: tr('سجّل السداد بحساب مرتبط بالبنك.') });
  return panel(title, tr('مبلغ الشيك هو صافي سند الصرف بعد الاستقطاع. لا تتكرر حركة البنك.'), printed, actions) +
    panel(tr('سندات الصرف المتاحة'), '', available);
}

function preview(ctx, template, cheque) {
  const { state, tr, E, btn, dialog } = ctx;
  const draft = !cheque || state.mode === 'demo';
  const field = (key, width, height, text) =>
    `<bdi ${key === 'amount' ? 'data-cheque-amount dir="ltr"' : ''} style="position:absolute;left:${template[key+'Left']}mm;top:${template[key+'Top']}mm;width:${width}mm;height:${height}mm;
      font-size:${key === 'amount' && text.length > 17 ? 8 : 10}pt;line-height:5mm;overflow-wrap:anywhere;text-align:center">${E(text)}</bdi>`;
  // Physical offsets start at the left edge even when the surrounding page is RTL.
  const body = `<article class="acc-invoice"><div class="table-wrap" dir="ltr" style="border:0;margin:0">
    <div style="width:${template.width}mm;height:${template.height}mm;position:relative;outline:${draft ? '1px dashed #bbc7c1' : 'none'};outline-offset:-1px">
      ${field('date',32,8,cheque?.chequeDate || tr('التاريخ'))}
      ${field('payee',85,22,cheque?.payee || tr('المستفيد من الشيك'))}
      ${field('amount',46,8,cheque ? denomination(ctx,cheque) : tr('المبلغ'))}
      ${draft ? '<strong style="position:absolute;top:40%;left:35%;font-size:18pt;color:#9e5757;transform:rotate(-20deg)">' +
        E(tr('نموذج للتجربة')) + '</strong>' : ''}
    </div></div></article>
    <div class="form-foot"><small>${E(tr('راجع تطابق الحقول على ورقة تجريبية بحجم 100% ودون هوامش.'))}</small>
      ${btn(tr('طباعة'), 'acc-print', '', 'primary')}</div>`;
  dialog(template.name, cheque?.chequeNo || tr('معاينة'), body);
}

const actions = {
  'acc-banking-profile': 'bank_profile', 'acc-banking-template': 'cheque_template', 'acc-banking-issue': 'cheque_issue',
  'acc-banking-clear': 'cheque_clearance',
};

export function open(ctx, action, value) {
  const { state, tr, E, M, df, nf, sf, tf, formHTML, dialog } = ctx;
  const { eligible, templates, cheques } = state.banking;
  if (action === 'acc-banking-sample' || action === 'acc-banking-print') {
    const cheque = action === 'acc-banking-print' ? cheques.find(c => c.ref === value) : null;
    const template = templates.find(p => p.ref === (cheque?.templateRef || value));
    if (template && (cheque || action === 'acc-banking-sample')) preview(ctx, template, cheque);
    return;
  }
  const type = actions[action];
  const date = ctx.defaultDate(type);
  const fields = [{ ...df('date', tr('تاريخ الحركة'), date), min: state.start },
    { ...tf('ref', tr('رقم المستند'), ctx.newRef(type)), maxLength: 80 }];
  let extra = '', attrs = '';
  if (type === 'cheque_clearance') {
    const cheque = cheques.find(c => c.ref === value);
    if (!cheque?.fxAccount || cheque.clearance) return;
    const first = [cheque.date,cheque.chequeDate,state.start].sort().at(-1);
    const last = state.mode === 'live' ? ctx.today() : undefined;
    if (last && last < first) return;
    fields[0] = { ...df('date',tr('تاريخ المطابقة'),date < first ? first : date), min:first, max:last };
    fields.push({ ...tf('transactionRef', tr('مرجع الشيك'), cheque.ref), readOnly:true, full:true });
    attrs = allocationField(ctx, fields, cheque, cheque.paymentNet, cheque.paymentPrecision, cheque.paymentCurrency);
    extra = ctx.list([[tr('رقم الشيك'),E(cheque.chequeNo)], [tr('تاريخ الشيك'),E(cheque.chequeDate)],
      [tr('الحساب'),E(accountName(state,cheque))], [tr('المستفيد من الشيك'),E(cheque.payee)],
      [tr('صافي الشيك'),printedAmount(ctx,cheque)], [tr('المقابل بالريال'),M(cheque.value)]]) +
      '<p class="callout">' + E(tr('أدخل تاريخ صرف الشيك في كشف البنك. لا تُسجّل دفعة جديدة.')) + '</p>';
  } else if (type === 'bank_profile') {
    const available = availableAccounts(state).map(a => [a.code, ledgerName(state, a.code)]);
    const wallets = availableWallets(state).map(a => [a.ref,walletName(a)]);
    if (available.length) fields.push(sf('cashAccount', tr('حساب نقدي') + ' · ' + baseCurrency(state), available,
      !wallets.length && available.length === 1 ? available[0][0] : '', !wallets.length));
    if (wallets.length) fields.push(sf('fxAccount', tr('حساب العملة'), wallets,
      !available.length && wallets.length === 1 ? wallets[0][0] : '', !available.length,
      available.length ? tr('اختر حسابًا واحدًا بالريال أو بالعملة الأجنبية.') : ''));
    fields.push(tf('name', tr('اسم البنك')), { ...tf('accountType', tr('نوع الحساب المصرفي')), maxLength: 60 },
      { ...tf('subtype', tr('النوع الفرعي'), '', false), maxLength: 60 },
      { ...tf('accountTail', tr('آخر أربعة أرقام')), inputMode: 'numeric', maxLength: 4 });
  } else if (type === 'cheque_template') {
    const mm = (key, name, initial, max = 200) => ({ ...nf(key, name, initial, '1'), max });
    fields.push({ ...tf('name', tr('اسم القالب')), full: true },
      mm('width', tr('عرض الشيك'), 175), mm('height', tr('ارتفاع الشيك'), 80, 130),
      mm('dateLeft', tr('يسار التاريخ'), 10), mm('dateTop', tr('أعلى التاريخ'), 10, 130),
      mm('payeeLeft', tr('يسار المستفيد'), 65), mm('payeeTop', tr('أعلى المستفيد'), 26, 130),
      mm('amountLeft', tr('يسار المبلغ'), 10), mm('amountTop', tr('أعلى المبلغ'), 27, 130));
    extra = `<p class="callout">${E(tr('الأبعاد بالملليمتر من حافتي الورقة اليسرى والعليا.'))}</p>`;
  } else {
    const p = eligible.find(row => row.ref === value);
    if (!p) return;
    fields.push({ ...tf('paymentRef', tr('مرجع سند الصرف'), p.ref), readOnly: true },
      sf('templateRef', tr('اسم القالب'), templates.map(t => [t.ref, t.name]), templates.length === 1 ? templates[0].ref : ''),
      { ...tf('chequeNo', tr('رقم الشيك')), inputMode: 'numeric', maxLength: 20 }, df('chequeDate', tr('تاريخ الشيك'), date),
      { ...tf('payee', tr('المستفيد من الشيك'), p.party), full: true, maxLength: 60 });
    extra = ctx.list([[tr('الحساب'), E(accountName(state,p))], [tr('الطرف'), E(p.party)],
      ...(p.fxAccount ? [[tr('المبلغ قبل الاستقطاع'), printedAmount(ctx,p,p.paymentAmount)],
        [tr('الاستقطاع'), printedAmount(ctx,p,p.paymentTax)],
        [tr('سعر الصرف'), E(p.paymentFxRate)], [tr('المقابل بالريال'), M(p.value)]] : []),
      [tr('صافي الشيك'), printedAmount(ctx,p)]]);
  }
  fields.push(ctx.noteField());
  dialog(types(tr)[type], state.name, formHTML(action, fields, extra, attrs));
  if (type === 'bank_profile') {
    const form = globalThis.document?.getElementById(action);
    form?.addEventListener('input',({target}) => {
      const { fxAccount, cashAccount, date } = form.elements;
      if (target === fxAccount && target.value && cashAccount) cashAccount.value = '';
      if (target === cashAccount && target.value && fxAccount) fxAccount.value = '';
      const wallet = state.fx?.accounts?.find(a => a.ref === fxAccount?.value);
      date.min = wallet?.date ?? state.start;
    });
  }
}

export function payload(form, raw) {
  const event = { ...raw, type: actions[form.id] };
  if (event.type === 'cheque_clearance') return ['event', { event:allocationEvent(form, event) }];
  if (event.type === 'bank_profile') {
    if (!event.cashAccount) delete event.cashAccount;
    if (!event.fxAccount) delete event.fxAccount;
  }
  return ['event', { event }];
}

export { menu };
