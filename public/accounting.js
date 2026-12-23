import { proposedMatches } from './accounting-matching.js';
import { accountingMenu } from './accounting-menu.js';
import { extensionPage } from './accounting-extensions.js';
import { accountingReport, exportAccountingReport } from './accounting-reports.js';
import { partyView, partyExport, invoiceSide } from './accounting-parties.js';
import { analyticsView } from './accounting-analytics.js';
import { bookView, bankMovements } from './accounting-books.js';

const reports = new Set(['profit-and-loss', 'balance-sheet', 'cash-flow', 'trial-balance',
  'general-ledger', 'financial-ratios', 'comparison']);
const parties = new Set(['sales-invoices', 'purchase-invoices', 'expenses', 'payments',
  'receivables', 'payables', 'customers', 'suppliers', 'party-trial-balance']);
const analytics = new Set(['profitability', 'item-sales', 'item-purchases', 'invoice-trends', 'tax-register', 'ledger-health']);

export function accountingURL(view, filters = {}) {
  const params = new URLSearchParams(filters);
  return '/accounts' + (view ? '/' + view : '') + (params.size ? '?' + params : '');
}

export function accountingSearch(tr) {
  return accountingMenu(tr).flatMap(([group, icon, items]) =>
    Object.entries(items).map(([code, label]) => ({ page: 'accounts', group, icon, code, label })));
}

// Consolidate retries by invoice reference. A successful replacement clears
// the alert while the rejected submission remains available in the archive.
function followUp({state, link, tr, F}) {
  const documents = state.taxDocuments?.rows ?? [];
  const accepted = new Set(documents.filter(d => ['reported','cleared'].includes(d.status)).map(d=>d.ref));
  const pending = new Set(documents.filter(d => !accepted.has(d.ref)).map(d=>d.ref));
  const bank = (state.bankFeed?.rows ?? []).filter(row => !row.clearanceRef).length;
  const failures = (state.bankFeed?.schedules ?? []).filter(s => s.enabled && s.failed).length;
  const suggestions = state.collections?.advances?.some(a=>a.balance) ? proposedMatches(state).length : 0;
  if (!pending.size && !bank && !failures && !suggestions) return '';
  const links = [];
  if (pending.size) links.push(link('zatca-archive',tr('مستندات إلكترونية تحتاج متابعة') + ' · ' + F(pending.size)));
  if (failures) links.push(link('bank-feed',tr('تعذّرت المزامنة') + ' · ' + F(failures)));
  if (suggestions) links.push(link('process-payment-reconciliation',tr('المطابقة الجماعية للدفعات') + ' · ' + F(suggestions)));
  if (bank) links.push(link('bank-feed',tr('حركات البنك غير المطابقة لهذا الشهر') + ' · ' + F(bank)));
  return '<div class="acc-check callout warning acc-pending">' + links.join('') + '</div>';
}

function overview(ctx) {
  const { state, month, tr, E, I, F, M, header, btn, eventBtn, link, panel, table, monthName,
    periodRows, menu, refText, url, currentStatus } = ctx;
  const r = state.report;
  const months = state.history.slice(-6);
  const amounts = months.flatMap(m => [m.income, m.expense]);
  const low = Math.min(0, ...amounts);
  const range = Math.max(1, Math.max(0, ...amounts) - low);
  const chart = months.map(m => {
    const label = monthName(m.month);
    const bars = [m.income, m.expense].map((n, i) =>
      `<span class="acc-bar ${i ? 'expense' : ''}${n < 0 ? ' negative' : ''}" style="height:${100 * Math.abs(n) / range}%"></span>`).join('');
    const title = label + ' · ' + tr('الإيرادات') + ' ' + F(m.income / 100, 2) +
      ' · ' + tr('المصروفات') + ' ' + F(m.expense / 100, 2);
    return `<div class="acc-point" title="${E(title)}" role="img" aria-label="${E(title)}">
      <div class="acc-bars" style="--zero:${-100 * low / range}%">${bars}</div><small>${E(m.month.slice(5))}/${E(m.month.slice(2, 4))}</small></div>`;
  }).join('');
  const docs = new Map(state.events.map(e => [e.ref, e]));
  const sum = rows => rows.reduce((n, row) => n + row.total, 0);
  const invoices = periodRows(state.invoices);
  // A payment and its later reclassification share a single bank movement.
  const received = periodRows(state.records).filter(row => row.type === 'receive' ||
    (row.type === 'advance' && docs.get(row.ref)?.direction === 'ar'))
    .reduce((n, row) => n + row.value, 0) +
    periodRows(state.collections?.allocations ?? []).filter(a => !a.invoice && a.side === 'ap')
      .reduce((n,a) => n + (a.applied ?? a.value),0);
  const figures = [
    ['sales-invoices', tr('فواتير المبيعات'), sum(invoices.filter(i => invoiceSide(docs.get(i.ref)?.type) === 'ar')), 'sale'],
    ['purchase-invoices', tr('فواتير المشتريات'), sum(invoices.filter(i => invoiceSide(docs.get(i.ref)?.type) === 'ap')), 'stock'],
    ['payments', tr('المقبوضات'), received, 'wallet', { side: 'ar' }],
  ];
  const cards = figures.map(([view, text, value, icon, filters]) =>
    `<a class="acc-figure" href="${E(url(view, { period: 'month', ...filters }))}" data-action="acc-link">
      <span class="metric-icon">${I(icon)}</span><span>${E(text)}</span><strong>${M(value)}</strong>${I('arrow')}</a>`).join('');
  const links = menu.map(([name, icon, items]) => `<section class="acc-group panel">
    <h2>${I(icon)}${E(name)}</h2>
    ${Object.entries(items).map(([view, label]) => link(view, label)).join('')}</section>`).join('');
  const cash = periodRows(bankMovements(state)).slice(-8).reverse();
  return header(tr('المحاسبة'), monthName(month) + ' · ' + tr('ريال'),
    btn(tr('قيد يومية جديد'), 'acc-journal', '', 'primary', 'plus') +
    eventBtn('sale') + eventBtn('purchase', tr('فاتورة شراء')) + eventBtn('expense', tr('مصروف مستحق'))) +
    followUp(ctx) + `<div class="acc-overview"><section class="panel acc-chart">
      <div class="rowline"><h2>${link('profit-and-loss', tr('الأرباح والخسائر'))}</h2>${currentStatus()}</div>
      <div class="acc-chart-body"><div class="acc-result">
        <span class="caption">${tr('صافي النتيجة')} · ${E(monthName(month))}</span>
        <strong class="${r.result < 0 ? 'bad' : 'good'}">${M(r.result)}</strong>
        <span class="acc-key">${tr('الإيرادات')} ${M(r.income)}</span>
        <span class="acc-key expense">${tr('المصروفات')} ${M(r.expense)}</span>
      </div><div class="acc-plot" dir="ltr">${chart}</div></div>
    </section><div class="acc-figures">${cards}</div></div>
    <div class="acc-shortcuts">
      ${link('chart-of-accounts', tr('دليل الحسابات'))}
      ${link('general-ledger', tr('دفتر الأستاذ العام'))}
      ${link('trial-balance', tr('ميزان المراجعة'))}
      <div class="actions">${eventBtn('receive', tr('قبض'), 'small') + eventBtn('pay', tr('سداد'), 'small') +
        eventBtn('capital', tr('تمويل المالك'), 'small') + eventBtn('draw', tr('مسحوبات'), 'small')}</div>
    </div><div class="acc-directory">
      <label for="acc-search">${I('search')}${E(tr('بحث في المحاسبة'))}</label>
      <input id="acc-search" type="search" autocomplete="off" class="searchbox" placeholder="${E(tr('اسم التقرير أو العملية'))}">
      <span class="caption" aria-live="polite" data-acc-count>${ctx.F(menu.reduce((n,g) => n+Object.keys(g[2]).length,0))}</span>
    </div><div class="acc-groups">${links}</div>` +
    ctx.metrics([
      [tr('رصيد النقدية'), F(r.cash / 100, 2), tr('ريال'), 'wallet'],
      [tr('تغير نقدية الشهر'), F(r.cashChange / 100, 2), tr('ريال'), 'chart', r.cashChange < 0 ? 'bad' : 'good'],
      [tr('العملاء'), F(r.receivables / 100, 2), tr('ريال'), 'sale'],
      [tr('الموردون والأجور'), F(r.payables / 100, 2), tr('ريال'), 'cash'],
    ]) +
    panel(tr('حركة البنك والصندوق'), tr('القبض والدفع في الشهر المختار'),
      table([tr('التاريخ'), tr('المرجع'), tr('الحساب'), tr('البيان'), tr('قبض'), tr('دفع')],
        cash.map(row => [refText(row.date), btn(row.ref, 'detail', row.ref, 'small ghost'),
          E(state.accounts[row.account][0]), E(row.desc), M(row.debit), M(row.credit)])),
      link('bank-transactions', tr('عرض الكل'), {}, 'btn small'));
}

export function accountingPage(context, path, exporting = false) {
  const { tr, E, withPeriod, header, btn, state, monthName, month, closeReport } = context;
  const [address, query] = path.split('?');
  const view = address.split('/')[2] || '';
  const params = new URLSearchParams(query);
  const url = (view, filters) => withPeriod(accountingURL(view, filters));
  const link = (view, label, filters, css = '') =>
    `<a href="${E(url(view, filters))}" class="acc-link ${E(css)}" data-action="acc-link">${E(label)}</a>`;
  const menu = accountingMenu(tr);
  const ctx = { ...context, view, params, url, link, menu };
  if (!view) return `<div class="accounting">${overview(ctx)}</div>`;
  const [group, , items] = menu.find(([, , entries]) => Object.hasOwn(entries, view));
  const title = items[view];
  const extension = extensionPage(view);
  if (exporting) {
    if (extension) return extension.render(ctx, true);
    if (reports.has(view)) return exportAccountingReport(view, ctx);
    if (parties.has(view)) return partyExport(ctx);
    if (analytics.has(view)) return analyticsView(ctx, true);
    return bookView(ctx, true);
  }
  const body = extension ? extension.render(ctx, false) :
    reports.has(view) ? accountingReport(view, ctx) : parties.has(view) ? partyView(ctx)
    : analytics.has(view) ? analyticsView(ctx) : view === 'period-closing' ? closeReport() : bookView(ctx);
  const picker = menu.map(([label, , entries]) =>
    `<optgroup label="${E(label)}">${Object.entries(entries).map(([key, name]) =>
      `<option value="${key}" ${key === view ? 'selected' : ''}>${E(name)}</option>`).join('')}</optgroup>`).join('');
  const tools = (!['period-closing','settings'].includes(view) ? btn(tr('تصدير التقرير'), 'acc-export', '', 'small', 'download') : '') +
    btn(tr('طباعة'), 'acc-print', '', 'small');
  return `<div class="accounting acc-detail"><div class="acc-crumbs">
    ${link('', tr('المحاسبة'))}${context.I('arrow')}<span>${E(group)}</span>
    <select class="select-top" data-acc-jump aria-label="${tr('الانتقال إلى صفحة محاسبية')}">${picker}</select></div>
    ${header(title, state.name + ' · ' + monthName(month) + ' · ' + tr('ريال'), tools)}${body}</div>`;
}
