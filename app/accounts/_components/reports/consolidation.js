import { baseCurrency, currencyPrecision, currencyStep, moneyScale } from '../../../../public/base-currency.js';
import { minorUnits } from '../../../../public/invoice-currency.js';
import { openInstallments } from '../../../../public/stock-payment-terms.js';
import { consolidationMenu as menu } from '../extension-menus.js';
import { invoiceCutoff } from '../parties/statements.js';

// Read only. The only source supplied by the API is the active farm. The
// user chooses other summaries explicitly and they never leave this tab.
const sessions = new WeakMap();
const version = 'bayyad-trial-v1';
const groups = new Set(['asset', 'liability', 'equity', 'income', 'expense']);
const maxBytes = 1024 * 1024;

function workspace({ sessionKey, tenant, state, month }) {
  if (!sessions.has(sessionKey)) sessions.set(sessionKey, new Map());
  const scopes = sessions.get(sessionKey);
  const key = JSON.stringify([tenant, month, baseCurrency(state)]);
  if (!scopes.has(key)) scopes.set(key, { imports: [], entries: [] });
  return scopes.get(key);
}

function checked(amount, tr) {
  if (!Number.isSafeInteger(amount)) throw Error(tr('تجاوز مجموع الأرصدة دقة الحساب.'));
  return amount;
}

// Only aggregate counts and base currency minor units leave the farm. The six buckets use the
// same due-date boundaries and live cutoff as the single-farm summaries.
function agingTotals(ctx) {
  const cutoff = invoiceCutoff(ctx);
  const side = () => ({ count: 0, buckets: Array(6).fill(0) });
  const aging = { cutoff, ar: side(), ap: side() };
  for (const bill of ctx.state.invoices) {
    if (!bill.balance) continue;
    const row = aging[bill.side];
    row.count++;
    for (const part of openInstallments(bill)) {
      const days = (Date.parse(cutoff) - Date.parse(part.date)) / 86400000;
      const index = [0, 30, 60, 90, 120, Infinity].findIndex(limit => days <= limit);
      row.buckets[index] = checked(row.buckets[index] + part.balance, ctx.tr);
    }
  }
  return aging;
}

function outstanding(rows, side, tr) {
  const amount = account => {
    const r = rows.find(row => row.account === account);
    return r ? checked(r.opening + (r.debit - r.credit), tr) : 0;
  };
  let balance=side==='ar'?amount('112'):checked(-amount('211')-amount('212'),tr);
  for (const row of rows) if (row.control===side)
    balance=checked(balance+(side==='ar'?1:-1)*checked(row.opening+(row.debit-row.credit),tr),tr);
  return balance || 0;
}

// Do not export invoices, parties, notes, user information or journal references.
export function snapshot(ctx) {
  const { state, tenant, month, tr } = ctx;
  const opening = new Set(state.events.filter(e => e.type.startsWith('open_') || e.opening).map(e => e.ref));
  const cash = new Set(state.chartOfAccounts.filter(a => a.cash).map(a => a.code));
  const controls=new Map(state.invoices.filter(b=>!['112','211','212'].includes(b.account)).map(b=>[b.account,b.side]));
  const rows = new Map(state.trial.map(({ account, name, group, debit, credit }) => [account,
    { account, name, group, ...(controls.has(account) && {control:controls.get(account)}), cash: cash.has(account), opening: debit - credit, debit: 0, credit: 0 }]));
  for (const entry of state.journal) {
    if (!entry.date.startsWith(month + '-') || opening.has(entry.ref)) continue;
    for (const { account, debit, credit } of entry.lines) {
      const row = rows.get(account);
      row.debit = checked(row.debit + debit, tr);
      row.credit = checked(row.credit + credit, tr);
      // Keep closing transfers in posted balances but distinguish them from
      // operating activity without exporting individual journal documents.
      if (entry.periodClosing === true)
        row.closingTransfer = checked((row.closingTransfer ?? 0) + (debit - credit), tr);
    }
  }
  for (const row of rows.values()) row.opening = checked(row.opening - (row.debit - row.credit), tr);
  return {
    format: version, currency: baseCurrency(state), month, mode: 'live', tenant, name: state.name,
    aging: agingTotals(ctx),
    rows: [...rows.values()].filter(r => r.opening || r.debit || r.credit),
  };
}

function validText(s) {
  return typeof s === 'string' && s.trim() && s.length <= 200 && !/[\u0000-\u001f\u007f]/.test(s);
}

export function readSnapshot(raw, { month, state, tr }) {
  const invalid = () => Error(tr('ملف ميزان المراجعة غير صالح أو غير متوازن.'));
  let doc;
  try { doc = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { throw invalid(); }
  if (doc?.format !== version || typeof doc.tenant !== 'string' || !/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(doc.tenant) ||
      !validText(doc.name) || !Array.isArray(doc.rows) || doc.rows.length > 5000) throw invalid();
  if (doc.currency !== baseCurrency(state) || doc.month !== month || doc.mode !== 'live')
    throw Error(tr('اختر ملفًا للشهر المحدد وبالعملة الأساسية للمزرعة.'));
  const codes = new Set();
  let initial = 0, dr = 0, cr = 0, transfers = 0;
  const rows = doc.rows.map(row => {
    if (!row || typeof row.account !== 'string' || !/^[A-Z0-9]{1,12}$/.test(row.account) || codes.has(row.account) ||
        !validText(row.name) || !groups.has(row.group) || typeof row.cash !== 'boolean' || (row.cash && row.group !== 'asset') ||
        ![row.opening, row.debit, row.credit].every(Number.isSafeInteger) || row.debit < 0 || row.credit < 0) throw invalid();
    const { account, name, group, cash, opening, debit, credit, closingTransfer, control } = row;
    if (control!==undefined && (cash || ['112','211','212'].includes(account) ||
        (control==='ar'?group!=='asset':control==='ap'?group!=='liability':true))) throw invalid();
    if (closingTransfer !== undefined) {
      if (!Number.isSafeInteger(closingTransfer) || closingTransfer > debit || closingTransfer < -credit ||
          !['income','expense','equity'].includes(group)) throw invalid();
      transfers = checked(transfers + closingTransfer, tr);
    }
    codes.add(account);
    initial = checked(initial + opening, tr);
    dr = checked(dr + debit, tr);
    cr = checked(cr + credit, tr);
    checked(opening + (debit - credit), tr);
    return { account, name, group, cash, opening, debit, credit, ...(control && {control}),
      ...(closingTransfer !== undefined ? {closingTransfer} : {}) };
  });
  if (initial !== 0 || dr !== cr || transfers !== 0) throw invalid();
  const farm = { tenant: doc.tenant, name: doc.name, currency: doc.currency, rows };
  if (doc.aging === undefined) return farm; // Earlier v1 files contain ledger totals only.
  const cutoff = doc.aging?.cutoff;
  if (typeof cutoff !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(cutoff) || cutoff.slice(0, 7) !== month ||
      !Number.isFinite(Date.parse(cutoff)) || new Date(cutoff).toISOString().slice(0, 10) !== cutoff) throw invalid();
  farm.aging = { cutoff };
  for (const side of ['ar', 'ap']) {
    const { count, buckets } = doc.aging[side] ?? {};
    if (!Number.isSafeInteger(count) || count < 0 || !Array.isArray(buckets) || buckets.length !== 6 ||
        buckets.some(n => !Number.isSafeInteger(n) || n < 0)) throw invalid();
    const sum = buckets.reduce((s, n) => checked(s + n, tr), 0);
    if (sum !== outstanding(rows, side, tr) || count > sum || count < buckets.filter(Boolean).length) throw invalid();
    farm.aging[side] = { count, buckets };
  }
  return farm;
}

function amounts(rows, tr) {
  const result = { assets: 0, liabilities: 0, capital: 0, retained: 0, income: 0, expense: 0, opening: 0, cash: 0 };
  const add = (key, amount) => { result[key] = checked(result[key] + amount, tr); };
  for (const row of rows) {
    const movement = checked(row.debit - row.credit + ((row.elimDr ?? 0) - (row.elimCr ?? 0)), tr);
    const end = checked(row.opening + movement, tr);
    if (row.group === 'asset') add('assets', end);
    if (row.group === 'liability') add('liabilities', -end);
    if (row.group === 'equity') add('capital', -end);
    if (row.group === 'income' || row.group === 'expense') add('retained', -end);
    const operating = checked(movement - (row.closingTransfer ?? 0), tr);
    if (row.group === 'income') add('income', -operating);
    if (row.group === 'expense') add('expense', operating);
    if (row.cash) {
      add('opening', row.opening);
      add('cash', end);
    }
  }
  result.result = result.income - result.expense;
  result.equity = result.capital + result.retained;
  result.net = result.cash - result.opening;
  for (const value of Object.values(result)) checked(value, tr);
  return result;
}

// A debit reduces a credit balance in one farm. The credit reduces a debit
// balance in a different farm. Prior months' P&L cannot be offset this month.
export function consolidate(sources, entries, tr) {
  const farms = new Set(), accounts = new Map(), available = new Map();
  for (const source of sources) {
    if (source.currency !== sources[0].currency)
      throw Error(tr('اختر ملفًا للشهر المحدد وبالعملة الأساسية للمزرعة.'));
    if (farms.has(source.tenant)) throw Error(tr('أُضيفت هذه المزرعة من قبل.'));
    farms.add(source.tenant);
    for (const row of source.rows) {
      const { account, group, name, cash, opening, debit, credit, closingTransfer = 0 } = row;
      if (!accounts.has(account)) accounts.set(account, { account, group, name, cash,
        opening: 0, debit: 0, credit: 0, elimDr: 0, elimCr: 0 });
      const total = accounts.get(account);
      if (total.group !== group || total.cash !== cash)
        throw Error(tr('تختلف تصنيفات الحساب {account} بين المزارع.', { account }));
      total.opening = checked(total.opening + opening, tr);
      total.debit = checked(total.debit + debit, tr);
      total.credit = checked(total.credit + credit, tr);
      total.closingTransfer = checked((total.closingTransfer ?? 0) + closingTransfer, tr);
      const current = group === 'income' || group === 'expense';
      const balance = checked((current ? -closingTransfer : opening) + (debit - credit), tr);
      if (!cash && balance) available.set(source.tenant + ':' + account, { account, balance, name });
    }
  }
  for (const entry of entries) {
    const debit = available.get(entry.dr), credit = available.get(entry.cr);
    const value = entry.amount;
    if (!debit || !credit || !Number.isSafeInteger(value) || value <= 0 || !validText(entry.note) ||
        entry.dr.split(':')[0] === entry.cr.split(':')[0] || debit.balance > -value || credit.balance < value)
      throw Error(tr('راجع حسابَي الاستبعاد في مزرعتين مختلفتين والمبلغ المتاح والبيان.'));
    debit.balance += value;
    credit.balance -= value;
    const a = accounts.get(debit.account), b = accounts.get(credit.account);
    a.elimDr = checked(a.elimDr + value, tr);
    b.elimCr = checked(b.elimCr + value, tr);
  }
  const rows = [...accounts.values()].sort((a, b) => a.account.localeCompare(b.account));
  const combined = amounts(rows, tr);
  return { rows, available, combined, separate: sources.map(s => amounts(s.rows, tr)) };
}

const split = amount => [Math.max(amount, 0), Math.max(-amount, 0)];

function trial(model, tr) {
  const heads = [tr('الحساب'), tr('أول المدة مدين'), tr('أول المدة دائن'), tr('مدين'), tr('دائن'),
    tr('استبعاد مدين'), tr('استبعاد دائن'), tr('آخر المدة مدين'), tr('آخر المدة دائن')];
  const lines = model.rows.map(row => {
    const { account, name, opening, debit, credit, elimDr, elimCr } = row;
    return [account + ' · ' + name, ...split(opening), debit, credit, elimDr, elimCr,
      ...split(opening + (debit - credit) + (elimDr - elimCr))];
  });
  const total = heads.map((_, i) => i ? lines.reduce((sum, line) => checked(sum + line[i], tr), 0) : tr('الإجمالي'));
  return { heads, lines, total };
}

function statements(model, sources, tr) {
  const heads = [tr('البند'), ...sources.map(s => s.tenant), tr('الاستبعادات'), tr('الإجمالي')];
  const fields = [
    ['income', tr('الإيرادات')], ['expense', tr('المصروفات')], ['result', tr('صافي الربح أو الخسارة')],
    ['assets', tr('إجمالي الأصول')], ['liabilities', tr('إجمالي الالتزامات')],
    ['capital', tr('حقوق الملكية قبل النتائج')], ['retained', tr('النتائج التراكمية')], ['equity', tr('إجمالي حقوق الملكية')],
    ['opening', tr('رصيد النقدية أول المدة')], ['net', tr('صافي التغير')], ['cash', tr('رصيد النقدية آخر المدة')],
  ];
  const lines = fields.map(([field, title]) => {
    const values = model.separate.map(summary => summary[field]);
    const amount = model.combined[field];
    return [title, ...values, checked(amount - values.reduce((v, x) => checked(v + x, tr), 0), tr), amount];
  });
  return { heads, lines };
}

function agingReport(ctx, sources, side, exporting) {
  const { tr, E, M, F, csv, view, table, panel, link } = ctx;
  const cutoff = sources[0].aging.cutoff;
  const heads = [tr('رمز المزرعة'), tr('المزرعة'), tr('تاريخ احتساب الأعمار'), tr('عدد الفواتير'),
    tr('غير متأخر'), tr('١–٣٠ يومًا'), tr('٣١–٦٠ يومًا'), tr('٦١–٩٠ يومًا'), tr('٩١–١٢٠ يومًا'),
    tr('أكثر من ١٢٠ يومًا'), tr('رصيد بلا تصنيف عمري'), tr('الباقي قبل الاستبعادات')];
  const rows = sources.map(s => {
    const due = outstanding(s.rows, side, tr);
    // A prior live snapshot can have a different date within this month.
    // Its current buckets cannot be reconstructed without individual invoices.
    if (s.aging?.cutoff !== cutoff)
      return [s.tenant, s.name, s.aging?.cutoff || tr('ملف بلا أعمار'), ...Array(7).fill(null), due, due];
    const { count, buckets } = s.aging[side];
    return [s.tenant, s.name, cutoff, count, ...buckets, 0, due];
  });
  const incomplete = rows.some(row => row[3] === null);
  const total = [tr('الإجمالي'), incomplete ? tr('الأعمار غير مكتملة') : '', cutoff];
  for (let i = 3; i < heads.length; i++) total.push(rows.reduce((sum, row) => checked(sum + (row[i] ?? 0), tr), 0));
  if (exporting) return csv(view, heads, [...rows, total].map(row =>
    row.map((v, i) => v === null ? '' : i < 4 ? v : v / moneyScale(ctx.state))));
  const format = row => row.map((v, i) => v === null ? '—' : i < 3 ? E(v) : i === 3 ? E(F(v)) : M(v));
  return panel(menu(tr)[2][view], tr('أعمار الذمم قبل الاستبعادات حتى {date}.', { date: cutoff }),
    (incomplete ? '<p class="callout warning">' + E(tr('الأعمار غير مكتملة. أعد تصدير الملفات القديمة أو ذات التاريخ المختلف. تشمل فئات الأعمار وعدد الفواتير الملفات المطابقة فقط.')) + '</p>' : '') +
      table(heads, rows.map(format), { total: format(total) }),
    side === 'ar' ? link('receivables-summary', tr('ملخص أعمار ذمم العملاء')) :
      link('payables-summary', tr('ملخص أعمار ذمم الموردين')));
}

export function render(ctx, exporting = false) {
  const { view, tr, E, M, csv, table, btn, panel, link } = ctx;
  const { imports, entries } = workspace(ctx);
  const sources = [snapshot(ctx), ...imports];
  const isTrial = view === 'consolidated-trial-balance';
  const side = view === 'consolidated-receivables' ? 'ar' : view === 'consolidated-payables' ? 'ap' : '';
  const clear = exporting ? '' : btn(tr('مسح التجميع'), 'acc-consolidation-clear', '', 'small danger');
  let model, report;
  try {
    model = consolidate(sources, entries, tr);
    if (side) {
      report = agingReport(ctx, sources, side, exporting);
      if (exporting) return report;
    } else {
      report = isTrial ? trial(model, tr) : statements(model, sources, tr);
      if (exporting) {
        const { heads, lines, total } = report;
        return csv(view, heads, (total ? [...lines, total] : lines)
          .map(([name, ...values]) => [name, ...values.map(n => n / moneyScale(ctx.state))]));
      }
    }
  } catch (err) {
    // Local data may have changed in another tab since the last elimination.
    if (exporting) throw err;
    return panel(tr('راجع بيانات التجميع'), err.message, '', clear);
  }
  const controls = btn(tr('تصدير ميزان المزرعة'), 'acc-consolidation-export', '', 'small', 'download') +
    btn(tr('إضافة ملفات المزارع'), 'acc-consolidation-import', '', 'primary', 'upload') + (imports.length ? clear : '');
  const other = isTrial ? link('consolidated-report', tr('القوائم المالية المجمّعة')) :
    link('consolidated-trial-balance', tr('ميزان المراجعة المجمّع'));
  const intro = panel(tr('مزارع التجميع'), tr('تُجمع الحسابات ذات الرمز نفسه. تحقّق من تطابق الدليل قبل الاعتماد. تُحفظ الملفات والاستبعادات في هذه الصفحة حتى إعادة التحميل فقط.'),
    table([tr('رمز المزرعة'), tr('المزرعة'), tr('إجمالي الأصول'), tr('صافي الربح أو الخسارة'), ''],
      sources.map((s, i) => [E(s.tenant), E(s.name), M(model.separate[i].assets), M(model.separate[i].result),
        i ? btn(tr('إزالة'), 'acc-consolidation-remove', s.tenant, 'small danger') : other])), controls);
  if (side) return intro + report;
  const { heads, lines, total } = report;
  const format = ([name, ...values]) => [E(name), ...values.map(M)];
  const elim = imports.length ? panel(tr('استبعاد المعاملات بين المزارع'), tr('تُطبَّق القيود على التجميع فقط، وتبقى دفاتر كل مزرعة كما هي.'),
    entries.length ? table([tr('مدين'), tr('دائن'), tr('المبلغ'), tr('البيان'), ''],
      entries.map((entry, i) => [E(entry.dr), E(entry.cr), M(entry.amount), E(entry.note),
        btn(tr('إزالة'), 'acc-consolidation-delete', String(i), 'small danger')])) : '',
    btn(tr('إضافة استبعاد'), 'acc-consolidation-eliminate', '', 'small', 'plus')) : '';
  return intro + elim + panel(isTrial ? tr('ميزان المراجعة المجمّع') : tr('القوائم المالية المجمّعة'),
    tr('تشمل حركة الشهر والأرصدة الختامية بالريال السعودي.'),
    table(heads, lines.map(format), { total: total && format(total) }));
}

function editor(ctx, title, body, onApprove) {
  const { tr, E, dialog, redraw } = ctx;
  dialog(title, ctx.month + ' · ' + baseCurrency(ctx.state), `<div id="consolidation-editor">${body}
    <div class="form-error" role="alert"></div>
    <div class="form-foot">
      <button type="button" class="btn primary" data-approve>${E(tr('إضافة إلى التجميع'))}</button>
      <button type="button" class="btn" data-action="close-dialog">${E(tr('رجوع'))}</button>
    </div></div>`);
  const el = document.getElementById('consolidation-editor');
  const modal = el.closest('dialog'), button = el.querySelector('[data-approve]');
  button.onclick = async () => {
    button.disabled = true;
    try {
      const commit = await onApprove(el);
      if (!el.isConnected || !modal.open) return;
      commit();
      modal.close();
      redraw();
    } catch (err) {
      el.querySelector('.form-error').textContent = err.message;
      button.disabled = false;
    }
  };
}

export function open(ctx, action, value) {
  const { tr, E, F, field, sf, nf, tf, download, redraw } = ctx;
  const scope = workspace(ctx);
  const current = snapshot(ctx);
  if (action === 'acc-consolidation-export') {
    const text = JSON.stringify(current);
    if (new Blob([text]).size > maxBytes || current.rows.length > 5000) throw Error(tr('يتجاوز الملف حد التجميع البالغ ميغابايت واحد و5000 حساب.'));
    return download(['bayyad', current.tenant, current.month].join('-') + '.json', text, 'application/json');
  }
  if (action === 'acc-consolidation-clear') {
    scope.imports = [];
    scope.entries = [];
  } else if (action === 'acc-consolidation-remove') {
    scope.imports = scope.imports.filter(s => s.tenant !== value);
    scope.entries = scope.entries.filter(e => !e.dr.startsWith(value + ':') && !e.cr.startsWith(value + ':'));
  } else if (action === 'acc-consolidation-delete') {
    scope.entries.splice(Number(value), 1);
  } else if (action === 'acc-consolidation-import') {
    return editor(ctx, tr('إضافة ملفات المزارع'), `<div class="field">
      <label for="consolidation-files">${E(tr('ملفات الميزان بصيغة JSON'))}</label>
      <input id="consolidation-files" type="file" accept=".json,application/json" multiple>
      <small>${E(tr('صدّر الميزان من هذه الشاشة لكل مزرعة. اختر ملفات موثوقة للشهر نفسه وبالعملة الأساسية نفسها.'))}</small>
    </div>`, async el => {
      const files = [...el.querySelector('input').files];
      if (!files.length || files.length + scope.imports.length > 10)
        throw Error(tr('اختر من ملف واحد إلى عشرة ملفات إجمالًا.'));
      if (files.some(file => file.size > maxBytes)) throw Error(tr('يتجاوز الملف حد التجميع البالغ ميغابايت واحد و5000 حساب.'));
      const batch = await Promise.all(files.map(async file => readSnapshot(await file.text(), ctx)));
      const next = [...scope.imports, ...batch];
      const model = consolidate([current, ...next], scope.entries, tr);
      trial(model, tr);
      statements(model, [current, ...next], tr);
      return () => { scope.imports = next; };
    });
  } else if (action === 'acc-consolidation-eliminate') {
    const sources = [current, ...scope.imports];
    const { available } = consolidate(sources, scope.entries, tr);
    const choices = sign => [...available].filter(([, row]) => sign * row.balance > 0)
      .map(([key, { balance, name }]) => [key, key + ' · ' + name + ' · ' + F(Math.abs(balance) / moneyScale(ctx.state), currencyPrecision(ctx.state))]);
    const fields = [
      sf('dr', tr('مدين'), choices(-1)), sf('cr', tr('دائن'), choices(1)),
      nf('amount', tr('المبلغ (ريال)'), '', currencyStep(ctx.state), 1 / moneyScale(ctx.state)), tf('note', tr('البيان')),
    ];
    return editor(ctx, tr('إضافة استبعاد'),
      `<p class="caption">${E(tr('اختر رصيدًا دائنًا للمدين ورصيدًا مدينًا للدائن. تُستبعد الإيرادات والمصروفات ضمن حركة الشهر فقط.'))}</p>
      <div class="form-grid">${fields.map(field).join('')}</div>`, el => {
        const values = Object.fromEntries(fields.map(f => [f.name, el.querySelector('[name="' + f.name + '"]').value.trim()]));
        const amount = minorUnits(values.amount, currencyPrecision(ctx.state)) ?? 0;
        const next = [...scope.entries, { ...values, amount }];
        const model = consolidate(sources, next, tr);
        trial(model, tr);
        statements(model, sources, tr);
        return () => { scope.entries = next; };
      });
  } else return;
  redraw();
}

export { menu };
