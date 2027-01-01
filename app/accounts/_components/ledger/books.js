import { currencyPrecision, currencyStep, moneyScale } from '../../../../public/base-currency.js';
import { allocationCells, allocationHeads } from '../banking/allocations.js';
import { splitEntry } from '../../../../public/center-allocation.js';
import { budgetYear } from '../../../../public/budget-period.js';
import * as allocation from './cost-center-allocation.js';
import * as budgetDocuments from './budget-documents.js';
import { commitmentPanel } from './budget-commitments.js';
import { varianceReport } from '../reports/budget-variance.js';
import { annualPanel } from './professional-budget.js';
import { distributionPanel } from './monthly-distribution.js';
import { dimensionControls, dimensionReport } from './custom-dimensions.js';
import { dimensionEntries } from '../../../../public/accounting-dimensions.js';
import { bankMovements, cashMovementKey } from '../../../../public/bank-fx.js';
import { accountGroups } from './account-scope.js';
import { defaultAges } from '../../../../public/receivable-filters.js';

export { bankMovements, cashMovementKey, accountGroups };

export function settingsLabels(tr) {
  return {
    cashAccount: tr('الحساب النقدي الافتراضي'),
    saleDays: tr('مهلة تحصيل المبيعات بالأيام'),
    purchaseDays: tr('مهلة سداد المشتريات بالأيام'),
    saleTax: tr('ضريبة المبيعات الافتراضية (%)'),
    purchaseTax: tr('ضريبة المشتريات الافتراضية (%)'),
  };
}

function settings({ state, tr, E, panel, list, btn }) {
  const values = state.accountingSettings;
  const fields = Object.entries(settingsLabels(tr)).map(([key, label]) =>
    [label, E(key === 'cashAccount' ? values.cashAccount + ' · ' + state.accounts[values.cashAccount][0] : values[key] === '' ? '—' : values[key])]);
  fields.push([tr('حدود أعمار الذمم الافتراضية بالأيام'),'<bdi dir="ltr">'+E(values.ageingRange || defaultAges.join(', '))+'</bdi>']);
  fields.push([tr('بداية الجرد الدوري للمواد'),E(values.periodicFrom || tr('الجرد المستمر'))]);
  return panel(tr('إعدادات المحاسبة'), tr('تظهر القيم المقترحة في النماذج الجديدة ويمكن تغييرها لكل مستند.'),
    list(fields), btn(tr('تعديل'), 'acc-settings', '', 'primary', 'edit'));
}

const sum = (rows, key) => rows.reduce((n, row) => n + row[key], 0);

function filter(ctx, name, title, options, value = ctx.params.get(name)) {
  return `<label class="caption">${ctx.E(title)} <select class="select-top" data-acc-filter="${ctx.E(name)}">
    ${options.map(([id, label]) => `<option value="${ctx.E(id)}" ${id === value ? 'selected' : ''}>${ctx.E(label)}</option>`).join('')}
  </select></label>`;
}

function bankAccounts(ctx, exporting) {
  const { state, tr, E, link, M, btn, periodRows, panel, table, csv, view } = ctx;
  const movements = periodRows(bankMovements(state));
  const rows = state.chartOfAccounts.filter(a => a.cash).map(a => {
    const entries = movements.filter(l => l.account === a.code);
    const dr = sum(entries, 'debit'), cr = sum(entries, 'credit');
    const balance = state.balances[a.code];
    return { ...a, amounts: [balance - dr + cr, dr, cr, balance] };
  });
  const heads = [tr('الحساب'), tr('رصيد أول المدة'), tr('قبض'), tr('دفع'), tr('رصيد آخر المدة')];
  if (exporting) return csv(view, heads, rows.map(a => [a.code + ' · ' + a.name, ...a.amounts.map(n => n / moneyScale(state))]));
  return panel(tr('الحسابات البنكية والصناديق'), '',
    table([...heads, ''], rows.map(a => [
      link('bank-transactions', a.code + ' · ' + a.name, { account: a.code }), ...a.amounts.map(M),
      link('bank-reconciliation', tr('التسوية البنكية'), { account: a.code }),
    ]), { total: [E(tr('الإجمالي')), ...[0,1,2,3].map(i => M(rows.reduce((n,a) => n + a.amounts[i], 0))), ''] }),
    btn(tr('إضافة حساب نقدي'), 'acc-account', 'cash', 'primary', 'plus') +
    (state.bankDirectory ? btn(tr('تصدير الأرصدة'),'acc-ba-cash','','small','download') : '') +
    link('bank-profiles', tr('بيانات الحسابات المصرفية'), {}, 'btn small') +
    link('bank-feed', tr('مزامنة الحركات البنكية ومطابقتها'), {}, 'btn small') +
    (rows.length > 1 ? btn(tr('تحويل داخلي'), 'acc-transfer', '', '', 'convert') : ''));
}

function transactions(ctx, exporting) {
  const { state, tr, E, btn, M, csv, view, params, table, refText, panel, month, eventBtn, link } = ctx;
  const reconcile = view === 'bank-reconciliation';
  const accounts = state.chartOfAccounts.filter(a => a.cash).map(a => [a.code, a.code + ' · ' + a.name]);
  const requested = params.get('account');
  const account = accounts.some(([id]) => requested === id) ? requested : reconcile ? '111' : '';
  const rows = bankMovements(state).filter(row => !account || row.account === account);
  const status = params.get('status');
  const pending = rows.filter(row => !row.clearance);
  const partial = row => !row.clearance && row.allocatedAmount > 0;
  const lines = rows.filter(row => (reconcile || row.date.slice(0,7) === month) &&
    (status === 'pending' ? !row.clearance : status === 'cleared' ? row.clearance :
      status === 'partial' ? partial(row) : true)).reverse();
  const numbered = lines.some(row => row.lineNo);
  const withBooks = lines.some(row => row.book);
  const withParts = lines.some(row => row.allocations?.length);
  const cells = row => withParts ? allocationCells(ctx, row, row.debit + row.credit,
    currencyPrecision(state), exporting, reconcile) : [];
  const heads = [tr('التاريخ'), tr('المرجع'), ...(numbered ? [tr('رقم البند')] : []),
    tr('الحساب'), ...(withBooks ? [tr('دفتر مالي')] : []), tr('البيان'), tr('قبض'), tr('دفع'),
    ...(withParts ? allocationHeads(tr) : []), tr('تاريخ المطابقة')];
  if (exporting) return csv(view, heads, lines.map(row => [row.date, row.ref,
    ...(numbered ? [row.lineNo ?? ''] : []), row.account, ...(withBooks ? [row.book ?? ''] : []), row.desc,
    row.debit / moneyScale(state), row.credit / moneyScale(state), ...cells(row), row.clearance?.date || '']));
  const books = new Map((state.setup ?? []).filter(r => r.type === 'finance_book').map(r => [r.ref, r.name]));
  const controls = filter(ctx, 'account', tr('الحساب'), reconcile ? accounts :
    [['', tr('جميع الحسابات')], ...accounts], account) +
    filter(ctx, 'status', tr('الحالة'), [['',tr('الكل')],['pending', tr('قيد المطابقة')],
      ...(pending.some(partial) || status === 'partial' ? [['partial',tr('مطابقة جزئية')]] : []),
      ['cleared',tr('تمت المطابقة')]]);
  const tools = reconcile ? btn(tr('استيراد كشف البنك'), 'acc-statement', account, 'primary', 'upload') +
    btn(tr('إضافة حركات كشف البنك'), 'acc-feed-statement', account, 'small', 'plus') +
    link('bank-feed', tr('حركات البنك المستوردة'), { account }, 'btn small') :
    eventBtn('receive', tr('قبض')) + eventBtn('pay', tr('سداد')) +
    link('bank-reconciliation', tr('التسوية البنكية'), { account }, 'btn small');
  const book = reconcile ? state.balances[account] : 0;
  const receipts = sum(pending.filter(row => row.debit), 'remainingAmount');
  const payments = sum(pending.filter(row => row.credit), 'remainingAmount');
  const expected = book - receipts + payments;
  const statement = reconcile ? panel(tr('رصيد كشف البنك'), tr('طابق كل حركة بتاريخ ظهورها في كشف البنك حتى نهاية الشهر.'),
    ctx.list([[tr('رصيد الدفاتر'), M(book)], [tr('مقبوضات غير مطابقة'), M(receipts)],
      [tr('مدفوعات غير مطابقة'), M(payments)], [tr('الرصيد المتوقع في كشف البنك'), M(expected)]]) +
    `<div class="acc-check">${ctx.field({ name: 'statement', type: 'number', step: currencyStep(state), required: false,
      label: tr('رصيد كشف البنك للمقارنة') })}<span>${tr('الفرق')} <strong data-acc-difference="${expected}">—</strong></span></div>`) : '';
  return `<div class="actions acc-controls">${controls}${tools}</div>` + statement +
    panel(tr('حركة البنك والصندوق'), reconcile ? tr('من بداية التسجيل حتى نهاية الشهر') : '',
      table([...heads, ''], lines.map(row => [
        refText(row.date), btn(row.ref, 'detail', row.ref, 'small ghost'),
        ...(numbered ? [E(row.lineNo ?? '—')] : []), E(state.accounts[row.account][0]),
        ...(withBooks ? [E(books.get(row.book) || row.book || '—')] : []),
        E(row.desc), M(row.debit), M(row.credit), ...cells(row), row.clearance ? refText(row.clearance.date) : '—',
        row.clearance ? (reconcile && !row.allocations?.length && row.clearance.date > state.closedThrough
          ? btn(tr('إلغاء المطابقة'), 'void', row.clearance.ref, 'small danger')
          : ctx.pill(tr('تمت المطابقة'), 'closed')) :
          btn(tr('مطابقة'), 'acc-clear', cashMovementKey(row.account, row.ref, row.lineNo), 'small'),
      ]), { total: [...Array(heads.indexOf(tr('البيان'))).fill(''), E(tr('الإجمالي')),
        M(sum(lines, 'debit')), M(sum(lines, 'credit')),
        ...(withParts ? [M(sum(lines, 'allocatedAmount')), M(sum(lines, 'remainingAmount')), ''] : []), '', ''] }));
}

function documents(ctx, exporting) {
  const { state, tr, E, M, panel, table, TYPE, view, eventBtn, btn, csv, refText, periodRows } = ctx;
  const opening = view === 'opening-balances';
  const types = opening ? ['open_cash','open_due','open_stock','open_egg','open_asset','open_flock'] : ['capital','draw'];
  const rows = (opening ? state.records : periodRows(state.records))
    .filter(r => types.includes(r.type) || (opening && r.opening)).reverse();
  const heads = [tr('التاريخ'), tr('المرجع'), tr('العملية'), tr('البيان'), tr('المبلغ'), tr('ملاحظة')];
  if (exporting) return csv(view, heads, rows.map(r => [r.date, r.ref, TYPE[r.type], r.detail, r.value / moneyScale(state), r.note]));
  return panel(opening ? tr('الأرصدة الافتتاحية') : tr('تمويل المالك ومسحوباته'), opening ? state.start : '',
    table(heads, rows.map(r => [refText(r.date), btn(r.ref, 'detail', r.ref, 'small ghost'), E(TYPE[r.type]),
      E(r.detail), M(r.value), E(r.note)])),
    opening && state.start <= state.closedThrough ? ctx.pill(tr('مقفل'), 'closed') : types.map(t => eventBtn(t)).join(''));
}

function journals(ctx, exporting) {
  const { state, month, tr, E, M, btn, table, panel, csv, view, refText, params } = ctx;
  const events = new Map(state.events.map(e => [e.ref, e]));
  const transfers = new Set(state.paymentEntries?.filter(p=>p.type==='transfer').flatMap(p=>p.refs ?? [p.ref]));
  const disposals = new Set(state.journalEntries?.filter(e=>e.voucherType==='asset_disposal').map(e=>e.ref));
  const manual = ref => !transfers.has(ref) && !events.get(ref)?.transfer &&
    ['journal','reverse_journal'].includes(events.get(ref)?.type);
  const reversed = new Map(state.events.filter(e => e.type === 'reverse_journal').map(e => [e.journalRef, e.ref]));
  const custom = dimensionReport(state, params, tr);
  const rows = state.journal.filter(j =>
    (params.get('period') === 'all' || j.date.slice(0, 7) === month) &&
    (params.get('status') !== 'manual' || manual(j.ref)))
    .reverse().flatMap(dimensionEntries).filter(custom.matches);
  const heads = [tr('التاريخ'), tr('المرجع'), tr('البيان'), tr('مدين'), tr('دائن'), ...custom.heads];
  if (exporting) {
    const numbered = rows.some(j => j.lines.some(l => l.lineNo));
    return csv(view, [...heads, tr('الحساب'), ...(numbered ? [tr('رقم البند')] : [])], rows.flatMap(j =>
      j.lines.map(l => [j.date, j.ref, j.desc, l.debit / moneyScale(state), l.credit / moneyScale(state),
        ...custom.cells(j), l.account, ...(numbered ? [l.lineNo ?? ''] : [])])));
  }
  const filters = filter(ctx, 'period', tr('الفترة'), [['month',tr('الشهر المحدد')],['all',tr('جميع الفترات')]]) +
    filter(ctx, 'status', tr('النوع'), [['',tr('الكل')],['manual',tr('القيود اليدوية')]]) +
    dimensionControls(state, tr, (name, title, value, options) => filter(ctx, name, title, options, value), custom.filters);
  return panel(tr('دفتر اليومية'), tr('الاستحقاق مستقل عن الدفع؛ القيود تُنشأ تلقائيًا'),
    table([...heads, ''], rows.map(j => {
      const e = events.get(j.ref);
      const tools = e?.type === 'journal' && manual(j.ref) && !disposals.has(j.ref) ? (reversed.has(j.ref) ?
        btn(reversed.get(j.ref), 'detail', reversed.get(j.ref), 'small ghost') :
        btn(tr('عكس القيد'), 'acc-reverse', j.ref, 'small')) : '';
      return [refText(j.date), e && e.date === j.date ? btn(j.ref, 'detail', j.ref, 'small ghost') : refText(j.ref),
        `<details class="acc-posting"><summary>${E(j.desc)}</summary>${j.lines.map(line =>
          `<div>${line.lineNo ? E(tr('رقم البند') + ' ' + line.lineNo) + ' · ' : ''}${ctx.link('general-ledger', line.account + ' · ' + state.accounts[line.account][0], { account: line.account, ...custom.filters })}
          ${line.debit ? tr('مدين') : tr('دائن')} ${M(line.debit || line.credit)}</div>`).join('')}</details>`,
        M(sum(j.lines, 'debit')), M(sum(j.lines, 'credit')), ...custom.cells(j).map(E), tools];
    })), filters + btn(tr('قيد يومية جديد'), 'acc-journal', '', 'primary', 'plus'));
}

export function budgetRows(state) {
  const plan = state.budgets.find(p => p.code === state.month);
  const targets = new Map(plan?.lines.map(row => [row.account, row.amount]));
  const actuals = new Map();
  for (const j of state.journal) {
    if (j.periodClosing === true || j.date.slice(0, 7) !== state.month) continue;
    for (const l of j.lines) actuals.set(l.account, (actuals.get(l.account) ?? 0) + l.debit - l.credit);
  }
  return state.trial.filter(a => ['income','expense'].includes(a.group)).map(a => {
    const actual = (actuals.get(a.account) ?? 0) * (a.group === 'income' ? -1 : 1);
    const target = targets.get(a.account);
    const variance = target === undefined ? null : a.group === 'income' ? actual - target : target - actual;
    return { ...a, actual, target, variance };
  });
}

// Budget targets are stored per account and month. Only posted entries carry
// cost centers, so center totals represent actuals, never inferred targets.
function budgetDistribution(ctx, exporting, section, edit) {
  const { state, tr, E, link, month, monthName, table, panel, M, csv } = ctx;
  const monthly = section === 'monthly-distribution';
  const rows = [];
  if (monthly) {
    const year = budgetYear(state, month);
    for (const plan of state.budgets) {
      if (plan.code < year.from || plan.code > year.to || !plan.lines.length) continue;
      const row = { label: plan.code, income: 0, expense: 0 };
      for (const line of plan.lines) row[state.accounts[line.account][1]] += line.amount;
      rows.push(row);
    }
    rows.sort((a, b) => a.label.localeCompare(b.label));
  } else {
    const centers = new Map(state.setup.filter(r => r.type === 'cost_center' && !r.isGroup).map(r =>
      [r.ref, { center: r.ref, label: r.ref + ' · ' + r.name, income: 0, expense: 0 }]));
    const unassigned = { label: tr('غير موزع'), income: 0, expense: 0 };
    for (const entry of state.journal.filter(row => row.periodClosing !== true && row.date.slice(0, 7) === month).flatMap(splitEntry)) {
      const row = centers.get(entry.center) ?? unassigned;
      for (const line of entry.lines) {
        const group = state.accounts[line.account][1];
        if (group === 'income') row.income += line.credit - line.debit;
        if (group === 'expense') row.expense += line.debit - line.credit;
      }
    }
    rows.push(...centers.values(), unassigned);
  }
  const heads = [monthly ? tr('الشهر') : tr('مركز تكلفة'), tr('الإيرادات'), tr('المصروفات'), tr('صافي النتيجة')];
  const values = ({ income, expense }) => [income, expense, income - expense];
  if (exporting) return csv(section, heads, rows.map(row => [row.label, ...values(row).map(v => v / moneyScale(state))]));
  const total = { income: sum(rows, 'income'), expense: sum(rows, 'expense') };
  return (monthly ? distributionPanel(ctx) : allocation.render(ctx)) + panel(monthly ? tr('التوزيع الشهري') : tr('توزيع مركز التكلفة'),
    monthly ? tr('يعرض التوزيع أهداف الإيرادات والمصروفات المحفوظة لكل شهر من السنة المحددة.')
      : tr('الإيرادات والمصروفات الفعلية حسب مركز التكلفة المسجّل في قيود الشهر.'),
    table(heads, rows.map(row => [
      row.center ? link('general-ledger', row.label, { center: row.center }) : E(monthly ? monthName(row.label) : row.label),
      ...values(row).map(M),
    ]), { total: [E(tr('الإجمالي')), ...values(total).map(M)], hint: tr('اختر فترة أخرى') }),
    monthly ? edit : link('cost-centers', tr('مراكز التكلفة'), {}, 'btn small'));
}

function budget(ctx, exporting) {
  const { state, tr, E, btn, link, month, table, panel, M, csv, view, params } = ctx;
  const focus = params?.get('section');
  const edit = !exporting && month + '-01' > state.closedThrough ? btn(tr('تعديل الموازنة'), 'acc-budget', '', 'primary','edit') : '';
  if (focus === 'cost-center-allocation' || focus === 'monthly-distribution')
    return budgetDistribution(ctx, exporting, focus, edit);
  if (focus==='budget-variance') return varianceReport(ctx,exporting);
  const plan = focus === 'budget-plan';
  const heads = [tr('الحساب'), tr('المستهدف')];
  if (!plan) heads.push(tr('الفعلي'), tr('الانحراف'));
  const rows = budgetRows(state);
  if (exporting) return csv(plan ? 'budget-plan' : view, heads, rows.map(r => [r.account + ' · ' + r.name,
    ...(plan ? [r.target] : [r.target, r.actual, r.variance]).map(v => v == null ? '' : v / moneyScale(state))]));
  const groups = accountGroups(tr);
  return (plan ? annualPanel(ctx) : '') + panel(plan ? tr('ميزانية') : tr('الموازنة والانحرافات'),
    plan ? tr('اترك الحساب بلا قيمة لاستبعاده من الموازنة. الصفر هدف صريح.') :
      tr('الانحراف الموجب يعني إيرادًا أعلى أو مصروفًا أقل من المستهدف.'),
    ['income','expense'].map(k => {
      const section = rows.filter(r => r.group === k);
      const planned = section.filter(r => r.target != null);
      return `<h3>${E(groups[k])}</h3>` + table(heads, section.map(r => [
        link('general-ledger', r.account + ' · ' + r.name, { account: r.account }), M(r.target),
        ...(plan ? [] : [M(r.actual), `<span class="${r.variance < 0 ? 'bad' : 'good'}">${M(r.variance)}</span>`]),
      ]), { total: planned.length ? [E(tr('إجمالي البنود المخططة')), M(sum(planned,'target')),
        ...(plan ? [] : [M(sum(planned,'actual')), M(sum(planned,'variance'))])] : null });
    }).join(''), edit);
}

export function bookView(ctx, exporting = false) {
  switch (ctx.view) {
    case 'settings': return settings(ctx);
    case 'bank-accounts': return bankAccounts(ctx, exporting);
    case 'bank-reconciliation':
    case 'bank-transactions': return transactions(ctx, exporting);
    case 'owner-equity':
    case 'opening-balances': return documents(ctx, exporting);
    case 'journal-entry': return journals(ctx, exporting);
    case 'budgets': {
      const list=budgetDocuments.render(ctx,exporting);
      if (exporting) return list;
      const filtered=[...ctx.params.keys()].some(key=>key.startsWith('bd'));
      return list+commitmentPanel(ctx)+(filtered?'':annualPanel(ctx));
    }
    case 'budget': return budget(ctx, exporting);
  }
}
