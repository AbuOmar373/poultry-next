export const accountGroups = tr => ({
  asset: tr('الأصول'), liability: tr('الالتزامات'), equity: tr('حقوق الملكية'),
  income: tr('الإيرادات'), expense: tr('المصروفات'),
});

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
  return panel(tr('إعدادات المحاسبة'), tr('تظهر القيم المقترحة في النماذج الجديدة ويمكن تغييرها لكل مستند.'),
    list(fields), btn(tr('تعديل'), 'acc-settings', '', 'primary', 'edit'));
}

const sum = (rows, key) => rows.reduce((n, row) => n + row[key], 0);

// A transfer has one reference and two independent bank clearance dates.
export function bankMovements(state) {
  const accounts = new Set(state.chartOfAccounts.filter(a => a.cash).map(a => a.code));
  const openings = new Set(state.events.filter(e => e.type === 'open_cash').map(e => e.ref));
  const cleared = new Map(state.clearances.map(c => [c.cashAccount + ':' + c.transactionRef, c]));
  return state.journal.flatMap(({ date, ref, desc, lines }) => openings.has(ref) ? [] :
    lines.filter(l => accounts.has(l.account)).map(l =>
      ({ date, ref, desc, ...l, clearance: cleared.get(l.account + ':' + ref) })));
}

function filter(ctx, name, title, options, value = ctx.params.get(name)) {
  return `<label class="caption">${ctx.E(title)} <select class="select-top" data-acc-filter="${name}">
    ${options.map(([id, label]) => `<option value="${ctx.E(id)}" ${id === value ? 'selected' : ''}>${ctx.E(label)}</option>`).join('')}
  </select></label>`;
}

function accounts(ctx, exporting) {
  const { state, tr, E, btn, link, M, csv, view } = ctx;
  const groups = accountGroups(tr);
  const entries = state.chartOfAccounts;
  const kind = a => a.isGroup ? tr('مجموعة') : a.cash ? tr('حساب نقدي') :
    a.manual ? tr('يقبل القيود اليدوية') : tr('ترحيل تلقائي');
  if (exporting) return csv(view,
    [tr('الرمز'), tr('اسم الحساب'), tr('التصنيف'), tr('المجموعة الرئيسية'), tr('النوع'), tr('الرصيد')],
    entries.map(a => [a.code, a.name, groups[a.group], a.parent, kind(a), a.isGroup ? '' : state.balances[a.code] / 100]));
  const children = new Map();
  for (const row of entries) {
    const parent = row.parent || row.group;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(row);
  }
  function branch(key, label, root = false) {
    let total = 0;
    const rows = (children.get(key) ?? []).map(row => {
      const name = row.code + ' · ' + row.name;
      if (row.isGroup) {
        const child = branch(row.code, name);
        total += child.total;
        return child.html;
      }
      const balance = state.balances[row.code];
      total += balance;
      return `<div class="acc-leaf">${link('general-ledger', name, { account: row.code })}
        <small>${E(kind(row))}</small>${signed(balance)}</div>`;
    });
    return { total, html: `<details class="acc-tree" open><summary>
      <b>${E(label)}</b> ${signed(total)}</summary>
      ${rows.join('')}${btn(tr('إضافة حساب'), 'acc-account', root ? key : 'parent:' + key, 'small ghost', 'plus')}</details>` };
  }
  function signed(value) {
    return `<span class="acc-amount">${M(Math.abs(value))} ${value > 0 ? tr('مدين') : value < 0 ? tr('دائن') : ''}</span>`;
  }
  return ctx.panel(tr('دليل الحسابات'), tr('افتح الحساب لعرض الأستاذ. تُرحّل أرصدة المخزون والذمم والأصول من مستنداتها.'),
    Object.entries(groups).map(([key, label]) => branch(key, label, true).html).join(''),
    btn(tr('إضافة حساب'), 'acc-account', '', 'primary', 'plus'));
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
  if (exporting) return csv(view, heads, rows.map(a => [a.code + ' · ' + a.name, ...a.amounts.map(n => n / 100)]));
  return panel(tr('الحسابات البنكية والصناديق'), '',
    table([...heads, ''], rows.map(a => [
      link('bank-transactions', a.code + ' · ' + a.name, { account: a.code }), ...a.amounts.map(M),
      link('bank-reconciliation', tr('التسوية البنكية'), { account: a.code }),
    ]), { total: [E(tr('الإجمالي')), ...[0,1,2,3].map(i => M(rows.reduce((n,a) => n + a.amounts[i], 0))), ''] }),
    btn(tr('إضافة حساب نقدي'), 'acc-account', 'cash', 'primary', 'plus') +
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
  const lines = rows.filter(row => (reconcile || row.date.slice(0,7) === month) &&
    (status === 'pending' ? !row.clearance : status === 'cleared' ? row.clearance : true)).reverse();
  const heads = [tr('التاريخ'), tr('المرجع'), tr('الحساب'), tr('البيان'), tr('قبض'), tr('دفع'), tr('تاريخ المطابقة')];
  if (exporting) return csv(view, heads, lines.map(row => [row.date, row.ref, row.account, row.desc,
    row.debit / 100, row.credit / 100, row.clearance?.date || '']));
  const controls = filter(ctx, 'account', tr('الحساب'), reconcile ? accounts :
    [['', tr('جميع الحسابات')], ...accounts], account) +
    filter(ctx, 'status', tr('الحالة'), [['',tr('الكل')],['pending', tr('قيد المطابقة')],['cleared',tr('تمت المطابقة')]]);
  const tools = reconcile ? btn(tr('استيراد كشف البنك'), 'acc-statement', account, 'primary', 'upload') :
    eventBtn('receive', tr('قبض')) + eventBtn('pay', tr('سداد')) +
    link('bank-reconciliation', tr('التسوية البنكية'), { account }, 'btn small');
  const book = reconcile ? state.balances[account] : 0;
  const expected = book - sum(pending, 'debit') + sum(pending, 'credit');
  const statement = reconcile ? panel(tr('رصيد كشف البنك'), tr('طابق كل حركة بتاريخ ظهورها في كشف البنك حتى نهاية الشهر.'),
    ctx.list([[tr('رصيد الدفاتر'), M(book)], [tr('مقبوضات غير مطابقة'), M(sum(pending, 'debit'))],
      [tr('مدفوعات غير مطابقة'), M(sum(pending, 'credit'))], [tr('الرصيد المتوقع في كشف البنك'), M(expected)]]) +
    `<div class="acc-check">${ctx.field({ name: 'statement', type: 'number', step: '0.01', required: false,
      label: tr('رصيد كشف البنك للمقارنة') })}<span>${tr('الفرق')} <strong data-acc-difference="${expected}">—</strong></span></div>`) : '';
  return `<div class="actions acc-controls">${controls}${tools}</div>` + statement +
    panel(tr('حركة البنك والصندوق'), reconcile ? tr('من بداية التسجيل حتى نهاية الشهر') : '',
      table([...heads, ''], lines.map(row => [
        refText(row.date), btn(row.ref, 'detail', row.ref, 'small ghost'), E(state.accounts[row.account][0]),
        E(row.desc), M(row.debit), M(row.credit), row.clearance ? refText(row.clearance.date) : '—',
        row.clearance ? (reconcile && row.clearance.date > state.closedThrough
          ? btn(tr('إلغاء المطابقة'), 'void', row.clearance.ref, 'small danger')
          : ctx.pill(tr('تمت المطابقة'), 'closed')) :
          btn(tr('مطابقة'), 'acc-clear', JSON.stringify([row.account, row.ref]), 'small'),
      ]), { total: ['', '', '', E(tr('الإجمالي')), M(sum(lines, 'debit')), M(sum(lines, 'credit')), '', ''] }));
}

function documents(ctx, exporting) {
  const { state, tr, E, M, panel, table, TYPE, view, eventBtn, btn, csv, refText, periodRows } = ctx;
  const opening = view === 'opening-balances';
  const types = opening ? ['open_cash','open_due','open_stock','open_egg','open_asset','open_flock'] : ['capital','draw'];
  const rows = (opening ? state.records : periodRows(state.records)).filter(r => types.includes(r.type)).reverse();
  const heads = [tr('التاريخ'), tr('المرجع'), tr('العملية'), tr('البيان'), tr('المبلغ'), tr('ملاحظة')];
  if (exporting) return csv(view, heads, rows.map(r => [r.date, r.ref, TYPE[r.type], r.detail, r.value / 100, r.note]));
  return panel(opening ? tr('الأرصدة الافتتاحية') : tr('تمويل المالك ومسحوباته'), opening ? state.start : '',
    table(heads, rows.map(r => [refText(r.date), btn(r.ref, 'detail', r.ref, 'small ghost'), E(TYPE[r.type]),
      E(r.detail), M(r.value), E(r.note)])),
    opening && state.start <= state.closedThrough ? ctx.pill(tr('مقفل'), 'closed') : types.map(t => eventBtn(t)).join(''));
}

function journals(ctx, exporting) {
  const { state, month, tr, E, M, btn, table, panel, csv, view, refText, params } = ctx;
  const events = new Map(state.events.map(e => [e.ref, e]));
  const reversed = new Map(state.events.filter(e => e.type === 'reverse_journal').map(e => [e.journalRef, e.ref]));
  const rows = state.journal.filter(j =>
    (params.get('period') === 'all' || j.date.slice(0, 7) === month) &&
    (params.get('status') !== 'manual' || ['journal', 'reverse_journal'].includes(events.get(j.ref)?.type))).reverse();
  const heads = [tr('التاريخ'), tr('المرجع'), tr('البيان'), tr('مدين'), tr('دائن')];
  if (exporting) return csv(view, [...heads, tr('الحساب')], rows.flatMap(j =>
    j.lines.map(l => [j.date, j.ref, j.desc, l.debit / 100, l.credit / 100, l.account])));
  const filters = filter(ctx, 'period', tr('الفترة'), [['month',tr('الشهر المحدد')],['all',tr('جميع الفترات')]]) +
    filter(ctx, 'status', tr('النوع'), [['',tr('الكل')],['manual',tr('القيود اليدوية')]]);
  return panel(tr('دفتر اليومية'), tr('الاستحقاق مستقل عن الدفع؛ القيود تُنشأ تلقائيًا'),
    table([...heads, ''], rows.map(j => {
      const e = events.get(j.ref);
      const tools = e?.type === 'journal' ? (reversed.has(j.ref) ?
        btn(reversed.get(j.ref), 'detail', reversed.get(j.ref), 'small ghost') :
        btn(tr('عكس القيد'), 'acc-reverse', j.ref, 'small')) : '';
      return [refText(j.date), e && e.date === j.date ? btn(j.ref, 'detail', j.ref, 'small ghost') : refText(j.ref),
        `<details class="acc-posting"><summary>${E(j.desc)}</summary>${j.lines.map(line =>
          `<div>${ctx.link('general-ledger', line.account + ' · ' + state.accounts[line.account][0], { account: line.account })}
          ${line.debit ? tr('مدين') : tr('دائن')} ${M(line.debit || line.credit)}</div>`).join('')}</details>`,
        M(sum(j.lines, 'debit')), M(sum(j.lines, 'credit')), tools];
    })), filters + btn(tr('قيد يومية جديد'), 'acc-journal', '', 'primary', 'plus'));
}

export function budgetRows(state) {
  const plan = state.budgets.find(p => p.code === state.month);
  const targets = new Map(plan?.lines.map(row => [row.account, row.amount]));
  const actuals = new Map();
  for (const j of state.journal) {
    if (j.date.slice(0, 7) !== state.month) continue;
    for (const l of j.lines) actuals.set(l.account, (actuals.get(l.account) ?? 0) + l.debit - l.credit);
  }
  return state.trial.filter(a => ['income','expense'].includes(a.group)).map(a => {
    const actual = (actuals.get(a.account) ?? 0) * (a.group === 'income' ? -1 : 1);
    const target = targets.get(a.account);
    const variance = target === undefined ? null : a.group === 'income' ? actual - target : target - actual;
    return { ...a, actual, target, variance };
  });
}

function budget(ctx, exporting) {
  const { state, tr, E, btn, link, month, table, panel, M, csv, view } = ctx;
  const heads = [tr('الحساب'), tr('المستهدف'), tr('الفعلي'), tr('الانحراف')];
  const rows = budgetRows(state);
  if (exporting) return csv(view, heads, rows.map(r => [r.account + ' · ' + r.name,
    ...[r.target, r.actual, r.variance].map(v => v == null ? '' : v / 100)]));
  const groups = accountGroups(tr);
  return panel(tr('الموازنة والانحرافات'), tr('الانحراف الموجب يعني إيرادًا أعلى أو مصروفًا أقل من المستهدف.'),
    ['income','expense'].map(k => {
      const section = rows.filter(r => r.group === k);
      const planned = section.filter(r => r.target != null);
      return `<h3>${E(groups[k])}</h3>` + table(heads, section.map(r => [
        link('general-ledger', r.account + ' · ' + r.name, { account: r.account }), M(r.target), M(r.actual),
        `<span class="${r.variance < 0 ? 'bad' : 'good'}">${M(r.variance)}</span>`,
      ]), { total: planned.length ? [E(tr('إجمالي البنود المخططة')), M(sum(planned,'target')),
        M(sum(planned,'actual')), M(sum(planned,'variance'))] : null });
    }).join(''), month + '-01' > state.closedThrough ? btn(tr('تعديل الموازنة'), 'acc-budget', '', 'primary','edit') : '');
}

export function bookView(ctx, exporting = false) {
  switch (ctx.view) {
    case 'settings': return settings(ctx);
    case 'chart-of-accounts': return accounts(ctx, exporting);
    case 'bank-accounts': return bankAccounts(ctx, exporting);
    case 'bank-reconciliation':
    case 'bank-transactions': return transactions(ctx, exporting);
    case 'owner-equity':
    case 'opening-balances': return documents(ctx, exporting);
    case 'journal-entry': return journals(ctx, exporting);
    case 'budget': return budget(ctx, exporting);
  }
}
