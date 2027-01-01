// Project one whole-farm engine replay into a self-contained review document.
// Keep postings in base currency minor units and stock in thousandths. Rows are stored
// too, so historical reports need neither today's masters nor a new replay.
import { compute, divRound, integer, monthEnd, TYPES } from './engine.mjs';
import { valuationMethod } from './stock-valuation.mjs';

const traySize = 30; // Standard illustrative tray in the farm cost report.
const sum = (rows, pick) => rows.reduce((n, row) => n + pick(row), 0);
const index = (rows, key) => new Map(rows.map(row => [row[key], row]));
const inMonth = month => row => row.date.slice(0, 7) === month;

function flockRows(data, result, events, journal) {
  const { month, report, history } = result;
  const current = inMonth(month);
  const prior = index(history.at(-2)?.flocks ?? [], 'flock');
  const cycles = index(result.flocks, 'code');
  const barns = index(data.barns, 'code');
  const imported = new Set(events.filter(e => e.type === 'open_flock').map(e => e.code));
  const deaths = new Map(), transfers = new Map();
  for (const e of events) {
    if (!current(e) || !['mortality', 'daily'].includes(e.type)) continue;
    deaths.set(e.flock, (deaths.get(e.flock) ?? 0) + integer(e.type === 'daily' ? e.dead : e.count));
  }
  for (const entry of journal) {
    for (const { account, credit } of entry.lines) {
      if (account === '141' && credit) transfers.set(entry.flock, (transfers.get(entry.flock) ?? 0) + credit);
    }
  }

  return report.flocks.flatMap(row => {
    const { flock, rearingParts, missingDaily, missingFeed, ...period } = row;
    const f = cycles.get(flock), previous = prior.get(flock);
    // Stock and sales can outlast the cycle. Never attribute them to the
    // next flock occupying this house.
    const endedBefore = f.disposed && f.disposed.slice(0, 7) < month;
    if (endedBefore && !row.openingQty && !row.sales && !row.manure && !row.admin) return [];
    const openingBirds = previous?.birds ?? (imported.has(flock) ? f.initialCount : 0);
    const received = !previous && !imported.has(flock) ? f.initialCount : 0;
    const mortality = deaths.get(flock) ?? 0;
    const disposed = endedBefore ? 0 : f.disposedCount ?? 0;
    const wasProducing = f.ready && f.ready.slice(0, 7) < month;
    // rearingParts are cumulative, even after transfer. The cost of opening
    // birds is an opening balance, never a purchase during the first month.
    const opening = wasProducing ? 0 : previous?.rearingCost ?? rearingParts.opening ?? 0;
    const parts = Object.fromEntries(Object.entries(rearingParts)
      .filter(([key]) => key !== 'opening' && key !== 'flockLoad')
      .map(([key, value]) => [key, value - (previous?.rearingParts[key] ?? 0)]));
    const additions = sum(Object.values(parts), value => value);
    const transferred = transfers.get(flock) ?? 0;
    if (openingBirds + received - mortality - disposed !== row.birds ||
        opening + additions - transferred !== f.rear) throw new Error('Unbalanced monthly flock movement');
    return [{
      ...period, flock, barnName: barns.get(f.barn).name, start: f.start, ready: f.ready,
      lastDay: f.lastDay, residual: f.residual, disposedAt: f.disposed,
      phase: f.disposed ? 'مستبعد' : f.ready ? 'إنتاج' : 'تربية',
      initialCount: imported.has(flock) ? null : f.initialCount,
      openingBirds, received, mortality, disposed,
      rearing: { opening, additions, transferred, closing: f.rear, parts },
      trayCost: row.unitCost == null ? null : row.unitCost * traySize,
    }];
  });
}

function materialRows(data, result) {
  const moves = Map.groupBy(result.materialMoves.filter(inMonth(result.month)), m => m.item);
  const sites = index(data.locations, 'code');
  return result.inventory.filter(i => i.qty || i.value || moves.has(i.code)).map(item => {
    const { code, name, unit, group, qty, value } = item;
    const row = { code, name, unit, group, qty, value, opening: qty, openingValue: value,
      purchased: 0, consumed: 0, sold: 0, returns: 0, adjustments: 0, waste: 0 };
    const locations = new Map();
    function location(key) {
      if (!locations.has(key)) locations.set(key, {
        code: key, name: sites.get(key).name, qty: item.locations[key], incoming: 0, outgoing: 0,
      });
      return locations.get(key);
    }
    for (const [key, amount] of Object.entries(item.locations)) if (amount) location(key);
    for (const move of moves.get(code) ?? []) {
      if (move.type === 'transfer') {
        location(move.location).outgoing += move.qty;
        location(move.to).incoming += move.qty;
        continue;
      }
      if (move.type === 'open_stock') continue;
      row.opening -= move.qty;
      row.openingValue -= move.value;
      if (move.type === 'purchase') row.purchased += move.qty;
      if (move.type === 'consume') row.consumed -= move.qty;
      // Include conversion inputs and outputs on their own item rows. They
      // neither create invoices nor add to the flock cost of feed consumed.
      if (move.type === 'stock_receipt') row.received = (row.received ?? 0) + move.qty;
      if (move.type === 'stock_issue') row.issued = (row.issued ?? 0) - move.qty;
      if (move.type === 'sale') row.sold -= move.qty;
      if (move.type === 'return_item') row.returns += move.qty;
      if (move.type === 'adjust') row.adjustments += move.qty;
      if (move.type === 'waste') row.waste -= move.qty;
    }
    return { ...row, locations: [...locations.values()] };
  });
}

function cashFlows(result, events, journal) {
  const accounts = new Set(result.chartOfAccounts.filter(a => a.cash).map(a => a.code));
  const source = index(events, 'ref'), groups = new Map();
  const { cash, cashChange } = result.report;
  for (const entry of journal) {
    // Net internal transfers across cash and bank accounts within the entry.
    const amount = sum(entry.lines, l => accounts.has(l.account) ? l.debit - l.credit : 0);
    const e = source.get(entry.ref);
    if (!amount || e?.type === 'open_cash' || e?.opening) continue;
    let label = TYPES[e?.type] ?? entry.desc;
    if (e?.type === 'pay' || e?.type === 'receive') {
      const invoice = source.get(e.invoice);
      const purpose = invoice.type === 'expense'
        ? invoice.wages === 'yes' ? 'أجور' : 'خدمات ومصروفات'
        : TYPES[invoice.type];
      label = (e.type === 'pay' ? 'سداد' : 'تحصيل') + ' · ' + purpose;
    }
    if (!groups.has(label)) groups.set(label, { label, receipts: 0, payments: 0 });
    const group = groups.get(label);
    if (amount > 0) group.receipts += amount;
    else group.payments -= amount;
  }
  const categories = [...groups.values()];
  const receipts = sum(categories, g => g.receipts), payments = sum(categories, g => g.payments);
  if (receipts - payments !== cashChange) throw new Error('Unbalanced monthly cash movement');
  return { opening: cash - cashChange, receipts, payments, closing: cash, categories };
}

function reviewNotes(result, period) {
  const notes = result.warnings.filter(w => w.month === result.month).map(w => [w.flock, w.message]);
  const corrections = ['asset_edit', 'adjust', 'dispose', 'reverse_journal', 'credit_note', 'debit_note', 'return_item', 'waste', 'egg_waste'];
  for (const e of period) {
    if (e.voided) notes.push([e.ref, 'مستند ملغى ومستبعد من الحسابات' + (e.voidReason ? ' · ' + e.voidReason : '')]);
    else if (corrections.includes(e.type)) notes.push([e.ref, TYPES[e.type] + (e.note ? ' · ' + e.note : '')]);
  }
  return notes;
}

// The trial balance is cumulative. A period income statement uses only this
// month's postings, including any credits, returns and manual adjustments.
function incomeRows(result, journal) {
  const rows = new Map();
  for (const entry of journal) {
    if (entry.periodClosing) continue;
    for (const { account, debit, credit } of entry.lines) {
      const [name, group] = result.accounts[account];
      if (group !== 'income' && group !== 'expense') continue;
      if (!rows.has(account)) rows.set(account, { account, name, group, amount: 0 });
      rows.get(account).amount += group === 'income' ? credit - debit : debit - credit;
    }
  }
  return [...rows.values()].filter(r => r.amount);
}

// Farm quantities are always eggs. Some farms use additional packs on daily
// records or individual invoice lines, independently of the standard tray.
function eggPacks(period) {
  const packs = new Map();
  for (const event of period) {
    if (event.voided || !['daily', 'open_egg', 'egg_waste', 'sale'].includes(event.type)) continue;
    for (const line of event.lines ?? [event]) {
      if (event.type === 'sale' && line.product !== 'eggs') continue;
      const size = Number(line.pack ?? line.eggPack ?? 1);
      if (size === 1 || size === traySize) continue;
      const name = line.eggUom || 'عبوة';
      packs.set(JSON.stringify([line.flock, name, size]), { flock: line.flock, name, size });
    }
  }
  return [...packs.values()];
}

export function buildMonthlyReport(data, month, result = compute(data, month)) {
  if (result.month !== month) throw new Error('Mismatched monthly report');
  const end = monthEnd(month);
  const events = data.events.filter(e => !e.voided && e.date <= end);
  const period = data.events.filter(inMonth(month));
  const journal = result.journal.filter(inMonth(month));
  const flocks = flockRows(data, result, events, journal);
  const phases = new Set(flocks.filter(f => !f.disposedAt).map(f => f.phase));
  const phase = phases.size > 1 ? 'مراحل متعددة' : [...phases][0] ?? 'لا توجد قطعان نشطة';
  const { report, balances, netAssets, equity, liabilities, earnings, trialTotal } = result;
  const unitCost = report.produced ? report.productionCost / report.produced / result.moneyScale : null;
  const summary = {
    phase, birds: report.birds, productionStarted: result.flocks.some(f => f.ready),
    produced: report.produced, sales: report.sales,
    sold: sum(flocks, f => f.sold), itemSales: report.itemSales,
    cash: report.cash, stockValue: report.stockValue, eggValue: report.eggValue, eggQty: report.eggQty,
    receivables: report.receivables, suppliers: report.payables + balances['212'] || 0, wagesDue: -balances['212'] || 0,
    rearingCost: balances['141'], rearingAdditions: sum(flocks, f => f.rearing.additions),
    productionCost: report.productionCost, unitCost, trayCost: unitCost == null ? null : unitCost * traySize,
    cogs: report.cogs, wasteCost: report.wasteCost, income: report.income, expense: report.expense,
    result: report.result, netAssets, liabilities, equity, earnings, trialTotal,
  };
  const assets = result.assets.map(asset => ({
    ...asset, net: asset.cost - asset.accumulated,
    ...(asset.disposed && {
      cost:0, accumulated:0, net:0,
      ...(inMonth(month)(asset.disposed) && {removedCost:asset.cost,removedAccumulated:asset.accumulated,
        disposalLoss:asset.cost-asset.accumulated}),
    }),
    depreciation: sum([...asset.allocations, ...asset.priorAllocations], a => a.periodDepreciation),
  }));
  const policies = {
    currency: result.baseCurrency, moneyScale: result.moneyScale, stockScale: 1000, traySize, accounting: data.accountingSettings ?? {},
    materials: valuationMethod(data)==='Standard Cost' ? 'التكلفة المعيارية السارية لكل صنف مع إثبات فروق التكلفة وإعادة تقييم المخزون' :
      valuationMethod(data)==='Moving Average' ? 'متوسط مرجح متحرك لكل صنف على مستوى المزرعة' :
      valuationMethod(data)==='FIFO' ? 'الوارد أولًا يُصرف أولًا لكل صنف في كل مستودع' : 'الوارد أخيرًا يُصرف أولًا لكل صنف في كل مستودع',
    eggs: 'متوسط دوري شهري لكل قطيع يشمل مخزون أول الشهر',
    depreciation: 'قسط ثابت بالأيام الفعلية مع توزيع التكلفة حسب الحظيرة والمرحلة',
    rounding: result.basePrecision === 3
      ? 'تُرحّل المبالغ بثلاث منازل عشرية وتُحسب تكلفة العبوة قبل تقريب تكلفة البيضة.'
      : result.baseCurrency !== 'SAR'
      ? 'تُرحّل المبالغ بمنزلتين عشريتين وتُحسب تكلفة العبوة قبل تقريب تكلفة البيضة.'
      : 'تُرحّل المبالغ بالهللة وتُحسب تكلفة العبوة قبل تقريب تكلفة البيضة.',
  };
  const snapshot = {
    policies, summary, flocks, assets, materials: materialRows(data, result), incomeRows: incomeRows(result, journal),
    cash: cashFlows(result, events, journal), trial: result.trial.filter(t => t.debit || t.credit),
    notes: reviewNotes(result, period), eggPacks: eggPacks(period),
  };
  return { ...snapshot, sections: sections(snapshot) };
}

const numeric = (precision, minimum = precision) => new Intl.NumberFormat('en-US', {
  minimumFractionDigits: minimum, maximumFractionDigits: precision,
}).format;
const count = numeric(0), quantity = numeric(3, 0), unitPrice = numeric(8);
const stock = qty => quantity(qty / 1000);
const labels = {
  chicks: 'شراء الصيصان ونقلها', feed: 'الأعلاف المستهلكة', medicine: 'الأدوية والمستلزمات البيطرية',
  packing: 'مواد التعبئة', other: 'مواد أخرى', wages: 'الأجور', services: 'الخدمات',
  depreciation: 'إهلاك الأصول المحمّل', flockLoad: 'تحميل تكلفة التهيئة',
};
function costTable(title, rows, parts, money) {
  return {
    title, headers: ['القطيع', 'بند التكلفة', 'المبلغ'],
    rows: rows.flatMap(f => Object.entries(parts(f)).filter(([, amount]) => amount)
      .map(([key, amount]) => [f.flock, labels[key] ?? key, money(amount)])),
    total: ['الإجمالي', '', money(sum(rows, f => sum(Object.values(parts(f)), n => n)))],
  };
}

function overview(s, currency, money) {
  return {
    title: 'الملخص التنفيذي',
    note: (s.rearingCost ? 'يظهر رصيد التربية البالغ ' + money(s.rearingCost) +
      ' ' + (currency === 'SAR' ? 'ريال' : currency) + ' ضمن الأصول حتى الجاهزية، لذلك لا يُخصم من نتيجة التشغيل هذا الشهر. ' : '') +
      'تشمل النقدية المقبوضات والمدفوعات على اختلاف أغراضها. تتحدد نتيجة التشغيل بإيرادات الشهر ومصروفاته المستحقة.',
    tables: [{
      headers: ['المؤشر', 'القيمة'],
      rows: [
        ['مرحلة القطعان آخر الشهر', s.phase], ['عدد الطيور آخر الشهر', count(s.birds)],
        ['الإنتاج الصالح بالبيضة', count(s.produced)], ['البيض المباع بالحبة', count(s.sold)],
        ['مبيعات بيض القطيع', money(s.sales)], ['مبيعات الأصناف', money(s.itemSales)],
        ['النقدية', money(s.cash)], ['مخزون المواد', money(s.stockValue)], ['مخزون البيض', money(s.eggValue)],
        ['العملاء', money(s.receivables)], ['الموردون', money(s.suppliers)], ['الأجور المستحقة', money(s.wagesDue)],
        ['رصيد تكلفة التربية', money(s.rearingCost)], ['تكلفة إنتاج الشهر', money(s.productionCost)],
        ['نتيجة التشغيل', money(s.result)], ['صافي الأصول', money(s.netAssets)], ['حقوق الملكية', money(s.equity)],
      ],
    }],
  };
}

function cycleSections({ flocks, summary: s, policies, eggPacks }, money, total) {
  const rearing = flocks.filter(f => !f.ready || f.rearing.opening || f.rearing.additions);
  const production = flocks.filter(f => f.ready);
  const movements = {
    title: 'حركة القطعان',
    note: flocks.length ? 'عدد الاستلام الأصلي مرجع للدورة. يظهر رصيد القطيع الافتتاحي في أول المدة.' : 'لا توجد حركة قطعان.',
    tables: flocks.length ? [{
      headers: ['القطيع والحظيرة', 'المرحلة', 'العدد الأصلي', 'أول الشهر', 'المستلم', 'النفوق', 'المستبعد', 'آخر الشهر'],
      rows: flocks.map(f => [
        [f.flock, f.barn, f.barnName].join(' · '), f.phase, f.initialCount == null ? '—' : count(f.initialCount),
        ...[f.openingBirds, f.received, f.mortality, f.disposed, f.birds].map(count),
      ]),
      total: ['الإجمالي', '', '', ...['openingBirds', 'received', 'mortality', 'disposed', 'birds']
        .map(key => count(sum(flocks, f => f[key])))],
    }] : [],
  };
  const costs = {
    title: 'تكلفة التربية',
    note: 'عند الجاهزية يتحول الرصيد إلى قطيع منتج. يُحمّل على الإنتاج نصيب الشهر من تكلفة التهيئة بعد استبعاد القيمة المتبقية المقدّرة.',
    tables: [{
      headers: ['القطيع', 'أول الشهر', 'الإضافات', 'المحوّل إلى الإنتاج', 'آخر الشهر'],
      rows: rearing.map(f => [f.flock, ...[f.rearing.opening, f.rearing.additions, f.rearing.transferred, f.rearing.closing].map(money)]),
      total: ['الإجمالي', ...['opening', 'additions', 'transferred', 'closing'].map(k => money(sum(rearing, f => f.rearing[k])))],
    }],
  };
  if (s.rearingAdditions) costs.tables.push(costTable('إضافات التربية خلال الشهر', rearing, f => f.rearing.parts, money));
  const na = 'غير منطبقة';
  // Price the full pack in halalas before rounding, including half-halalas.
  const packCost = (f, size) => f?.produced
    ? money(divRound(BigInt(f.productionCost) * BigInt(size), f.produced))
    : na;
  const eggs = {
    title: 'الإنتاج وتكلفة البيض',
    note: production.length ? 'يُقيّم مخزون البيض وفق ' + policies.eggs + '. ' + policies.rounding
      : s.productionStarted ? 'لا يوجد إنتاج أو مخزون بيض في الشهر.' : 'لم يبدأ الإنتاج',
    tables: [{
      headers: ['القطيع', 'تكلفة الإنتاج', 'تكلفة البيضة', 'تكلفة طبق ' + traySize + ' بيضة', 'غير موزع'],
      rows: production.length ? production.map(f => [
        f.flock, money(f.productionCost), f.unitCost == null ? na : unitPrice(f.unitCost),
        packCost(f, traySize),
        money(f.unallocated),
      ]) : [['المزرعة', money(0), na, na, money(0)]],
    }],
  };
  if (production.length) {
    eggs.tables.unshift({
      headers: ['القطيع', 'أول الشهر', 'المجمّع', 'غير الصالح', 'الصالح', 'المباع', 'التالف', 'آخر الشهر'],
      rows: production.map(f => [f.flock, ...[f.openingQty, f.collected, f.rejected, f.produced, f.sold, f.waste, f.closingQty].map(count)]),
      total: ['الإجمالي', ...['openingQty','collected','rejected','produced','sold','waste','closingQty']
        .map(key => count(sum(production, f => f[key])))],
    });
    if (eggPacks.length) {
      const byFlock = index(production, 'flock');
      eggs.tables.push({
        title: 'تكلفة إنتاج العبوات الأخرى المسجّلة',
        headers: ['القطيع', 'العبوة', 'عدد البيض', 'تكلفة العبوة'],
        rows: eggPacks.map(({ flock, name, size }) => [
          flock, name, count(size), packCost(byFlock.get(flock), size),
        ]),
      });
    }
    if (s.productionCost) eggs.tables.push(costTable('بنود تكلفة الإنتاج', production, f => f.costs, money));
    eggs.tables.push({
      title: 'مبيعات البيض والمخزون',
      headers: ['القطيع', 'قيمة أول الشهر', 'المبيعات', 'تكلفة المباع', 'تكلفة التالف', 'قيمة آخر الشهر'],
      rows: production.map(f => [f.flock, ...[f.openingValue, f.sales, f.cogs, f.loss, f.closingValue].map(money)]),
      total: ['الإجمالي', ...['openingValue','sales','cogs','loss','closingValue'].map(k => total(production, k))],
    });
  }
  return [movements, ...(rearing.length ? [costs] : []), eggs];
}

function inventorySection({ materials, summary: s, policies }, money) {
  const entries = materials.some(i => i.received || i.issued);
  const other = materials.filter(i => i.sold || i.returns || i.adjustments || i.waste || i.received || i.issued);
  const tables = [];
  if (materials.length) tables.push({
    headers: ['الصنف', 'الوحدة', 'أول الشهر', 'المشتريات', 'الاستهلاك', 'صافي الحركات الأخرى', 'آخر الشهر', 'قيمة الباقي'],
    rows: materials.map(i => [i.code + ' · ' + i.name, i.unit, stock(i.opening), stock(i.purchased), stock(i.consumed),
      stock(i.adjustments + i.returns - i.waste - i.sold + (i.received ?? 0) - (i.issued ?? 0)), stock(i.qty), money(i.value)]),
    total: ['إجمالي القيمة', '', '', '', '', '', '', money(s.stockValue)],
  });
  if (other.length) tables.push({
    title: 'تفصيل الحركات الأخرى بالكميات',
    headers: ['الصنف', 'الوحدة', 'فروق الجرد', 'التلف', 'المبيعات', 'صافي المرتجعات',
      ...(entries ? ['استلام مواد', 'صرف مواد'] : [])],
    rows: other.map(i => [i.code, i.unit, ...[i.adjustments, i.waste, i.sold, i.returns].map(stock),
      ...(entries ? [stock(i.received ?? 0), stock(i.issued ?? 0)] : [])]),
  });
  const locations = materials.flatMap(i => i.locations.map(l => [
    i.code, i.unit, l.code + ' · ' + l.name, ...[l.incoming, l.outgoing, l.qty].map(stock),
  ]));
  if (locations.length) tables.push({
    title: 'المواقع والتحويلات الداخلية',
    headers: ['الصنف', 'الوحدة', 'الموقع', 'منقول إليه', 'منقول منه', 'رصيد النهاية'],
    rows: locations,
  });
  return {
    title: 'مخزون المواد',
    note: materials.length ? 'التقييم وفق ' + policies.materials + '. ينقل التحويل الداخلي الكميات بين المواقع دون تغيير قيمة المخزون.' : 'لا توجد حركة أو أرصدة للمواد.',
    tables,
  };
}

function financialSections({ summary: s, cash, assets, trial, policies, incomeRows }, money, total) {
  const cashSection = {
    title: 'النقدية والذمم',
    note: 'تُصنّف مدفوعات الفواتير ومقبوضاتها حسب المستند الأصلي، وتُستبعد التحويلات الداخلية بين الحسابات النقدية.',
    tables: [{
      headers: ['أول الشهر', 'المقبوضات', 'المدفوعات', 'آخر الشهر'],
      rows: [[cash.opening, cash.receipts, cash.payments, cash.closing].map(money)],
    }],
  };
  if (cash.categories.length) cashSection.tables.push({
    headers: ['الحركة', 'مقبوضات', 'مدفوعات'],
    rows: cash.categories.map(c => [c.label, money(c.receipts), money(c.payments)]),
    total: ['الإجمالي', money(cash.receipts), money(cash.payments)],
  });
  cashSection.tables.push({
    headers: ['العملاء', 'الموردون', 'الأجور المستحقة'],
    rows: [[s.receivables, s.suppliers, s.wagesDue].map(money)],
  });
  const removals = assets.filter(a=>a.removedCost!=null);
  const fixed = {
    title: 'الأصول الثابتة والمشروعات',
    note: assets.length ? policies.depreciation + '. يبدأ الإهلاك عند الجاهزية وتُستثنى الأرض.' : 'لا توجد أصول ثابتة مسجّلة.',
    tables: assets.length ? [{
      headers: ['الأصل', 'التكلفة', 'إهلاك الشهر', 'مجمع الإهلاك', 'صافي القيمة'],
      rows: assets.map(a => [a.code + ' · ' + a.name, ...[a.cost, a.depreciation, a.accumulated, a.net].map(money)]),
      total: ['الإجمالي', ...['cost','depreciation','accumulated','net'].map(k => total(assets, k))],
    }] : [],
  };
  if (removals.length) fixed.tables.push({
    title: 'استبعادات الأصول خلال الشهر',
    headers: ['الأصل', 'التاريخ', 'المرجع', 'التكلفة المستبعدة', 'مجمع الإهلاك المستبعد', 'حساب الخسارة', 'صافي القيمة عند الاستبعاد'],
    rows: removals.map(a=>[a.code+' · '+a.name,a.disposed.date,a.disposed.ref,money(a.removedCost),
      money(a.removedAccumulated),a.disposed.lossAccount,money(a.disposalLoss)]),
    total: ['الإجمالي','','',total(removals,'removedCost'),total(removals,'removedAccumulated'),'',total(removals,'disposalLoss')],
  });
  const statements = {
    title: 'نتيجة التشغيل والمركز المالي',
    tables: [{
      title: 'نتيجة الشهر',
      headers: ['إجمالي الإيرادات', 'إجمالي المصروفات', 'نتيجة التشغيل'],
      rows: [[s.income, s.expense, s.result].map(money)],
    }, {
      title: 'المركز المالي في نهاية الشهر',
      headers: ['صافي الأصول', 'الالتزامات', 'حقوق الملكية شاملة النتائج', 'الالتزامات والحقوق'],
      rows: [[s.netAssets, s.liabilities, s.equity, s.liabilities + s.equity].map(money)],
    }],
  };
  if (incomeRows.length) statements.tables.unshift({
    title: 'إيرادات الشهر ومصروفاته',
    headers: ['الحساب', 'الاسم', 'الإيرادات', 'المصروفات'],
    rows: incomeRows.map(r => [
      r.account, r.name, r.group === 'income' ? money(r.amount) : '—', r.group === 'expense' ? money(r.amount) : '—',
    ]),
    total: ['الإجمالي', '', money(s.income), money(s.expense)],
  });
  const balance = {
    title: 'ميزان المراجعة التراكمي',
    note: 'تظهر الحسابات ذات الأرصدة بعد تسويات التكلفة وقبل إقفال حسابات الدخل السنوي.',
    tables: [{
      headers: ['الحساب', 'الاسم', 'مدين', 'دائن'],
      rows: trial.map(t => [t.account, t.name, money(t.debit), money(t.credit)]),
      total: ['', 'الإجمالي', total(trial, 'debit'), total(trial, 'credit')],
    }],
  };
  return [cashSection, fixed, statements, balance];
}

function sections(snapshot) {
  const { notes } = snapshot;
  const { currency, moneyScale } = snapshot.policies;
  const decimal = numeric(moneyScale === 1000 ? 3 : 2);
  const money = amount => decimal(amount / moneyScale);
  const total = (rows, key) => money(sum(rows, r => r[key]));
  const result = [overview(snapshot.summary, currency, money), ...cycleSections(snapshot, money, total),
    inventorySection(snapshot, money), ...financialSections(snapshot, money, total)];
  if (notes.length) result.push({
    title: 'ملاحظات الفترة والتصحيحات',
    tables: [{ headers: ['المرجع', 'الملاحظة'], rows: notes.slice(0, 8) }],
    ...(notes.length > 8 ? { note: 'تظهر أول ثماني ملاحظات من ' + count(notes.length) + ' ملاحظة. راجع سجل المراجعة للتفاصيل.' } : {}),
  });
  return result;
}
