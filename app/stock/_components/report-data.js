import { stockAtDate } from '../../../public/periodic-inventory.js';
import { landedCosts, stockReport } from '../../../public/stock-reports.js';
import { movementKey } from '../../../public/stock-trace.js';

function consumption(rows) {
  const result = new Map();
  for (const { item, location, unit, flock, qty, value } of rows) {
    const key = JSON.stringify([item, location, flock]);
    if (!result.has(key)) result.set(key, { item, location, unit, flock, qty: 0, value: 0, count: 0 });
    const row = result.get(key);
    row.qty -= qty;
    row.value -= value;
    row.count++;
  }
  return [...result.values()];
}

function analytics(rows, byLocation) {
  const result = new Map();
  const transfers = new Set();
  for (const movement of rows) {
    const { item, unit, date, type, qty, value } = movement;
    const month = date.slice(0, 7);
    const key = JSON.stringify([month, item]);
    if (!result.has(key)) result.set(key, { month, item, unit, location: byLocation,
      incoming: 0, outgoing: 0, transfer: 0, qty: 0, value: 0, received: 0, issued: 0 });
    const row = result.get(key);
    if (type === 'transfer') {
      // The same transfer may have one or both legs inside a warehouse group.
      const transfer = movementKey(movement);
      if (!transfers.has(transfer)) row.transfer += Math.abs(qty);
      transfers.add(transfer);
      if (!byLocation) continue;
    }
    row.qty += qty;
    row.value += value;
    row.received += Math.max(value, 0);
    row.issued += Math.max(-value, 0);
    if (qty > 0) row.incoming += qty;
    else row.outgoing -= qty;
  }
  return [...result.values()];
}

// Receipt and delivery notes reference invoices. Only the invoice movements
// post stock, so a note (or its cancellation) must never post it again here.
function invoiceMovements(rows, purchase, location, itemGroups) {
  const result = new Map();
  const type = purchase ? 'purchase' : 'sale';
  for (const move of rows) {
    const returned = move.type === 'return_item';
    // Supplier returns leave inventory. Customer returns restore it.
    if (returned ? (move.qty < 0) !== purchase : move.type !== type) continue;
    const month = move.date.slice(0, 7);
    const key = itemGroups ? itemGroups.get(move.item) : JSON.stringify([month, move.item]);
    if (!result.has(key)) result.set(key, {
      ...(itemGroups ? { group:key } :
        { month, item:move.item, unit:move.unit, location, incoming:0, outgoing:0, qty:0 }),
      count:0, received:0, issued:0, value:0,
    });
    const row = result.get(key);
    row.count++;
    if (!itemGroups) {
      if (move.qty > 0) row.incoming += move.qty;
      else row.outgoing -= move.qty;
      row.qty += purchase ? move.qty : -move.qty;
    }
    if (move.qty > 0) row.received += move.value;
    else row.issued -= move.value;
    row.value += purchase ? move.value : -move.value;
  }
  return [...result.values()];
}

export function stockReportData(ui, view, filters) {
  const { state, TYPE } = ui.model;
  const { tr } = ui.i18n;
  const financial = ui.permissions.finance();
  const item = ['item', tr('الصنف'), 'item'];
  const location = ['location', tr('المستودع'), 'location'];
  const unit = ['unit', tr('وحدة المخزون')];
  const identity = [item, location, unit];
  const day = ['date', tr('التاريخ'), 'ref'];
  const reference = ['ref', tr('المرجع'), 'ref'];
  const qty = ['qty', tr('الكمية'), 'qty'];
  const closing = ['qty', tr('رصيد آخر المدة'), 'qty'];
  const value = ['value', tr('قيمة المخزون'), 'money'];
  const incoming = ['incoming', tr('الوارد'), 'qty'];
  const outgoing = ['outgoing', tr('الصادر'), 'qty'];
  const count = ['count', tr('عدد الحركات'), 'number'];
  const last = ['last', tr('آخر حركة'), 'ref'];
  const plan = ['item-shortage', 'stock-projected-qty'].includes(view);
  const account = view === 'stock-audit';
  const cogs = view === 'cogs-by-group';
  const purchase = view === 'purchase-trends';
  const trends = purchase || view === 'delivery-trends';
  const ledger = view === 'stock-ledger';
  const age = view === 'stock-ageing';
  const weighted = state.valuationMethod === 'Moving Average';
  const valuation = weighted && financial
    ? tr('توزّع قيمة الصنف على المستودعات حسب الكمية بمتوسط تكلفة المزرعة.') : '';
  if (account) return {
    columns: [['account', tr('حساب المخزون')], value, ['ledger', tr('رصيد دفتر الأستاذ العام'), 'money'],
      ['difference', tr('الفرق'), 'money']],
    rows: stockAtDate(state, filters.to, 'all').map(row => ({ ...row,
      account: row.account + ' · ' + state.accounts[row.account][0] })),
    totals: ['value', 'ledger', 'difference'],
    hint: tr('قيمة المواد مطروحًا منها الرصيد الدفتري. قد تظهر فروق قبل تسوية الجرد الدوري.'),
  };
  const { bins, rows } = stockReport(state, { ...filters, age, plan,
    ledger: cogs || trends || ledger || ['consumption', 'landed-cost', 'stock-analytics'].includes(view),
    type: view === 'consumption' ? 'consume' : ledger ? filters.type : '',
  });
  if (cogs || trends) {
    const groups = cogs && new Map(state.inventory.map(i => [i.code, i.itemGroup ?? i.group]));
    const costs = [
      [purchase ? 'received' : 'issued', tr('التكلفة قبل المرتجعات'), 'money'],
      [purchase ? 'issued' : 'received', tr('تكلفة المرتجعات'), 'money'],
      ['value', tr('التكلفة الصافية'), 'money'],
    ];
    return {
      columns: cogs ? [['group',tr('مجموعة الصنف'),'group'], count, ...costs] : [
        ['month', tr('الشهر'), 'ref'], item, unit,
        purchase ? ['incoming', tr('الكمية المستلمة'), 'qty'] : ['outgoing', tr('الكمية المسلّمة'), 'qty'],
        [purchase ? 'outgoing' : 'incoming', tr('المرتجعات'), 'qty'], ['qty', tr('صافي الكمية'), 'qty'], ...costs,
      ],
      rows: invoiceMovements(rows, purchase, filters.location, groups),
      totals: ['count', 'received', 'issued', 'value'],
      hint: cogs ? tr('تكلفة الأصناف المباعة بعد خصم المرتجعات. اختر مجموعة لعرض حركة أصنافها.') :
        tr('حركات الفواتير المخزنية حسب شهر الترحيل. تُخصم المرتجعات في شهر إرجاعها.'),
    };
  }
  if (ledger) {
    const tracking = new Map();
    for (const record of state.stockRecords ?? []) {
      if (record.kind !== 'stock-bundle' || record.cancelled) continue;
      const key = movementKey(record);
      if (!tracking.has(key)) tracking.set(key, []);
      tracking.get(key).push(record.code);
    }
    const openings = filters.type || filters.ref ? [] : bins.filter(b => b.opening).map(b => ({
      item: b.item, location: b.location, unit: b.unit, operation: tr('رصيد افتتاحي'),
      balance: b.opening, value: b.openingValue,
    }));
    return {
      columns: [day, reference, ['operation', tr('نوع الحركة')], ...identity,
        ...(tracking.size ? [['tracking', tr('حزمة التسلسل والدفعة')]] : []), incoming, outgoing,
        ['balance', tr('الرصيد بعد الحركة'), 'qty'], ['value', tr('قيمة الحركة'), 'money']],
      rows: [...openings, ...rows.map(row => ({ ...row,
        operation: TYPE[row.type] ?? row.type, tracking: tracking.get(movementKey(row))?.join(', '),
        incoming: Math.max(0, row.qty), outgoing: Math.max(0, -row.qty),
      }))],
      hint: tr('يظهر النقل صادرًا من المصدر وواردًا إلى الوجهة. الرصيد يشمل كل حركات المستودع حتى عند تصفية نوع الحركة أو المرجع.'),
    };
  }
  if (plan) return {
    columns: [...identity, qty, ['reserved', tr('المحجوز'), 'qty'], ['available', tr('المتاح'), 'qty'],
      ['requested', tr('طلبات الشراء'), 'qty'], ['expected', tr('نقل وارد'), 'qty'],
      ['required', tr('صرف ونقل صادر'), 'qty'], ['projected', tr('الكمية المتوقعة'), 'qty'],
      ['level', tr('حد إعادة الطلب'), 'qty'], ['shortage', tr('العجز'), 'qty'], ['reorder', tr('الكمية المقترحة'), 'qty']],
    rows: view === 'item-shortage' ? bins.filter(b => b.reorder > 0) : bins,
    hint: tr('الرصيد مضافًا إليه الوارد المنتظر ومطروحًا منه الصرف المطلوب. يشمل الصرف الكمية المحجوزة مرة واحدة.'),
  };
  if (age) return {
    columns: [...identity, qty, ['average', tr('متوسط العمر بالأيام'), 'days'], ['oldest', tr('الأقدم'), 'number'],
      ['newest', tr('الأحدث'), 'number'], ...['0–30', '31–60', '61–90', '91+'].map((range, i) =>
        ['age' + i, tr('{range} يوم', { range }), 'qty']), value],
    rows: bins.filter(b => b.qty).map(b => ({ ...b, age0:b.buckets[0], age1:b.buckets[1], age2:b.buckets[2], age3:b.buckets[3] })),
    totals: ['value'],
    hint: tr('تقدير بالعمر منذ الاستلام بافتراض صرف الأقدم أولًا. يحتفظ المنقول بتاريخ استلامه الأصلي.'),
  };
  if (view === 'stock-analytics') return {
    columns: [['month', tr('الشهر'), 'ref'], item, unit, incoming, outgoing, ['transfer', tr('نقل داخلي'), 'qty'],
      ['qty', tr('صافي الحركة'), 'qty'], ['value', tr('التغير في المخزون'), 'money']],
    rows: analytics(rows, filters.location),
    hint: filters.location ? tr('تشمل الكميات الواردة والصادرة حركات النقل.') :
      tr('يُعرض النقل الداخلي منفصلًا عن الوارد والصادر على مستوى المزرعة.'),
    totals: ['value'],
  };
  if (view === 'consumption') return {
    columns: [...identity, ['flock', tr('القطيع')], count, qty, ['value', tr('التكلفة'), 'money']],
    rows: consumption(rows), totals: ['count', 'value'],
    hint: tr('الاستهلاك الفعلي حسب الصنف والمستودع والقطيع.'),
  };
  if (view === 'landed-cost') return {
    columns: [day, reference, ...identity, qty, ['subtotal', tr('تكلفة الشراء'), 'money'],
      ['freight', tr('النقل'), 'money'], ['charges', tr('أثر الرسوم على المخزون'), 'money'],
      ['landedCost',tr('سندات تكلفة الوصول'),'money'], value],
    rows: landedCosts(state, rows), totals: ['subtotal', 'freight', 'charges', 'landedCost', 'value'],
    hint: tr('التكلفة عند الاستلام بعملة المزرعة قبل المرتجعات.'),
  };
  if (view === 'quick-stock-balance') return {
    columns: [...identity, qty, last, value], rows: bins.filter(b => b.qty || filters.item),
    totals: ['value'], hint: valuation,
  };
  if (view === 'warehouse-balance') return {
    columns: [location, item, unit, qty, last, value], totals: ['value'], hint: valuation,
    rows: bins.filter(b => b.qty || filters.item).sort((a, b) => a.location.localeCompare(b.location)),
  };
  return {
    columns: [...identity, ['opening', tr('رصيد أول المدة'), 'qty'], incoming, outgoing, closing,
      ['openingValue', tr('تكلفة أول المدة'), 'money'], value],
    rows: bins.filter(b => b.count || b.opening || filters.item), totals: ['openingValue', 'value'], hint: valuation,
  };
}
