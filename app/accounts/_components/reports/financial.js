import {renderLedger} from './gl-view.js';
import {renderTrial} from './trial-view.js';
import {renderProfit,renderBalance,renderStatement,statements} from './statement-view.js';
import {statementControls} from './statement-controls.js';
import {cashReport} from './cash-report.js';
import {cashTypes} from './cash-types.js';
import {statementScope} from './statement-report.js';
import {profitPeriod} from '../../../../public/profit-filters.js';
import { moneyScale } from '../../../../public/base-currency.js';
import { splitEntry } from '../../../../public/center-allocation.js';
import { fiscalMonthEnd, fiscalStart, fiscalYearAt } from '../../../../public/fiscal-year.js';
import { accountLabel } from '../ledger/account-scope.js';
import { centerScope } from '../ledger/cost-centers.js';
import { dimensionControls, dimensionReport } from '../ledger/custom-dimensions.js';
import { dimensionEntries, dimensionKey, dimensionReports } from '../../../../public/accounting-dimensions.js';

// Reports and CSV use the same rows. All amounts remain in integer base currency minor units
// until presentation. The server has already scoped the ledger to the farm,
// dataset and end month and calculated month-end costing entries.
const sum = (rows, get) => rows.reduce((n, row) => n + get(row), 0);
const movement = (line) => line.debit - line.credit;
const active = (row) => row.opening || row.debit || row.credit;
const accountLink = ({ account, name, number }) => ({ account, text: accountLabel({ code:account, number, name }) });
const subtotal = (...cells) => cells.map((value) => ({ bold: true, value }));

function period(state, from, dimensions, custom, operating, scopedEntries, dates) {
  const first = dates?.glFrom || from + '-01';
  const events = new Map(state.events.map((event) => [event.ref, event]));
  const numbers = new Map(state.chartOfAccounts?.map(row => [row.code, row.number]));
  const accounts = new Map(state.trial.map(({ account, name, group }) => [
    account, { account, name, number:numbers.get(account), group, opening: 0, debit: 0, credit: 0, closing: 0 },
  ]));
  const entries = [];
  const centers = dimensions.center && centerScope(state, dimensions.center);
  const byLine = (custom && Object.keys(custom.filters).length);
  const journal = scopedEntries ?? (centers ? state.journal.flatMap(splitEntry) :
    byLine ? state.journal.flatMap(dimensionEntries) : state.journal);
  for (const entry of journal) {
    if (dates && entry.date > dates.glTo) continue;
    if (operating && entry.periodClosing) continue;
    if ((custom && !custom.matches(entry)) || (centers && !centers.has(entry.center))) continue;
    const event = events.get(entry.ref);
    // Opening documents belong to opening balances even in the first month.
    // Generated month-end entries have no source document.
    const opening = scopedEntries ? entry.opening : entry.date < first || (
      event?.date === entry.date && (event.type.startsWith('open_') || event.opening));
    if (!opening) entries.push(entry);
    for (const line of entry.lines) {
      const row = accounts.get(line.account);
      row.closing += movement(line);
      if (opening) row.opening += movement(line);
      else {
        row.debit += line.debit;
        row.credit += line.credit;
      }
    }
  }
  return { events, accounts, entries, rows: [...accounts.values()].filter(active) };
}

function profitLoss({ rows }, tr) {
  const lines = [];
  function section(group, label, sign) {
    const items = rows.filter((r) => r.group === group);
    const amount = (r) => sign * movement(r);
    const cumulative = (r) => sign * r.closing;
    for (const item of items) lines.push([accountLink(item), amount(item), cumulative(item)]);
    const totals = [sum(items, amount), sum(items, cumulative)];
    lines.push(subtotal(label, ...totals));
    return totals;
  }
  const income = section('income', tr('إجمالي الإيرادات'), -1);
  const expense = section('expense', tr('إجمالي المصروفات'), 1);
  return {
    sub: tr('الإيرادات والمصروفات على أساس الاستحقاق بعد تسويات التكلفة.'),
    heads: [tr('الحساب'), tr('خلال الفترة'), tr('منذ بداية التسجيل')],
    lines, total: [tr('صافي الربح أو الخسارة'), income[0] - expense[0], income[1] - expense[1]],
  };
}

function balanceSheet({ rows }, tr) {
  const lines = [];
  function section(group, label, sign) {
    const amounts = [0, 0, 0];
    const add = (name, opening, closing) => {
      const values = [opening, closing - opening, closing];
      lines.push([name, ...values]);
      values.forEach((n, i) => { amounts[i] += n; });
    };
    for (const row of rows.filter((r) => r.group === group))
      add(accountLink(row), sign * row.opening, sign * row.closing);
    if (group === 'equity') {
      const results = rows.filter((r) => r.group === 'income' || r.group === 'expense');
      add(tr('النتائج التراكمية'), sum(results, (r) => -r.opening), sum(results, (r) => -r.closing));
    }
    lines.push(subtotal(label, ...amounts));
    return amounts;
  }
  section('asset', tr('إجمالي الأصول'), 1);
  const debts = section('liability', tr('إجمالي الالتزامات'), -1);
  const equity = section('equity', tr('إجمالي حقوق الملكية'), -1);
  return {
    sub: tr('تشمل حقوق الملكية نتيجة النشاط المتراكمة حتى نهاية الفترة.'),
    heads: [tr('الحساب'), tr('أول المدة'), tr('صافي التغير'), tr('آخر المدة')],
    lines, total: [tr('إجمالي الالتزامات والحقوق'), ...debts.map((n, i) => n + equity[i])],
  };
}

function cashFlow({ events, entries, accounts }, state, tr, scoped=false) {
  const cash = new Set(scoped ? [...cashTypes(state)].filter(([,type])=>type==='cash').map(([id])=>id) :
    state.chartOfAccounts.filter((a) => a.cash && !a.isGroup).map((a) => a.code));
  const cashAccounts = [...cash].map((code) => accounts.get(code));
  const opening = sum(cashAccounts, (r) => r.opening);
  const closing = sum(cashAccounts, (r) => r.closing);
  const operations = [0, 0], investment = [0, 0], financing = [0, 0], manual = [0, 0];
  for (const entry of entries) {
    // Net the cash legs within each voucher so internal transfers never
    // inflate receipts or payments. Classify settlements by their invoice.
    const change = sum(entry.lines, (line) => cash.has(line.account) ? movement(line) : 0);
    if (!change) continue;
    const event = events.get(entry.ref);
    let section = manual;
    if (event?.type === 'pay' || event?.type === 'receive') {
      const source = events.get(event.invoice)?.type;
      section = ['asset', 'asset_add', 'flock', 'dispose'].includes(source) ? investment : operations;
    } else if (['capital','draw','share_issue','share_redeem','invoice_finance','finance_repay'].includes(event?.type)) section = financing;
    else if (['fx_buy','fx_sell','bank_guarantee','guarantee_release'].includes(event?.type)) section = investment;
    else if (['advance','refund_advance','remit_tax','deferred_contract','subscription_charge','return_item'].includes(event?.type)) section = operations;
    section[change > 0 ? 0 : 1] += Math.abs(change);
  }
  const activity = (name, [incoming, outgoing]) => [name, incoming, outgoing, incoming - outgoing];
  const lines = [
    [tr('رصيد أول المدة'), '', '', opening],
    activity(tr('أنشطة التشغيل'), operations),
    activity(tr('أنشطة الاستثمار'), investment),
    activity(tr('أنشطة التمويل'), financing),
    activity(tr('قيود نقدية يدوية'), manual),
  ];
  const groups = [operations, investment, financing, manual];
  lines.push(subtotal(...activity(tr('صافي التغير'), [
    sum(groups, (p) => p[0]), sum(groups, (p) => p[1]),
  ])));
  for (const row of cashAccounts) lines.push([accountLink(row), '', '', row.closing]);
  return {
    sub: tr('تُصنّف الدفعات حسب الفاتورة. تُستبعد التحويلات الداخلية وتظهر القيود اليدوية منفصلة.'),
    heads: [tr('البند'), tr('مقبوضات'), tr('مدفوعات'), tr('الصافي أو الرصيد')],
    lines, total: [tr('رصيد آخر المدة'), '', '', closing],
  };
}

function ratios({ accounts, rows }, state, tr) {
  const income = sum(rows.filter((r) => r.group === 'income'), (r) => -movement(r));
  const result = income - sum(rows.filter((r) => r.group === 'expense'), movement);
  const sales = -movement(accounts.get('401')) - movement(accounts.get('405'));
  const cost = movement(accounts.get('511')) + movement(accounts.get('518'));
  const ratio = (label, numerator, denominator) => [
    label, numerator, denominator, denominator > 0 ? { percent: 100 * numerator / denominator } : null,
  ];
  return {
    sub: tr('تظهر شرطة إذا كان المقام صفرًا أو سالبًا. نسب الربحية تخص الفترة ونسب المديونية تخص نهايتها.'),
    heads: [tr('النسبة المالية'), tr('البسط'), tr('المقام'), tr('النسبة')],
    lines: [
      ratio(tr('مجمل ربح البيض والأصناف إلى مبيعاتها'), sales - cost, sales),
      ratio(tr('صافي النتيجة إلى الإيرادات'), result, income),
      ratio(tr('النقدية إلى الالتزامات'), state.report.cash, state.liabilities),
      ratio(tr('النقدية وذمم العملاء إلى الالتزامات'), state.report.cash + state.report.receivables, state.liabilities),
      ratio(tr('الالتزامات إلى الأصول'), state.liabilities, state.netAssets),
      ratio(tr('الالتزامات إلى حقوق الملكية'), state.liabilities, state.equity),
    ],
  };
}

function comparison(state, from, tr) {
  const months = state.history.filter((r) => r.month >= from);
  const change = (r, i) => i ? r.result - months[i - 1].result : null;
  const last = months.at(-1);
  return {
    sub: tr('يُحسب تغير النتيجة مقارنة بالشهر السابق في الجدول. أرصدة النقدية والذمم في نهاية كل شهر.'),
    heads: [tr('الشهر'), tr('الإيرادات'), tr('المصروفات'), tr('النتيجة'), tr('تغير النتيجة'),
      tr('النقدية'), tr('ذمم العملاء'), tr('ذمم الموردين والأجور')],
    lines: months.map((r, i) => [
      r.month, r.income, r.expense, r.result, change(r, i), r.cash, r.receivables, r.payables,
    ]),
    total: [tr('الفترة'), sum(months, (r) => r.income), sum(months, (r) => r.expense), sum(months, (r) => r.result),
      '', last.cash, last.receivables, last.payables],
  };
}

function reportEnd({state,today}) {
  const day=today?.();
  return day && day.slice(0,7)===state.month ? day : fiscalMonthEnd(state.month);
}

export function periodStart(ctx, count = 1) {
  const {state,params}=ctx;
  const requested = params.get('from');
  if (state.history.some(r => r.month === requested)) return requested;
  // A fiscal-year link can start before the farm's first recorded month.
  if (requested && requested < state.history[0].month) return state.history[0].month;
  const year = fiscalYearAt(state, reportEnd(ctx));
  return (year && state.history.find(r => r.month >= year.from)?.month) || state.history.slice(-count)[0].month;
}

// Statement links preserve the exact date range and dimension selection.
// Restore the opening and closing entries needed for a financial position,
// and keep both sides of cash transfers together for cash-flow classification.
function relatedStatement(view,ctx,from) {
  const {state,tr,params}=ctx;
  const dates=profitPeriod(ctx,from);
  const flags=new Set((params.get('plFlags') || '').split(','));
  const {report:scope,postings}=statementScope(ctx,dates,flags,null,'related');
  if (scope.error) return {scope};
  return scopedTable(view,state,tr,scope,postings);
}

function scopedTable(view,state,tr,scope,postings) {
  const vouchers=new Map();
  for (const line of postings) {
    const {ref,date,opening}=line;
    const id=JSON.stringify([ref,date,opening]);
    if (!vouchers.has(id)) vouchers.set(id,{ref,date,opening,lines:[]});
    vouchers.get(id).lines.push(line);
  }
  const data=period(state,scope.gl.from,{},null,false,vouchers.values());
  const body=view==='balance-sheet'?balanceSheet(data,tr):cashFlow(data,state,tr,scope.cash);
  return {...body,scope,from:scope.gl.from};
}

function report(view, ctx) {
  const {state,tr,params}=ctx;
  const from = periodStart(ctx, view === 'comparison' ? 12 : 1);
  if ((view==='balance-sheet' || view==='cash-flow') && params.has('plFrom') && params.has('plTo'))
    return relatedStatement(view,ctx,from);
  if (view === 'comparison') return { from, ...comparison(state, from, tr) };
  const custom = dimensionReports.has(view) ? dimensionReport(state, params, tr) : undefined;
  const dimensions = { ...custom?.filters };
  const center = params.get('center');
  if (custom && center && state.setup?.some(e => e.type === 'cost_center' && e.ref === center)) dimensions.center = center;
  // The compact CSV and ratios share the exact start used by the matrix.
  // Keep an explicit month filter as a calendar month.
  const glTo=reportEnd(ctx);
  const year=!params.has('from') && fiscalYearAt(state,glTo);
  const glFrom=year && year.from===from && fiscalStart(year);
  const dates=glFrom && glFrom>from+'-01' ? {glFrom:glFrom<state.start?state.start:glFrom,glTo} : undefined;
  const data = period(state, from, dimensions, custom, view==='profit-and-loss' || view==='financial-ratios',undefined,dates);
  switch (view) {
    case 'profit-and-loss': return { from, dates, dimensions, ...profitLoss(data, tr) };
    case 'balance-sheet': return { from, dates, dimensions, ...balanceSheet(data, tr) };
    case 'cash-flow': return { from, dates, dimensions, ...cashFlow(data, state, tr) };
    case 'financial-ratios': return { from, dates, ...ratios(data, state, tr) };
    default: throw new TypeError('Unknown financial report');
  }
}

export function renderFinancialTable(view, ctx, { from, account, options, heads, sub, lines, total, dimensions, scope, dates }, exporting) {
  const { state, tr, E, F, M, panel, table, monthName, link, btn, pill } = ctx;
  if (scope?.error) return exporting?ctx.toast?.(scope.error,true):
    panel(scope.error,'',link(view,tr('مسح الفلاتر'),{}));
  const scale=scope?10**scope.fxPrecision:moneyScale(state);
  function value(cell) {
    if (typeof cell === 'number') return cell === 0 ? 0 : cell / scale;
    if (typeof cell === 'string') return cell;
    if (cell?.bold) return value(cell.value);
    if (cell?.percent !== undefined) return cell.percent.toFixed(2) + '%';
    return cell?.units ?? cell?.text ?? cell;
  }
  if (exporting)
    return ctx.csv(scope?[view,scope.first,scope.last,scope.currency].join('-'):from ? view + '-' + from : view,
      heads, (total ? [...lines, total] : lines).map((row) => row.map(value)));

  function cell(v) {
    if (v == null) return '—';
    if (typeof v === 'number') return scope?'<bdi class="num">'+E(F(v/scale,scope.fxPrecision))+'</bdi>':M(v === 0 ? 0 : v);
    if (typeof v === 'string') return E(v);
    if (v.bold) return '<strong>' + cell(v.value) + '</strong>';
    if (v.account) return link('general-ledger', v.text, { account: v.account, ...(from ? { from } : {}), ...dimensions, ...dates, ...scope?.gl });
    if (v.ref) return btn(v.text, 'detail', v.ref, 'small ghost');
    if (v.percent !== undefined) return '<span class="num">' + E(F(v.percent, 2)) + '%</span>';
    if (v.units !== undefined) return '<span class="num">' + E(F(v.units, Number.isInteger(v.units) ? 0 : 3)) + '</span>';
    if (v.ok !== undefined) return pill(v.text, v.ok ? 'closed' : 'open');
    return E(v);
  }
  function filter(name, label, value, options) {
    return `<label class="caption">${E(label)} <select class="select-top" data-acc-filter="${E(name)}">${options.map(([id, text]) =>
      `<option value="${E(id)}" ${id === value ? 'selected' : ''}>${E(text)}</option>`).join('')}</select></label>`;
  }
  let controls = !from ? '' : filter('from', tr('من شهر'), from, state.history.map((r) => [r.month, monthName(r.month)]));
  if (account !== undefined) controls += filter('account', tr('الحساب'), account, options);
  if (dimensions) {
    const options = (state.setup ?? []).filter(e => e.type === 'cost_center').map(e => [e.ref,e.name+' · '+e.ref]);
    const rule = state.professional?.find(r => r.kind === 'dimension' && r.code === 'center' && !r.disabled);
    if (options.length) controls += filter('center',rule?.name || tr('مركز تكلفة'),dimensions.center ?? '',[['',tr('الكل')],...options]);
    controls += dimensionControls(state, tr, filter, dimensions);
  }
  const title = scope?scope.first+' – '+scope.last:dates?dates.glFrom+' – '+dates.glTo:
    !from || from === state.month ? monthName(state.month) : monthName(from) + ' – ' + monthName(state.month);
  if (scope) {
    const labels=new Map([['center',tr('مركز تكلفة')],['project',tr('المشروع')],
      ...scope.dimensions.map(([rule])=>[dimensionKey(rule.code),rule.name])]);
    const selections=Object.entries(scope.extra).flatMap(([key,ids])=>
      ids.map(id=>(labels.get(key) || key)+' · '+(id || tr('دون تحديد'))));
    sub=[sub,...Object.values(scope.filters),...selections].join(' · ');
    controls=scope.cash?'':link('profit-and-loss',tr('الأرباح والخسائر'),Object.fromEntries(ctx.params))+
      link(view,tr('مسح الفلاتر'),{});
  }
  return panel(title + ' · ' + (scope?.currency || tr('ر.س')), sub,
    table(heads, lines.map((row) => row.map(cell)), { total: total?.map(cell), hint: tr('اختر فترة أخرى') }),
    controls);
}

export function accountingReport(view, ctx) {
  if (view==='cash-flow' && detailedCash(ctx)) return renderCash(ctx,false);
  if (view==='balance-sheet' && detailedBalance(ctx)) return renderBalance(ctx,periodStart(ctx));
  if (view==='profit-and-loss' && detailedProfit(ctx)) return renderProfit(ctx,periodStart(ctx));
  if (view==='trial-balance') return renderTrial(ctx,periodStart(ctx));
  if (view==='general-ledger') return renderLedger(ctx,periodStart(ctx));
  return renderFinancialTable(view, ctx, report(view, ctx));
}

export function exportAccountingReport(view, ctx) {
  if (view==='cash-flow' && detailedCash(ctx)) return renderCash(ctx,true);
  if (view==='balance-sheet' && detailedBalance(ctx)) return renderBalance(ctx,periodStart(ctx),true);
  if (view==='profit-and-loss' && detailedProfit(ctx)) return renderProfit(ctx,periodStart(ctx),true);
  if (view==='trial-balance') return renderTrial(ctx,periodStart(ctx),true);
  if (view==='general-ledger') return renderLedger(ctx,periodStart(ctx),true);
  return renderFinancialTable(view, ctx, report(view, ctx), true);
}

function renderCash(ctx,exporting) {
  const f=cashReport(ctx,periodStart(ctx));
  if (f.error || f.view!=='direct') return renderStatement(ctx,f,exporting);
  const table=scopedTable('cash-flow',ctx.state,ctx.tr,f,f.postings);
  const output=renderFinancialTable('cash-flow',ctx,table,exporting);
  return exporting?output:'<div class="tb-report pl-report cf-report">'+
    statementControls(ctx,f)+output+statements(ctx,f)+'</div>';
}

// Preserve the original receipts/payments columns for compact API consumers.
function detailedCash(ctx) {
  return ctx.cashDetails || ctx.view==='cash-flow' ||
    ['plStart','plEnd','plFreq','plView','plFlags','plGroup','plTemplate'].some(key=>ctx.params.has(key));
}

// Keep the existing short two-amount output for callers of the original export API.
function detailedProfit(ctx) {
  return ctx.profitDetails || [...ctx.params.keys()].some(key=>key.startsWith('pl'));
}

// Direct callers of the legacy balance export expect opening/change/closing.
// The workspace and explicit statement controls use the period matrix.
function detailedBalance(ctx) {
  return ctx.balanceDetails || ctx.view==='balance-sheet' ||
    ['plStart','plEnd','plFreq','plView','plFlags','plGroup','plTemplate'].some(key=>ctx.params.has(key));
}
