import { periodStart, renderFinancialTable } from './financial.js';
import { invoiceDocuments } from '../parties/invoice-documents.js';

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

function itemRegister({ state, tr, view }, from, invoices) {
  const sales = view === 'item-sales';
  const items = new Map(state.items.map((item) => [item.code, item]));
  const moveKey = (ref,lineNo) => JSON.stringify([ref,lineNo ?? 1]);
  const moves = new Map(state.materialMoves.map(move => [moveKey(move.ref,move.lineNo),move]));
  const componentCosts = new Map();
  const returns = new Map((state.returns ?? []).map(row => [row.ref,row]));
  if (sales) for (const move of state.materialMoves) if (move.packaging || move.bundle) {
    const key = moveKey(move.ref, move.saleLineNo);
    componentCosts.set(key, (componentCosts.get(key) ?? 0) - move.value);
  }
  const groups = new Map();
  for (const { event, ref, returned, sale, net, tax, note, lineNo } of invoices) {
    if (sale !== sales) continue;
    const item = event.postedBundle ? {code:event.item,name:event.postedBundle.name,unit:tr('حزمة')}
      : items.get(event.item || event.manureItem);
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
    if (sales) row.cost += componentCosts.get(moveKey(ref, lineNo)) ?? 0;
    if (event.postedBundle) {
      // Quantities are in whole kits, not the mixed units of their parts.
      // The event is the original sale even for a partial return.
      const qty = returned ? -Number(returns.get(ref).qty) : Number(event.qty);
      row.qty += qty * 1000;
    } else if (item && event.manureItem) {
      // Flock manure has a frozen base quantity but no warehouse movement.
      row.qty += Math.round(Number(event.stockQty ?? event.qty) * 1000);
    } else if (item) {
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
    groups.get('eggs').cost += sum(flocks, (r) => r.cogs);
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
  const lines = invoices.map(({ event, ref, date, type, sale, net, tax, outputTax=tax, inputTax=tax }) => [
    date, reference(ref), TYPE[type], event.party,
    event.taxRate == null || ((event.postedSalesTax || event.postedPurchaseTax) && !Number(event.taxRate) && (outputTax || inputTax)) ?
      null : { percent: Number(event.taxRate) }, net,
    sale ? outputTax : 0, sale ? 0 : inputTax, sale ? outputTax : -inputTax,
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
  const customFX=sum(state.journal ?? [],e=>sum(e.lines,l=>['FX2','FX3'].includes(l.fxControl) &&
    !['FX2','FX3'].includes(l.account)?l.credit-l.debit:0));
  // Operating history includes the result already transferred to equity.
  const transferred = sum(state.journal, entry => entry.periodClosing === true ?
    sum(entry.lines, line => state.accounts[line.account][1] === 'equity' ? line.credit - line.debit : 0) : 0);
  // Each wallet disposal and each obligation can realize its own difference.
  // Unlinks reverse the obligation only. Keep the original movements intact.
  const realized = [state.fx.movements, state.fx.settlements, state.collections.allocations,
    state.collections.unlinks, state.collections.remittances].reduce((total, rows) =>
      total + sum(rows ?? [], row => row.realized ?? 0), 0);
  const outstanding = (code) => sum(state.invoices, (i) => i.account === code ? i.balance : 0);
  const ledger = (code) => ({ account: code, text: code + ' · ' + state.accounts[code][0] });
  const byControl=(rows,field,defaultCode,filter,amount)=>{
    const codes=new Set([defaultCode]);
    for (const row of rows) if (filter(row) && row[field]) codes.add(row[field]);
    return [...codes].map(code=>match(ledger(code),balance(code)*(state.accounts[code][1]==='liability'?-1:1),
      sum(rows,row=>filter(row) && (row[field] || defaultCode)===code ? amount(row):0)));
  };
  const fixed=new Set(['130','131','132','133','134','135','139']);
  for (const a of state.assets) for (const id of [a.capitalWorkInProgressAccount,a.accumulatedDepreciationAccount])
    if (id) fixed.add(id);
  const match = (name, left, right) => [name, left, right, left - right,
    { ok: left === right, text: left === right ? tr('متطابق') : tr('فرق') }];
  return {
    sub: tr('مقارنة الأرصدة التراكمية بسجلاتها المساندة حتى نهاية الشهر المحدد.'),
    heads: [tr('البند'), tr('الرصيد الدفتري'), tr('رصيد المقارنة'), tr('الفرق'), tr('الحالة')],
    lines: [
      match(tr('ميزان المراجعة'), sum(state.trial, (r) => r.debit), sum(state.trial, (r) => r.credit)),
      match(tr('المركز المالي'), state.netAssets, state.liabilities + state.equity),
      match(tr('النتائج التراكمية'), state.earnings + transferred, sum(state.history, (r) => r.result)),
      match(ledger('112'), balance('112'), outstanding('112')),
      match(ledger('211'), -balance('211'), outstanding('211')),
      match(ledger('212'), -balance('212'), outstanding('212')),
      ...[...new Set(state.invoices.map(row=>row.account))].filter(code=>code && !['112','211','212'].includes(code))
        .map(code=>match(ledger(code),balance(code)*(state.accounts[code][1]==='liability'?-1:1),outstanding(code))),
      ...byControl(state.collections.advances,'advanceAccount','AD1',r=>r.side==='ap',r=>r.balance),
      ...byControl(state.collections.advances,'advanceAccount','AD2',r=>r.side==='ar',r=>r.balance),
      match(ledger('WH1'), -balance('WH1'), sum(state.collections.withheld, r => !r.account || r.account==='WH1' ? r.balance : 0)),
      match(ledger('LN1'), -balance('LN1'), sum(state.collections.loans, r => r.balance)),
      match(ledger('BG1'), balance('BG1'), sum(state.collections.guarantees, r => r.released ? 0 : r.cover)),
      match(ledger('FX1'), balance('FX1'), sum(state.fx.accounts, r => r.book)),
      match(tr('صافي فروق الصرف المحققة'), customFX-balance('FX2','FX3'), realized),
      match(ledger('SH1'), -balance('SH1'), sum(state.shares.lots, r => r.value)),
      ...byControl(state.accruals.contracts,'account','AC1',r=>r.flow==='expense',r=>r.remaining),
      ...byControl(state.accruals.contracts,'account','AC2',r=>r.flow==='income',r=>r.remaining),
      match(tr('مخزون المواد'), balance('121', '122', '123', '125'), sum(state.inventory, (r) => r.value)),
      match(ledger('124'), balance('124'), sum(state.flocks, (r) => r.eggValue)),
      match(tr('صافي الأصول الثابتة والإنشاءات'), balance(...fixed),
        sum(state.assets, (r) => r.disposed ? 0 : r.cost - r.accumulated)),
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
  const invoices = invoiceDocuments(state, from, view === 'invoice-trends');
  if (view === 'tax-register') return render(taxRegister(ctx, from, invoices));
  if (view === 'invoice-trends') return render(invoiceTrends(ctx, from, invoices));
  if (view === 'item-sales' || view === 'item-purchases') return render(itemRegister(ctx, from, invoices));
  throw new TypeError('Unknown accounting analysis');
}
