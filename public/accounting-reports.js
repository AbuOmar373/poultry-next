// Reports and CSV use the same rows. All amounts remain in integer halalas
// until presentation. The server has already scoped the ledger to the farm,
// dataset and end month and calculated month-end costing entries.
const sum = (rows, get) => rows.reduce((n, row) => n + get(row), 0);
const split = (balance) => [Math.max(0, balance), Math.max(0, -balance)];
const movement = (line) => line.debit - line.credit;
const active = (row) => row.opening || row.debit || row.credit;
const accountLink = ({ account, name }) => ({ account, text: account + ' · ' + name });
const subtotal = (...cells) => cells.map((value) => ({ bold: true, value }));

function period(state, from, dimensions = {}) {
  const events = new Map(state.events.map((event) => [event.ref, event]));
  const accounts = new Map(state.trial.map(({ account, name, group }) => [
    account, { account, name, group, opening: 0, debit: 0, credit: 0, closing: 0 },
  ]));
  const entries = [];
  for (const entry of state.journal) {
    if ((dimensions.center && entry.center !== dimensions.center) ||
        (dimensions.book && entry.book !== dimensions.book)) continue;
    const event = events.get(entry.ref);
    // Opening documents belong to opening balances even in the first month.
    // Generated month-end entries have no source document.
    const opening = entry.date < from + '-01' ||
      (event?.date === entry.date && event.type.startsWith('open_'));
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

function trialBalance({ rows }, tr) {
  const heads = [tr('الحساب'), tr('أول المدة مدين'), tr('أول المدة دائن'), tr('مدين'), tr('دائن'),
    tr('آخر المدة مدين'), tr('آخر المدة دائن')];
  const lines = rows.map((r) => [
    accountLink(r), ...split(r.opening), r.debit, r.credit, ...split(r.closing),
  ]);
  return {
    sub: tr('يشمل رصيد أول المدة المستندات الافتتاحية. اختر حسابًا لمراجعة حركته.'),
    heads, lines,
    total: heads.map((_, i) => i ? sum(lines, (line) => line[i]) : tr('الإجمالي')),
  };
}

function generalLedger({ entries, events, accounts }, account, tr) {
  const heads = [tr('التاريخ'), tr('المرجع'), tr('البيان'), tr('القطيع'), tr('الحساب'),
    tr('مدين'), tr('دائن'), tr('الرصيد المدين'), tr('الرصيد الدائن')];
  const lines = [];
  const running = new Map();
  let debit = 0, credit = 0;
  for (const row of accounts.values()) {
    if (account && account !== row.account) continue;
    running.set(row.account, row.opening);
    if (row.opening || account)
      lines.push(['', '', tr('رصيد افتتاحي'), '', accountLink(row), '', '', ...split(row.opening)]);
  }
  for (const entry of entries) {
    const event = events.get(entry.ref);
    const ref = event?.date === entry.date ? { ref: entry.ref, text: entry.ref } : entry.ref;
    for (const line of entry.lines) {
      if (!running.has(line.account)) continue;
      const balance = running.get(line.account) + movement(line);
      running.set(line.account, balance);
      debit += line.debit;
      credit += line.credit;
      lines.push([entry.date, ref, entry.desc, entry.flock, accountLink(accounts.get(line.account)),
        line.debit, line.credit, ...split(balance)]);
    }
  }
  const balances = [...running.values()];
  return {
    sub: tr('يظهر الرصيد بعد كل حركة في حسابها. افتح المرجع لعرض المستند.'),
    heads, lines, total: ['', '', tr('الإجمالي'), '', '', debit, credit,
      sum(balances, (n) => Math.max(n, 0)), sum(balances, (n) => Math.max(-n, 0))],
  };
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

function cashFlow({ events, entries, accounts }, state, tr) {
  const cash = new Set(state.chartOfAccounts.filter((a) => a.cash && !a.isGroup).map((a) => a.code));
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

export function periodStart({ state, params }, count = 1) {
  const requested = params.get('from');
  return state.history.some((r) => r.month === requested) ? requested : state.history.slice(-count)[0].month;
}

function report(view, { state, tr, params }) {
  const from = periodStart({ state, params }, view === 'comparison' ? 12 : 1);
  const account = state.trial.some((r) => r.account === params.get('account')) ? params.get('account') : '';
  if (view === 'comparison') return { from, ...comparison(state, from, tr) };
  const dimensions = {};
  if (['general-ledger', 'profit-and-loss', 'trial-balance', 'balance-sheet'].includes(view))
    for (const [tag,kind] of [['center','cost_center'],['book','finance_book']]) {
      const value = params.get(tag);
      if (value && state.setup?.some(e => e.type === kind && e.ref === value)) dimensions[tag] = value;
    }
  const data = period(state, from, dimensions);
  switch (view) {
    case 'general-ledger': return { from, account, dimensions, ...generalLedger(data, account, tr) };
    case 'trial-balance': return { from, dimensions, ...trialBalance(data, tr) };
    case 'profit-and-loss': return { from, dimensions, ...profitLoss(data, tr) };
    case 'balance-sheet': return { from, dimensions, ...balanceSheet(data, tr) };
    case 'cash-flow': return { from, ...cashFlow(data, state, tr) };
    case 'financial-ratios': return { from, ...ratios(data, state, tr) };
    default: throw new TypeError('Unknown financial report');
  }
}

export function renderFinancialTable(view, ctx, { from, account, heads, sub, lines, total, dimensions }, exporting) {
  const { state, tr, E, F, M, panel, table, monthName, link, btn, pill } = ctx;
  function value(cell) {
    if (typeof cell === 'number') return cell === 0 ? 0 : cell / 100;
    if (typeof cell === 'string') return cell;
    if (cell?.bold) return value(cell.value);
    if (cell?.percent !== undefined) return cell.percent.toFixed(2) + '%';
    return cell?.units ?? cell?.text ?? cell;
  }
  if (exporting)
    return ctx.csv(from ? view + '-' + from : view, heads, (total ? [...lines, total] : lines).map((row) => row.map(value)));

  function cell(v) {
    if (v == null) return '—';
    if (typeof v === 'number') return M(v === 0 ? 0 : v);
    if (typeof v === 'string') return E(v);
    if (v.bold) return '<strong>' + cell(v.value) + '</strong>';
    if (v.account) return link('general-ledger', v.text, { account: v.account, ...(from ? { from } : {}), ...dimensions });
    if (v.ref) return btn(v.text, 'detail', v.ref, 'small ghost');
    if (v.percent !== undefined) return '<span class="num">' + E(F(v.percent, 2)) + '%</span>';
    if (v.units !== undefined) return '<span class="num">' + E(F(v.units, Number.isInteger(v.units) ? 0 : 3)) + '</span>';
    if (v.ok !== undefined) return pill(v.text, v.ok ? 'closed' : 'open');
    return E(v);
  }
  function filter(name, label, value, options) {
    return `<label class="caption">${E(label)} <select class="select-top" data-acc-filter="${name}">${options.map(([id, text]) =>
      `<option value="${E(id)}" ${id === value ? 'selected' : ''}>${E(text)}</option>`).join('')}</select></label>`;
  }
  let controls = !from ? '' : filter('from', tr('من شهر'), from, state.history.map((r) => [r.month, monthName(r.month)])) +
    (account === undefined ? '' : filter('account', tr('الحساب'), account, [
      ['', tr('جميع الحسابات')], ...state.trial.map((r) => [r.account, accountLink(r).text]),
    ]));
  if (dimensions) for (const [tag,kind,label] of [['center','cost_center',tr('مركز تكلفة')],['book','finance_book',tr('دفتر مالي')]]) {
    const options = (state.setup ?? []).filter(e => e.type === kind).map(e => [e.ref,e.name+' · '+e.ref]);
    if (options.length) controls += filter(tag,label,dimensions[tag] ?? '',[['',tr('الكل')],...options]);
  }
  const title = !from || from === state.month ? monthName(state.month) : monthName(from) + ' – ' + monthName(state.month);
  return panel(title + ' · ' + tr('ر.س'), sub,
    table(heads, lines.map((row) => row.map(cell)), { total: total?.map(cell), hint: tr('اختر فترة أخرى') }),
    controls);
}

export function accountingReport(view, ctx) {
  return renderFinancialTable(view, ctx, report(view, ctx));
}

export function exportAccountingReport(view, ctx) {
  return renderFinancialTable(view, ctx, report(view, ctx), true);
}
