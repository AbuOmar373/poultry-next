import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';
import { openInstallments } from '../../../../public/stock-payment-terms.js';
import { paymentVoucherIndex } from '../ledger/payment-terms.js';
import { defaultGross, inGross } from '../../../../public/account-types.js';
import { invoiceCutoff, invoiceSide } from '../parties/statements.js';
import { periodStart, renderFinancialTable } from './financial.js';

const days = (later, earlier) => (Date.parse(later) - Date.parse(earlier)) / 86400000;
const partyId = invoice => invoice.partyKey || invoice.party;
const doc = ref => ({ text: ref, ref });
const partyLink = (invoice, view) => ({ text: invoice.party, view, params: { party: partyId(invoice),
  ...(view==='suppliers' && (invoice.account==='212' || invoice.employee) ? {csType:'other'} : {}) } });
const sumAt = (rows, i) => rows.reduce((total, row) => total + row[i], 0);
const walletLabel = tr => tr('حساب العملة') + ' · ' + tr('المقابل بالريال');

function filter(ctx, key, title, choices) {
  const { params, E } = ctx;
  const selected = params.get(key) || '';
  return `<label class="caption">${E(title)} <select class="select-top" data-acc-filter="${key}">
    ${choices.map(([value, text]) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${E(text)}</option>`).join('')}
  </select></label>`;
}

// Strings and links are plain text. Numbers are base currency minor units. Day and invoice
// counts use a separate field so CSV never divides them by 100.
function grid(ctx, exporting, sub, heads, rows, add, actions = '') {
  const { tr, E, M, btn, link, table, view, csv, panel } = ctx;
  const totals = heads.map((_, index) => {
    if (!index) return tr('الإجمالي');
    if (!add.includes(index)) return '';
    if (rows[0]?.[index]?.units !== undefined) return { units: rows.reduce((n, row) => n + row[index].units, 0) };
    return sumAt(rows, index);
  });
  const value = v => typeof v === 'number' ? v / moneyScale(ctx.state) : v?.text ?? v?.units ?? v;
  if (exporting) return csv(view, heads, (rows.length ? [...rows, totals] : rows).map(row => row.map(value)));
  const cell = v => {
    if (typeof v === 'number') return M(v);
    if (v?.ref) return btn(v.text, 'detail', v.ref, 'small ghost');
    if (v?.view) return link(v.view, v.text, v.params);
    return E(v?.units ?? v ?? '—');
  };
  return panel(tr('الأرصدة حتى {date}', { date: invoiceCutoff(ctx) }), sub,
    table(heads, rows.map(row => row.map(cell)), { total: totals.map(cell),
      empty: tr('لا توجد حركات مطابقة'), hint: tr('راجع الفترة والفلاتر المحددة.') }), actions);
}

function aging(ctx, exporting) {
  const { tr, state, view, link } = ctx;
  const ar = view === 'receivables-summary';
  const cutoff = invoiceCutoff(ctx);
  const groups = new Map();
  for (const i of state.invoices) {
    if (!i.balance || i.side !== (ar ? 'ar' : 'ap')) continue;
    const key = partyId(i);
    if (!groups.has(key)) groups.set(key, [partyLink(i, ar ? 'receivables' : 'payables'), { units: 0 }, 0, 0, 0, 0, 0, 0, 0]);
    const row = groups.get(key);
    row[1].units++;
    for (const part of openInstallments(i)) {
      const age = days(cutoff,part.date);
      row[2 + [0, 30, 60, 90, 120, Infinity].findIndex(limit => age <= limit)] += part.balance;
    }
    row[8] += i.balance;
  }
  const rows = [...groups.values()].sort((a, b) => b[8] - a[8]);
  return grid(ctx, exporting, tr('يُحسب التأخير من تاريخ الاستحقاق، أو من تاريخ الفاتورة عند غيابه.'),
    [ar ? tr('العميل') : tr('الطرف'), tr('عدد الفواتير'), tr('غير متأخر'), tr('١–٣٠ يومًا'), tr('٣١–٦٠ يومًا'),
      tr('٦١–٩٠ يومًا'), tr('٩١–١٢٠ يومًا'), tr('أكثر من ١٢٠ يومًا'), tr('الباقي')],
    rows, [1, 2, 3, 4, 5, 6, 7, 8], exporting ? '' : link(ar ? 'receivables' : 'payables', tr('الفواتير المفتوحة'), {}, 'btn small'));
}

function paymentPeriod(ctx, exporting, inRange, controls) {
  const { state, tr, TYPE, params } = ctx;
  const side = params.get('side');
  const invoices = new Map(state.invoices.map(i => [i.ref, i]));
  const withheld = new Map(state.collections.withheld.map(w => [w.ref, w.tax]));
  const detached = new Set(state.collections.detached);
  const amounts = new Map(state.records.map(r => [r.ref, r.value]));
  const settlements = new Map((state.fx?.settlements ?? []).map(row => [row.ref, row]));
  const vouchers = paymentVoucherIndex(state.paymentEntries);
  const installments = new Map((state.installmentPayments ?? []).map(row=>[row.ref,row]));
  const included = row=>!detached.has(row.ref) && inRange(row) && (!side || invoices.get(row.invoice)?.side === side);
  const hasTerms = [...installments.values()].some(included) ||
    state.collections.allocations.some(row=>row.installmentNo && included(row)) ||
    state.returns.some(row=>row.discountReversal && included(row));
  const hasWallet = state.fx?.settlements?.some(row => row.fxAccount && !detached.has(row.ref) && inRange(row) &&
    (!side || invoices.get(row.invoice)?.side === side));
  const hasCross = state.collections.allocations.some(a=>a.invoice && a.cross && !detached.has(a.ref) &&
    inRange(a) && (!side || a.side === side));
  function original(amount,foreign) {
    const digits = foreign?.precision ?? currencyPrecision(state);
    const n = amount / 10 ** digits;
    return (exporting ? n.toFixed(digits) : ctx.F(n,digits)) + ' ' + (foreign?.currency ?? baseCurrency(state));
  }
  const rows = [];
  function add(event, label, value, cash, tax = 0, refund = false, wallet = 0) {
    const i = invoices.get(event.invoice);
    if (!i || (side && i.side !== side) || !inRange(event)) return;
    const payment = installments.get(event.ref);
    const term = event.installmentNo ?? payment?.installmentNo;
    const due = i.paymentSchedule?.[term-1]?.date || i.dueDate || i.date;
    const discount = refund ? -(event.discountReversal ?? 0) : payment?.baseDiscount ?? 0;
    const lag = days(event.date, i.date);
    const bucket = lag <= 30 ? tr('حتى ٣٠ يومًا') : lag <= 60 ? tr('٣١–٦٠ يومًا') :
      lag <= 90 ? tr('٦١–٩٠ يومًا') : tr('أكثر من ٩٠ يومًا');
    const crossAmounts = hasCross && event.cross ? [doc(event.source),original(event.advanceAmount,event.advanceForeign),
      original(event.invoiceAmount,event.foreign)] : ['', '', ''];
    rows.push([event.date, doc(event.ref), label, partyLink(i, i.side === 'ar' ? 'customers' : 'suppliers'),
      doc(i.ref), i.date, due, refund ? null : { units: lag }, refund ? null : { units: days(event.date, due) },
      refund ? null : bucket, value, cash, tax, ...(hasWallet ? [wallet] : []), ...(hasCross ? crossAmounts : []),
      ...(hasTerms ? [vouchers.has(event.ref) ? doc(vouchers.get(event.ref).ref) : '',term ? String(term) : '',discount] : [])]);
  }
  for (const e of state.events) {
    if (!['pay', 'receive'].includes(e.type) || detached.has(e.ref)) continue;
    const gross = amounts.get(e.ref), tax = withheld.get(e.ref) || 0;
    const fx = settlements.get(e.ref);
    const wallet = fx?.fxAccount ? fx.value - tax : 0;
    add(e, TYPE[e.type], installments.get(e.ref)?.applied ?? fx?.applied ?? gross, gross - tax - wallet, tax, false, wallet);
  }
  // Advances settle a particular invoice on allocation. Counting the original
  // deposit, a detached voucher, or an advance refund as well would duplicate it.
  for (const a of state.collections.allocations) if (a.invoice && !detached.has(a.ref))
    add(a, tr('مطابقة دفعة'), a.applied ?? a.value, 0);
  for (const r of state.returns) if (r.refund || r.discountReversal)
    add(r, tr('رد نقدي'), -(r.refund || 0)-(r.discountReversal || 0), -(r.refund || 0), 0, true);
  rows.sort((a, b) => b[0].localeCompare(a[0]));
  if (!exporting) controls += filter(ctx, 'side', tr('الطرف'), [
    ['', tr('جميع الأطراف')], ['ar', tr('العملاء')], ['ap', tr('الموردون والأجور')],
  ]);
  const heads=[tr('التاريخ'), tr('المرجع'), tr('العملية'), tr('الطرف'), tr('الفاتورة'), tr('تاريخ الفاتورة'),
      tr('تاريخ الاستحقاق'), tr('مدة السداد بالأيام'), tr('فرق الاستحقاق بالأيام'), tr('العمر'),
      tr('المسدد'), tr('النقدية المرتبطة'), tr('الاستقطاع'), ...(hasWallet ? [walletLabel(tr)] : []),
      ...(hasCross ? [tr('مرجع الدفعة المقدمة'),tr('المبلغ بعملة الدفعة'),tr('المبلغ بعملة الفاتورة')] : []),
      ...(hasTerms ? [tr('رقم السند'),tr('القسط'),tr('الخصم المطبق')] : [])];
  return grid(ctx, exporting,
    tr('يُقاس السداد بتاريخ السند أو مطابقة الدفعة. فرق الاستحقاق السالب يعني السداد المبكر. يخصم الرد النقدي من المسدد.'),
    heads,rows,[10,11,12,...(hasWallet?[13]:[]),...(hasTerms?[heads.length-1]:[])],controls);
}

function receipts(ctx, exporting, inRange, controls) {
  const { state, tr } = ctx;
  const types = new Map(state.events.map(e => [e.ref, e.type]));
  const detached = new Set(state.collections.detached);
  const allocations = new Map(), realized = new Map(), wallets = new Map();
  // Matched advances contribute the advance's carrying value. The invoice
  // closes at its own carrying value, with the difference posted to FX.
  for (const row of state.collections.allocations) {
    if (!row.invoice || detached.has(row.ref)) continue;
    allocations.set(row.invoice, (allocations.get(row.invoice) || 0) + row.value);
    if (row.foreign || row.cross || row.realized)
      realized.set(row.invoice, (realized.get(row.invoice) || 0) + (row.realized ?? 0));
  }
  for (const row of state.fx?.settlements ?? []) {
    if (detached.has(row.ref)) continue;
    realized.set(row.invoice, (realized.get(row.invoice) || 0) + row.realized);
    if (row.fxAccount) wallets.set(row.invoice, (wallets.get(row.invoice) || 0) + row.value);
  }
  const selected = state.invoices.filter(i => invoiceSide(types.get(i.ref)) === 'ar' && inRange(i));
  const hasFx = selected.some(i => realized.has(i.ref));
  const hasWallet = selected.some(i => wallets.has(i.ref));
  const hasNotes = selected.some(i => i.adjusted);
  const hasWriteOff = selected.some(i=>i.writtenOff);
  const hasDiscount = selected.some(i=>i.discounted);
  const groups = new Map();
  for (const i of selected) {
    const key = partyId(i);
    if (!groups.has(key)) groups.set(key, {
      party:partyLink(i, 'sales-invoices'), count:0, total:0, returned:0, adjusted:0, cash:0, wallet:0,
      applied:0, refund:0, net:0, balance:0, difference:0, writtenOff:0,discounted:0,
    });
    const row = groups.get(key);
    const applied = allocations.get(i.ref) || 0, refund = i.refunded || 0;
    // Wallet receipts contribute their book equivalent to net collections,
    // without creating local cash. Value notes only change the amount due.
    const difference = realized.get(i.ref) || 0;
    const wallet = wallets.get(i.ref) || 0;
    row.count++;
    row.total += i.total;
    row.returned += i.returned || 0;
    row.adjusted += i.adjusted || 0;
    row.writtenOff += i.writtenOff || 0;
    const collected=i.paid-(i.discounted || 0)+difference;
    row.discounted += i.discounted || 0;
    row.cash += collected + refund - applied - wallet;
    row.wallet += wallet;
    row.applied += applied;
    row.refund += refund;
    row.net += collected;
    row.balance += i.balance;
    row.difference += difference;
  }
  const rows = [...groups.values()].sort((a, b) => b.balance - a.balance).map(r => [
    r.party, {units:r.count}, r.total, r.returned, ...(hasNotes ? [r.adjusted] : []),
    ...(hasWriteOff ? [r.writtenOff] : []),
    ...(hasDiscount ? [r.discounted] : []),
    r.cash, ...(hasWallet ? [r.wallet] : []), r.applied, r.refund, r.net, r.balance, ...(hasFx ? [r.difference] : []),
  ]);
  for (const row of rows) row[0].params.period = ctx.params.get('period') === 'all' ? 'all' : 'month';
  const heads = [tr('العميل'), tr('عدد الفواتير'), tr('الإجمالي'), tr('المرتجعات'),
    ...(hasNotes ? [tr('صافي الإشعارات')] : []), ...(hasWriteOff ? [tr('المبلغ المشطوب')] : []),
    ...(hasDiscount ? [tr('الخصم المطبق')] : []),
    tr('قبض مباشر'), ...(hasWallet ? [walletLabel(tr)] : []),
    tr('دفعات مطابقة'), tr('رد نقدي'), tr('صافي التحصيل'), tr('الباقي'), ...(hasFx ? [tr('فرق محقق')] : [])];
  return grid(ctx, exporting, tr('تُختار الفواتير حسب تاريخ إصدارها وتظهر تسوياتها حتى نهاية الفترة.'),
    heads, rows, heads.map((_,i) => i).slice(1), controls);
}

function profit(ctx, exporting) {
  const { state, tr, view } = ctx;
  const from = periodStart(ctx, 12);
  const posted = state.chartOfAccounts.filter(a=>!a.isGroup && ['income','expense'].includes(a.group));
  const custom = posted.some(a=>inGross(a)!==defaultGross(a.code));
  const chosen = new Map(posted.filter(inGross).map(a=>[a.code,a.group]));
  const byMonth = new Map();
  if (custom) for (const entry of state.journal) {
    const month = entry.date.slice(0,7);
    if (month<from || entry.periodClosing === true) continue;
    const gross = byMonth.get(month) ?? {sales:0,cost:0};
    for (const line of entry.lines) {
      const group = chosen.get(line.account);
      if (group==='income') gross.sales += line.credit-line.debit;
      if (group==='expense') gross.cost += line.debit-line.credit;
    }
    byMonth.set(month,gross);
  }
  const lines = state.history.filter(row => row.month >= from).map(row => {
    const {sales,cost} = custom ? byMonth.get(row.month) ?? {sales:0,cost:0}
      : {sales:row.sales+row.itemSales,cost:row.cogs+row.itemCogs};
    return [row.month, sales, cost, sales - cost, row.income - sales, row.expense - cost, row.result];
  });
  const total = lines[0].map((_, i) => i ? sumAt(lines, i) : tr('الإجمالي'));
  const body = renderFinancialTable(view, ctx, {
    from, sub: custom ? tr('يحتسب مجمل الربح من حسابات الإيرادات والمصروفات المحددة في الشجرة المحاسبية.') :
      tr('يشمل مجمل الربح مبيعات بيض القطيع والأصناف بعد المرتجعات وقبل الضريبة وتكلفة تلك المبيعات.'),
    heads: [tr('الشهر'), custom ? tr('الإيرادات المحددة') : tr('صافي المبيعات'),
      custom ? tr('المصروفات المحددة') : tr('تكلفة المبيعات'), tr('مجمل الربح'), tr('إيرادات أخرى'),
      tr('مصروفات أخرى'), tr('صافي النتيجة')], lines, total,
  }, exporting);
  return exporting ? body : body + ctx.link('profit-and-loss', tr('الأرباح والخسائر'), { from }, 'btn small');
}

export function render(ctx, exporting = false) {
  const { view, state, params, tr } = ctx;
  if (view === 'gross-net-profit') return profit(ctx, exporting);
  if (view === 'receivables-summary' || view === 'payables-summary') return aging(ctx, exporting);
  const inRange = row => params.get('period') === 'all' || row.date.slice(0, 7) === state.month;
  const controls = exporting ? '' : filter(ctx, 'period', tr('الفترة'), [
    ['month', ctx.monthName(state.month)], ['all', tr('من بداية التسجيل حتى نهاية الشهر')],
  ]);
  return view === 'payment-period' ? paymentPeriod(ctx, exporting, inRange, controls) : receipts(ctx, exporting, inRange, controls);
}

export { performanceMenu as menu } from '../extension-menus.js';
