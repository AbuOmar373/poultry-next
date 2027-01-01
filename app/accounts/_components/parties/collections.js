import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';
import { overdueAmount } from '../../../../public/stock-payment-terms.js';
import { collectDimensions, dimensionPrefix } from '../../../../public/accounting-dimensions.js';
import { collectionsMenu as menu } from '../extension-menus.js';
import { reconcilePayments } from '../../_api/ledger.js';
import { invoiceCutoff } from './statements.js';
import { setupFields } from '../ledger/templates.js';
import { baseOption, selectQuote } from '../ledger/forms.js';
import { activePurchaseHolds, matchableAdvances, matchesAdvance, priceMatches, proposedMatches } from './matching.js';
import { installmentField, installmentLabel } from '../payments/installments.js';
import { installmentLimit } from '../payments/allocation.js';
import {
  advanceAllocation, advanceRate, crossAdvanceAllocation, maxAdvanceAllocation, minorUnits,
  remittanceAllocation, toHalalas, walletTransfer,
} from '../../../../public/invoice-currency.js';

export function types(tr) {
  return {
    advance:tr('دفعة مقدمة'), allocate_advance:tr('مطابقة دفعة'), refund_advance:tr('رد دفعة مقدمة'),
    unlink_payment:tr('فك ارتباط سند'), payment_request:tr('طلب تحصيل'), payment_order:tr('أمر دفع'),
    dunning:tr('مطالبة متأخرة'), invoice_finance:tr('تمويل فاتورة'), finance_repay:tr('سداد تمويل'),
    bank_guarantee:tr('ضمان بنكي'), guarantee_release:tr('تحرير ضمان'), remit_tax:tr('توريد الاستقطاع'),
    electronic_record:tr('تسجيل مرجع إلكتروني'),
  };
}

const notices = { 'payment-request':'payment_request', 'payment-order':'payment_order', dunning:'dunning' };
const paymentCell = (ctx,row,value) => {
  const text = value / 10 ** row.paymentPrecision;
  return {text,html:'<bdi class="num">'+ctx.E(ctx.F(text,row.paymentPrecision))+' '+ctx.E(row.paymentCurrency)+'</bdi>'};
};
const denomination = (ctx,row,value) => paymentCell(ctx,{
  paymentCurrency:row?.currency ?? baseCurrency(ctx.state),paymentPrecision:row?.precision ?? currencyPrecision(ctx.state),
},value);
const pricingLabels = tr => [tr('القيمة الدفترية'),tr('المبلغ المطبق'),tr('فرق محقق')];
const pricing = (row,format) => [row.value,row.applied ?? row.value,row.realized ?? 0].map(format);
const invoiceCell = (ctx,r) => denomination(ctx,r.invoiceCurrency
  ? {currency:r.invoiceCurrency,precision:r.invoicePrecision} : r,r.invoiceAmount ?? r.amount);
const quoteLabel = (rates,ref) => ref ? [rates.get(ref),ref].filter(Boolean).join(' · ') : '—';

function linkedPayments(state) {
  const docs = new Map(state.invoices.map(doc=>[doc.ref,doc]));
  const records = new Map(state.records.map(row=>[row.ref,row]));
  const priced = new Map([...(state.fx?.settlements ?? []),...state.collections.allocations].map(row=>[row.ref,row]));
  const taxes = new Map(state.collections.withheld.map(w=>[w.ref,w]));
  const cheques = new Map(state.banking.cheques.map(ch=>[ch.paymentRef,ch]));
  const detached = new Set(state.collections.detached);
  return state.events.filter(e=>['receive','pay','allocate_advance'].includes(e.type)).map(e=>{
    const bill = docs.get(e.invoice), s = priced.get(e.ref) ?? e.postedAllocation;
    const value = s?.value ?? records.get(e.ref).value, applied = s?.applied ?? value;
    const amount = s?.invoiceAmount ?? s?.foreign?.amount ?? s?.amount ?? applied;
    const blocked = applied > bill.paid || (bill.foreign && amount > bill.foreign.paid);
    return {e,bill,amount,value,applied,realized:s?.realized ?? 0,blocked,detached:detached.has(e.ref),
      cheque:cheques.get(e.ref),withholding:taxes.get(e.ref),allocation:e.type==='allocate_advance' && s};
  });
}
function eligible(state, type, cutoff, source) {
  const holds = activePurchaseHolds(state,cutoff);
  const { electronic, loans, advances } = state.collections;
  const advance = advances.find(r => r.ref === source);
  const documents = new Map(state.events.map(e => [e.ref, e.type]));
  return state.invoices.filter(bill => {
    if (type === 'electronic_record') return ['sale','purchase'].includes(documents.get(bill.ref)) &&
      !state.taxDocuments?.rows.some(row => row.ref === bill.ref) &&
      !electronic.some(row => row.invoice === bill.ref);
    if (!bill.balance || holds.has(bill.ref)) return false;
    if (type === 'allocate_advance')
      return advance && matchesAdvance(advance,bill) && advance.date<=cutoff && bill.date<=cutoff;
    if (type === 'payment_order') return bill.side === 'ap';
    if (bill.side !== 'ar') return false;
    if (type === 'invoice_finance') return !loans.some(r => r.balance && r.invoice === bill.ref);
    return type !== 'dunning' || overdueAmount(bill,cutoff)>0;
  });
}

// Presentation cells carry a separate plain value for CSV, including links.
export function render(ctx, exporting) {
  const { state, tr, E, M, btn, table, panel, csv, view, link, TYPE } = ctx;
  const base = baseCurrency(state);
  const bookTitle = label => label+' · '+base;
  const pricingTitles = pricingLabels(tr).map(bookTitle);
  const { advances, allocations, loans, reminders, guarantees, withheld, detached, electronic } = state.collections;
  const docs = new Map(state.invoices.map(doc => [doc.ref, doc]));
  const cutoff = invoiceCutoff(ctx);
  const money = value => ({ text:value / moneyScale(state), html:M(value) });
  const ref = text => text ? { text, html:btn(text,'detail',text,'small ghost') } : '—';
  const bankLink = row => row.bankAccountRef ?
    link('bank-accounts',tr('حساب مصرفي'),{baRef:row.bankAccountRef},'btn small') : '';
  const issue = (type, source='', label=TYPE[type]) => btn(label, 'acc-collections-' + type, source, source ? 'small' : 'primary','plus');
  const side = key => key === 'ar' ? tr('عميل') : tr('مورد');
  const date = tr('التاريخ'), reference = tr('المرجع'), party = tr('الطرف'), invoice = tr('الفاتورة'),
    amount = tr('المبلغ'), remaining = tr('الباقي'), due = tr('تاريخ الاستحقاق'), bank = tr('البنك');
  const title = menu(tr)[2][view];
  function report(heads, rows, actions='', sub='') {
    if (exporting) return csv(view, heads, rows.map(row => row.slice(0, heads.length).map(cell => cell?.text ?? cell)));
    const tools = rows.some(row => row.length > heads.length);
    return panel(title,sub,table(tools ? [...heads,''] : heads, rows.map(row => {
      const cells = row.slice(0,heads.length).map(cell => cell?.html ?? E(cell));
      if (tools) cells.push('<div class="actions">' + (row[heads.length] || '') + '</div>');
      return cells;
    }), { hint:tr('اختر فترة أخرى') }), actions);
  }
  if (view === 'process-payment-reconciliation') {
    const proposals = proposedMatches(state,true,cutoff);
    const mixed = proposals.some(r=>r.currency);
    const cross = proposals.some(r=>r.invoiceCurrency);
    const rates = new Map((state.fx?.rates ?? []).map(q=>[q.ref,q.fxRate]));
    return report([party,tr('دفعة مقدمة'),invoice,due,...(mixed ? [tr('رمز العملة'),amount] : [amount]),
      ...(cross ? [tr('عملة الفاتورة'),tr('المبلغ بعملة الفاتورة'),tr('سعر صرف الدفعة'),tr('سعر صرف الفاتورة')] : []),
      ...(mixed ? pricingTitles : [])],
      proposals.map(r => [r.party,ref(r.transactionRef),ref(r.invoice),r.dueDate,
        ...(mixed ? [r.currency ?? base,denomination(ctx,r,r.amount)] : [money(r.amount)]),
        ...(cross ? [r.invoiceCurrency ?? r.currency ?? base,invoiceCell(ctx,r),
          quoteLabel(rates,r.paymentRateRef),quoteLabel(rates,r.settlementRateRef)] : []),
        ...(mixed ? pricing(r,money) : [])]),
      (proposals.length && cutoff > state.closedThrough ? issue('batch','',tr('مراجعة المطابقات')) : '') +
        link('payment-reconciliation',tr('الدفعات المقدمة والمطابقة'),{},'btn'),
      tr('تُقترح الفواتير الأسبق استحقاقًا للطرف نفسه مع أولوية العملة المطابقة. راجع أسعار الصرف والمبالغ قبل الحفظ.'));
  }
  if (view === 'payment-reconciliation') {
    const mixed = advances.some(a=>a.foreign);
    const titles = [amount,tr('المستخدم أو المردود'),remaining];
    const heads = [date,reference,tr('النوع'),party,...(mixed ?
      [tr('رمز العملة'),...titles,tr('سعر الصرف'),...titles.map(bookTitle)] : titles)];
    const available = matchableAdvances(state,cutoff);
    const rows = advances.map(a => {
      const f = a.foreign ?? a;
      const canMatch = available.has(a.ref);
      return [a.date,ref(a.ref),a.employee?tr('سلفة موظف'):side(a.side),a.party,
        ...(mixed ? [f.currency ?? base,...[f.total,f.total-f.balance,f.balance].map(n=>denomination(ctx,a.foreign,n)),f.fxRate ?? '—'] : []),
        money(a.total),money(a.total-a.balance),money(a.balance),
        a.balance ? (canMatch ? issue('allocate_advance',a.ref) : '') + issue('refund_advance',a.ref) : ''];
    });
    const main = report(heads, rows,
      issue('advance') + link('process-payment-reconciliation',tr('المطابقة الجماعية للدفعات'),{},'btn') +
        link('unreconcile-payment',tr('فك ارتباط سند'),{},'btn'),
      tr('تُطابق الدفعة على فاتورة أو أكثر للطرف نفسه، ويمكن رد الرصيد غير المستخدم.'));
    if (exporting) return main;
    const undone = new Set(detached);
    const cross = allocations.some(a=>a.cross);
    return main + panel(tr('حركات المطابقة والرد'),'',table([date,reference,tr('دفعة مقدمة'),invoice,amount,
      ...(cross ? [tr('المبلغ بعملة الفاتورة')] : []),...(mixed || cross ? pricingTitles : []),''],
      allocations.map(a => [E(a.date),ref(a.ref).html,ref(a.source).html,a.invoice ? ref(a.invoice).html : E(tr('رد دفعة مقدمة')),
        ...(mixed || cross ? [denomination(ctx,a.cross ? a.advanceForeign : a.foreign,
          a.advanceAmount ?? a.foreign?.amount ?? a.value).html,
          ...(cross ? [a.invoice ? denomination(ctx,a.foreign,a.invoiceAmount ?? a.foreign?.amount ?? a.value).html : '—'] : []),
          ...pricing(a,M)] : [M(a.value)]),
        undone.has(a.ref) ? E(tr('فُك الارتباط')) :
          a.date > state.closedThrough ? btn(tr('إلغاء'),'void',a.ref,'small danger') : ''])));
  }
  if (view === 'unreconcile-payment') {
    const links = linkedPayments(state);
    const mixed = links.some(r=>r.bill.foreign || r.e.fxAccount || r.allocation?.cross);
    const instruments = links.some(r=>r.cheque || r.withholding);
    const unlinks = new Map((state.collections.unlinks ?? []).map(row=>[row.source,row]));
    const rows = links.map(r => {
      const {e,bill,blocked} = r;
      const undo = unlinks.get(e.ref);
      return [e.date,ref(e.ref),TYPE[e.type],ref(bill.ref),bill.party,
        ...(mixed ? [bill.foreign?.currency ?? base,denomination(ctx,bill.foreign,r.amount),...pricing(r,money)] : [money(r.value)]),
        ...(instruments ? [ref(r.cheque?.ref),money(r.withholding?.tax ?? 0)] : []),
        r.detached ? tr('فُك الارتباط') : blocked ? tr('غير متاح') : tr('مرتبط'),
        ...(unlinks.size ? [ref(undo?.ref),ref(undo?.advance),money(undo?.realized ?? 0)] : []),
        !blocked && !r.detached ? issue('unlink_payment',e.ref) : ''];
    });
    return report([date,reference,tr('النوع'),invoice,party,...(mixed ?
      [tr('عملة الفاتورة'),tr('المبلغ بعملة الفاتورة'),...pricingTitles] : [amount]),
      ...(instruments ? [tr('مرجع الشيك'),bookTitle(tr('الاستقطاع'))] : []),tr('الحالة'),
      ...(unlinks.size ? [tr('فك ارتباط سند'),tr('دفعة مقدمة'),bookTitle(tr('عكس فرق صرف الفاتورة'))] : [])], rows,
      link('payment-reconciliation',tr('الدفعات المقدمة والمطابقة'),{},'btn'),
      tr('فك السند ينشئ دفعة مقدمة بعملة الفاتورة. فك المطابقة يعيد المبلغ إلى الدفعة الأصلية. تبقى حركة البنك ومطابقتها كما هي.'));
  }
  if (view === 'invoice-discounting') return report([date,reference,invoice,bank,due,amount,tr('رسوم التمويل'),remaining],
    loans.map(l => [l.date,ref(l.ref),ref(l.invoice),l.bank,l.dueDate,money(l.value),money(l.fee),money(l.balance),
      l.balance ? issue('finance_repay',l.ref) : '']), issue('invoice_finance'),
    tr('يُثبت التمويل كقرض مستقل عن التحصيل من العميل، وتُخصم الرسوم عند الإيداع.'));
  if (view === 'bank-guarantees') return report([date,reference,bank,party,due,amount,tr('غطاء الضمان'),tr('الحالة')],
    guarantees.map(g => [g.date,ref(g.ref),g.bank,g.party,g.dueDate,money(g.value),money(g.cover),
      g.released ? ref(g.released) : g.dueDate < cutoff ? tr('منتهي') : tr('قائم'),
      bankLink(g)+(g.released ? '' : issue('guarantee_release',g.ref))]), issue('bank_guarantee'),
    tr('يُحجز الغطاء فقط من الحساب النقدي ويعود عند تحرير الضمان.'));
  if (view === 'tax-withholding') {
    const total = key => withheld.reduce((n,r) => n+r[key],0);
    const mixed = withheld.some(w=>w.fxAccount);
    const undone = new Set(detached);
    const showStatus = withheld.some(w=>undone.has(w.ref));
    const headers = [date,reference,invoice,party];
    if (mixed) headers.push(tr('رمز العملة'),amount,tr('الاستقطاع'),tr('صافي المدفوع للمورد'),remaining,tr('سعر الصرف'));
    const column = label => mixed ? bookTitle(label) : label;
    headers.push(column(amount),tr('نسبة الاستقطاع'),column(tr('الاستقطاع')),column(remaining));
    if (showStatus) headers.push(tr('الحالة'));
    const body = report(headers,withheld.map(w => {
      const row = [w.date,ref(w.ref),w.journal?tr('قيد يومية'):ref(w.invoice),w.journal?w.party:docs.get(w.invoice).party];
      if (mixed) row.push(w.paymentCurrency,...[w.paymentAmount,w.paymentTax,w.paymentNet,w.paymentBalance]
        .map(n=>paymentCell(ctx,w,n)),w.paymentFxRate ?? '—');
      return [...row,money(w.amount),w.rate+'%',money(w.tax),money(w.balance),
        ...(showStatus ? [undone.has(w.ref) ? tr('فُك الارتباط') : tr('مرتبط')] : []),
        (w.balance ? issue('remit_tax',w.ref) : '') + btn(tr('شهادة استقطاع'),'acc-collections-certificate',w.ref,'small')];
    }),ctx.eventBtn('pay',tr('سداد'),'primary') +
      link('supplier-withholding-summary',tr('ملخص استقطاع الموردين الشهري'),{},'btn'),
      tr('أدخل النسبة عند سداد المورد. يُقفل المبلغ المستقطع بسند توريد مستقل.'));
    if (exporting) return body;
    const remittances = state.collections.remittances ?? [];
    const vouchers = remittances.length ? panel(tr('سندات توريد الاستقطاع'),tr('المقابل بالريال'),
      table([date,reference,tr('مرجع الحركة'),amount,tr('سعر الصرف'),tr('المقابل بالريال'),
        tr('القيمة الدفترية'),tr('فرق صرف الاستقطاع'),''],remittances.map(r =>
        [E(r.date),ref(r.ref).html,ref(r.transactionRef).html,paymentCell(ctx,r,r.paymentAmount).html,
          E(r.paymentFxRate ?? '—'),M(r.value),M(r.applied),M(r.realized),
          r.date > state.closedThrough ? btn(tr('إلغاء'),'void',r.ref,'small danger') : '']))) : '';
    return ctx.metrics([[tr('الاستقطاع'),ctx.F(total('tax')/moneyScale(state),currencyPrecision(state)),tr('ريال'),'wallet'],
      [tr('تم التوريد'),ctx.F((total('tax')-total('balance'))/moneyScale(state),currencyPrecision(state)),tr('ريال'),'cash'],
      [remaining,ctx.F(total('balance')/moneyScale(state),currencyPrecision(state)),tr('ريال'),'chart']]) + body + vouchers;
  }
  if (view === 'electronic-invoice-register') return report([date,reference,invoice,party,tr('المرجع الإلكتروني'),amount],
    electronic.map(r => [r.date,ref(r.ref),ref(r.invoice),docs.get(r.invoice).party,r.externalRef,money(docs.get(r.invoice).total),
      btn(tr('طباعة الفاتورة'),'acc-invoice',r.invoice,'small')]), issue('electronic_record') +
        link('e-invoicing',tr('الفوترة الإلكترونية السعودية'),{},'btn'),
    tr('اربط الفاتورة بمعرّفها الصادر من النظام الخارجي. لا تُرسل بيانات إلى جهة خارجية.'));
  const type = notices[view];
  const holds = activePurchaseHolds(state,cutoff);
  const rows = reminders.filter(r => r.type === type).map(r => {
    const bill = docs.get(r.invoice);
    return [r.date,ref(r.ref),ref(r.invoice),bill.party,r.dueDate ?? bill.dueDate,money(r.amount),money(bill.balance),
      btn(tr('معاينة'),'acc-collections-preview',r.ref,'small') + bankLink(r) +
      (bill.balance && !holds.has(bill.ref) ? btn(bill.side === 'ar' ? tr('قبض') : tr('سداد'),'settle',bill.ref,'small') : '')];
  });
  return report([date,reference,invoice,party,due,tr('عند الإصدار'),remaining],rows,issue(type),
    tr('يحفظ المستند للمراجعة والطباعة. يُسجّل القبض أو السداد من السند المرتبط بالفاتورة.'));
}

function certificate(ctx,w) {
  const {tr,state,E,M,btn,list,table,dialog} = ctx;
  const bill = state.invoices.find(i=>i.ref===w.invoice);
  const title = tr('شهادة استقطاع');
  const fields = [[w.side==='customer'?tr('العميل'):tr('المورد'),E(w.journal?w.party:bill.party)],
    ...(w.journal?[[tr('المبلغ الخاضع'),M(w.taxable)]]:[[tr('الفاتورة'),E(w.invoice)]]),
    [tr('المرجع'),E(w.ref)],[tr('التاريخ'),E(w.date)],[tr('نسبة الاستقطاع'),E(w.rate+'%')]];
  if (state.collections.detached.includes(w.ref)) fields.push([tr('الحالة'),E(tr('فُك الارتباط'))]);
  const base = baseCurrency(state);
  const amounts = [[base,...[w.amount,w.tax,w.net,w.tax-w.balance,w.balance].map(M)]];
  if (w.fxAccount) {
    fields.push([tr('حساب العملة'),E(w.fxAccount)],[tr('سعر الصرف'),E(w.paymentFxRate+' · '+w.paymentRateRef)]);
    amounts.unshift([E(w.paymentCurrency),...[w.paymentAmount,w.paymentTax,w.paymentNet,w.paymentTax-w.paymentBalance,
      w.paymentBalance].map(n=>E(ctx.F(n / 10 ** w.paymentPrecision,w.paymentPrecision)))]);
  }
  const vouchers = state.collections.remittances.filter(r=>r.transactionRef===w.ref);
  const entries = vouchers.map(r=>[E(r.date),E(r.ref),paymentCell(ctx,r,r.paymentAmount).html,M(r.applied),M(r.realized)]);
  dialog(title,w.ref,`<article class="acc-invoice">
    <div class="rowline"><b>${E(state.name)}</b>${E(tr('نسخة إدارية'))}</div>
    <h2>${E(title)}</h2>${list(fields)}
    ${table([tr('رمز العملة'),w.journal?tr('المبلغ قبل الاستقطاع'):tr('المدفوعات الخاضعة'),tr('الاستقطاع'),w.journal?tr('الصافي'):tr('صافي المدفوع للمورد'),tr('تم التوريد'),tr('الباقي')],amounts)}
    ${entries.length ? table([tr('التاريخ'),tr('مرجع الحركة'),tr('توريد الاستقطاع'),tr('القيمة الدفترية')+' · '+base,
      tr('فرق صرف الاستقطاع')+' · '+base],entries) : ''}
    <p class="caption">${E(tr('الأرصدة حتى {date}',{date:invoiceCutoff(ctx)}))}</p></article>
    <div class="form-foot">${btn(tr('طباعة'),'acc-print','','primary')}</div>`);
}

function bindRemittance(form,ctx,w,accounts,rates) {
  const {tr,F} = ctx;
  const base = baseCurrency(ctx.state);
  const hint = form.querySelector('[data-remit-preview]');
  const wallets = new Map(accounts.map(a=>[a.ref,a]));
  const quotes = new Map(rates.map(r=>[r.ref,r]));
  const show = (control,visible) => {
    control.disabled = control.closest('.field').hidden = !visible;
    control.required = visible;
  };
  function dated(control,rows,date) {
    for (const option of control.options) {
      if (!option.value) continue;
      const row = rows.get(option.value);
      option.hidden = option.disabled = row.date > date.value && !option.selected;
    }
    const chosen = rows.get(control.value);
    return chosen?.date <= date.value ? chosen : undefined;
  }
  function update() {
    const {fxAccount,paymentRateRef,cashAccount,date,amount} = form.elements;
    const wallet = !!fxAccount.value;
    show(cashAccount,!wallet);
    show(paymentRateRef,wallet);
    const account = dated(fxAccount,wallets,date);
    const rate = dated(paymentRateRef,quotes,date);
    const currency = wallet ? w.paymentCurrency : base;
    const precision = wallet ? w.paymentPrecision : currencyPrecision(base);
    const limit = wallet ? w.paymentBalance : w.balance;
    amount.step = amount.min = String(10 ** -precision);
    amount.max = (limit / 10 ** precision).toFixed(precision);
    amount.closest('.field').querySelector('label').textContent = tr('المبلغ')+' · '+currency+' *';
    if (amount.dataset.currency !== currency) {
      amount.dataset.currency = currency;
      amount.value = amount.max;
    }
    const invalid = tr('اختر حساب التوريد وسعر الصرف المطابق لعملة الاستقطاع.');
    fxAccount.setCustomValidity(wallet && !account ? invalid : '');
    paymentRateRef.setCustomValidity(wallet && !rate ? invalid : '');
    const minor = minorUnits(amount.value,precision);
    const allocation = remittanceAllocation(w,minor,wallet);
    amount.setCustomValidity(amount.value && !allocation ?
      tr('راجع دقة مبلغ التوريد والرصيد المتبقي بعملة الاستقطاع.') : '');
    const parts = [tr('الباقي')+' '+F(w.paymentBalance / 10 ** w.paymentPrecision,w.paymentPrecision)+' '+w.paymentCurrency,
      F(w.balance/moneyScale(base),currencyPrecision(base))+' '+base];
    const bookValue = n => F(n/moneyScale(base),currencyPrecision(base))+' '+base;
    if (allocation) parts.push(tr('القيمة الدفترية')+' '+bookValue(allocation.applied));
    if (account) {
      const last = ctx.state.fx.movements.findLast(r=>r.fxAccount===account.ref && r.date<=date.value);
      const before = last?.balance ?? 0;
      parts.push(tr('رصيد العملة')+' '+F(before/1000,precision)+' '+currency);
      if (rate && allocation) {
        const converted = toHalalas(minor,precision,minorUnits(rate.fxRate,6),currencyPrecision(base));
        const after = converted && walletTransfer({units:before,book:last?.book ?? 0,cost:last?.cost ?? 0},
          -minor * 10 ** (3-precision),converted);
        if (!after) amount.setCustomValidity(tr('راجع المبلغ ورصيد حساب العملة.'));
        else parts.push(tr('المقابل بالريال')+' '+bookValue(converted),
          tr('فرق صرف الاستقطاع')+' '+bookValue(allocation.applied - converted),
          tr('فرق صرف الحساب')+' '+bookValue(after.realized),
          tr('الرصيد بعد السند')+' '+F(after.units/1000,precision)+' '+currency);
      }
    }
    hint.textContent = parts.join(' · ');
  }
  form.addEventListener('change',update);
  form.addEventListener('input',update);
  form.addEventListener('draft-restored',update);
  update();
}

function describePrice({tr,F,state},price) {
  const values = pricing(price,n=>F(n/moneyScale(state),currencyPrecision(state))+' '+baseCurrency(state));
  return pricingLabels(tr).map((title,i)=>title+' '+values[i]).join(' · ');
}

function decimal(minor,precision) {
  const digits = String(minor).padStart(precision+1,'0');
  return precision ? digits.slice(0,-precision)+'.'+digits.slice(-precision) : digits;
}

// The operator enters the amount in the advance currency. Only the dated
// conversion and the two book values determine what the invoice can absorb.
function bindAllocation(form,{state,tr,F},advance) {
  const hint = form.querySelector('[data-advance-preview]');
  const base = baseCurrency(state);
  const source = advance.foreign;
  const precision = source?.precision ?? currencyPrecision(base), balance = source?.balance ?? advance.balance;
  const currency = source?.currency ?? base, quotes = state.fx?.rates ?? [];
  const side = advance.side==='ar' ? 'sell' : 'buy';
  const invalid = tr('راجع دقة المبلغ ورصيد الدفعة والفاتورة.');
  const changed = new Set();
  let suggested = '';
  function update(event) {
    // Restoring a draft can replace the edited input nodes after rendering.
    const {date,invoice,amount,invoiceAmount,paymentRateRef,settlementRateRef} = form.elements;
    const bill = state.invoices.find(row=>row.ref===invoice.value);
    const target = bill?.foreign, cross = bill && currency!==(target?.currency ?? base);
    const name = event?.target?.name;
    if (name==='invoice') changed.clear();
    if (event?.type==='draft-restored')
      for (const field of [paymentRateRef,settlementRateRef]) if (field.value) changed.add(field.name);
    if (name==='paymentRateRef' || name==='settlementRateRef') changed.add(name);
    const parts = [tr('الباقي')+' '+F(balance/10**precision,precision)+' '+currency];
    const dated = new Map(quotes.filter(q=>q.date<=date.value && (q.purpose==='market' || q.purpose===side))
      .map(q=>[q.ref,q]));
    function select(field, foreign) {
      const code = cross && foreign?.currency;
      const reset = !event || name==='invoice' || (name==='date' && !changed.has(field.name));
      const initial = reset && code ? advanceRate(quotes,code,advance.side,date.value,undefined,base)?.ref ?? '' : undefined;
      return !!selectQuote(field,dated,code,initial,tr,base) || !code;
    }
    const from = select(paymentRateRef,source);
    const to = select(settlementRateRef,target);
    const valid = bill && matchesAdvance(advance,bill) && bill.date<=date.value && advance.date<=date.value;
    invoice.setCustomValidity(invoice.value && !valid ? tr('راجع تاريخ الفاتورة والطرف والرصيد.') : '');
    const refs = {paymentRateRef:paymentRateRef.value,settlementRateRef:settlementRateRef.value};
    const selectPart=form.elements.installmentNo;
    if (selectPart && (!event || name==='invoice' || event.type==='draft-restored')) {
      if (name==='invoice') selectPart.value='';
      selectPart.closest('.field').hidden=selectPart.disabled=!bill?.paymentSchedule?.length;
      for (const option of selectPart.options) {
        if (!option.value) continue;
        const label=installmentLabel({state,tr,F},bill,Number(option.value),true);
        option.hidden=option.disabled=!label || !installmentLimit(bill,option.value);
        option.textContent=option.disabled?tr('غير متاح')+' · '+option.value:label;
      }
    }
    const cap=bill && installmentLimit(bill,selectPart?.value);
    const max = valid && from && to && maxAdvanceAllocation(advance,bill,quotes,date.value,refs,base,cap);
    amount.max = decimal(max?.amount ?? balance,precision);
    if (name!=='amount' && event?.type!=='draft-restored' && (!amount.value || amount.value===suggested || name==='installmentNo'))
      amount.value = suggested = max ? amount.max : '';
    const minor = minorUnits(amount.value,precision);
    const price = max && minor && minor<=max.amount && crossAdvanceAllocation(advance,bill,minor,quotes,date.value,refs,base);
    amount.setCustomValidity(amount.value && !price ? invalid : '');
    invoiceAmount.closest('.field').hidden = invoiceAmount.disabled = !cross;
    invoiceAmount.value = cross && price ? decimal(price.invoiceAmount,target?.precision ?? currencyPrecision(base)) : '';
    if (cross) {
      const code = target?.currency ?? base;
      invoiceAmount.closest('.field').querySelector('label').textContent = tr('المبلغ بعملة الفاتورة')+' · '+code;
      if (price) parts.push(tr('المبلغ بعملة الفاتورة')+' '+invoiceAmount.value+' '+code);
    }
    if (price) parts.push(describePrice({tr,F,state},price));
    else if (valid && (!from || !to)) parts.push(tr('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.'));
    else if (valid && (!max || amount.value)) parts.push(invalid);
    hint.textContent = parts.join(' · ');
  }
  for (const event of ['input','change','draft-restored']) form.addEventListener(event,update);
  update();
}

function bindAdvance(form,ctx,advance,accounts) {
  const {state,tr,F} = ctx;
  const hint = form.querySelector('[data-advance-preview]');
  const wallets = new Map(accounts.map(row=>[row.ref,row]));
  const base = baseCurrency(state);
  const bookValue = n=>F(n/moneyScale(base),currencyPrecision(base))+' '+base;
  const invalid = tr('راجع عملة الدفعة وحسابها وسعر الصرف.');
  const invalidAmount = tr('راجع دقة المبلغ ورصيد الدفعة والفاتورة.');
  const f = advance?.foreign;
  function update(event) {
    const {fxAccount,paymentRateRef,cashAccount,date,amount,direction} = form.elements;
    const name = event?.target?.name;
    const wallet = wallets.get(fxAccount?.value);
    const currency = f?.currency ?? wallet?.currency ?? base;
    const precision = f?.precision ?? wallet?.precision ?? currencyPrecision(base);
    const factor = 10 ** precision;
    const parts = [];
    amount.step = amount.min = String(1/factor);
    amount.closest('.field').querySelector('label').textContent = tr('المبلغ')+' · '+currency+' *';
    amount.setCustomValidity('');
    if (f) {
      amount.max = decimal(f.balance,precision);
      parts.push(tr('الباقي')+' '+F(f.balance/factor,precision)+' '+currency);
    }
    const minor = minorUnits(amount.value,precision);
    const allocation = advance && advanceAllocation(advance,null,minor);
    if (amount.value && (!minor || (advance && !allocation))) amount.setCustomValidity(invalidAmount);
    const incoming = advance ? advance.side==='ap' : direction.value==='ar';
    const purpose = incoming ? 'sell' : 'buy';
    const rates = new Map(state.fx.rates.filter(q=>q.date<=date.value &&
      (q.purpose==='market' || q.purpose===purpose)).map(q=>[q.ref,q]));
    const currencies = new Set([...rates.values()].map(q=>q.currency));
    const allowed = a=>a && a.date<=date.value && currencies.has(a.currency) &&
      (!f || (f.currency===a.currency && f.precision===a.precision));
    for (const option of fxAccount.options) {
      if (!option.value) continue;
      option.hidden = option.disabled = option.value!==fxAccount.value && !allowed(wallets.get(option.value));
    }
    if (cashAccount) {
      cashAccount.closest('.field').hidden = cashAccount.disabled = !!fxAccount.value;
      cashAccount.required = !fxAccount.value;
    }
    const valid = allowed(wallet) && (!advance || advance.date<=date.value);
    fxAccount.setCustomValidity((f || fxAccount.value) && !valid ? invalid : '');
    const reset = !event || ['fxAccount','direction'].includes(name);
    const rate = selectQuote(paymentRateRef,rates,wallet?.currency,reset ? '' : undefined,tr,base);
    hint.hidden = !f && !fxAccount.value;
    if (advance && allocation) parts.push(tr('القيمة الدفترية')+' '+bookValue(allocation.value));
    if (!hint.hidden && (!valid || !rate)) parts.push(invalid);
    if (valid && rate) {
      const last = state.fx.movements.findLast(m=>m.fxAccount===wallet.ref && m.date<=date.value);
      const before = {units:last?.balance ?? 0,book:last?.book ?? 0,cost:last?.cost ?? 0};
      parts.push(tr('رصيد العملة')+' '+F(before.units/1000,precision)+' '+currency);
      if (minor && (!advance || allocation)) {
        const converted = toHalalas(minor,precision,rate,currencyPrecision(base));
        const after = converted && walletTransfer(before,(incoming ? 1 : -1)*minor*10**(3-precision),converted);
        if (!after) {
          const warning = tr('راجع المبلغ ورصيد حساب العملة.');
          amount.setCustomValidity(warning);
          parts.push(warning);
        } else {
          parts.push(tr('المقابل بالريال')+' '+bookValue(converted));
          if (advance) parts.push(tr('فرق صرف الدفعة')+' '+bookValue(incoming ?
            converted-allocation.value : allocation.value-converted));
          parts.push(tr('فرق صرف الحساب')+' '+bookValue(after.realized),
            tr('تغير الفرق غير المحقق')+' '+bookValue(after.revaluation),
            tr('الرصيد بعد السند')+' '+F(after.units/1000,precision)+' '+currency);
        }
      }
    }
    hint.textContent = parts.join(' · ');
  }
  for (const event of ['input','change','draft-restored']) form.addEventListener(event,update);
  update();
}

export function open(ctx, action, source) {
  const { state, tr, E, M, TYPE, btn, df, sf, tf, nf, dialog, formHTML, defaultDate, newRef, noteField } = ctx;
  const base = baseCurrency(state);
  const type = action.slice('acc-collections-'.length);
  const original = state.events.find(e => e.ref === source);
  const c = state.collections;
  if (type === 'certificate') return certificate(ctx,c.withheld.find(row=>row.ref===source));
  if (type === 'batch') {
    const cutoff = invoiceCutoff(ctx);
    const proposals = proposedMatches(state,false,cutoff).slice(0,100);
    const mixed = proposals.some(row=>row.currency);
    const cross = proposals.some(row=>row.invoiceCurrency);
    const rates = new Map((state.fx?.rates ?? []).map(q=>[q.ref,q.fxRate]));
    const ref = newRef('MATCH');
    const rows = proposals.map((r,i) => {
      const value = JSON.stringify({ref:ref+'-'+(i+1), invoice:r.invoice, transactionRef:r.transactionRef, amount:r.amount,
        ...(r.currency && {currency:r.currency,precision:r.precision}),
        ...(r.invoiceCurrency && {invoiceAmount:r.invoiceAmount,invoiceCurrency:r.invoiceCurrency,
          invoicePrecision:r.invoicePrecision,paymentRateRef:r.paymentRateRef,settlementRateRef:r.settlementRateRef})});
      return [`<label><input type="checkbox" data-match value="${E(value)}"> ${E(r.party)}</label>`,
        E(r.transactionRef),E(r.invoice),mixed ? denomination(ctx,r,r.amount).html : M(r.amount),
        ...(cross ? [invoiceCell(ctx,r).html,E(quoteLabel(rates,r.paymentRateRef)),E(quoteLabel(rates,r.settlementRateRef))] : [])];
    });
    const table = ctx.table([tr('الطرف'),tr('دفعة مقدمة'),tr('الفاتورة'),tr('المبلغ'),
      ...(cross ? [tr('المبلغ بعملة الفاتورة'),tr('سعر صرف الدفعة'),tr('سعر صرف الفاتورة')] : [])],rows);
    dialog(tr('مراجعة المطابقات'),state.name,formHTML(action,[
      { ...df('date',tr('تاريخ الحركة'),cutoff), readOnly:true },
    ], `<p class="caption">${E(tr('اختر من حركة واحدة إلى 100 حركة للمطابقة.'))}</p>${table}`+
      (mixed ? '<p class="callout" data-batch-preview hidden aria-live="polite"></p>' : '')));
    const form = document.getElementById(action);
    const submit = form.querySelector('button[type=submit]');
    submit.disabled = true;
    form.onchange = () => {
      const entries = selectedMatches(form);
      const totals = entries.length && priceMatches(state,entries,cutoff);
      submit.disabled = !totals;
      if (!mixed) return;
      const hint = form.querySelector('[data-batch-preview]');
      hint.hidden = !entries.length;
      hint.textContent = totals ? describePrice(ctx,totals) : tr('راجع دقة المبلغ ورصيد الدفعة والفاتورة.');
    };
    form.addEventListener('draft-restored',form.onchange);
    return;
  }
  if (type === 'preview') {
    const r = c.reminders.find(row => row.ref === source);
    const bill = state.invoices.find(i => i.ref === r.invoice);
    const notice = state.setup.find(row => row.ref === original.noticeType);
    const lines = [[tr('المرجع'), E(r.ref)], [tr('التاريخ'), E(r.date)], [tr('الطرف'),E(bill.party)],
      [tr('الفاتورة'),E(bill.ref)],[tr('تاريخ الاستحقاق'),E(r.dueDate ?? bill.dueDate)],
      [tr('عند الإصدار'),M(r.amount)],[tr('الباقي'),M(bill.balance)]];
    const account=state.bankDirectory?.accounts.find(a=>a.ref===r.bankAccountRef);
    if (account) lines.push([tr('حساب مصرفي'),E([account.accountName,account.bank,account.currency].join(' · '))]);
    dialog(TYPE[r.type],state.name,`<article class="acc-invoice">
      <div class="rowline"><b>${E(state.name)}</b>${E(base)}</div>
      <h2>${E(TYPE[r.type])}</h2>${ctx.list(lines)}
      ${notice ? `<h3>${E(notice.name)}</h3><p>${E(notice.note)}</p>` : ''}<p>${E(original.note)}</p></article>
      <div class="form-foot">${btn(tr('طباعة'),'acc-print','','primary')}</div>`);
    return;
  }
  let date = defaultDate(type);
  if (original && original.date > date) date = original.date;
  const fromInvoice = source && ['payment_request','payment_order','dunning','invoice_finance','electronic_record'].includes(type);
  if (fromInvoice && type==='dunning') date = invoiceCutoff(ctx);
  const fields = [df('date',tr('تاريخ الحركة'),date),tf('ref',tr('رقم المستند'),newRef(type))];
  const advance = c.advances.find(row=>row.ref===source);
  let extra = '';
  if (source && !fromInvoice) fields.push({ ...tf('transactionRef',tr('مرجع الحركة'),source),readOnly:true });
  if (type === 'advance')
    fields.push(sf('direction',tr('النوع'),[['ar',tr('قبض من عميل')],['ap',tr('دفع لمورد')],['employee',tr('سلفة موظف')]]));
  if (type === 'advance' || type === 'bank_guarantee')
    fields.push({ ...tf('party', tr('الطرف')), partyType: type });
  if (['invoice_finance','allocate_advance','electronic_record',...Object.values(notices)].includes(type)) {
    const invoices = eligible(state,type,invoiceCutoff(ctx),source).filter(i=>!fromInvoice || i.ref===source);
    if (!invoices.length) {
      dialog(TYPE[type],state.name,ctx.empty(tr('لا توجد فاتورة مؤهلة'),tr('راجع تاريخ الفاتورة والطرف والرصيد.')));
      return;
    }
    const matching = type==='allocate_advance';
    if (matching) invoices.sort((a,b) =>
      Number(a.foreign?.currency!==advance.foreign?.currency)-Number(b.foreign?.currency!==advance.foreign?.currency)
      || (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date));
    fields.push({ ...sf('invoice',tr('الفاتورة'), invoices.map(i => [i.ref,
      i.ref+' · '+i.party+' · '+(type==='allocate_advance' && i.foreign
        ? ctx.F(i.foreign.balance/10**i.foreign.precision,i.foreign.precision)+' '+i.foreign.currency
        : ctx.F((type === 'electronic_record' ? i.total : type === 'dunning' ? overdueAmount(i,date) : i.balance)/moneyScale(base),currencyPrecision(base))+(matching ? ' '+base : ''))]),
      invoices.length === 1 ? invoices[0].ref : ''), full:true });
    if (matching) {
      fields.push(...installmentField(state,sf,tr,invoices,true));
      const options = (state.fx?.rates ?? []).filter(r=>r.purpose==='market' ||
        r.purpose===(advance.side==='ar' ? 'sell' : 'buy'))
        .map(r=>[r.ref,[r.currency,r.fxRate,r.date,r.ref].join(' · ')]).reverse();
      fields.push(sf('paymentRateRef',tr('سعر صرف الدفعة'),options,'',false,tr('ريال لكل وحدة')),
        sf('settlementRateRef',tr('سعر صرف الفاتورة'),options,'',false,tr('ريال لكل وحدة')));
      extra = '<p class="callout" data-advance-preview aria-live="polite"></p>';
    }
  }
  if (type === 'unlink_payment') {
    fields.push({ ...tf('invoice',tr('الفاتورة'),original.invoice),readOnly:true });
    const r = linkedPayments(state).find(row=>row.e.ref===source);
    const message = original.type==='allocate_advance'
      ? tr('يعود المبلغ إلى الدفعة المقدمة الأصلية دون إنشاء دفعة جديدة.')+' '+original.transactionRef
      : tr('تُنشأ دفعة مقدمة بعملة الفاتورة، وتبقى حركة البنك ومطابقتها كما هي.');
    extra = '<div class="callout">'+E(message)+'<br>'+denomination(ctx,r.bill.foreign,r.amount).html+
      ' · '+E(tr('القيمة الدفترية'))+' '+M(r.value)+' '+base+' · '+E(tr('المبلغ المطبق'))+' '+M(r.applied)+
      ' '+base+' · '+E(tr('عكس فرق صرف الفاتورة'))+' '+M(-r.realized || 0)+' '+base+'</div>';
    if (r.allocation?.cross)
      extra += '<p class="caption">'+E(tr('دفعة مقدمة'))+' · '+
        denomination(ctx,r.allocation.advanceForeign,r.allocation.advanceAmount).html+'</p>';
    if (r.cheque)
      extra += '<p class="callout">'+E(tr('يبقى الشيك مرتبطًا بسند الصرف وتُحفظ حالة مطابقته البنكية.'))+
        ' '+E(r.cheque.ref)+' · '+E(r.cheque.chequeNo)+'</p>';
    if (r.withholding)
      extra += '<p class="callout">'+E(tr('تعود قيمة السند قبل الاستقطاع إلى الدفعات المقدمة. تبقى سجلات الاستقطاع والتوريد محفوظة.'))+
        '<br>'+E(tr('الاستقطاع'))+' '+M(r.withholding.tax)+' '+base+' · '+E(tr('تم التوريد'))+' '+
        M(r.withholding.tax-r.withholding.balance)+' '+base+'</p>';
  }
  if (type === 'electronic_record') fields.push(tf('externalRef',tr('المرجع الإلكتروني')));
  if (['invoice_finance','bank_guarantee'].includes(type)) fields.push(tf('bank',tr('البنك')),df('dueDate',tr('تاريخ الاستحقاق')));
  const withholding = type === 'remit_tax' && c.withheld.find(w=>w.ref===source);
  const f = (type==='refund_advance' || type==='allocate_advance') && advance?.foreign;
  const foreignAdvance = (type==='advance' && state.fx?.accounts.length) || (type==='refund_advance' && f);
  let wallets = [];
  if (foreignAdvance) {
    wallets = state.fx.accounts.filter(a=>!f || (a.currency===f.currency && a.precision===f.precision));
    const initial = f ? (wallets.find(a=>a.ref===advance.fxAccount) ?? wallets[0])?.ref : '';
    const options = state.fx.rates.filter(r=>!f || r.currency===f.currency)
      .map(r=>[r.ref,[r.currency,r.fxRate,r.date,r.ref].join(' · ')]).reverse();
    fields.push({...sf('fxAccount',tr('حساب العملة'),wallets.map(a=>[a.ref,[a.currency,a.fxName,a.ref].join(' · ')]),
      initial,!!f),...(!f && {emptyLabel:baseOption(tr,base,true)})},
      sf('paymentRateRef',tr('سعر صرف الدفعة'),options,'',!!f,tr('ريال لكل وحدة')));
    extra = '<p class="callout" data-advance-preview aria-live="polite"></p>';
  }
  let accounts, rates;
  if (withholding?.fxAccount) {
    accounts = state.fx.accounts.filter(a=>a.currency===withholding.paymentCurrency && a.precision===withholding.paymentPrecision);
    rates = state.fx.rates.filter(r=>r.currency===withholding.paymentCurrency && ['buy','market'].includes(r.purpose)).reverse();
    fields.push({...sf('fxAccount',tr('حساب العملة'),accounts.map(a=>[a.ref,[a.currency,a.fxName,a.ref].join(' · ')]),'',false),
      emptyLabel:baseOption(tr,base)},
    sf('paymentRateRef',tr('سعر صرف التوريد'),rates.map(r=>[r.ref,[r.currency,r.fxRate,r.date,r.ref].join(' · ')])));
    extra = '<p class="callout" data-remit-preview aria-live="polite"></p>';
  }
  if (['advance','allocate_advance','refund_advance','finance_repay','invoice_finance','bank_guarantee','remit_tax'].includes(type)) {
    const limit = f?.balance ?? [...c.advances,...c.loans,...c.withheld].find(r => r.ref === source)?.balance;
    const digits = f?.precision ?? currencyPrecision(base), factor = 10 ** digits;
    fields.push({ ...nf('amount',f ? tr('المبلغ')+' · '+f.currency : tr('المبلغ (ريال)'),
      limit && type !== 'allocate_advance' ? (limit/factor).toFixed(digits) : '',String(1/factor),1/factor),
      max:limit ? limit/factor : undefined });
    if (type==='allocate_advance') fields.push({...tf('invoiceAmount',tr('المبلغ بعملة الفاتورة'),'',false), readOnly:true});
  }
  if (type === 'bank_guarantee') fields.push(nf('cover',tr('غطاء الضمان'),'0'));
  if (type === 'invoice_finance') fields.push(nf('fee',tr('رسوم التمويل'),'0'));
  if (!f && ['advance','refund_advance','finance_repay','invoice_finance','bank_guarantee','guarantee_release','remit_tax'].includes(type))
    fields.push(sf('cashAccount',tr('حساب نقدي'),state.chartOfAccounts.filter(a=>a.cash)
      .map(a => [a.code,a.code+' · '+a.name]),state.accountingSettings.cashAccount));
  const profiles=['payment_request','payment_order','bank_guarantee'].includes(type)?
    (state.bankDirectory?.accounts || []).filter(a=>a.isCompanyAccount && !a.disabled &&
      (type!=='bank_guarantee' || a.cashAccount)):[];
  if (profiles.length) fields.push(sf('bankAccountRef',tr('حساب مصرفي'),
    profiles.map(a=>[a.ref,[a.accountName,a.bank,a.currency].join(' · ')]),
    profiles.find(a=>a.isDefault && a.date<=date)?.ref || '',false));
  fields.push(...setupFields(type,ctx),noteField(type === 'unlink_payment'));
  dialog(TYPE[type],state.name,formHTML(action,fields,extra));
  if (profiles.length) {
    const form=document.getElementById(action).elements;
    const syncAccount=()=>{
      for (const opt of form.bankAccountRef.options)
        opt.disabled=profiles.find(a=>a.ref===opt.value)?.date>form.date.value;
      if (form.bankAccountRef.selectedOptions[0]?.disabled) form.bankAccountRef.value='';
      if (type!=='bank_guarantee') return;
      const account=profiles.find(a=>a.ref===form.bankAccountRef.value);
      form.bank.readOnly=!!account;
      if (account) {
        form.bank.value=account.bank;
        form.cashAccount.value=account.cashAccount;
      }
    };
    form.bankAccountRef.addEventListener('change',syncAccount);
    form.date.addEventListener('change',syncAccount);
    if (type==='bank_guarantee') form.cashAccount.addEventListener('change',()=>{
      form.bankAccountRef.value='';
      form.bank.readOnly=false;
    });
    syncAccount();
  }
  if (type==='allocate_advance') bindAllocation(document.getElementById(action),ctx,advance);
  if (foreignAdvance) bindAdvance(document.getElementById(action),ctx,advance,wallets);
  if (withholding?.fxAccount) bindRemittance(document.getElementById(action),ctx,withholding,accounts,rates);
}
function selectedMatches(form) {
  return [...form.querySelectorAll('[data-match]:checked')].map(box => JSON.parse(box.value));
}
export function payload(form, raw) {
  if (form.id === 'acc-collections-batch') {
    const entries = selectedMatches(form);
    return reconcilePayments(raw.date, entries);
  }
  const event = {...raw,type:form.id.slice('acc-collections-'.length)};
  if (event.installmentNo) event.installmentNo=Number(event.installmentNo);
  else delete event.installmentNo;
  if (event.type === 'advance') {
    if (event.direction==='employee') Object.assign(event,{direction:'ap',employee:true});
    Object.assign(event,collectDimensions(raw));
    for (const key of Object.keys(event)) if (key.startsWith(dimensionPrefix)) delete event[key];
  }
  return ['event',{event}];
}

export { menu };
