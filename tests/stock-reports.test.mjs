import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, normalizeEvent } from '../lib/engine.mjs';
import { safeState } from '../lib/farm-state.mjs';
import { stockReport, landedCosts } from '../public/stock-reports.js';
import { createStockReports, reportTitles } from '../app/stock/_components/reports.js';
import { createMovements, stockCounts, stockDimensions } from '../app/stock/_components/movements.js';
import { stockReportData } from '../app/stock/_components/report-data.js';
import { createFormat } from '../app/_components/format.js';
import { createFields } from '../app/_components/fields.js';
import { createWidgets } from '../app/_components/controls.js';

const month = '2025-02';
const start = '2025-01-01';
const item = 'F01';
const purchase = (ref, date, qty, price, location = 'MAIN') =>
  ({ type: 'purchase', ref, date, item, location, party: 'supplier', qty, price });
const transfer = { ref: 'MOVE', date: '2025-02-04', type: 'transfer', item, location: 'MAIN', to: 'SILO', qty: '1' };
const sale = { ref: 'SELL', date: '2025-02-05', type: 'sale', product: 'item', item, location:'SILO',
  qty: '0.5', price: '10', party: 'buyer' };
const range = { from: month + '-01', to: month + '-28' };
function farm(valuationMethod, events, additionalItems = []) {
  const data = {
    mode: 'live', name: 'مزرعة', start, barns: [], accountingSettings: {},
    items: [{ code: item, unit: 'kg', group: 'feed', name: '<علف>' }, ...additionalItems],
    itemGroups: [{ code: 'feed', name: 'Feed', parent:'G' }, { code: 'G', name: 'Group', parent:'all' }],
    locations: [{ code: 'MAIN', name: 'الرئيسي' }, { code: 'SILO', name: 'الصومعة' }],
    professional: [{ kind: 'company', valuationMethod, currency:'KWD' }],
    events: events.map((event, i) => ({ ...event, seq: i + 1 })),
  };
  return { ...data, ...compute(data, month), valuationMethod };
}
const moves = [purchase('FIRST', start, '2', '2'), purchase('NEXT', '2025-01-30', '2', '8'), transfer, sale];
function client(state, financial = true) {
  const ui = {
    model: { state, month, TYPE: { purchase:'شراء', transfer:'نقل', sale:'بيع', adjust:'جرد', open_stock:'افتتاح' } },
    permissions: { finance: () => financial, eventTypes:() => financial
      ? ['purchase','transfer','consume','waste','adjust','open_stock','sale']
      : ['purchase','transfer','consume','waste','adjust'] },
    i18n: { locale: () => 'en', tr: key => key },
    routing: { withPeriod: path => path },
    stock:{ active:()=>'purchase-receipt', link:(view,text,params)=>view+'?'+new URLSearchParams(params)+' '+ui.format.E(text),
      note:(...args)=>args },
  };
  ui.format = createFormat(ui);
  ui.fields = createFields(ui);
  ui.widgets = createWidgets(ui);
  return ui;
}

test('دفتر مخزون كل مستودع يفصل طرفي النقل ويطابق قيمة الإقفال لكل طريقة تقييم', () => {
  for (const [method, cost] of [['FIFO', 2000], ['LIFO', 8000], ['Moving Average', 5000]]) {
    const state = farm(method, moves);
    const { rows, bins } = stockReport(state, { ...range, group:'G', ledger:true });
    assert.deepEqual(rows.map(r => [r.location,r.qty,r.value,r.balance]), [
      ['MAIN', -1000, -cost, 3000], ['SILO', 1000, cost, 1000], ['SILO', -500, -cost / 2, 500],
    ]);
    assert.deepEqual(bins.map(b => [b.opening,b.openingValue,b.qty,b.value]), [
      [4000,20000,3000,20000 - cost], [0,0,500,cost / 2],
    ]);
    assert.equal(bins.reduce((s,b) => s + b.value, 0), state.report.stockValue);
    const filtered = stockReport(state, { ...range, location:'SILO', ref:'SELL', ledger:true });
    assert.equal(filtered.rows.length, 1);
    assert.equal(filtered.rows[0].balance, 500);
    assert.equal(stockReport(state, { ...range, group:'absent' }).bins.length, 0);
    assert.equal(stockReport(state, { ...range, to:transfer.date, location:'SILO' }).bins[0].qty, 1000);
    const report = stockReportData(client(state), 'stock-ledger', range);
    assert.equal(report.rows[0].balance, 4000);
    const summary = stockReportData(client(state), 'stock-analytics', range).rows[0];
    assert.deepEqual([summary.incoming, summary.outgoing, summary.transfer, summary.qty], [0, 500, 1000, -500]);
    const location = stockReportData(client(state), 'stock-analytics', { ...range, location:'SILO' }).rows[0];
    assert.deepEqual([location.incoming, location.outgoing, location.qty], [1000,500,500]);
  }
});

test('متوسط المزرعة يوزع الفلس الأخير على المواقع قبل التصفية', () => {
  const state = farm('Moving Average', [purchase('ONE', start, '1', '0.101'), purchase('TWO', start, '2', '0.100','SILO')]);
  const { bins } = stockReport(state, range);
  assert.deepEqual(bins.map(b => b.value), [100,201]);
  assert.equal(stockReport(state, { ...range, location:'SILO' }).bins[0].openingValue, 201);
});

test('تقييد النتيجة بمجموعة مستودعات يشمل الفروع ويعرض حزم التتبع المرتبطة بالحركة', () => {
  const state = farm('FIFO', moves);
  state.stockRecords = [
    { kind:'stock-warehouse', code:'Farm', isGroup:true, name:'المزرعة' },
    { kind:'stock-warehouse', code:'Grain', isGroup:true, parent:'Farm', name:'الحبوب' },
    { kind:'stock-warehouse', code:'SILO', parent:'Grain' },
    { kind:'stock-bundle', ref:'MOVE', code:'B1' },
    { kind:'stock-bundle', ref:'MOVE', code:'B2', cancelled:true },
  ];
  const scope = { ...range, location:'Farm', item };
  const rows = stockReportData(client(state), 'stock-ledger', scope).rows;
  assert.deepEqual(rows.map(r => [r.location,r.tracking]), [['SILO','B1'], ['SILO',undefined]]);
  const analytics = createStockReports(client(state)).render('stock-analytics', new URLSearchParams({location:'Farm'}));
  assert.match(analytics, /stock-flow-chart/);
  assert.match(analytics, /stock-ledger\?item=F01.*location=Farm/);
  state.stockRecords.push({ kind:'stock-warehouse', code:'MAIN', parent:'Farm' });
  const grouped = stockReportData(client(state), 'stock-analytics', scope).rows[0];
  assert.deepEqual([grouped.transfer,grouped.incoming,grouped.outgoing,grouped.qty], [1000,1000,1500,-500]);
  const source = stockReportData(client(state), 'stock-analytics', { ...scope, location:'MAIN' }).rows[0];
  assert.deepEqual([source.transfer,source.incoming,source.outgoing], [1000,0,1000]);
});

test('تنتقل أعمار الاستلام الأصلية إلى مستودع فيه مخزون أحدث ويصرف الأقدم أولًا', () => {
  const state = farm('LIFO', [purchase('FIRST', start, '2', '2'), purchase('NEXT', '2025-01-30', '2', '8','SILO'), transfer, sale]);
  const [silo] = stockReport(state, { ...range, location:'SILO', age:true }).bins;
  assert.deepEqual(silo.buckets, [2000,500,0,0]);
  assert.equal(silo.average, (2 * 29 + 0.5 * 58) / 2.5);
  assert.deepEqual([silo.newest, silo.oldest], [29,58]);
});

test('مرتجع الشراء يستبعد عمر بند الاستلام المحدد قبل الصرف من الأقدم', () => {
  const line = { item, location:'MAIN', qty:'1', price:'9' };
  const receipt = normalizeEvent({ type:'purchase', ref:'LATEST', date:'2025-02-01', party:'supplier',
    lines:[{ ...line, location:'SILO' }, line] });
  const returned = { type:'return_item', ref:'RETURN', invoice:'LATEST', lineNo:2, date:'2025-02-02', qty:'1', note:'damaged' };
  const state = farm('FIFO', [purchase('OLD', start, '1', '2'), receipt, returned]);
  const [main,silo] = stockReport(state, { ...range, age:true }).bins;
  assert.deepEqual([main.value,main.oldest,main.newest,main.average], [2000,58,58,58]);
  assert.deepEqual(main.buckets, [0,1000,0,0]);
  assert.deepEqual(silo.buckets, [1000,0,0,0]);
  const before = stockReport(state, { ...range, to:receipt.date, age:true }).bins[0];
  assert.deepEqual([before.qty,before.oldest,before.newest], [2000,31,0]);
});

test('إذا نُفد المخزون المستلم يُستكمل المرتجع من الأقدم المتاح', () => {
  const state = farm('FIFO', [purchase('OLD', start, '1', '2'), purchase('NEW', '2025-02-01', '1', '9'),
    transfer, { type:'return_item', ref:'RETURN', invoice:'OLD', date:'2025-02-06', qty:'1', note:'damaged' }]);
  const [main,silo] = stockReport(state, { ...range, age:true }).bins;
  assert.deepEqual([main.qty,main.oldest,main.newest,main.average], [0,0,0,0]);
  assert.deepEqual([silo.qty,silo.average], [1000,58]);
});

test('التوقع يحسب المتبقي من طلبات الشراء والنقل والصرف مرة واحدة ويراعي الحجز والحد', () => {
  const state = farm('FIFO', moves);
  const request = (purpose, qty, extra = {}) => ({ kind:'stock-request', date:start, status:'partial', purpose,
    lines:[{ item, location:'MAIN', qty, fulfilled:'0.500', to:'SILO' }], ...extra });
  state.stockRecords = [
    request('purchase','2.125'), request('purchase','6',{ status:'cancelled' }), request('purchase','6',{ status:'draft' }),
    request('issue','1.750'), request('transfer','2',{ reserved:true }),
    { kind:'stock-reorder', item, location:'MAIN', level:'3.5', orderQty:'4' },
    { kind:'stock-reorder', item, location:'SILO', level:'5', orderQty:'4', disabled:true },
  ];
  const [main,silo] = stockReport(state, { ...range, plan:true }).bins;
  assert.deepEqual([main.requested,main.required,main.reserved,main.available,main.projected], [1625,2750,1500,1500,1875]);
  assert.deepEqual([main.shortage,main.reorder], [1625,4000]);
  assert.deepEqual([silo.expected,silo.projected,silo.reorder], [1500,2000,0]);
  assert.deepEqual(stockReportData(client(state), 'item-shortage', range).rows.map(r => r.location), ['MAIN']);
});

test('تكلفة الوصول تفصل النقل والرسوم وتربط بند الفاتورة بعملة المزرعة', () => {
  const state = farm('FIFO', [{ ...purchase('FIRST', start, '2', '2'), freight:'1.135' }]);
  assert.equal(landedCosts(state, state.materialMoves)[0].subtotal, 4000);
  state.invoices = [{ ref:'F', lines:[{}, { foreign:{ fxRate:'1.25', precision:2, freight:105 }, valuation:42 }] }];
  const line = landedCosts(state, [{ ref:'F', lineNo:2, type:'purchase', value:5355 }])[0];
  assert.deepEqual([line.subtotal, line.freight, line.charges], [4000,1313,42]);
});

const withReturns = [...moves,
  { type:'return_item', invoice:'NEXT', ref:'PR', date:'2025-02-02', qty:'0.5', note:'damaged' },
  { type:'return_item', invoice:'SELL', ref:'SR', date:'2025-02-12', qty:'0.125', note:'damaged' },
];

test('اتجاهات الشراء والتسليم تفصل المرتجعات بتاريخ الترحيل دون تكرار إشعارات الاستلام', () => {
  const state = farm('FIFO', withReturns);
  state.purchaseReceipts = [{ ref:'NOTE', date:'2025-01-31', invoices:['FIRST','NEXT'] }];
  const ui = client(state);
  const scope = { ...range, from:start, group:'G' };
  const purchases = stockReportData(ui,'purchase-trends',scope).rows;
  assert.deepEqual(purchases.map(r => [r.month,r.incoming,r.outgoing,r.qty,r.value]), [
    ['2025-01',4000,0,4000,20000], ['2025-02',0,500,-500,-4000],
  ]);
  const delivery = stockReportData(ui,'delivery-trends',scope).rows;
  assert.deepEqual(delivery.map(r => [r.month,r.outgoing,r.incoming,r.qty,r.issued,r.received,r.value]), [
    ['2025-02',500,125,375,1000,250,750],
  ]);
  assert.equal(stockReportData(ui,'delivery-trends',{ ...range, location:'MAIN' }).rows.length,0);
  assert.equal(stockReportData(ui,'purchase-trends',{ ...range, location:'SILO' }).rows.length,0);
  assert.equal(stockReportData(ui,'delivery-trends',{ ...range, from:'2025-02-12' }).rows[0].value,-250);
  assert.equal(stockReportData(ui,'delivery-trends',{ ...range, to:sale.date }).rows[0].value,1000);
});

test('التكلفة الصافية حسب مجموعة الصنف تطابق تكلفة البيع والمرتجعات دون جمع وحدات مختلفة', () => {
  const second = { code:'F02', unit:'box', group:'feed', itemGroup:'extra', name:'Extra' };
  const state = farm('FIFO', [...withReturns,
    { ...purchase('OTHER',start,'2','3'), item:second.code },
    { ...sale, ref:'OTHER-SELL', item:second.code, location:'MAIN', qty:'1' },
  ], [second]);
  state.itemGroups.push({ code:'extra', name:'Extra', parent:'G' });
  const ui = client(state);
  const report = filters => stockReportData(ui,'cogs-by-group',{ ...range, ...filters }).rows;
  const rows = report({ group:'G' });
  assert.deepEqual(rows.map(r => [r.group,r.count,r.issued,r.received,r.value]), [
    ['feed',2,1000,250,750], ['extra',1,3000,0,3000],
  ]);
  assert.equal(rows.some(r => 'qty' in r),false);
  assert.deepEqual(report({ group:'feed' }), [rows[0]]);
  assert.deepEqual(report({ location:'MAIN' }), [rows[1]]);
  assert.deepEqual(report({ item:second.code }), [rows[1]]);
  const ledgerCost = state.journal.flatMap(entry => entry.lines)
    .filter(line => line.account === '518').reduce((sum, line) => sum + line.debit - line.credit, 0);
  assert.equal(rows.reduce((sum, row) => sum + row.value, 0),ledgerCost);
  let csv;
  ui.widgets.csv = (...args) => { csv = args; };
  const desk = createStockReports(ui);
  const html = desk.render('cogs-by-group',new URLSearchParams({ ...range, location:'SILO' }));
  assert.match(html,/delivery-trends\?from=2025-02-01.*location=SILO.*group=feed/);
  desk.action('stock-report-export');
  assert.deepEqual(csv[2],[['feed · Feed',2,1,0.25,0.75]]);
});

test('يصدّر أمين المستودع كميات الاتجاهات ويقتصر تصدير التكلفة على المحاسبة', () => {
  const state = farm('FIFO',withReturns);
  for (const finance of [true,false]) {
    const ui = client(finance ? state : safeState(state,state,{ role:'warehouse' },['purchase'],false), finance);
    let csv;
    ui.widgets.csv = (...args) => { csv = args; };
    const desk = createStockReports(ui);
    for (const [view,amounts] of [['purchase-trends',[0,0.5,-0.5,0,4,-4]],['delivery-trends',[0.5,0.125,0.375,1,0.25,0.75]]]) {
      const html = desk.render(view,new URLSearchParams({ ...range, from:'2025-02-02', group:'G' }));
      assert.match(html,/stock-flow-chart/);
      assert.match(html,/stock-ledger\?item=F01.*from=2025-02-02/);
      assert.equal(html.includes('تكلفة المرتجعات'),finance);
      desk.action('stock-report-export');
      assert.equal(csv[0],view);
      assert.equal(csv[2].length,1);
      assert.deepEqual(csv[2][0].slice(3),finance ? amounts : amounts.slice(0,3));
    }
  }
});

test('تعمل تقارير المخازن والتصدير بحسب صلاحيات المستخدم وتُحمى أسماء الأصناف', () => {
  const state = farm('Moving Average', moves);
  for (const financial of [false, true]) {
    const ui = client(state, financial);
    let output;
    ui.widgets.csv = (...args) => { output = args; };
    const desk = createStockReports(ui);
    for (const [view, title] of Object.entries(reportTitles(ui.i18n.tr))) {
      const html = desk.render(view);
      if (!financial && ['landed-cost','stock-audit','cogs-by-group'].includes(view)) {
        assert.equal(html, '');
        continue;
      }
      assert.ok(html.includes(title));
      assert.doesNotMatch(html, /<علف>/);
      if (!financial) assert.doesNotMatch(html, /قيمة الحركة|قيمة المخزون|تكلفة أول المدة/);
    }
    desk.render('stock-ledger', new URLSearchParams({ ref:'SELL' }));
    desk.action('stock-report-export');
    assert.equal(output[1].includes('قيمة الحركة'), financial);
    assert.equal(output[2].length, 1);
    assert.equal(output[2][0][1], 'SELL');
    assert.equal(output[2][0].at(-1), financial ? -2.5 : 0.5);
  }
});

test('إسقاط بيانات أمين المستودع يحجب السعر والخصم من رأس الفاتورة وبنودها', () => {
  const line = { item, location:'MAIN', qty:'1', price:'9', listRate:'10', discountRate:'10' };
  const header = { type:'purchase', date:start, party:'supplier' };
  const state = farm('FIFO', [
    normalizeEvent({ ...header, ref:'SINGLE', ...line }),
    normalizeEvent({ ...header, ref:'LINES', lines:[line] }),
    transfer,
  ]);
  const limited = safeState(state,state,{ role:'warehouse' },['purchase','transfer'],false);
  assert.equal(limited.events.length, 3);
  for (const row of [limited.events[0], limited.events[1].lines[0]]) {
    assert.deepEqual([row.item,row.location,row.qty], [item,'MAIN','1']);
    for (const key of ['price','listRate','discountRate','party']) assert.equal(key in row, false);
  }
  for (const move of limited.materialMoves) {
    for (const key of ['value','balanceValue','transferValue']) assert.equal(key in move, false);
  }
  assert.equal(state.events[1].lines[0].listRate, '10');
});

test('يعرض سجل الجرد العد المطابق وفروق النقص في المستودع الصحيح', () => {
  const count = { type:'adjust', item, location:'SILO', note:'count', price:'1' };
  const state = farm('FIFO', [...moves, { ...count, qty:'0.5', ref:'MATCH', date:'2025-02-06' },
    { ...count, qty:'0.375', ref:'ADJUST', date:'2025-02-07' }]);
  assert.deepEqual(stockCounts(state).map(e => [e.ref,e.before,e.count,e.qty,e.value]), [
    ['MATCH',500,500,0,0], ['ADJUST',500,375,-125,-250],
  ]);
  const desk = createMovements(client(state, false));
  const html = desk.render('stock-reconciliation', new URLSearchParams());
  assert.match(html, /MATCH/);
  assert.match(html, /ADJUST/);
  assert.doesNotMatch(html, /قيمة الحركة|open_stock/);
});

test('تعتمد أبعاد المرتجع على بند الفاتورة الأصلي قبل تجميع الحركات', () => {
  const state = { events:[{ ref:'P', type:'purchase', center:'C1', dimensions:{ area:'A' },
    lines:[{}, { center:'C2', dimensions:{ area:'B' } }] },
    { ref:'R', type:'return_item', invoice:'P', lineNo:2 }] };
  const rows = [{ item, ref:'P', lineNo:1, qty:1000, value:100 },
    { item, ref:'P', lineNo:2, qty:3000, value:600 }, { item, ref:'R', lineNo:2, qty:-500, value:-100 }];
  const grouped = stockDimensions(state, rows, { read:scope=>scope.dimensions.area });
  assert.deepEqual(grouped.map(r => [r.tag,r.incoming,r.outgoing,r.value]), [
    ['A',1000,0,100], ['B',3000,500,500],
  ]);
  assert.deepEqual(stockDimensions(state,rows,{read:s=>s.center}).map(r=>r.tag), ['C1','C2']);
});

test('إشعارات الاستلام والتسليم تستخدم مستندات المحاسبة وتخفي بيانات الأطراف عن أمين المستودع', () => {
  const state = farm('FIFO', moves);
  const note = { ref:'PR-001', date:'2025-01-31', invoices:['FIRST'], party:'supplier', note:'<ok>' };
  state.purchaseReceipts = [note];
  let markup;
  const ui = client(state);
  ui.fields.dialog = (title, sub, body) => { markup = body; };
  const desk = createMovements(ui);
  const html = desk.render('purchase-receipt', new URLSearchParams());
  assert.match(html, /data-stock-invoice value="NEXT"/);
  assert.doesNotMatch(html, /data-stock-invoice value="FIRST"/);
  assert.match(html, /data-action="stock-move-view" data-value="PR-001"/);
  desk.dialog('stock-move-view',note.ref);
  assert.match(markup,/stock-move-cancel/);
  assert.match(markup,/&lt;ok&gt;/);
  desk.dialog('stock-move-new','NEXT');
  assert.match(markup,/stock-move-note/);
  const raw = { ref:'PR-002', date:'2025-02-10', note:'OK' };
  const form = { id:'stock-move-note', dataset:{ original:JSON.stringify(['NEXT']) } };
  assert.deepEqual(desk.submit(form,raw),[true,false,{...raw,invoices:['NEXT']}]);
  ui.stock.active = () => 'delivery-note';
  assert.deepEqual(desk.submit({id:'stock-move-cancel',dataset:{ref:'D'}},{reason:'fix'}),
    [false,true,{ref:'D',reason:'fix'}]);
  const limited = createMovements(client(state,false));
  assert.equal(limited.submit(form,raw),undefined);
  assert.equal(limited.render('stock-dimension',new URLSearchParams()),'');
  for (const view of ['stock-entry','stock-reconciliation','purchase-receipt','delivery-note']) {
    const page = limited.render(view,new URLSearchParams());
    assert.doesNotMatch(page,/supplier|buyer|PR-001|stock-move-view|قيمة الحركة/);
  }
});
