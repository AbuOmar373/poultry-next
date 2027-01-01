import { activePurchaseHolds, proposedMatches } from './parties/matching.js';
import { baseCurrency, currencyPrecision, moneyScale } from '../../../public/base-currency.js';
import { varianceRange } from '../../../public/variance-range.js';
import { accountingMenu } from './menu.js';
import { isProfessional, professionalSelection } from './professional-menu.js';
import { professionalSetup } from './ledger/professional-setup.js';
import { policyPanel } from './ledger/policy.js';
import { extensionPage } from './extensions.js';
import {render as bankReconciliation,defaultBank} from './banking/reconciliation.js';
import {summaryDefaults} from './banking/clearance-summary.js';
import { accountingReport, exportAccountingReport } from './reports/financial.js';
import { partyView, partyExport, invoiceSide, invoiceCutoff } from './parties/statements.js';
import { renderBalanceAging } from './parties/balance-aging.js';
import { renderReceivables } from './parties/receivable-view.js';
import {renderCustomers} from './parties/customer-view.js';
import {statementViews,statementItems} from '../../../public/customer-filters.js';
import { ageingSide,ageingViews } from '../../../public/receivable-filters.js';
import { analyticsView } from './reports/analytics.js';
import { salesList } from './invoices/sales-list.js';
import { paymentList } from './payments/list.js';
import { journalList } from './journals/list.js';
import { chartOfAccounts } from './ledger/chart-of-accounts.js';
import { accountingDashboard } from './reports/dashboard.js';
import { bookView, bankMovements } from './ledger/books.js';
import { render as bankDirectory } from './banking/account-directory.js';

const reports = new Set(['profit-and-loss', 'balance-sheet', 'cash-flow', 'trial-balance',
  'general-ledger', 'financial-ratios', 'comparison']);
const parties = new Set(['sales-invoices', 'purchase-invoices', 'expenses',
  'receivables', 'payables', 'party-trial-balance']);
const analytics = new Set(['profitability', 'item-sales', 'item-purchases', 'invoice-trends', 'tax-register', 'ledger-health']);

export function accountingURL(view, filters = {}, professional = false) {
  const params = new URLSearchParams(filters);
  const section = params.get('section');
  if (section) params.delete('section');
  if (professional && view && !['professional', 'dashboard'].includes(view)) params.set('desk', 'professional');
  if (section) params.set('section', section);
  return '/accounts' + (view ? '/' + view : '') + (params.size ? '?' + params : '');
}

function reportHeading(state,E) {
  const heading=state.professional?.find(r=>r.kind==='company')?.defaultLetterHeadReport;
  return heading?'<div class="co-print-heading">'+E(heading)+'</div>':'';
}

const dailyViews = new Set(['sales-invoices','purchase-invoices','payments','expenses','cost-items','receivables','payables',
  'profit-and-loss','bank-transactions']);

export function accountingSearch(tr,professional=false) {
  const pages = accountingMenu(tr).flatMap(([group,icon,items]) =>
    Object.entries(items).filter(([key])=>professional || dailyViews.has(key))
      .map(([code,label])=>({page:'accounts',group,icon,code,label})));
  return [{page:'accounts',group:tr('المحاسبة'),icon:'wallet',code:'professional',label:tr('النظام الأحترافي')},...pages];
}

// Consolidate retries by invoice reference. A successful replacement clears
// the alert while the rejected submission remains available in the archive.
function followUp(ctx) {
  const {state,link,tr,F} = ctx;
  const documents = state.taxDocuments?.rows ?? [];
  const accepted = new Set(documents.filter(d => ['reported','cleared'].includes(d.status)).map(d=>d.ref));
  const pending = new Set(documents.filter(d => !accepted.has(d.ref)).map(d=>d.ref));
  const bank = (state.bankFeed?.rows ?? []).filter(row => !row.clearanceRef &&
    (!state.bankFeed.from || row.date.startsWith(ctx.month))).length;
  const failures = (state.bankFeed?.schedules ?? []).filter(s => s.enabled && s.failed).length;
  const suggestions = ctx.suggestions.length;
  if (!pending.size && !bank && !failures && !suggestions) return '';
  const links = [];
  if (pending.size) links.push(link('zatca-archive',tr('مستندات إلكترونية تحتاج متابعة') + ' · ' + F(pending.size)));
  if (failures) links.push(link('bank-feed',tr('تعذّرت المزامنة') + ' · ' + F(failures)));
  if (suggestions) links.push(link('process-payment-reconciliation',tr('المطابقة الجماعية للدفعات') + ' · ' + F(suggestions)));
  if (bank) links.push(link('bank-feed',tr('حركات البنك غير المطابقة لهذا الشهر') + ' · ' + F(bank)));
  return '<div class="acc-check callout warning acc-pending">' + links.join('') + '</div>';
}

function professionalDirectory(ctx) {
  const {menu,link,I,E,tr,header,btn,monthName,month} = ctx;
  const links = menu.map(([name,icon,items])=>`<section class="acc-group panel">
    <h2>${I(icon)}${E(name)}</h2>
    ${Object.entries(items).map(([view,label])=>link(view,label)).join('')}</section>`).join('');
  return `<div class="accounting acc-professional">
    <div class="acc-crumbs">${link('',tr('المحاسبة'))}${I('arrow')}<span>${E(tr('النظام الأحترافي'))}</span></div>
    ${header(tr('النظام الأحترافي'),monthName(month)+' · '+tr('ريال'),
      btn(tr('قيد يومية جديد'),'acc-journal','','primary','plus') +
      link('payment-reconciliation',tr('الدفعات المقدمة والمطابقة'),{},'btn'))}
    ${followUp(ctx)}
    <div class="acc-directory">
      <label for="acc-search">${I('search')}${E(tr('بحث في المحاسبة'))}</label>
      <input id="acc-search" type="search" autocomplete="off" class="searchbox" placeholder="${E(tr('اسم التقرير أو العملية'))}">
      <span class="caption" aria-live="polite" data-acc-count>${ctx.F(menu.reduce((n,g) => n+Object.keys(g[2]).length,0))}</span>
    </div><div class="acc-groups">${links}</div></div>`;
}

function upcomingInvoices(ctx) {
  const {state,tr,E,F,M,panel,table,btn,link} = ctx;
  const cutoff = invoiceCutoff(ctx);
  const open = state.invoices.filter(i=>i.balance && i.date<=cutoff)
    .sort((a,b)=>(a.nextDueDate || a.dueDate).localeCompare(b.nextDueDate || b.dueDate) || a.date.localeCompare(b.date)).slice(0,5);
  if (!open.length) return '';
  const matches = new Set(ctx.suggestions.map(s=>s.invoice));
  const holds = activePurchaseHolds(state,cutoff);
  return panel(tr('فواتير بانتظار السداد'),tr('أقرب خمس فواتير استحقاقًا'),
    table([tr('تاريخ الاستحقاق'),tr('الفاتورة'),tr('الطرف'),tr('الباقي'),''],open.map(i=>{
      const f = i.foreign;
      const balance = f ? '<bdi class="num">'+E(F(f.balance/10**f.precision,f.precision)+' '+f.currency)+'</bdi>' : M(i.balance);
      const action = holds.has(i.ref) ? link('purchase-invoices',tr('معلّقة'),{status:'hold'},'btn small')
        : matches.has(i.ref) ? link('process-payment-reconciliation',tr('مراجعة المطابقات'),{},'btn small')
        : btn(i.side==='ar' ? tr('قبض') : tr('سداد'),'settle',i.ref,'small','wallet');
      return [E(i.nextDueDate || i.dueDate),btn(i.ref,'detail',i.ref,'small ghost'),E(i.party),balance,
        cutoff > state.closedThrough ? action : ''];
    })));
}

function overview(ctx) {
  const { state, month, tr, E, I, F, M, header, btn, eventBtn, link, panel, table, monthName,
    periodRows, refText, url, currentStatus } = ctx;
  const r = state.report;
  const months = state.history.slice(-6);
  const amounts = months.flatMap(m => [m.income, m.expense]);
  const low = Math.min(0, ...amounts);
  const range = Math.max(1, Math.max(0, ...amounts) - low);
  const chart = months.map(m => {
    const label = monthName(m.month);
    const bars = [m.income, m.expense].map((n, i) =>
      `<span class="acc-bar ${i ? 'expense' : ''}${n < 0 ? ' negative' : ''}" style="height:${100 * Math.abs(n) / range}%"></span>`).join('');
    const title = label + ' · ' + tr('الإيرادات') + ' ' + F(m.income / moneyScale(state), currencyPrecision(state)) +
      ' · ' + tr('المصروفات') + ' ' + F(m.expense / moneyScale(state), currencyPrecision(state));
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
  const cash = periodRows(bankMovements(state)).slice(-8).reverse();
  return header(tr('المحاسبة'), monthName(month) + ' · ' + tr('ريال'),
    eventBtn('sale',tr('فاتورة بيع'),'primary') + eventBtn('purchase', tr('فاتورة شراء')) +
    eventBtn('expense', tr('مصروف مستحق')) + link('professional',tr('النظام الأحترافي'),{},'btn acc-professional-link')) +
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
      ${link('receivables', tr('الذمم المدينة وأعمار الديون'))}
      ${link('payables', tr('الذمم الدائنة وأعمار الديون'))}
      ${link('expenses',tr('المصروفات المستحقة'))}
      ${link('cost-items',tr('بنود التكلفة'))}
      <div class="actions">${eventBtn('receive', tr('قبض'), 'small') + eventBtn('pay', tr('سداد'), 'small') +
        eventBtn('capital', tr('تمويل المالك'), 'small') + eventBtn('draw', tr('مسحوبات'), 'small')}</div>
    </div>` +
    upcomingInvoices(ctx) +
    ctx.metrics([
      [tr('رصيد النقدية'), F(r.cash / moneyScale(state), currencyPrecision(state)), tr('ريال'), 'wallet'],
      [tr('تغير نقدية الشهر'), F(r.cashChange / moneyScale(state), currencyPrecision(state)), tr('ريال'), 'chart', r.cashChange < 0 ? 'bad' : 'good'],
      [tr('العملاء'), F(r.receivables / moneyScale(state), currencyPrecision(state)), tr('ريال'), 'sale'],
      [tr('الموردون والأجور'), F(r.payables / moneyScale(state), currencyPrecision(state)), tr('ريال'), 'cash'],
    ]) +
    panel(tr('حركة البنك والصندوق'), tr('القبض والدفع في الشهر المختار'),
      table([tr('التاريخ'), tr('المرجع'), tr('الحساب'), tr('البيان'), tr('قبض'), tr('دفع')],
        cash.map(row => [refText(row.date), btn(row.ref, 'detail', row.ref, 'small ghost') +
          (row.lineNo ? ' · ' + E(tr('رقم البند') + ' ' + row.lineNo) : ''),
          E(state.accounts[row.account][0]), E(row.desc), M(row.debit), M(row.credit)])),
      link('bank-transactions', tr('عرض الكل'), {}, 'btn small'));
}

export function accountingPageContext(context, path) {
  const { tr, E, withPeriod } = context;
  const [address, query] = path.split('?');
  const view = address.split('/')[2] || '';
  const params = new URLSearchParams(query);
  const professional = isProfessional(path);
  const url = (view, filters) => withPeriod(accountingURL(view, filters, professional));
  const link = (view, label, filters, css = '') =>
    `<a href="${E(url(view, filters))}" class="acc-link ${E(css)}" data-action="acc-link">${E(label)}</a>`;
  const menu = accountingMenu(tr);
  return { ...context, view, params, professional, url, link, menu };
}

export function accountingPage(context, path, exporting = false) {
  const ctx = accountingPageContext(context,path);
  const { tr, E, header, btn, state, monthName, month, closeReport, view, params, professional, link, menu } = ctx;
  const chart = view==='chart-of-accounts';
  const register = view==='sales-invoices' || view==='purchase-invoices';
  const payments = view==='payments';
  const journals = view==='journal-entry';
  if (view === 'dashboard') return accountingDashboard(ctx,exporting);
  if (!view || view === 'professional') {
    const cutoff = invoiceCutoff(ctx);
    ctx.suggestions = cutoff > state.closedThrough && state.collections?.advances?.some(a=>a.balance)
      ? proposedMatches(state,false,cutoff) : [];
  }
  if (!view) return `<div class="accounting acc-daily">${overview(ctx)}</div>`;
  if (view === 'professional') return professionalDirectory(ctx);
  const [group, , items] = menu.find(([, , entries]) => Object.hasOwn(entries, view));
  const focus = (params.has('section') || view==='budgets') ? professionalSelection(path, tr) : null;
  const directory=view==='bank-accounts' && state.bankDirectory;
  const reconciliation=view==='bank-reconciliation' && state.bankFeed;
  if (reconciliation) defaultBank(ctx);
  if (view==='bank-clearance-summary') ctx.clearance=summaryDefaults(ctx);
  const title = directory?tr('حساب مصرفي'):focus?.current?.label ?? items[view];
  const extension = extensionPage(view);
  const aging=['receivables','payables'].includes(view) && params.has('account') && params.has('glFrom') && params.has('glTo');
  const openBalances=ageingViews.includes(view) && !aging;
  const partyStatement=statementViews.includes(view);
  const side=ageingSide(view);
  if (exporting) {
    if (reconciliation) return bankReconciliation(ctx,true);
    if (directory) return bankDirectory(ctx,true);
    if (partyStatement) return renderCustomers(ctx,true);
    if (openBalances) return renderReceivables(ctx,true);
    if (aging) return renderBalanceAging(ctx,true);
    if (journals) return journalList(ctx,true);
    if (payments) return paymentList(ctx,true);
    if (chart) return chartOfAccounts(ctx,true);
    if (register) return salesList(ctx,true);
    if (extension) return extension.render(ctx, true);
    if (reports.has(view)) return exportAccountingReport(view, ctx);
    if (parties.has(view)) return partyExport(ctx);
    if (analytics.has(view)) return analyticsView(ctx, true);
    return bookView(ctx, true);
  }
  const body = reconciliation ? bankReconciliation(ctx,false) : partyStatement ? renderCustomers(ctx) : openBalances ? renderReceivables(ctx) : aging ? renderBalanceAging(ctx) : journals ? journalList(ctx) : payments ? paymentList(ctx) : chart ? chartOfAccounts(ctx) :
    register ? salesList(ctx) : view === 'settings' && focus ? professionalSetup(ctx) :
    extension ? extension.render(ctx, false) :
    reports.has(view) ? accountingReport(view, ctx) : parties.has(view) ? partyView(ctx)
    : analytics.has(view) ? analyticsView(ctx) : view === 'period-closing' ? closeReport() : bookView(ctx);
  const settings = !professional ? '' : view === 'subscription-plans' ? policyPanel(ctx, 'subscriptions')
    : view === 'settings' && !focus ? policyPanel(ctx, 'policy') : '';
  const bankPanel = !reconciliation && view === 'bank-reconciliation' ? 'bank-clearance-summary' : null;
  const content=directory?bankDirectory(ctx,false)+(params.has('baRef')?'':body):body;
  const banking = professional && bankPanel ? extensionPage(bankPanel).render({ ...ctx, view: bankPanel }, false) : '';
  const picker = menu.map(([label, , entries]) =>
    `<optgroup label="${E(label)}">${Object.entries(entries).map(([key, name]) =>
      `<option value="${key}" ${key === view ? 'selected' : ''}>${E(name)}</option>`).join('')}</optgroup>`).join('');
  const unavailable = ['e-invoicing','zatca-archive'].includes(view) && baseCurrency(state) !== 'SAR';
  const tools = (!unavailable && !['period-closing','settings'].includes(view) ? btn(tr('تصدير التقرير'), 'acc-export', '', 'small', 'download') : '') +
    btn(tr('طباعة'), 'acc-print', '', 'small');
  const statement=['balance-sheet','profit-and-loss','cash-flow'].includes(view);
  const bank=view==='bank-feed' || reconciliation || ctx.clearance && params.get('bcView')==='entries';
  const currency=view==='settings' && params.get('section')==='company'?baseCurrency(state):ctx.clearance && !bank?tr('عملة الحساب'):
    ['cheque-register','cheque-templates','budget','budgets'].includes(view)?baseCurrency(state):
    directory?(directory.accounts.find(a=>a.ref===params.get('baRef'))?.currency || baseCurrency(state)):
    bank?((state.fx?.accounts || []).find(a=>a.ref===params.get('fxAccount'))?.currency || baseCurrency(state)):
    partyStatement?(params.get('csMode')===statementItems(view==='suppliers') && params.get('csFlags')?.split(',').includes('currency')?
    tr('عملة الطرف'):params.get('csMode')==='ledger' && params.get('glCurrency') || baseCurrency(state)):
    openBalances?(params.get(side+'Flags')?.split(',').includes('currency')?tr('عملة الطرف'):baseCurrency(state)):
    aging?params.get('glCurrency') || baseCurrency(state):
    statement?(!params.has('plTemplate') && params.get('plCurrency')) || baseCurrency(state):tr('ريال');
  const range=view==='budget' && params.get('section')==='budget-variance' && varianceRange(state,month,params);
  const period=range?monthName(range.from)+' – '+monthName(range.to):bank && params.has('bfFrom') && params.has('bfTo')?
    tr('من تاريخ')+' '+params.get('bfFrom')+' · '+tr('إلى تاريخ')+' '+params.get('bfTo'):
    monthName(openBalances && params.get(side+'Date')?.slice(0,7) || partyStatement && params.get('glTo')?.slice(0,7) || month);
  return `<div class="accounting acc-detail${chart?' acc-coa':''}"><div class="acc-crumbs">
    ${link('', tr('المحاسبة'))}${context.I('arrow')}${link('professional',tr('النظام الأحترافي'))}
    ${context.I('arrow')}<span>${E(focus?.group?.label ?? group)}</span>
    <select class="select-top" data-acc-jump aria-label="${tr('الانتقال إلى صفحة محاسبية')}">${picker}</select></div>
    ${journals || payments || register || chart?'':header(title, state.name + ' · ' +
      period + ' · ' + currency, tools)}${settings}${reportHeading(state,E)}${content}${banking}</div>`;
}
