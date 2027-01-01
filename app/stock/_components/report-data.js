import { stockAtDate } from '../../../public/periodic-inventory.js';
import { landedCosts, stockReport } from '../../../public/stock-reports.js';
import { movementKey } from '../../../public/stock-trace.js';
import { ageRanges } from '../../../public/stock-ageing.js';
import { stockPeriod } from '../../../public/stock-products.js';
import { minorUnits } from '../../../public/invoice-currency.js';

// Values are integer minor units, quantities are in thousandths. Do not
// round the unit rate to currency precision before display or export.
const rate = (value,qty) => qty && value!=null ? value*1000/qty : undefined;

export function stockOperation({type,conversion,revaluation,valuationReset,stockNote,rejected}, TYPE, tr) {
  if (revaluation) return tr('التكلفة المعيارية للصنف');
  if (valuationReset) return tr('جرد المخزون')+' · '+tr('فرق التقييم');
  if (stockNote) return [stockNote.kind==='stock-purchase-receipt'?tr('إشعار الاستلام'):tr('إشعار التسليم'),
    stockNote.code,rejected && tr('مرفوض'),type==='return_item' && tr('المرتجع')].filter(Boolean).join(' · ');
  const operation=TYPE?.[type] ?? (type==='stock_receipt'?tr('استلام مواد'):type==='stock_issue'?tr('صرف مواد'):type);
  if (!conversion) return operation;
  const purpose=conversion.purpose==='manufacture'?tr('تصنيع'):conversion.purpose==='subcontract'?
    tr('تعاقد من الباطن'):conversion.purpose==='disassemble'?tr('تفكيك'):tr('إعادة تعبئة');
  return [operation,purpose,conversion.voucher].join(' · ');
}

// The supplier filter selects items, not quantities attributed to a lot.
// Receipts take priority over invoices that posted stock directly. A later
// bill against a receipt cannot introduce another source for the same goods.
export function consumptionSuppliers(state) {
  const receipts=new Map(), invoices=new Map();
  const append=(map,item,name)=>{
    if (!name) return;
    if (!map.has(item)) map.set(item,new Set());
    map.get(item).add(name);
  };
  for (const note of state.stockRecords ?? []) {
    if (note.kind!=='stock-purchase-receipt' || note.cancelled || note.status==='draft') continue;
    for (const line of note.lines) if (line.ref) append(receipts,line.item,note.party);
  }
  const linked=new Set((state.purchaseReceipts ?? []).filter(r=>!r.cancelled).flatMap(r=>r.invoices));
  const posted=new Map((state.events ?? []).filter(e=>e.type==='purchase' && !e.voided && !e.postedStockBilling)
    .map(e=>[e.ref,e.party]));
  for (const move of state.materialMoves) {
    if (move.type!=='purchase' || move.stockNote || move.qty<=0) continue;
    append(linked.has(move.ref)?receipts:invoices,move.item,posted.get(move.ref));
  }
  for (const [item,names] of invoices) if (!receipts.has(item)) receipts.set(item,names);
  return receipts;
}

function consumption(rows,suppliers,supplier) {
  const result = new Map();
  for (const { type, item, location, unit, flock, qty, value } of rows) {
    if (supplier && !suppliers?.get(item)?.has(supplier)) continue;
    const key = JSON.stringify([item, location, flock]);
    if (!result.has(key)) result.set(key, { item, location, unit, flock, qty: 0, value: 0, count: 0,
      ...(suppliers && {suppliers:[...(suppliers.get(item) ?? [])].sort().join('، ')}),
      delivered:0, deliveryValue:0, totalQty:0, totalValue:0 });
    const row = result.get(key);
    const delivery=type==='sale' || type==='return_item';
    row[delivery?'delivered':'qty'] -= qty;
    row[delivery?'deliveryValue':'value'] -= value ?? 0;
    row.totalQty -= qty;
    row.totalValue -= value ?? 0;
    row.count++;
  }
  return [...result.values()].filter(r=>r.qty || r.value || r.delivered || r.deliveryValue);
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

// Calculate the unbilled portion at the selected cut-off. Later invoices
// and returns may be present in the same month's workspace snapshot.
function unbilledQuantities(records,purchase,to) {
  const balances=new Map();
  for (const doc of records ?? []) {
    if (doc.kind!==(purchase?'stock-purchase-receipt':'stock-delivery-note') ||
        doc.cancelled || doc.status==='draft' || doc.date>to) continue;
    const remaining=doc.lines.map(line=>minorUnits(line.qty,3));
    for (const event of [...(doc.invoices ?? []),...(doc.returns ?? [])]) {
      if (event.cancelled || event.date>to) continue;
      for (const line of event.lines) if (!line.rejected) remaining[line.index]-=minorUnits(line.qty,3);
    }
    doc.lines.forEach((line,index)=>balances.set(line.ref,remaining[index]));
  }
  return balances;
}

// The ledger contains the physical posting once, regardless of which
// document came first or how many invoices were created afterwards.
function invoiceMovements(rows, purchase, location, itemGroups,unbilled) {
  const result = new Map();
  const type = purchase ? 'purchase' : 'sale';
  for (const move of rows) {
    if (move.rejected) continue;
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
      if (unbilled?.size) row.unbilled=(row.unbilled ?? 0)+(unbilled.get(move.ref) ?? 0);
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
  const weighted = !state.valuationMethod || state.valuationMethod === 'Moving Average';
  const standard=state.valuationMethod==='Standard Cost';
  const valuationRate = ['valuationRate',tr('معدل التقييم'),'rate'];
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
  const withPlan=plan || view==='stock-balance';
  const snapshot=withPlan && filters.to ? stockPeriod(state,filters.to) : state;
  const { bins, rows } = stockReport(snapshot, { ...filters, age, plan:withPlan,
    ledger: cogs || trends || ledger || ['consumption', 'landed-cost', 'stock-analytics'].includes(view),
    type: view === 'consumption' ? 'consumption' : ledger ? filters.type : '',
  });
  if (cogs || trends) {
    const groups = cogs && new Map(state.inventory.map(i => [i.code, i.itemGroup ?? i.group]));
    const unbilled=financial && trends?unbilledQuantities(state.stockRecords,purchase,filters.to):null;
    const costs = [
      [purchase ? 'received' : 'issued', tr('التكلفة قبل المرتجعات'), 'money'],
      [purchase ? 'issued' : 'received', tr('تكلفة المرتجعات'), 'money'],
      ['value', tr('التكلفة الصافية'), 'money'],
    ];
    return {
      columns: cogs ? [['group',tr('مجموعة الصنف'),'group'], count, ...costs] : [
        ['month', tr('الشهر'), 'ref'], item, unit,
        purchase ? ['incoming', tr('الكمية المستلمة'), 'qty'] : ['outgoing', tr('الكمية المسلّمة'), 'qty'],
        [purchase ? 'outgoing' : 'incoming', tr('المرتجعات'), 'qty'], ['qty', tr('صافي الكمية'), 'qty'],
        ...(unbilled?.size ? [['unbilled',tr('المتبقي للفوترة'),'qty']] : []), ...costs,
      ],
      rows: invoiceMovements(rows, purchase, filters.location, groups,unbilled),
      totals: ['count', 'received', 'issued', 'value'],
      hint: cogs ? tr('تكلفة الأصناف المباعة بعد خصم المرتجعات. اختر مجموعة لعرض حركة أصنافها.') :
        unbilled?.size?tr('تظهر الكميات في شهر الحركة الفعلية، والمتبقي للفوترة حتى نهاية الفترة المختارة.'):
          rows.some(m=>m.stockNote)?tr('تظهر الكميات في شهر الحركة الفعلية. تُخصم المرتجعات في شهر إرجاعها.'):
          tr('حركات الفواتير المخزنية حسب شهر الترحيل. تُخصم المرتجعات في شهر إرجاعها.'),
    };
  }
  if (ledger) {
    const tracking = new Map();
    const batches = new Map(), serials = new Map(), identified=new Set();
    for (const record of state.stockRecords ?? []) {
      if (record.kind !== 'stock-bundle' || record.cancelled) continue;
      const key = movementKey(record);
      if (!tracking.has(key)) tracking.set(key, []);
      tracking.get(key).push(record.code);
      if (record.batch) {
        if (!batches.has(key)) batches.set(key,new Set());
        batches.get(key).add(record.batch);
      }
      if (record.serials?.length) {
        if (!serials.has(key)) serials.set(key,[]);
        serials.get(key).push(...record.serials);
        if (filters.batch===record.batch && record.serials.includes(filters.serial)) identified.add(key);
      }
    }
    const openings = filters.type || filters.ref || filters.batch || filters.serial ? [] : bins.filter(b => b.opening).map(b => ({
      item: b.item, location: b.location, unit: b.unit, operation: tr('رصيد افتتاحي'),
      balance: b.opening, value: b.openingValue, warehouseValue:b.openingValue,
      valuationRate:b.openingRate ?? rate(b.openingValue,b.opening),
    }));
    const matches = row => filters.batch && filters.serial ? identified.has(movementKey(row)) :
      (!filters.batch || batches.get(movementKey(row))?.has(filters.batch)) &&
      (!filters.serial || serials.get(movementKey(row))?.includes(filters.serial));
    return {
      columns: [day, reference, ['operation', tr('نوع الحركة')], ...identity,
        ...(tracking.size ? [['tracking', tr('حزمة التسلسل والدفعة')]] : []),
        ...(batches.size ? [['batch',tr('رقم الدفعة')]] : []), ...(serials.size ? [['serial',tr('الرقم التسلسلي')]] : []),
        incoming, outgoing,['balance', tr('الرصيد بعد الحركة'), 'qty'],
        ['movementRate',tr('تكلفة وحدة الحركة'),'rate'],valuationRate,
        ['warehouseValue',tr('قيمة الرصيد'),'money'],['value', tr('قيمة الحركة'), 'money']],
      rows: [...openings, ...rows.filter(matches).map(row => ({ ...row,
        operation: stockOperation(row,TYPE,tr),
        tracking: tracking.get(movementKey(row))?.join(', '),
        batch: [...(batches.get(movementKey(row)) ?? [])].join(', '),serial: serials.get(movementKey(row))?.join(', '),
        valuationRate:row.standardRate ?? rate(row.warehouseValue,row.balance),movementRate:rate(row.value,row.qty),
        incoming: Math.max(0, row.qty), outgoing: Math.max(0, -row.qty),
      }))],
      hint: [tr('يظهر النقل صادرًا من المصدر وواردًا إلى الوجهة. الرصيد يشمل كل حركات المستودع حتى عند تصفية نوع الحركة أو المرجع.'),
        filters.batch || filters.serial ? tr('تعرض تصفية التتبّع كامل بند الحركة المحتوي على الدفعة أو الرقم التسلسلي.') : ''].filter(Boolean).join(' '),
    };
  }
  if (plan) return {
    columns: [...identity, qty, ['reserved', tr('المحجوز'), 'qty'], ['available', tr('المتاح'), 'qty'],
      ['requested', tr('طلبات الشراء'), 'qty'], ['expected', tr('نقل وارد'), 'qty'],
      ['plannedOutput', tr('إنتاج منتظر'), 'qty'],
      ['required', tr('صرف ونقل صادر'), 'qty'], ['projected', tr('الكمية المتوقعة'), 'qty'],
      ['level', tr('حد إعادة الطلب'), 'qty'], ['shortage', tr('العجز'), 'qty'], ['reorder', tr('الكمية المقترحة'), 'qty']],
    rows: view === 'item-shortage' ? bins.filter(b => b.reorder > 0) : bins,
    hint: tr('الرصيد مضافًا إليه الوارد المنتظر ومطروحًا منه الصرف المطلوب. يشمل الصرف الكمية المحجوزة مرة واحدة.'),
  };
  if (age) {
    const limits=ageRanges(filters.ageRanges) ?? ageRanges();
    const ranges=limits.map((end,i)=>(i?limits[i-1]+1:0)+'–'+end);
    ranges.push((limits.at(-1)+1)+'+');
    const columns=ranges.flatMap((range,i)=>[
      ['age'+i,tr('{range} يوم',{range}),'qty'],
      ['amount'+i,tr('القيمة')+' · '+tr('{range} يوم',{range}),'money'],
    ]);
    return {
      columns: [...identity, qty, ['average', tr('متوسط العمر بالأيام'), 'days'], ['oldest', tr('الأقدم'), 'number'],
        ['newest', tr('الأحدث'), 'number'], ...columns, value],
      rows: bins.filter(b=>b.qty).map(b=>{
        const row={...b};
        ranges.forEach((_,i)=>{ row['age'+i]=b.buckets[i]; row['amount'+i]=b.bucketValues[i]; });
        return row;
      }),
      totals: [...ranges.map((_,i)=>'amount'+i),'value'],
      hint: [tr('تقدير بالعمر منذ الاستلام بافتراض صرف الأقدم أولًا. يحتفظ المنقول بتاريخ استلامه الأصلي.'),
        tr('تُراعى الدفعة والأرقام التسلسلية المحددة عند الصرف.'),
        financial?tr('تُوزّع قيمة الرصيد حسب تكاليف الاستلام المتبقية لطريقة الوارد أولًا، وحسب الكمية لبقية طرق التقييم.'):''].filter(Boolean).join(' '),
    };
  }
  if (view === 'stock-analytics') return {
    columns: [['month', tr('الشهر'), 'ref'], item, unit, incoming, outgoing, ['transfer', tr('نقل داخلي'), 'qty'],
      ['qty', tr('صافي الحركة'), 'qty'], ['value', tr('التغير في المخزون'), 'money']],
    rows: analytics(rows, filters.location),
    hint: filters.location ? tr('تشمل الكميات الواردة والصادرة حركات النقل.') :
      tr('يُعرض النقل الداخلي منفصلًا عن الوارد والصادر على مستوى المزرعة.'),
    totals: ['value'],
  };
  if (view === 'consumption') return {
    columns: [...identity, ['flock', tr('القطيع')], count, ['qty',tr('الكمية المستهلكة'),'qty'],
      ['value',tr('تكلفة الاستهلاك'),'money'],['delivered',tr('صافي التسليم'),'qty'],
      ['deliveryValue',tr('تكلفة التسليم'),'money'],['totalQty',tr('إجمالي الكمية'),'qty'],
      ['totalValue',tr('إجمالي التكلفة'),'money'],...(financial?[['suppliers',tr('مورّدو الصنف')]]:[])],
    rows: consumption(rows,financial?consumptionSuppliers(state):null,financial?filters.supplier:''),
    totals: ['count','value','deliveryValue','totalValue'],
    hint: [tr('الاستهلاك الفعلي حسب الصنف والمستودع والقطيع.'),
      tr('يشمل الاستهلاك صرف المواد ومدخلات إعادة التعبئة والتفكيك. يُعرض التسليم بعد خصم مرتجعات العملاء.'),
      financial && tr('يعرض مرشح المورد كامل استهلاك الأصناف التي ورّدها، حتى عند تعدد مورّدي الصنف.')].filter(Boolean).join(' '),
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
  const pooled=(weighted || standard) && bins.some(b=>b.poolAdjustment);
  return {
    columns: [...identity, ['opening', tr('رصيد أول المدة'), 'qty'], incoming, outgoing, closing,
      ['reserved',tr('المحجوز'),'qty'],['available',tr('المتاح'),'qty'],
      ['openingValue', tr('تكلفة أول المدة'), 'money'],['incomingValue',tr('قيمة الوارد'),'money'],
      ['outgoingValue',tr('قيمة الصادر'),'money'],
      ...(standard?[['revaluation',tr('التكلفة المعيارية للصنف')+' · '+tr('فرق القيمة'),'money']]:
        bins.some(b=>b.revaluation!=null)?[['revaluation',tr('فرق التقييم'),'money']]:[]),
      ...(pooled?[['poolAdjustment',standard?tr('فروق التقريب'):tr('أثر متوسط المزرعة'),'money']]:[]),valuationRate,value],
    rows: bins.filter(b => b.count || b.opening || b.reserved || filters.item)
      .map(b=>({revaluation:0,...b,valuationRate:b.standardRate ?? rate(b.value,b.qty)})),
    totals: ['openingValue','incomingValue','outgoingValue','revaluation','poolAdjustment','value'], hint: valuation,
  };
}
