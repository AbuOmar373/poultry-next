import { lineScope, dimensionDefinitions } from '../../../public/accounting-dimensions.js';
import { minorUnits } from '../../../public/invoice-currency.js';
import { moneyScale } from '../../../public/base-currency.js';
import { stockReport } from '../../../public/stock-reports.js';
import { deliveryDialog } from '../../accounts/_components/invoices/sales-details.js';
import { lineItem } from '../../accounts/_components/invoices/print.js';
import { stockControls } from './shared.js';
import { stockOperation } from './report-data.js';
import { createVouchers } from './vouchers.js';

// Matching counts have no ledger delta. Use the approved count as the
// source and pair it with the adjustment movement, if any.
export function stockCounts(state) {
  const key=row=>JSON.stringify([row.ref,row.location]);
  // The moving-average ledger allocates a single value change over all
  // sites. The count belongs to its source site and shows the whole change.
  const resets=new Map(state.materialMoves.filter(m=>m.valuationReset).map(m=>[key(m),m]));
  const changes = new Map(stockReport(state, { ledger:true }).rows.filter(m => m.type === 'adjust' || m.type === 'open_stock')
    .map(m => [key(m), m]));
  return state.events.filter(e => !e.voided && (e.type === 'adjust' || e.type === 'open_stock')).map(e => {
    const move = changes.get(key(e)), reset=resets.get(key(e));
    const count = move?.balance ?? minorUnits(e.stockQty ?? e.qty, 3);
    const qty = move?.qty ?? 0;
    return { date:e.date, ref:e.ref, type:e.type, item:e.item, location:e.location, note:e.note,
      before:count - qty, count, qty, value:reset?.value ?? move?.value ?? 0,
      ...(reset && {valuationReset:true}) };
  });
}

function axes(state, tr) {
  const setup = state.setup ?? [];
  const company = state.professional?.find(r => r.kind === 'company');
  const axis = (code, name, read, values = []) => ({ code, name, read, names: new Map(values) });
  return [
    axis('center', tr('مركز التكلفة'), scope => scope.center,
      setup.filter(r => r.type === 'cost_center').map(r => [r.ref, r.name])),
    axis('project', tr('المشروع'), scope => scope.project),
    axis('branch', tr('الفرع'), (_, doc) => doc.branch, company?.branches?.map(b => [b.code, b.name])),
    ...dimensionDefinitions(state).map(d => axis('dimension-' + d.code, d.name,
      scope => scope.dimensions?.[d.code], d.options.map(opt => [opt.code, opt.name]))),
  ];
}

// Use the voucher's posted line overrides, including the original invoice
// for a return. Quantities are never aggregated across items or units.
export function stockDimensions(state, moves, axis) {
  const events = new Map(state.events.map(e => [e.ref,e]));
  const groups = new Map();
  for (const move of moves) {
    const event = events.get(move.ref);
    const source = (event?.type === 'return_item' ? events.get(event.invoice) : event) ?? {};
    const line = source.lines?.[(move.saleLineNo ?? move.lineNo ?? event?.lineNo ?? 1) - 1];
    const tag = axis.read(lineScope(source, line ?? {}), source) || '';
    const key = JSON.stringify([tag, move.item]);
    if (!groups.has(key)) groups.set(key, {
      tag, item:move.item, incoming:0, outgoing:0, transfer:0, value:0, refs:new Set(),
    });
    const row = groups.get(key);
    row.refs.add(move.ref);
    if (move.type === 'transfer') row.transfer += move.qty;
    else if (move.qty > 0) row.incoming += move.qty;
    else row.outgoing -= move.qty;
    row.value += move.value;
  }
  return [...groups.values()].sort((a,b) => a.tag.localeCompare(b.tag));
}

export function createMovements(ui,fulfilments) {
  const vouchers=createVouchers(ui);
  const { model } = ui;
  const { E, M, Q, F } = ui.format;
  const { tr } = ui.i18n;
  const { finance } = ui.permissions;
  const { btn, eventBtn, header, panel, table, periodRows, itemName, locName, pill, csv } = ui.widgets;
  const { sf, tf, df, newRef, noteField, formHTML, defaultDate } = ui.fields;
  const { filters, matches, locations, chooseItems } = stockControls(ui);
  const link = (...args) => ui.stock.link(...args);
  const choice = (params, name, label, options) =>
    ({ ...sf(name, label, options, params.get(name), false), emptyLabel:tr('الكل') });
  const noResults = () => ({ empty:tr('لا توجد حركات مطابقة'), hint:tr('راجع الفترة والفلاتر المحددة.') });
  const isPurchase = () => ui.stock.active() === 'purchase-receipt';
  const notes = purchase => (purchase ? model.state.purchaseReceipts : model.state.salesDeliveries) ?? [];
  const context = purchase => ({ ...ui.widgets, ...ui.format, ...ui.fields, tr,
    state:model.state, TYPE:model.TYPE, sales:{ purchase } });
  const ledger = row => link('stock-ledger', row.ref, { ref:row.ref, from:row.date, to:row.date }, 'stock-text');

  function dimensions(params, exporting) {
    const { state } = model;
    if (!finance()) return '';
    const options = axes(state, tr);
    const axis = options.find(a => a.code === params.get('group')) ?? options[0];
    const name = tag => tag ? [axis.names.get(tag),tag].filter(Boolean).join(' · ') : tr('بدون');
    const units = new Map(state.inventory.map(i => [i.code, i.unit]));
    const data = stockDimensions(state, periodRows(state.materialMoves), axis);
    const rows = data.filter(r => (!params.get('item') || r.item === params.get('item')) &&
      matches(params, name(r.tag), r.item, itemName(r.item), ...r.refs));
    const heads = [axis.name, tr('الصنف'), tr('وحدة المخزون'), tr('الوارد'), tr('الصادر'), tr('نقل داخلي'),
      tr('قيمة الحركة'), tr('عدد المستندات')];
    if (exporting) return csv('stock-dimension', heads, rows.map(r => [
      name(r.tag), itemName(r.item), units.get(r.item), r.incoming/1000, r.outgoing/1000, r.transfer/1000,
      r.value/moneyScale(state), r.refs.size,
    ]));
    const group = sf('group', tr('التجميع'), options.map(a => [a.code,a.name]), axis.code);
    return header(tr('أبعاد المخزون'), model.month + ' · ' + state.baseCurrency,
      link('dimension-valuation',tr('تقييم المخزون حسب الأبعاد'))+
      btn(tr('تصدير CSV'), 'stock-move-export', '', '', 'download')) +
      filters(params, null, [group, choice(params, 'item', tr('الصنف'), chooseItems())]) +
      panel(axis.name, tr('يعتمد التجميع على أبعاد بنود الفواتير قبل توزيع مراكز التكلفة.'),
        table(heads, rows.map(r => [
          E(name(r.tag)), E(itemName(r.item)), E(units.get(r.item)), Q(r.incoming), Q(r.outgoing), Q(r.transfer),
          M(r.value), `<details><summary>${F(r.refs.size)}</summary>${[...r.refs].map(ref =>
            link('stock-ledger', ref, { ref, item:r.item }, 'stock-text')).join(' · ')}</details>`,
        ]), noResults()));
  }

  function register(view, params, exporting) {
    const { state, TYPE } = model;
    const count = view === 'stock-reconciliation';
    const entry = view === 'stock-entry';
    const purchase = view === 'purchase-receipt';
    const documents = !entry && !count;
    const title = count ? tr('جرد المخزون') : entry ? tr('قيد مخزون') :
      purchase ? tr('استلام المشتريات') : tr('إشعار التسليم');
    const actions = count ? vouchers.create(true) + eventBtn('adjust', tr('جرد')) + eventBtn('open_stock', tr('رصيد افتتاحي')) :
      entry ? vouchers.create(false) + eventBtn('transfer', tr('نقل')) + eventBtn('consume') + eventBtn('waste') +
        eventBtn('purchase') + eventBtn('sale') + link('stock-reconciliation',tr('جرد المخزون'),{},'btn') :
      purchase ? eventBtn('purchase',tr('شراء مواد'),'primary') : eventBtn('sale',tr('فاتورة بيع'),'primary');
    const units = new Map(state.inventory.map(i => [i.code,i.unit]));
    const source = periodRows(count ? stockCounts(state) : state.materialMoves)
      .filter(r => !documents || r.type === (purchase ? 'purchase' : 'sale'));
    const operation=row=>stockOperation(row,TYPE,tr);
    const rows = source.filter(r =>
      (!params.get('type') || r.type === params.get('type')) &&
      (!params.get('ref') || r.ref === params.get('ref') || r.conversion?.voucher === params.get('ref')) &&
      (!params.get('item') || r.item === params.get('item')) &&
      (!params.get('location') || [r.location,r.to].includes(params.get('location'))) &&
      matches(params,r.ref,r.item,itemName(r.item),locName(r.location),r.to && locName(r.to),operation(r),r.flock,r.note)
    ).reverse();
    const heads = [tr('التاريخ'), tr('المرجع'), tr('العملية'), tr('الصنف'), tr('الموقع'), tr('وحدة المخزون'),
      ...(count ? [tr('الرصيد الدفتري'),tr('الكمية الفعلية بعد الجرد')] : [tr('القطيع')]),
      tr('حركة المخزون'), ...(finance() ? [tr('قيمة الحركة')] : []), ...(count ? [tr('ملاحظة')] : [])];
    const sourceName = r => locName(r.location) + (r.to ? ' → ' + locName(r.to) : '');
    if (exporting) return csv(view, heads, rows.map(r => [r.date,r.ref,operation(r),itemName(r.item),sourceName(r),
      units.get(r.item), ...(count ? [r.before/1000,r.count/1000] : [r.flock]), r.qty/1000,
      ...(finance() ? [r.value/moneyScale(state)] : []), ...(count ? [r.note] : [])]));
    const fields = [choice(params,'item',tr('الصنف'),chooseItems()), choice(params,'location',tr('الموقع'),locations())];
    if (!documents) fields.push(choice(params,'type',tr('نوع الحركة'),[...new Set(source.map(r=>r.type))].map(type=>[type,operation({type})])));
    const body = table(heads, rows.map(r => [
      E(r.date), count && !r.qty && !r.valuationReset ? E(r.ref) : ledger(r), E(operation(r)), E(itemName(r.item)), E(sourceName(r)),
      E(units.get(r.item)), ...(count ? [Q(r.before),Q(r.count)] : [E(r.flock || '—')]), Q(r.qty),
      ...(finance() ? [M(r.value)] : []), ...(count ? [E(r.note || '—')] : []),
    ]), noResults());
    const tools = link('stock-ledger',tr('دفتر المخزون')) +
      (rows.length ? btn(tr('تصدير الحركات'),'stock-move-export','','small','download') : '');
    const independent=documents && finance() && fulfilments;
    return header(title, state.name + ' · ' + model.month, (independent?fulfilments.create(purchase):'')+actions) +
      filters(params,independent?fulfilments.status():null,fields) +
      (independent ? fulfilments.register(purchase,params) : '') +
      (documents && finance() ? documentsRegister(purchase, params) : '') +
      (!documents ? vouchers.register(count,params) : '') +
      panel(tr('حركات الشهر') + ' · ' + F(rows.length), count ? tr('تظهر نتائج الجرد حتى عند تطابق الرصيد مع العد الفعلي.') : '',
        body, tools);
  }

  function documentsRegister(purchase, params) {
    const { state } = model;
    const documents = notes(purchase);
    const taken = new Set(documents.filter(d => !d.cancelled).flatMap(d => d.invoices));
    const returns = new Set(state.events.filter(e => e.type === 'return_item' && !e.voided).map(e => e.invoice));
    const invoices = state.events.filter(e => !e.voided && !e.postedStockBilling && e.type === (purchase ? 'purchase' : 'sale'));
    const byRef = new Map(invoices.map(event => [event.ref,event]));
    function visible(event, doc) {
      if (params.get('ref') && ![event?.ref,doc?.ref].includes(params.get('ref'))) return false;
      return (event?.lines ?? [event ?? {}]).some(line =>
        (!params.get('item') || params.get('item') === line.item) &&
        (!params.get('location') || params.get('location') === line.location) &&
        matches(params, event?.ref,event?.party,doc?.ref,doc?.party,doc?.note,
          line.item,itemName(line.item),locName(line.location)));
    }
    const pending = invoices.filter(e => !taken.has(e.ref) && !returns.has(e.ref) && visible(e))
      .sort((a,b) => b.date.localeCompare(a.date));
    const party = purchase ? tr('المورد') : tr('العميل');
    const label = purchase ? tr('إشعار الاستلام') : tr('إشعار التسليم');
    const title = purchase ? tr('إشعارات الاستلام') : tr('إشعارات التسليم');
    const hint = purchase ? tr('يوثّق الإشعار الاستلام دون إضافة الكميات إلى المخزون مرة أخرى.') :
      tr('يرتبط الإشعار بالفواتير دون خصم الكميات من المخزون مرة أخرى.');
    const ctx = context(purchase);
    const pendingTable = table(['',tr('الفاتورة'),tr('التاريخ'), party,tr('البنود')],pending.map(e => [
      `<input type="checkbox" data-stock-invoice value="${E(e.ref)}" aria-label="${E(tr('تحديد الفاتورة') + ' · ' + e.ref)}">`,
      btn(e.ref,'stock-move-new',e.ref,'small ghost'), E(e.date), E(e.party),
      (e.lines ?? [e]).map(line => {
        const [item, unit] = lineItem(ctx, { ...e, ...line });
        return E([item,line.qty,unit].filter(Boolean).join(' · '));
      }).join('<br>'),
    ]), { empty:tr('لا توجد حركات مطابقة'), hint:'' });
    const filtered = documents.filter(d => d.invoices.some(ref => visible(byRef.get(ref),d)));
    const body = table([tr('المرجع'),tr('التاريخ'),party,tr('الفواتير'),tr('الحالة')], filtered
      .sort((a,b) => b.date.localeCompare(a.date)).map(d => [
        btn(d.ref,'stock-move-view',d.ref,'small ghost'), E(d.date), E(d.party), E(d.invoices.join(' · ')),
        d.cancelled ? pill(tr('ملغاة')) : pill(tr('معتمدة'),'closed'),
      ]), { empty:purchase ? tr('لا توجد إشعارات استلام.') : tr('لا توجد إشعارات تسليم.'), hint:'' });
    return '<div class="stock-documents">' +
      panel(purchase ? tr('بانتظار الاستلام') : tr('بانتظار التسليم'), hint, pendingTable,
      pending.length ? btn(label,'stock-move-new','','primary small','stock') : '') +
      panel(title, tr('التاريخ حتى الشهر المختار'),body) + '</div>';
  }

  function dialog(name, value, preset) {
    if (!finance()) return;
    const purchase = isPurchase();
    if (name === 'stock-move-new') {
      const refs = preset ?? [value];
      const invoices = new Map(model.state.events.filter(e => e.type === (purchase ? 'purchase' : 'sale'))
        .map(e => [e.ref,e]));
      const docs = refs.map(ref => invoices.get(ref));
      if (!docs.length || docs.some(e => !e)) throw Error(tr('حدّد فاتورة أولًا.'));
      if (docs.length > 100) throw Error(tr('حدّد 100 فاتورة كحد أقصى.'));
      if (docs.some(e => e.party !== docs[0].party))
        throw Error(purchase ? tr('اختر فواتير لمورد واحد.') : tr('اختر فواتير لعميل واحد.'));
      const min = docs.reduce((last,e) => e.date > last ? e.date : last, model.state.start);
      const date = defaultDate(purchase ? 'purchase' : 'sale');
      const fields = [
        { ...tf('ref', tr('رقم المستند'), newRef(purchase ? 'PR' : 'DEL')), maxLength:72 },
        { ...df('date', tr('تاريخ الحركة'), date < min ? min : date), min }, noteField(),
      ];
      const review = table([tr('الفاتورة'),tr('التاريخ'),purchase ? tr('المورد') : tr('العميل')],
        docs.map(d => [E(d.ref),E(d.date),E(d.party)]));
      return ui.fields.dialog(purchase ? tr('إشعار الاستلام') : tr('إشعار التسليم'), model.state.name,
        formHTML('stock-move-note',fields,review,`data-original="${E(JSON.stringify(refs))}"`));
    }
    // Share the accounting document and print layout. Dispatch its buttons
    // through the stock workspace so the current warehouse route is retained.
    return deliveryDialog({
      ...context(purchase),
      btn: (label,action,...args) => btn(label,action === 'acc-print' ? 'stock-print' : 'stock-move-cancel',...args),
      formHTML: (_,fields,extra,attrs) => formHTML('stock-move-cancel', fields, extra, attrs),
    }, name === 'stock-move-cancel' ? 'delivery-cancel' : 'delivery-view', value);
  }

  function render(view, params = new URLSearchParams(), exporting = false) {
    return view === 'stock-dimension' ? dimensions(params, exporting) : register(view, params, exporting);
  }
  function action(name, value) {
    if (name === 'stock-move-export') return render(ui.stock.active(),new URLSearchParams(model.stockPath.split('?')[1]),true);
    if (!finance()) return;
    const selected = name === 'stock-move-new' && !value
      ? [...ui.root.querySelectorAll('[data-stock-invoice]:checked')].map(node => node.value) : undefined;
    return ui.dialogs.openDialog(name, value, selected);
  }
  function submit(form, raw) {
    if (!finance()) return;
    const purchase = isPurchase();
    if (form.id === 'stock-move-note') return ui.stock.note(purchase, false, {
      ref:raw.ref, date:raw.date, note:raw.note, invoices:JSON.parse(form.dataset.original),
    });
    if (form.id === 'stock-move-cancel') return ui.stock.note(purchase, true, { ref:form.dataset.ref, reason:raw.reason });
  }
  return { render, action, submit, dialog, vouchers };
}
