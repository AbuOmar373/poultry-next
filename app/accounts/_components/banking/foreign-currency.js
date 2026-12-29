import { minorUnits, toHalalas } from '../../../../public/invoice-currency.js';
import { chequeDates } from '../../../../public/cheque-dates.js';
import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';
import { currencyRequest } from '../../_api/banking.js';
import { invoiceCutoff, invoiceSide } from '../parties/statements.js';
import { activePurchaseHolds } from '../parties/matching.js';
import { allocationCells, allocationEvent, allocationField, allocationHeads } from './allocations.js';

export function types(tr) {
  return {
    fx_account: tr('فتح حساب عملة أجنبية'),
    fx_rate: tr('تسجيل سعر صرف'),
    fx_buy: tr('شراء عملة أجنبية'),
    fx_sell: tr('بيع عملة أجنبية'),
    fx_revalue: tr('إعادة تقييم العملة'),
    fx_clearance: tr('مطابقة حركة عملة أجنبية'),
  };
}

const purposes = tr => ({
  market: tr('عام وإعادة تقييم'), buy: tr('شراء فقط'), sell: tr('بيع فقط'),
});

const label = a => a.currency + ' · ' + a.fxName;
const compatible = (r, a, type) =>
  r.currency === a.currency && (r.purpose === 'market' || type === 'fx_' + r.purpose);
const amount = (ctx, units, precision) =>
  '<bdi dir="ltr" class="num">' + ctx.E(ctx.F(units / 1000, precision)) + '</bdi>';

// This is only a preview. The server recomputes the value from the linked
// quote and history, including backdated sales, before committing a journal.
function equivalent(units, rate, state) {
  const micros = minorUnits(rate, 6);
  return micros && toHalalas(units, 3, micros, currencyPrecision(state));
}

function syncWindow({state,month,today}) {
  const current = today?.() ?? new Date().toISOString().slice(0,10);
  const period = month ?? state.month ?? current.slice(0,7);
  const [year,number] = period.split('-').map(Number);
  const end = new Date(Date.UTC(year,number,0)).toISOString().slice(0,10);
  const max = current < end ? current : end;
  const afterClose = state.closedThrough ?
    new Date(Date.parse(state.closedThrough) + 86400000).toISOString().slice(0,10) : '';
  const earliest = state.fx.accounts.map(a => a.date).sort()[0];
  const min = [period + '-01',state.start,afterClose,earliest].filter(Boolean).sort().at(-1);
  return state.fx.accounts.length && min <= max ? {min,max} : null;
}

function syncStatus({state,tr,E}) {
  const status = state.exchangeRates;
  if (!status) return '';
  const text = [
    tr('مصدر السعر') + ' · ' + (status.provider ?? 'Frankfurter'),
    tr('المزامنة اليومية') + ' · ' + (status.enabled ? tr('مفعّلة') : tr('متوقفة')),
  ];
  for (const [name,timestamp] of [[tr('آخر مزامنة ناجحة'),status.lastSync],[tr('آخر محاولة'),status.lastAttempt]]) {
    if (!timestamp || !Number.isFinite(Date.parse(timestamp))) continue;
    const utc = new Date(timestamp).toISOString().slice(0,16).replace('T',' ');
    text.push(name + ' · ' + utc + ' UTC');
  }
  if (status.failed) text.push(tr('تعذرت المزامنة. أعد المحاولة أو سجّل السعر يدويًا.'));
  if (status.missing?.length) text.push(tr('عملات بلا سعر منشور') + ' · ' + status.missing.join('، '));
  return '<div class="callout' + (status.failed || status.missing?.length ? ' warning' : '') +
    '">' + text.map(E).join('<br>') + '</div>';
}

function syncActions(ctx) {
  const { state, tr, btn } = ctx;
  return (syncWindow(ctx) ? btn(tr('مزامنة أسعار الصرف'),'acc-fx-sync','','primary') : '') +
    (state.exchangeRates ? btn(tr('المزامنة اليومية'),'acc-fx-schedule','','small') : '');
}

export function exchangeSettings(ctx) {
  const { state, tr, panel, link, list, btn } = ctx;
  const policy = state.professional?.find(row => row.kind === 'policy');
  const currencies = [...new Set(state.fx.accounts.map(a => a.currency))].join(' · ');
  const heading = [tr('العملة الأساسية') + ' · ' + baseCurrency(state), currencies].filter(Boolean).join(' — ');
  return panel(tr('المزامنة اليومية'), heading,
    syncStatus(ctx) || ctx.E(tr('تُدخل الأسعار يدويًا. يحتفظ كل مستند بمرجع السعر الذي اختير عند تسجيله.')),
    syncActions(ctx) + link('exchange-rates', tr('أسعار الصرف'), {}, 'btn small') +
      link('currencies', tr('حسابات العملات الأجنبية'), {}, 'btn small')) +
    panel(tr('منع الترحيل بأسعار صرف قديمة'), '',
      list([[tr('أقصى عمر لسعر الصرف بالأيام'), policy?.enforceFreshRates ? policy.staleDays : tr('غير مفعّل')]]),
      btn(tr('تعديل'), 'acc-policy-policy', '', 'small', 'edit'));
}

function rateList(ctx, exporting) {
  const { state, view, tr, csv, table, panel, btn, E, refText, link } = ctx;
  const purpose = purposes(tr);
  const rows = state.fx.rates.slice().reverse();
  const heads = [tr('التاريخ'), tr('المرجع'), tr('رمز العملة'), tr('الاستخدام'), tr('ريال لكل وحدة')];
  const sources = state.exchangeRates || rows.some(r => r.provider);
  if (sources) heads.push(tr('مصدر السعر'),tr('تاريخ النشر'));
  if (exporting) return csv(view, heads, rows.map(r => [r.date, r.ref, r.currency, purpose[r.purpose], r.fxRate,
    ...(sources ? [r.provider || tr('إدخال يدوي'),r.sourceDate || ''] : [])]));
  const note = sources ? tr('تُحفظ الأسعار المسجلة ولا تتغير مراجع المستندات السابقة.') :
    tr('تُدخل الأسعار يدويًا. يحتفظ كل مستند بمرجع السعر الذي اختير عند تسجيله.');
  return panel(tr('أسعار الصرف'),note,
    syncStatus(ctx) + table(heads, rows.map(r => [refText(r.date), btn(r.ref, 'detail', r.ref, 'small ghost'),
      refText(r.currency), E(purpose[r.purpose]), refText(r.fxRate),
      ...(sources ? [E(r.provider || tr('إدخال يدوي')),r.sourceDate ? refText(r.sourceDate) : '—'] : [])])),
    syncActions(ctx) +
    (state.fx.accounts.length ? btn(tr('تسجيل سعر صرف'), 'acc-fx-rate', '', 'primary', 'plus') : '') +
      link('currencies', tr('حسابات العملات الأجنبية'), {}, 'btn small'));
}

function holdings(ctx, exporting) {
  const { state, tr, E, M, view, csv, btn, table, panel, link, refText } = ctx;
  const { accounts, rates } = state.fx;
  const hasReceipts = state.fx.movements.some(row => row.units > 0 && row.type !== 'fx_buy');
  const heads = [tr('حساب العملة'), tr('المرجع'), tr('رمز العملة'), tr('رصيد العملة'),
    hasReceipts ? tr('تكلفة الرصيد') : tr('تكلفة الشراء'), tr('القيمة الدفترية'), tr('فرق محقق'), tr('فرق غير محقق')];
  if (exporting) return csv(view, heads, accounts.map(a => [a.fxName, a.ref, a.currency, a.units / 1000,
    a.cost / moneyScale(state), a.book / moneyScale(state), a.realized / moneyScale(state), a.unrealized / moneyScale(state)]));
  const rows = accounts.map(a => {
    let tools = btn(tr('سعر الصرف'), 'acc-fx-rate', a.currency, 'small');
    if (rates.some(r => compatible(r, a, 'fx_buy'))) tools += btn(tr('شراء'), 'acc-fx-buy', a.ref, 'small');
    if (a.units && rates.some(r => compatible(r, a, 'fx_sell'))) tools += btn(tr('بيع'), 'acc-fx-sell', a.ref, 'small');
    tools += btn(tr('استيراد كشف البنك'),'acc-statement','fx:' + a.ref,'small','upload');
    tools += btn(tr('إضافة حركات كشف البنك'),'acc-feed-statement','fx:' + a.ref,'small','plus');
    return [link('currency-ledger', a.fxName, { fxAccount: a.ref }), btn(a.ref, 'detail', a.ref, 'small ghost'),
      refText(a.currency), amount(ctx, a.units, a.precision), M(a.cost), M(a.book), M(a.realized),
      M(a.unrealized), `<div class="actions">${tools}</div>`];
  });
  const sum = key => accounts.reduce((n, row) => n + row[key], 0);
  return panel(tr('حسابات العملات الأجنبية'),
    tr('افتح حسابًا وسجّل سعر الصرف، ثم اختر الشراء أو البيع. تظهر القيم المحاسبية بالريال.'),
    table([...heads, ''], rows, { total: [E(tr('الإجمالي')), '', '', '', ...['cost', 'book', 'realized', 'unrealized'].map(k => M(sum(k))), ''] }),
    btn(tr('فتح حساب عملة أجنبية'), 'acc-fx-account', '', 'primary', 'plus') +
      link('foreign-invoices', tr('الفواتير بالعملات الأجنبية'), {}, 'btn small') +
      link('exchange-rate-revaluation', tr('إعادة تقييم العملات'), {}, 'btn small') +
      link('general-ledger', tr('دفتر الأستاذ العام'), { account: 'FX1', from: state.start.slice(0, 7) }, 'btn small'));
}

function ledger(ctx, exporting) {
  const { state, tr, E, M, view, csv, params, btn, table, panel, link, refText, TYPE } = ctx;
  const accounts = new Map(state.fx.accounts.map(a => [a.ref, a]));
  const rates = new Map(state.fx.rates.map(r => [r.ref, r]));
  const selected = params.get('fxAccount') || '';
  const rows = state.fx.movements.filter(row => !selected || selected === row.fxAccount);
  const settlements = rows.some(row => row.invoice);
  const remittances = rows.some(row => row.type === 'remit_tax');
  const reclassified = new Map((state.collections?.unlinks ?? []).map(row=>[row.source,row.advance]));
  const advances = rows.some(row => row.type === 'advance' || row.type === 'refund_advance' || reclassified.has(row.ref));
  const equivalents = settlements || remittances || advances;
  const sources = new Map(state.fx.settlements.map(s => [s.ref,s]));
  const refunds = new Map((state.collections?.allocations ?? []).filter(a => !a.invoice).map(a => [a.ref,a]));
  const detached = new Set(state.collections?.detached);
  const heads = [tr('التاريخ'), tr('المرجع'), tr('حساب العملة'), tr('العملية'), tr('سعر الصرف'),
    tr('حركة العملة'), tr('رصيد العملة'), tr('حركة الريال'), tr('القيمة الدفترية'),
    equivalents ? tr('فرق صرف الحساب') : tr('فرق محقق'), tr('تغير الفرق غير المحقق')];
  if (equivalents) heads.push(tr('المقابل بالريال'));
  if (remittances) heads.push(tr('فرق صرف الالتزام'));
  if (advances) heads.push(tr('مرجع الدفعة المقدمة'),tr('فرق صرف الدفعة المقدمة'));
  if (settlements) heads.push(tr('الفاتورة'), tr('عملة الفاتورة'), tr('المبلغ بعملة الفاتورة'), tr('سعر صرف السداد'),
    tr('فرق صرف الفاتورة'), tr('عملة السداد'), tr('إجمالي السداد'), tr('الاستقطاع بعملة السداد'), tr('صافي السداد'));
  function details(row) {
    const cells = [];
    const blank = exporting ? '' : '—';
    const money = value => value == null ? blank : exporting ? value / moneyScale(state) : M(value);
    const units = (n, digits) => exporting ? n / 10 ** digits : E(ctx.F(n / 10 ** digits,digits));
    const text = value => exporting ? value : E(value);
    if (equivalents) cells.push(money(row.equivalent));
    if (remittances) cells.push(row.type === 'remit_tax' ? money(row.invoiceDifference) : blank);
    if (advances) {
      const refund = refunds.get(row.ref);
      const ref = refund?.source ?? (row.type === 'advance' ? row.ref : reclassified.get(row.ref));
      cells.push(ref ? exporting ? ref : btn(ref,'detail',ref,'small ghost') : blank,
        refund ? money(refund.realized ?? row.invoiceDifference) : blank);
    }
    if (!settlements) return cells;
    const s = sources.get(row.ref);
    if (!s) return cells.concat(Array(9).fill(blank));
    const unlinked = detached.has(s.ref);
    return cells.concat([
      unlinked ? text(tr('فُك الارتباط')) : exporting ? s.invoice : btn(s.invoice,'detail',s.invoice,'small ghost'),
      text(s.currency),units(s.amount,s.precision),text(s.fxRate),money(unlinked ? 0 : s.realized),text(s.paymentCurrency),
      units(s.paymentAmount,s.paymentPrecision),units(s.paymentTax,s.paymentPrecision),units(s.paymentNet,s.paymentPrecision),
    ]);
  }
  const cheques = new Map((state.banking?.cheques ?? []).filter(c => c.fxAccount).map(c => [c.paymentRef, c]));
  const withParts = rows.some(row => row.allocations?.length);
  const clearanceHeads = [...(withParts ? allocationHeads(tr) : []), tr('تاريخ المطابقة'),tr('مرجع المطابقة')];
  function cells(row) {
    if (!withParts) return [];
    const precision = accounts.get(row.fxAccount).precision;
    return allocationCells(ctx, row, Math.abs(row.units) / 10 ** (3 - precision), precision, exporting);
  }
  function action(row) {
    const clearance = row.clearance;
    if (clearance) return '<div class="actions">' + btn(clearance.ref,'detail',clearance.ref,'small ghost') +
      (!row.allocations?.length && clearance.date > (state.closedThrough || '')
        ? btn(tr('إلغاء المطابقة'),'void',clearance.ref,'small danger') : '') + '</div>';
    if (!row.units) return '—';
    const cheque = cheques.get(row.ref);
    if (cheque && state.mode === 'live' && ctx.today?.() < cheque.chequeDate) return E(tr('قيد المطابقة'));
    return cheque ? btn(tr('مطابقة'),'acc-banking-clear',cheque.ref,'small')
      : btn(tr('مطابقة'),'acc-fx-clear',row.ref,'small');
  }
  if (exporting) return csv(view, [...heads, tr('مرجع سعر الصرف'), tr('حساب نقدي'), ...clearanceHeads], rows.map(row => [
    row.date, row.ref, label(accounts.get(row.fxAccount)), TYPE[row.type], rates.get(row.rateRef).fxRate,
    row.units / 1000, row.balance / 1000, row.cash / moneyScale(state), row.book / moneyScale(state), row.realized / moneyScale(state), row.revaluation / moneyScale(state),
    ...details(row),
    row.rateRef, row.cashAccount || '',...cells(row),row.clearance?.date ?? '',row.clearance?.ref ?? '',
  ]));
  const picker = `<label class="caption">${E(tr('حساب العملة'))}
    <select class="select-top" data-acc-filter="fxAccount"><option value="">${E(tr('جميع الحسابات'))}</option>
    ${selected && !accounts.has(selected) ? `<option selected value="${E(selected)}">${E(tr('غير متاح'))}</option>` : ''}
    ${[...accounts.values()].map(a => `<option value="${E(a.ref)}" ${a.ref === selected ? 'selected' : ''}>${E(label(a) + ' · ' + a.ref)}</option>`).join('')}
    </select></label>`;
  const wallet = selected ? accounts.get(selected) : accounts.size === 1 ? state.fx.accounts[0] : null;
  return panel(tr('دفتر العملات'), tr('من بداية التسجيل حتى نهاية الشهر'),
    table([...heads,...clearanceHeads], rows.map(row => {
      const a = accounts.get(row.fxAccount);
      const clearance = row.clearance;
      return [refText(row.date), btn(row.ref, 'detail', row.ref, 'small ghost'), E(label(a)), E(TYPE[row.type]),
        btn(rates.get(row.rateRef).fxRate, 'detail', row.rateRef, 'small ghost'),
        amount(ctx, row.units, a.precision), amount(ctx, row.balance, a.precision),
        M(row.cash), M(row.book), M(row.realized), M(row.revaluation),...details(row),
        ...cells(row), clearance ? refText(clearance.date) : '—', action(row)];
    })), picker + link('currencies', tr('حسابات العملات الأجنبية'), {}, 'btn small') +
      (wallet ? btn(tr('إضافة حركات كشف البنك'),'acc-feed-statement','fx:' + wallet.ref,'small','plus') : '') +
      link('bank-feed',tr('مزامنة الحركات البنكية ومطابقتها'),wallet ? {fxAccount:wallet.ref} : {},'btn small'));
}

function valuations(ctx, exporting) {
  const { state, tr, E, M, view, csv, btn, table, panel, link, refText } = ctx;
  const rates = new Map();
  for (const r of state.fx.rates) if (r.purpose === 'market') rates.set(r.currency, r);
  const heads = [tr('حساب العملة'), tr('رصيد العملة'), tr('القيمة الدفترية'), tr('تاريخ السعر'),
    tr('سعر الصرف'), tr('القيمة الجديدة'), tr('فرق التقييم')];
  const rows = state.fx.accounts.filter(a => a.units).map(a => {
    const rate = rates.get(a.currency);
    const value = rate ? equivalent(a.units, rate.fxRate, state) : null;
    return { a, rate, value, difference: value == null ? null : value - a.book };
  });
  if (exporting) return csv(view, heads, rows.map(({ a, rate, value, difference }) => [
    label(a), a.units / 1000, a.book / moneyScale(state), rate?.date, rate?.fxRate, value == null ? null : value / moneyScale(state),
    difference == null ? null : difference / moneyScale(state),
  ]));
  return panel(tr('إعادة تقييم العملات'), tr('تظهر المعاينة بأحدث سعر عام. لا يتغير رصيد العملة أو النقدية عند ترحيل فرق التقييم.'),
    table([...heads, ''], rows.map(({ a, rate, value, difference }) => [
      link('currency-ledger', label(a), { fxAccount: a.ref }), amount(ctx, a.units, a.precision), M(a.book),
      rate ? refText(rate.date) : '—', rate ? refText(rate.fxRate) : '—', M(value), M(difference),
      value && difference ? btn(tr('إعادة تقييم العملة'), 'acc-fx-revalue', a.ref, 'small primary') :
        (!rate || !value ? btn(tr('تسجيل سعر صرف'), 'acc-fx-rate', a.currency, 'small') : E(tr('متطابق'))),
    ])), link('exchange-rates', tr('أسعار الصرف'), {}, 'btn small') +
      link('currencies', tr('حسابات العملات الأجنبية'), {}, 'btn small'));
}

function invoices(ctx, exporting) {
  const { state, view, tr, F, M, E, csv, table, panel, btn, link, TYPE } = ctx;
  const holds = activePurchaseHolds(state,state.purchaseHolds?.length ? invoiceCutoff(ctx) : undefined);
  const base = baseCurrency(state);
  const types = new Map((state.events ?? []).map(e => [e.ref, e.type]));
  const taxes = new Map((state.collections?.withheld ?? []).map(w => [w.ref,w.tax]));
  const settlements = new Map();
  const detached = new Set(state.collections?.detached);
  let showPaid = false;
  let hasCross = false;
  const hasWallet = state.fx.settlements.some(s => s.fxAccount);
  function groupFor(invoice) {
    if (!settlements.has(invoice))
      settlements.set(invoice, {realized:0, wallet:0, matched:0, net:new Map(), advances:new Map()});
    return settlements.get(invoice);
  }
  function addAmount(groups,currency,precision,amount) {
    const total = groups.get(currency) ?? {amount:0,precision};
    total.amount += amount;
    groups.set(currency,total);
  }
  function originalAmounts(groups) {
    return [...(groups ?? [])].map(([currency, value]) => {
      const n = value.amount / 10 ** value.precision;
      return (exporting ? n.toFixed(value.precision) : F(n,value.precision)) + ' ' + currency;
    }).join(' · ');
  }
  // An invoice may be paid from several accounts. Sum only like currencies
  // and keep foreign wallet net amounts separate from the book values.
  for (const s of state.fx.settlements) {
    const group = groupFor(s.invoice);
    if (detached.has(s.ref)) {
      showPaid = true;
      continue;
    }
    addAmount(group.net,s.paymentCurrency ?? base,s.paymentPrecision ?? currencyPrecision(state),s.paymentNet ?? s.value - (taxes.get(s.ref) || 0));
    group.realized += s.realized;
    group.wallet += s.walletRealized ?? 0;
  }
  const allocations = state.collections?.allocations ?? [];
  // A base-currency invoice may have had a domestic allocation before the foreign one.
  // Mark it first to include both without depending on allocation order.
  for (const a of allocations) if (a.invoice && a.cross) groupFor(a.invoice);
  for (const a of allocations) {
    if (!a.invoice || (!a.foreign && !settlements.has(a.invoice))) continue;
    showPaid = true;
    if (detached.has(a.ref)) continue;
    const group = groupFor(a.invoice);
    group.realized += a.realized ?? 0;
    group.matched += a.invoiceAmount ?? a.foreign?.amount ?? a.applied ?? a.value;
    const source = a.cross ? a.advanceForeign : a.foreign;
    hasCross ||= !!a.cross;
    addAmount(group.advances,source?.currency ?? base,source?.precision ?? currencyPrecision(state),a.advanceAmount ?? source?.amount ?? a.value);
  }
  const rows = state.invoices.filter(i => i.foreign || settlements.has(i.ref)).reverse();
  const writtenOff = rows.some(i=>i.writtenOff);
  const heads = [tr('التاريخ'),tr('الفاتورة'),tr('العملية'),tr('الطرف'),tr('رمز العملة'),tr('سعر الصرف'),
    tr('الإجمالي'),tr('الباقي'),tr('المقابل بالريال'),tr('الباقي بالريال'),hasWallet ? tr('فرق صرف الفاتورة') : tr('فرق محقق')];
  if (hasWallet) heads.push(tr('صافي السداد'),tr('فرق صرف الحساب'));
  if (showPaid) heads.push(tr('المسدد بعملة الفاتورة'),tr('الدفعات المطابقة بعملة الفاتورة'));
  if (hasCross) heads.push(tr('الدفعات المطابقة بعملاتها'));
  if (writtenOff) heads.push(tr('المبلغ المشطوب بعملة الفاتورة'),tr('المبلغ المشطوب')+' · '+base,tr('قيد شطب'));
  const cells = rows.map(bill => {
    const f = bill.foreign ?? {currency:base,precision:currencyPrecision(state),fxRate:'1',total:bill.total,balance:bill.balance};
    const type = types.get(bill.ref) ?? (bill.side === 'ar' ? 'sale' : 'purchase');
    const description = type === 'sale' ? tr('فاتورة بيع') : type === 'purchase' ? tr('فاتورة شراء') : TYPE[type];
    const group = settlements.get(bill.ref);
    const realized = group?.realized ?? 0, wallet = group?.wallet ?? 0;
    const total = f.total / 10 ** f.precision, balance = f.balance / 10 ** f.precision;
    const paid = showPaid ? [bill.foreign?.paid ?? bill.paid,group?.matched ?? 0].map(value => {
      const n = value / 10 ** f.precision;
      return exporting ? n : E(F(n,f.precision));
    }) : [];
    const net = originalAmounts(group?.net);
    if (hasCross) {
      const text = originalAmounts(group?.advances);
      paid.push(exporting ? text : E(text || '—'));
    }
    if (writtenOff) {
      const original = ((bill.foreign ?? bill).writtenOff || 0) / 10**f.precision;
      const book = bill.writtenOff || 0;
      paid.push(...(exporting ? [original,book / moneyScale(state),bill.writeOffRef || '']
        : [E(F(original,f.precision)),M(book),E(bill.writeOffRef || '—')]));
    }
    if (exporting) return [bill.date,bill.ref,description,bill.party,f.currency,f.fxRate,total,balance,
      bill.total / moneyScale(state),bill.balance / moneyScale(state),realized / moneyScale(state),...(hasWallet ? [net,wallet / moneyScale(state)] : []),...paid];
    const settle = bill.balance && holds.has(bill.ref) ? tr('معلّقة') :
      bill.balance ? btn(bill.side === 'ar' ? tr('قبض') : tr('سداد'),'settle',bill.ref,'small') : '';
    const print = invoiceSide(type) ? btn(tr('طباعة الفاتورة'),'acc-invoice',bill.ref,'small') : '';
    return [E(bill.date),btn(bill.ref,'detail',bill.ref,'small ghost'),E(description),E(bill.party),E(f.currency),
      f.rateRef ? btn(f.fxRate,'detail',f.rateRef,'small ghost') : E(f.fxRate),E(F(total,f.precision)),E(F(balance,f.precision)),
      M(bill.total),M(bill.balance),M(realized),...(hasWallet ? [E(net || '—'),M(wallet)] : []),...paid,
      '<div class="actions">' + settle + print + '</div>'];
  });
  if (exporting) return csv(view,heads,cells);
  const tools = link('exchange-rates',tr('أسعار الصرف'),{},'btn small') +
    link('currency-ledger',tr('دفتر العملات'),{},'btn small') +
    link('sales-invoices',tr('فواتير المبيعات'),{},'btn small') + link('purchase-invoices',tr('فواتير المشتريات'),{},'btn small');
  return panel(tr('الفواتير بالعملات الأجنبية'),
    tr('اختر سعر الصرف عند إنشاء الفاتورة. يسجّل السند المقابل بالريال وفرق الصرف المحقق عند السداد.'),
    table([...heads,''],cells),tools);
}

export function render(ctx, exporting) {
  switch (ctx.view) {
    case 'currencies': return holdings(ctx, exporting);
    case 'exchange-rates': return rateList(ctx, exporting);
    case 'foreign-invoices': return invoices(ctx, exporting);
    case 'currency-ledger': return ledger(ctx, exporting);
    case 'exchange-rate-revaluation': return valuations(ctx, exporting);
  }
}

const actions = {
  'acc-fx-account': 'fx_account', 'acc-fx-rate': 'fx_rate', 'acc-fx-buy': 'fx_buy',
  'acc-fx-sell': 'fx_sell', 'acc-fx-revalue': 'fx_revalue', 'acc-fx-clear':'fx_clearance',
};

export function open(ctx, action, value) {
  const { state, tr, tf, nf, df, sf, defaultDate, newRef, dialog, formHTML, noteField, E, M } = ctx;
  const type = actions[action];
  const { accounts, rates, movements } = state.fx;
  if (action === 'acc-fx-sync' || action === 'acc-fx-schedule') {
    const schedule = action === 'acc-fx-schedule';
    const window = syncWindow(ctx);
    if (schedule ? !state.exchangeRates : !window) return;
    const fields = schedule ? [] : [
      {...df('date',tr('تاريخ السعر'),window.max),min:window.min,max:window.max,full:true},
    ];
    const toggle = schedule ? '<label class="checkbox-row"><input type="checkbox" name="enabled"' +
      (state.exchangeRates.enabled ? ' checked' : '') + '> ' + E(tr('تفعيل المزامنة اليومية لأسعار الصرف')) + '</label>' : '';
    const note = tr('يجلب الخادم أحدث سعر لكل عملة مفتوحة. قد يُستخدم سعر منشور قبل التاريخ المحدد بما لا يتجاوز سبعة أيام. تبقى الأسعار المسجلة دون تغيير.');
    const timing = schedule ? '<p>' + E(tr('تبدأ المزامنة اليومية بعد السادسة مساءً بتوقيت الرياض. إذا تعذر الاتصال، يعيد الخادم المحاولة كل ساعة.')) + '</p>' : '';
    const currencies = [...new Set(accounts.map(a => a.currency))].join(' · ');
    const body = toggle + timing + '<p class="callout">' + E(note) + '</p><p class="caption">' + E(currencies) + '</p>';
    dialog(schedule ? tr('المزامنة اليومية') : tr('مزامنة أسعار الصرف'),
      state.exchangeRates?.provider ?? 'Frankfurter',formHTML(action,fields,body));
    return;
  }
  const date = defaultDate(type);
  let subtitle = state.name;
  const fields = [
    { ...df('date', tr('تاريخ الحركة'), date), min: state.start },
    { ...tf('ref', tr('رقم المستند'), newRef(type)), maxLength: 80 },
  ];
  if (type === 'fx_clearance') {
    const movement = movements.find(row => row.ref === value);
    if (!movement?.units || movement.clearance ||
        state.banking?.cheques?.some(c => c.fxAccount && c.paymentRef === value)) return;
    const wallet = accounts.find(a => a.ref === movement.fxAccount);
    if (!wallet) return;
    const total = Math.abs(movement.units) / 10 ** (3 - wallet.precision);
    const first = [movement.date,chequeDates(state).get(value) || ''].sort().at(-1);
    fields[0] = { ...df('date',tr('تاريخ المطابقة'),date < first ? first : date),
      min:first, max:state.mode === 'live' ? ctx.today() : undefined };
    fields.push({ ...tf('transactionRef', tr('مرجع الحركة'), value), readOnly:true },
      { ...tf('fxAccount', tr('حساب العملة'), wallet.ref), readOnly:true });
    const attrs = allocationField(ctx, fields, movement, total, wallet.precision, wallet.currency);
    fields.push(noteField());
    const summary = '<div class="callout">' + E(movement.units > 0 ? tr('قبض') : tr('دفع')) + ' ' +
      amount(ctx, Math.abs(movement.units), wallet.precision) + ' ' + E(wallet.currency) + '</div>';
    dialog(types(tr)[type], label(wallet), formHTML(action, fields, summary, attrs));
    return;
  }
  const account = accounts.find(a => a.ref === value);
  let preview = '';
  if (type === 'fx_account') {
    const currency = baseCurrency(state);
    const hint = currency === 'SAR' ? tr('ثلاثة أحرف مثل USD أو EUR') :
      tr('أدخل رمزًا من ثلاثة أحرف يختلف عن عملة الشركة {currency}.', {currency});
    fields.push({ ...tf('fxName', tr('اسم الحساب')), full: true, maxLength: 80 },
      { ...tf('currency', tr('رمز العملة'), '', true, hint), maxLength: 3 },
      { ...nf('precision', tr('منازل العملة العشرية'), 2, '1'), max: 3 });
  } else if (type === 'fx_rate') {
    const currencies = [...new Set(accounts.map(a => a.currency))];
    fields.push(sf('currency', tr('رمز العملة'), currencies.map(c => [c, c]), value || currencies[0]),
      sf('purpose', tr('الاستخدام'), Object.entries(purposes(tr)), 'market'),
      { ...nf('fxRate', tr('ريال لكل وحدة'), '', '0.000001', 0.000001), max: 1_000_000, full: true });
  } else {
    if (!account) return;
    subtitle = label(account) + ' · ' + account.ref;
    fields[0].min = account.date;
    const options = rates.filter(r => compatible(r, account, type)).reverse();
    const purpose = purposes(tr);
    fields.push({ ...sf('rateRef', tr('سعر الصرف'), options.map(r =>
      [r.ref, [r.fxRate, r.date, purpose[r.purpose], r.ref].join(' · ')]),
    options.find(r => r.date <= date)?.ref), full: true });
    if (type !== 'fx_revalue') {
      const cash = state.chartOfAccounts.filter(a => a.cash).map(a => [a.code, a.code + ' · ' + a.name]);
      const step = 10 ** -account.precision;
      fields.push(nf('units', tr('المبلغ بالعملة الأجنبية') + ' · ' + account.currency, '', String(step), step),
        sf('cashAccount', tr('حساب نقدي'), cash, state.accountingSettings.cashAccount));
    }
    preview = '<div class="callout" aria-live="polite" data-fx-preview></div>';
  }
  fields.push(noteField());
  dialog(types(tr)[type], subtitle, formHTML(action, fields, preview));
  if (type === 'fx_account') {
    const field = document.getElementById(action).elements.currency;
    const currency = baseCurrency(state);
    const validate = () => field.setCustomValidity(field.value.trim().toUpperCase() === currency
      ? tr('أدخل رمزًا من ثلاثة أحرف يختلف عن عملة الشركة {currency}.', {currency}) : '');
    field.addEventListener('input',validate);
    field.form.addEventListener('draft-restored',validate);
    return;
  }
  if (!preview) return;
  const form = document.getElementById(action);
  form.dataset.fxAccount = account.ref;
  const output = form.querySelector('[data-fx-preview]');
  const history = movements.filter(m => m.fxAccount === account.ref);
  function update() {
    const asOf = form.elements.date.value;
    const rate = rates.find(r => r.ref === form.elements.rateRef.value);
    const last = history.findLast(m => m.date <= asOf);
    const balance = last?.balance || 0;
    const summary = E(tr('رصيد العملة')) + ' ' + amount(ctx, balance, account.precision);
    if (!rate || rate.date > asOf) {
      output.textContent = tr('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.');
      return;
    }
    const input = form.elements.units;
    if (input && (!input.value || !input.validity.valid)) {
      output.innerHTML = summary;
      return;
    }
    const units = input ? Math.round(Number(input.value) * 1000) : balance;
    if (!Number.isSafeInteger(units) || units > 1_000_000_000_000 || !units || (type === 'fx_sell' && units > balance)) {
      output.textContent = tr('راجع المبلغ ورصيد حساب العملة.');
      return;
    }
    const book = equivalent(units, rate.fxRate, state);
    output.innerHTML = summary + ' · ' + E(tr('المقابل بالريال')) + ' ' + M(book) +
      (type === 'fx_revalue' ? ' · ' + E(tr('فرق التقييم')) + ' ' + M(book - last.book) : '');
  }
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  // Restore the preview after a translation refresh has put the draft back.
  queueMicrotask(update);
}

export function payload(form, raw) {
  if (form.id === 'acc-fx-clear') return ['event', {event:allocationEvent(form, {...raw, type:'fx_clearance'})}];
  return currencyRequest(form, raw, actions[form.id]);
}

export { fxMenu as menu } from '../extension-menus.js';
