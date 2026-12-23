import { periodStart, renderFinancialTable } from './accounting-reports.js';
import { invoiceSide } from './accounting-parties.js';

const sum = (rows, get) => rows.reduce((value, row) => value + get(row), 0);
const units = (number) => ({ units: number });
const reference = (ref) => ({ ref, text: ref });

function profitability({ state, tr }, from) {
  const groups = new Map();
  for (const period of state.history) {
    if (period.month < from) continue;
    for (const flock of period.flocks) {
      if (!groups.has(flock.flock)) groups.set(flock.flock, []);
      groups.get(flock.flock).push(flock);
    }
  }
  const summarize = (name, items) => {
    const sales = sum(items, (r) => r.sales);
    const manure = sum(items, (r) => r.manure);
    const disposal = sum(items, (r) => r.disposalSales);
    const revenue = sales + manure + disposal;
    const result = sum(items, (r) => r.result);
    return [name, units(sum(items, (r) => r.sold)), sales, manure, disposal, sum(items, (r) => r.cogs),
      sum(items, (r) => r.admin + r.loss + r.disposalCost + r.unallocated), result,
      revenue > 0 ? { percent: result * 100 / revenue } : null];
  };
  return {
    from, sub: tr('تشمل النتيجة تكاليف القطيع المباشرة. تُستبعد بنود المزرعة غير الموزعة ومبيعات المخزون الأخرى.'),
    heads: [tr('القطيع'), tr('البيض المباع'), tr('مبيعات البيض'), tr('إيراد السماد'), tr('إيراد استبعاد القطيع'),
      tr('تكلفة مبيعات البيض'), tr('تكاليف أخرى'), tr('النتيجة'), tr('هامش الربح')],
    lines: [...groups].map(([code, items]) => summarize(code, items)).sort((a, b) => b[7] - a[7]),
    total: summarize(tr('الإجمالي'), [...groups.values()].flat()),
  };
}

// Join posted records to invoices because free sales and deliveries have
// physical quantities and may incur costs even when no debt is created.
function documents(state, from, trends) {
  const invoices = new Map(state.invoices.map((row) => [row.ref, row]));
  const events = new Map(state.events.map((event) => [event.ref, event]));
  const returns = new Map((state.returns ?? []).map((row) => [row.ref, row]));
  const notes = new Map((state.notes ?? []).map(row => [row.ref,row]));
  const rows = [];
  for (const { ref, date, type } of state.records) {
    if (date < from + '-01') continue;
    const credit = returns.get(ref);
    const note = notes.get(ref), change = note ?? credit;
    const event = events.get(change?.invoice ?? ref);
    const side = invoiceSide(event.type);
    if (!side) continue;
    const invoice = change ?? invoices.get(ref);
    if (!['sale', 'purchase'].includes(event.type) && !(trends && invoice)) continue;
    // A later return affects its own period, leaving the original invoice intact.
    const sign = credit || type === 'credit_note' ? -1 : 1;
    // Trends count a single document. Registers use the actual posted line
    // amounts and the item's own tax rate, even when the same SKU occurs twice.
    for (const amount of (!trends && invoice?.lines) || [invoice]) {
      const source = event.lines?.[amount?.lineNo-1];
      rows.push({event:source ? {...event,...source} : event, ref, date, type, sale:side==='ar',
        returned:!!credit, note:!!note, month:date.slice(0,7), lineNo:amount?.lineNo,
        net:sign*(amount?.net ?? amount?.total ?? 0), tax:sign*(amount?.tax ?? 0), total:sign*(amount?.total ?? 0)});
    }
  }
  return rows;
}

function itemRegister({ state, tr, view }, from, invoices) {
  const sales = view === 'item-sales';
  const items = new Map(state.items.map((item) => [item.code, item]));
  const moveKey = (ref,lineNo) => JSON.stringify([ref,lineNo ?? 1]);
  const moves = new Map(state.materialMoves.map(move => [moveKey(move.ref,move.lineNo),move]));
  const groups = new Map();
  for (const { event, ref, returned, sale, net, tax, note, lineNo } of invoices) {
    if (sale !== sales) continue;
    const item = items.get(event.item);
    const eggs = event.product === 'eggs';
    const key = item ? 'item:' + item.code : event.product;
    if (!groups.has(key)) groups.set(key, {
      label: item ? item.code + ' · ' + item.name : eggs ? tr('بيض') : tr('سماد'),
      unit: item?.unit || (eggs ? tr('بيضة') : tr('وحدة')),
      refs:new Set(), qty: 0, net: 0, tax: 0, cost: 0,
    });
    const row = groups.get(key);
    if (!returned && !note) row.refs.add(ref);
    row.net += net;
    row.tax += tax;
    if (note) continue;
    if (item) {
      const move = moves.get(moveKey(ref,lineNo));
      row.qty += sales ? -move.qty : move.qty;
      if (sales) row.cost -= move.value;
    } else if (!eggs) row.qty += Number(event.qty);
  }
  if (groups.has('eggs')) {
    // Egg stock is in individual eggs. Month-end weighted costs are never
    // recomputed from pack prices or from rounded per-egg amounts.
    const flocks = state.history.filter((r) => r.month >= from).flatMap((r) => r.flocks);
    groups.get('eggs').qty = sum(flocks, (r) => r.sold);
    groups.get('eggs').cost = sum(flocks, (r) => r.cogs);
  }
  const lines = [...groups].sort((a, b) => b[1].net - a[1].net)
    .map(([key, r]) => [r.label, units(r.refs.size), units(key.startsWith('item:') ? r.qty / 1000 : r.qty),
      r.unit, r.net, r.tax, r.net + r.tax, ...(sales ? [r.cost, r.net - r.cost] : [])]);
  return {
    from, sub: sales ? tr('الكميات بعد المرتجعات بوحدة المخزون والبيض بالحبة. مجمل الربح يستبعد الضريبة.')
      : tr('الكميات بعد المرتجعات بوحدة المخزون. تشمل تكلفة الشراء النقل قبل الضريبة.'),
    heads: [tr('الصنف'), tr('عدد الفواتير'), tr('الكمية'), tr('الوحدة'), tr('قبل الضريبة'), tr('الضريبة'),
      tr('الإجمالي'), ...(sales ? [tr('تكلفة المبيعات'), tr('مجمل الربح')] : [])],
    lines, total: [tr('الإجمالي'), units(new Set(invoices.filter(r=>r.sale===sales && !r.returned && !r.note).map(r=>r.ref)).size), '', '',
      ...[4, 5, 6, ...(sales ? [7, 8] : [])].map((i) => sum(lines, (r) => r[i]))],
  };
}

function invoiceTrends({ state, tr }, from, invoices) {
  const periods = new Map(state.history.filter((r) => r.month >= from).map((r) => [r.month, []]));
  for (const doc of invoices) periods.get(doc.month).push(doc);
  function summarize(month, docs) {
    const figures = (rows) => {
      const original = rows.filter((r) => !r.returned && !r.note);
      return [units(original.length), sum(rows, (r) => r.returned ? 0 : r.total),
        sum(rows, (r) => r.returned ? -r.total : 0), sum(rows, (r) => r.total)];
    };
    return [month, ...figures(docs.filter((r) => r.sale)), ...figures(docs.filter((r) => !r.sale))];
  }
  return {
    from, sub: tr('القيم شاملة الضريبة حسب شهر الإصدار. تُخصم المرتجعات في شهر تسجيلها.'),
    heads: [tr('الشهر'), tr('فواتير المبيعات'), tr('مبيعات شاملة الضريبة'), tr('مرتجعات البيع'), tr('صافي المبيعات'),
      tr('فواتير المشتريات'), tr('مشتريات شاملة الضريبة'), tr('مرتجعات الشراء'), tr('صافي المشتريات')],
    lines: [...periods].map(([month, docs]) => summarize(month, docs)), total: summarize(tr('الإجمالي'), invoices),
  };
}

function taxRegister({ state, tr, TYPE }, from, invoices) {
  const lines = invoices.map(({ event, ref, date, type, sale, net, tax }) => [
    date, reference(ref), TYPE[type], event.party,
    event.taxRate == null ? null : { percent: Number(event.taxRate) }, net,
    sale ? tax : 0, sale ? 0 : tax, sale ? tax : -tax,
  ]);
  // Include manual tax adjustments and reversals in the account movement
  // without presenting them as tax charged on a sales or purchase invoice.
  const manual = new Map(state.events.filter((event) => ['journal', 'reverse_journal'].includes(event.type))
    .map((event) => [event.ref, event.type]));
  for (const entry of state.journal) {
    if (entry.date < from + '-01' || !manual.has(entry.ref)) continue;
    const tax = (code) => sum(entry.lines, (r) => r.account === code ? r.debit - r.credit : 0);
    const output = -tax('213'), input = tax('113');
    if (output || input)
      lines.push([entry.date, reference(entry.ref), TYPE[manual.get(entry.ref)], '', null, '', output, input, output - input]);
  }
  lines.sort((a, b) => a[0].localeCompare(b[0]));
  return {
    from, sub: tr('حركة حسابات الضريبة من الفواتير والقيود اليدوية. تعني الشرطة أن النسبة غير مسجلة.'),
    heads: [tr('التاريخ'), tr('المرجع'), tr('العملية'), tr('الطرف'), tr('نسبة الضريبة'), tr('قبل الضريبة'),
      tr('ضريبة المخرجات'), tr('ضريبة المدخلات'), tr('صافي الضريبة')],
    lines, total: [tr('الإجمالي'), '', '', '', '', '', ...[6, 7, 8].map((i) => sum(lines, (r) => r[i]))],
  };
}

function ledgerHealth({ state, tr }) {
  const balance = (...codes) => sum(codes, (code) => state.balances[code]);
  // Each wallet disposal and each obligation can realize its own difference.
  // Unlinks reverse the obligation only. Keep the original movements intact.
  const realized = [state.fx.movements, state.fx.settlements, state.collections.allocations,
    state.collections.unlinks, state.collections.remittances].reduce((total, rows) =>
      total + sum(rows ?? [], row => row.realized ?? 0), 0);
  const outstanding = (code) => sum(state.invoices, (i) => i.account === code ? i.balance : 0);
  const ledger = (code) => ({ account: code, text: code + ' · ' + state.accounts[code][0] });
  const match = (name, left, right) => [name, left, right, left - right,
    { ok: left === right, text: left === right ? tr('متطابق') : tr('فرق') }];
  return {
    sub: tr('مقارنة الأرصدة التراكمية بسجلاتها المساندة حتى نهاية الشهر المحدد.'),
    heads: [tr('البند'), tr('الرصيد الدفتري'), tr('رصيد المقارنة'), tr('الفرق'), tr('الحالة')],
    lines: [
      match(tr('ميزان المراجعة'), sum(state.trial, (r) => r.debit), sum(state.trial, (r) => r.credit)),
      match(tr('المركز المالي'), state.netAssets, state.liabilities + state.equity),
      match(tr('النتائج التراكمية'), state.earnings, sum(state.history, (r) => r.result)),
      match(ledger('112'), balance('112'), outstanding('112')),
      match(ledger('211'), -balance('211'), outstanding('211')),
      match(ledger('212'), -balance('212'), outstanding('212')),
      match(ledger('AD1'), balance('AD1'), sum(state.collections.advances, r => r.side === 'ap' ? r.balance : 0)),
      match(ledger('AD2'), -balance('AD2'), sum(state.collections.advances, r => r.side === 'ar' ? r.balance : 0)),
      match(ledger('WH1'), -balance('WH1'), sum(state.collections.withheld, r => r.balance)),
      match(ledger('LN1'), -balance('LN1'), sum(state.collections.loans, r => r.balance)),
      match(ledger('BG1'), balance('BG1'), sum(state.collections.guarantees, r => r.released ? 0 : r.cover)),
      match(ledger('FX1'), balance('FX1'), sum(state.fx.accounts, r => r.book)),
      match(tr('صافي فروق الصرف المحققة'), -balance('FX2','FX3'), realized),
      match(ledger('SH1'), -balance('SH1'), sum(state.shares.lots, r => r.value)),
      match(ledger('AC1'), balance('AC1'), sum(state.accruals.contracts, r => r.flow === 'expense' ? r.remaining : 0)),
      match(ledger('AC2'), -balance('AC2'), sum(state.accruals.contracts, r => r.flow === 'income' ? r.remaining : 0)),
      match(tr('مخزون المواد'), balance('121', '122', '123', '125'), sum(state.inventory, (r) => r.value)),
      match(ledger('124'), balance('124'), sum(state.flocks, (r) => r.eggValue)),
      match(tr('صافي الأصول الثابتة والإنشاءات'), balance('130', '131', '132', '133', '134', '135', '139'),
        sum(state.assets, (r) => r.cost - r.accumulated)),
      match(tr('صافي قيمة القطعان'), balance('141', '142', '149'), sum(state.flocks, (r) => r.rear + r.gross - r.loaded)),
      match(ledger('501'), balance('501'), 0),
    ],
  };
}

export function analyticsView(ctx, exporting = false) {
  const { state, view } = ctx;
  const from = periodStart(ctx, view === 'invoice-trends' ? 12 : 1);
  const render = (data) => renderFinancialTable(view, ctx, data, exporting);
  if (view === 'ledger-health') return render(ledgerHealth(ctx));
  if (view === 'profitability') return render(profitability(ctx, from));
  const invoices = documents(state, from, view === 'invoice-trends');
  if (view === 'tax-register') return render(taxRegister(ctx, from, invoices));
  if (view === 'invoice-trends') return render(invoiceTrends(ctx, from, invoices));
  if (view === 'item-sales' || view === 'item-purchases') return render(itemRegister(ctx, from, invoices));
  throw new TypeError('Unknown accounting analysis');
}
