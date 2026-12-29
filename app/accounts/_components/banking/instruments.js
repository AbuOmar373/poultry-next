import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';
import { renderCheques, printReference } from './cheque-register.js';
import { renderTemplates, openTemplate, preview } from './cheque-print.js';
import { templateRows, printTemplates, publishLabel } from './cheque-templates.js';
import { renderClearance, summaryNav } from './clearance-summary.js';
import { paymentPrint } from '../payments/details.js';
import { paymentRows } from '../payments/register.js';
import { bankingMenu as menu } from '../extension-menus.js';
import { bankMovements } from '../ledger/books.js';
import { allocationEvent, allocationField } from './allocations.js';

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
  const { profiles } = state.banking;
  const title = menu(tr)[2][view];
  const label = code => ledgerName(state, code);
  const detail = ref => btn(ref, 'detail', ref, 'small ghost');
  const addProfile = availableAccounts(state).length || availableWallets(state).length
    ? btn(tr('ربط حساب مصرفي'), 'acc-banking-profile', '', 'primary', 'plus')
    : link('bank-accounts', tr('إضافة حساب نقدي'), {}, 'btn small');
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
    if (ctx.params?.get('bcView')==='entries') return renderClearance(ctx,exporting);
    const monthly=body=>ctx.clearance?'<div class="bc-desk bf-desk">'+summaryNav(ctx)+body+'</div>':body;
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
        link(view, label(r.code), { account:r.code,bcView:'entries' }), E(r.cleared), M(r.received), M(r.paid),
        link('bank-reconciliation', String(r.pending), { account: r.code, status: 'pending' }),
        M(r.pendingAmount), M(r.balance), M(r.balance - r.pendingAmount),
        ...(withPartial ? [r.partial ? link('bank-reconciliation', String(r.partial), { account:r.code, status:'partial' }) : '0'] : []),
      ]),{mobileLabels:true}));
    if (!wallets.length) return monthly(summary);
    return monthly(summary + panel(tr('حسابات العملات الأجنبية'),tr('تظهر أرصدة كل حساب بعملته. لا تدخل إعادة التقييم في المطابقة.'),
      table(heads,wallets.map(r => {
        const units = value => '<bdi dir="ltr" class="num">' + E(ctx.F(value / 1000,r.precision)) +
          ' ' + E(r.currency) + '</bdi>';
        return [link(view,walletName(r),{fxAccount:r.ref,bcView:'entries'}), E(r.cleared), units(r.received), units(r.paid),
          E(r.pending), units(r.pendingAmount), units(r.balance), units(r.balance - r.pendingAmount),
          ...(withPartial ? [E(r.partial ?? 0)] : [])];
      }),{mobileLabels:true}),link('bank-feed',tr('مزامنة الحركات البنكية ومطابقتها'),{},'btn small')));
  }
  return view==='cheque-templates'?renderTemplates(ctx,exporting):renderCheques(ctx,exporting);
}

const actions = {
  'acc-banking-profile': 'bank_profile', 'acc-banking-template': 'cheque_template', 'acc-banking-issue': 'cheque_issue',
  'acc-banking-clear': 'cheque_clearance',
};

export function open(ctx, action, value) {
  const { state, tr, E, M, df, nf, sf, tf, formHTML, dialog } = ctx;
  if (action==='acc-banking-template') return openTemplate(ctx,value);
  if (action==='acc-banking-edit') return openTemplate(ctx,value,true);
  if (action==='acc-banking-reference') return printReference(ctx,value);
  if (action==='acc-banking-receipt') {
    const row=paymentRows(ctx).all.find(r=>r.ref===value && r.kind==='posted');
    return row && paymentPrint(ctx,[row]);
  }
  const { eligible, templates, cheques } = state.banking;
  if (action==='acc-banking-print') {
    const cheque=cheques.find(c=>c.ref===value);
    const template=cheque?.printTemplate || templates.find(t=>t.ref===cheque?.templateRef);
    if (cheque && template) return preview(ctx,template,cheque);
    return;
  }
  if (['acc-banking-sample','acc-banking-format','acc-banking-publish'].includes(action)) {
    const row=templateRows(state).find(r=>r.ref===value);
    if (!row) return;
    if (action==='acc-banking-sample') return preview(ctx,row.template);
    if (action==='acc-banking-format') return row.format && preview(ctx,row.format.template);
    if (!ctx.isOwner) return;
    const title=publishLabel(tr,row);
    const notice=tr('سيظهر التنسيق المحفوظ في سندات القبض والصرف. تحتفظ الشيكات المسجلة بنسخة الإصدار.');
    dialog(title,row.template.name,formHTML(action,[{...tf('ref',tr('المرجع'),value),readOnly:true,full:true}],
      '<p class="callout">'+E(notice)+'</p>','data-version="'+row.version+'"'));
    const submit=globalThis.document?.querySelector('#acc-banking-publish [type=submit]');
    if (submit) submit.textContent=title;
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
      [tr('صافي الشيك'),printedAmount(ctx,cheque)], [tr('المقابل بالعملة الأساسية'),M(cheque.value)]]) +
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
  } else {
    const p = eligible.find(row => row.ref === value);
    if (!p) return;
    const payment=state.paymentEntries?.find(e=>e.refs?.includes(p.ref) || e.ref===p.ref);
    const posted=state.events?.find(e=>e.ref===p.ref)?.date;
    const first=[posted,state.start].filter(Boolean).sort().at(-1);
    const day=date<first?first:date;
    fields[0]={...fields[0],value:day,min:first};
    const number=/^\d{1,20}$/.test(payment?.referenceNo)?payment.referenceNo:'';
    const due=payment?.referenceDate>day?payment.referenceDate:day;
    fields.push({ ...tf('paymentRef', tr('مرجع سند الصرف'), p.ref), readOnly: true },
      sf('templateRef', tr('اسم القالب'), printTemplates(state).map(t => [t.ref, t.name+' · '+t.ref]), templates.length === 1 ? templates[0].ref : ''),
      { ...tf('chequeNo', tr('رقم الشيك'),number), inputMode: 'numeric', maxLength: 20 }, {...df('chequeDate', tr('تاريخ الشيك'), due),min:day,max:'2099-12-31'},
      { ...tf('payee', tr('المستفيد من الشيك'), p.party), full: true, maxLength: 60 });
    extra = ctx.list([[tr('الحساب'), E(accountName(state,p))], [tr('الطرف'), E(p.party)],
      ...(p.fxAccount ? [[tr('المبلغ قبل الاستقطاع'), printedAmount(ctx,p,p.paymentAmount)],
        [tr('الاستقطاع'), printedAmount(ctx,p,p.paymentTax)],
        [tr('سعر الصرف'), E(p.paymentFxRate)], [tr('المقابل بالعملة الأساسية'), M(p.value)]] : []),
      [tr('صافي الشيك'), printedAmount(ctx,p)]]);
  }
  fields.push(ctx.noteField());
  dialog(types(tr)[type], state.name, formHTML(action, fields, extra, attrs));
  if (type === 'cheque_issue') {
    const f=globalThis.document?.getElementById(action)?.elements;
    f?.date.addEventListener('change',()=>{
      f.chequeDate.min=f.date.value;
      if (f.chequeDate.value<f.date.value) f.chequeDate.value=f.date.value;
    });
  }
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
  if (form.id==='acc-banking-publish' || (form.id==='acc-banking-template' && form.dataset?.cpEdit)) {
    const {ref,date,...template}=raw;
    const action=form.id==='acc-banking-publish'?'publish':'save';
    return ['accounting/cheque-template',{action,ref,version:Number(form.dataset.version),
      ...(action==='save' && {template})}];
  }
  const event = { ...raw, type: actions[form.id] };
  if (event.type === 'cheque_clearance') return ['event', { event:allocationEvent(form, event) }];
  if (event.type === 'bank_profile') {
    if (!event.cashAccount) delete event.cashAccount;
    if (!event.fxAccount) delete event.fxAccount;
  }
  return ['event', { event }];
}

export { menu };
