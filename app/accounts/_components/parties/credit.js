import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';
import { overdueAmount } from '../../../../public/stock-payment-terms.js';
import { creditMenu as menu } from '../extension-menus.js';
import { invoiceCutoff } from './statements.js';

const key = invoice => invoice.partyKey || invoice.party;

// Use original identities even if different names share one translation.
function sorted(groups) {
  const seen = new Set(), repeated = new Set();
  for (const { name } of groups.values()) {
    if (seen.has(name)) repeated.add(name);
    seen.add(name);
  }
  return [...groups.values()].map(g => ({
    ...g, label: repeated.has(g.name) ? g.name + ' · ' + g.ref : g.name,
  })).sort((a, b) => a.label.localeCompare(b.label));
}

function balances(state, side, cutoff) {
  const groups = new Map();
  function add(id, row, advance) {
    if (row.side !== side || !row.balance) return;
    if (!groups.has(id)) groups.set(id, {
      name: row.party, ref: row.ref, open: 0, overdue: 0, credit: 0, lines: [],
    });
    const g = groups.get(id);
    if (advance) g.credit += row.balance;
    else {
      g.open += row.balance;
      g.overdue += overdueAmount(row,cutoff);
    }
    const {currency,precision,balance} = row.foreign ?? {currency:baseCurrency(state),precision:currencyPrecision(state),balance:row.balance};
    g.lines.push({ date: row.date, ref: row.ref, due: advance ? '' : row.nextDueDate || row.dueDate || row.date,
      value: advance ? -row.balance : row.balance, currency, precision, balance });
  }
  for (const i of state.invoices) add(key(i), i, false);
  for (const a of state.collections.advances) add(a.key ?? a.party, a, true);
  return sorted(groups);
}

// Remittances may occur in a later month than the supplier payment.
function withholding(state, month) {
  const invoices = new Map(state.invoices.map(i => [i.ref, i]));
  const payments = new Map();
  const groups = new Map();
  const detached = new Set(state.collections.detached);
  const amounts = () => ({opening:0, gross:0, tax:0, remitted:0,unlinked:[]});
  function accrue(row, date, gross, tax) {
    if (date.slice(0, 7) < month) row.opening += tax;
    else { row.tax += tax; row.gross += gross; }
  }
  for (const w of [...state.collections.withheld,...(state.collections.reversedWithholding ?? [])]) {
    if (w.date.slice(0, 7) > month) continue;
    const i = w.journal ? w : invoices.get(w.invoice);
    const id = w.side==='customer' ? 'customer:'+w.party : key(i);
    if (!groups.has(id)) groups.set(id, { name:i.party, ref:i.ref, currencies:new Map(), ...amounts() });
    const g = groups.get(id);
    const currency = w.paymentCurrency ?? baseCurrency(state);
    if (!g.currencies.has(currency))
      g.currencies.set(currency,{currency,precision:w.paymentPrecision ?? currencyPrecision(state),book:amounts(),...amounts()});
    const original = g.currencies.get(currency);
    payments.set(w.ref,{g,original});
    const gross = w.taxable ?? w.amount;
    accrue(g,w.date,gross,w.tax);
    accrue(original.book,w.date,gross,w.tax);
    accrue(original,w.date,w.taxable ?? w.paymentAmount ?? w.amount,w.paymentTax ?? w.tax);
    if (w.reversedOn && w.reversedOn.slice(0,7)<=month)
      for (const row of [g,original.book,original]) accrue(row,w.reversedOn,-gross,-w.tax);
  }
  let vouchers = state.collections.remittances;
  if (!vouchers) {
    const values = new Map(state.records.map(r => [r.ref, r.value]));
    vouchers = state.events.filter(e=>e.type === 'remit_tax').map(e=>({...e,applied:values.get(e.ref)}));
  }
  const remittedThisMonth = new Set();
  for (const e of vouchers) {
    if (e.date.slice(0, 7) > month) continue;
    const {g,original} = payments.get(e.transactionRef);
    // The liability closes at its carrying amount, independently of the
    // wallet rate used to pay it and any gain or loss on settlement.
    const previous = e.date.slice(0, 7) < month;
    if (!previous) remittedThisMonth.add(e.transactionRef);
    const field = previous ? 'opening' : 'remitted';
    const sign = previous ? -1 : 1;
    g[field] += sign * e.applied;
    original.book[field] += sign * e.applied;
    original[field] += sign * (e.originalAmount ?? e.applied);
  }
  // A detached payment keeps its own withholding and subsequent remittances.
  // Identify such vouchers without applying their tax again to a new invoice.
  for (const w of state.collections.withheld) {
    const payment = payments.get(w.ref);
    if (!payment || !detached.has(w.ref)) continue;
    if (w.date.slice(0,7) !== month && !w.balance && !remittedThisMonth.has(w.ref)) continue;
    payment.g.unlinked.push(w.ref);
    payment.original.unlinked.push(w.ref);
  }
  return sorted(groups).filter(g => g.opening || g.tax || g.remitted);
}

function summary(ctx, exporting, heads, rows, hint, originals, extraHeading) {
  const { tr, view, E, M, panel, table, csv } = ctx;
  const total = heads.map((_, i) => i ? rows.reduce((n, r) => n + r[i], 0) : tr('الإجمالي'));
  const cells = (row,index) => {
    const values = exporting ? row.map((v,i) => i ? v / moneyScale(ctx.state) : v) : row.map((v,i) => i ? M(v) : E(v));
    if (originals) {
      const text = originals[index] ?? '';
      values.push(exporting ? text : E(text));
    }
    return values;
  };
  if (originals) heads = [...heads, extraHeading ?? tr('الدفعات غير المطبقة بعملاتها')];
  if (exporting) return csv(view, heads, (rows.length ? [...rows, total] : []).map(cells));
  return panel(menu(tr)[2][view], hint, table(heads, rows.map(cells), {
    total: cells(total), empty: tr('لا توجد حركات مطابقة'),
  }));
}

export function render(ctx, exporting) {
  const { tr, state, month, view, params, panel, table, E, M, csv, btn } = ctx;
  const base = baseCurrency(state);
  if (view === 'supplier-withholding-summary') {
    const groups = withholding(state,month);
    const values = g => [g.opening,g.gross,g.tax,g.remitted,g.opening + g.tax - g.remitted];
    const heads = [state.collections.withheld.some(w=>w.journal)?tr('الطرف'):tr('المورد'),tr('رصيد افتتاحي'),tr('المدفوعات الخاضعة'),
      tr('الاستقطاع'),tr('تم التوريد'),tr('الرصيد الختامي')];
    const rows = groups.map(g=>[g.label,...values(g)]);
    const original = groups.flatMap(g=>Array.from(g.currencies.values())
      .filter(r=>r.opening || r.tax || r.remitted).map(r=>({label:g.label,...r})));
    const mixed = original.some(r=>r.currency !== base);
    const columns = [heads[0],tr('رمز العملة'),...heads.slice(1)];
    const unlinked = groups.some(g=>g.unlinked.length);
    const heading = tr('سندات استقطاع فُك ارتباطها بالفواتير');
    if (unlinked) columns.push(heading);
    const refs = row => row.unlinked.join(' · ');
    if (exporting && mixed) {
      const bookLabels = heads.slice(1).map(h=>h+' · ' + base);
      return csv(view,[...columns,...bookLabels],original.map(r =>
        [r.label,r.currency,...values(r).map(n=>n / 10 ** r.precision),
          ...(unlinked ? [refs(r)] : []),...values(r.book).map(n=>n / moneyScale(state))]));
    }
    const report = summary(ctx,exporting,heads,rows,
      tr('يشمل التوريد خلال الشهر مبالغ مستقطعة في فترات سابقة.')+' · ' + base,
      unlinked && groups.map(refs),heading);
    if (!mixed) return report;
    return report + panel(tr('الاستقطاع حسب عملة السداد'),month,table(columns,original.map(r =>
      [E(r.label),E(r.currency),...values(r).map(n=>E(ctx.F(n / 10 ** r.precision,r.precision))),
        ...(unlinked ? [E(refs(r))] : [])])));
  }
  const cutoff = invoiceCutoff(ctx);
  const net = tr('صافي المستحق'), credits = tr('الدفعات غير المطبقة');
  if (view === 'customer-credit-balance') {
    const groups = balances(state, 'ar', cutoff);
    const mixed = groups.some(g => g.lines.some(line => line.value < 0 && line.currency !== base));
    const originals = mixed && groups.map(g => {
      const byCurrency = new Map();
      for (const {value,currency,balance,precision} of g.lines) {
        if (value >= 0) continue;
        const amount = (byCurrency.get(currency)?.amount ?? 0) + balance;
        byCurrency.set(currency,{amount,precision});
      }
      return Array.from(byCurrency, ([currency,{amount,precision}]) => {
        const n = amount / 10 ** precision;
        return (exporting ? n.toFixed(precision) : ctx.F(n,precision)) + ' ' + currency;
      }).join(' · ');
    });
    return summary(ctx, exporting, [tr('العميل'), tr('الفواتير المفتوحة'), tr('المبلغ المتأخر'),
      credits, net, tr('رصيد لصالح العميل')], groups.map(g =>
      [g.label, g.open, g.overdue, g.credit, Math.max(g.open - g.credit, 0), Math.max(g.credit - g.open, 0)]),
    tr('تُخصم الدفعات المتاحة لكل عميل على حدة دون تعديل الفواتير.') + ' · ' + base, originals);
  }

  const ap = params.get('side') === 'ap';
  const groups = balances(state, ap ? 'ap' : 'ar', cutoff);
  const side = ap ? tr('المورد') : tr('العميل');
  const mixed = groups.some(g => g.lines.some(line => line.currency !== base));
  const originalHeads = mixed ? [tr('رمز العملة'),tr('رصيد المستند بعملته')] : [];
  const heads = [tr('التاريخ'), tr('المرجع'), tr('تاريخ الاستحقاق'), ...originalHeads, tr('الفواتير المفتوحة'), credits, net];
  const records = [];
  const pages = groups.map((g, index) => {
    let running = 0;
    const rows = g.lines.sort((a, b) => a.date.localeCompare(b.date)).map(line => {
      const { date, ref, due, value } = line;
      running += value;
      const amounts = [value > 0 ? value : 0, value < 0 ? -value : 0, running];
      const original = line.balance / 10 ** line.precision;
      if (exporting) {
        records.push([g.label, date, ref, due, ...(mixed ? [line.currency,original] : []), ...amounts.map(n => n / moneyScale(state))]);
        return;
      }
      return [E(date), btn(ref, 'detail', ref, 'small ghost'), E(due || '—'),
        ...(mixed ? [E(line.currency),E(ctx.F(original,line.precision))] : []), ...amounts.map(M)];
    });
    if (exporting) return '';
    const title = state.name + ' · ' + side + ' · ' + g.label;
    return `<section style="break-before:${index ? 'page' : 'auto'}">${panel(title,
      tr('الأرصدة حتى {date}', { date: cutoff }) + ' · ' + tr('ريال'),
      table(heads, rows, { total: [E(tr('الإجمالي')), '', '', ...originalHeads.map(() => ''), M(g.open), M(g.credit), M(running)] }))}</section>`;
  });
  if (exporting) return csv(view, [side, ...heads], records);
  return `<div class="actions"><label class="caption">${E(tr('الطرف'))} <select class="select-top" data-acc-filter="side">
    <option value="ar">${E(tr('العملاء'))}</option>
    <option value="ap" ${ap ? 'selected' : ''}>${E(tr('الموردون والأجور'))}</option>
    </select></label></div>` + (pages.join('') || ctx.empty(tr('لا توجد حركات مطابقة'), tr('اختر فترة أخرى')));
}

export { menu };
