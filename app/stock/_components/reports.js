import { moneyScale } from '../../../public/base-currency.js';
import { ageRanges } from '../../../public/stock-ageing.js';
import { ledgerDate } from '../../../public/ledger-filters.js';
import { consumptionSuppliers, stockOperation, stockReportData } from './report-data.js';
import { stockControls } from './shared.js';

export function reportTitles(tr) {
  return {
    'stock-ledger': tr('دفتر المخزون'),
    'stock-balance': tr('رصيد المخزون'),
    'stock-projected-qty': tr('الكمية المتوقعة'),
    'stock-ageing': tr('أعمار المخزون'),
    'stock-analytics': tr('تحليلات المخزون'),
    'purchase-trends': tr('اتجاهات استلام المشتريات'),
    'delivery-trends': tr('اتجاهات التسليم'),
    'cogs-by-group': tr('تكلفة المبيعات حسب مجموعة الصنف'),
    'warehouse-balance': tr('الرصيد حسب المستودع'),
    'item-shortage': tr('نواقص الأصناف'),
    consumption: tr('الاستهلاك حسب الصنف'),
    'stock-audit': tr('مطابقة المخزون مع الحسابات'),
    'landed-cost': tr('تكلفة الوصول'),
    'quick-stock-balance': tr('الاستعلام السريع عن الرصيد'),
  };
}

const monthly = new Set(['stock-analytics', 'purchase-trends', 'delivery-trends']);
const periods = new Set(['stock-ledger', 'stock-balance', ...monthly, 'cogs-by-group', 'consumption', 'landed-cost']);
const plans = new Set(['stock-projected-qty', 'item-shortage']);
const privateReports = new Set(['stock-audit', 'landed-cost', 'cogs-by-group']);
const pageSize = 100;

export function createStockReports(ui) {
  const { model } = ui;
  const { tr } = ui.i18n;
  const { btn, header, panel, table, refText, csv } = ui.widgets;
  const { endMonth, E, I, M, N, Q, F } = ui.format;
  const { field, sf, df, tf } = ui.fields;
  const { finance } = ui.permissions;
  const { asOf } = stockControls(ui);
  const ageError = () => tr('أدخل حتى 12 حدًا عمريًا بالأيام دون تكرار، مثل 30، 60، 90.');
  let current;
  function controls(view, params) {
    const { state } = model;
    const [year, month] = model.month.split('-');
    const first = monthly.has(view)
      ? new Date(Date.UTC(year, month - 6, 1)).toISOString().slice(0, 10)
      : model.month + '-01';
    const from = state.start > first ? state.start : first;
    const end = asOf();
    const values = {};
    const fields = [];
    function date(name, label, fallback) {
      const day = params.get(name);
      values[name] = ledgerDate(day) && day >= state.start && day <= end ? day : fallback;
      fields.push({ ...df(name, label, values[name]), min: state.start, max: end });
    }
    function select(name, label, options) {
      const value = params.get(name);
      if (value && options.some(([key]) => key === value)) values[name] = value;
      fields.push({ ...sf(name, label, options, values[name], false), emptyLabel: tr('الكل') });
    }
    if (periods.has(view)) date('from', tr('من تاريخ'), from);
    if (plans.has(view)) values.to = end;
    else date('to', periods.has(view) ? tr('إلى تاريخ') : tr('حتى تاريخ'), end);
    if (view !== 'stock-audit') {
      const named = rows => rows.map(({ code, name }) => [code, name + ' · ' + code]);
      const groups = (state.stockRecords ?? []).filter(r => r.kind === 'stock-warehouse' && r.isGroup);
      select('location', tr('المستودع'), [
        ...groups.map(g => [g.code, tr('مجموعة') + ' · ' + g.name + ' · ' + g.code]), ...named(state.locations),
      ]);
      select('item', tr('الصنف'), named(state.inventory));
      select('group', tr('مجموعة الصنف'), named(state.itemGroups));
    }
    if (view === 'stock-ledger') {
      const types=[...new Set(state.materialMoves.map(m=>m.type))];
      select('type', tr('نوع الحركة'), [...types.map(type=>[type,stockOperation({type},model.TYPE,tr)]),
        ['consumption',tr('الاستهلاك والمبيعات')]]);
      values.ref = params.get('ref')?.trim() ?? '';
      fields.push(tf('ref', tr('المرجع'), values.ref, false));
      for (const [key,title] of [['batch',tr('رقم الدفعة')],['serial',tr('الرقم التسلسلي')]]) {
        values[key]=params.get(key)?.trim() ?? '';
        fields.push(tf(key,title,values[key],false));
      }
    }
    if (view==='consumption' && finance()) {
      const names=new Set();
      for (const suppliers of consumptionSuppliers(state).values()) for (const name of suppliers) names.add(name);
      select('supplier',tr('المورد'),[...names].sort().map(name=>[name,name]));
    }
    if (view==='stock-ageing') {
      values.ageRanges=params.get('ageRanges') || '30, 60, 90';
      fields.push({...tf('ageRanges',tr('حدود الأعمار بالأيام'),values.ageRanges,false),maxLength:120});
    }
    const invalid = values.from > values.to ? tr('راجع تاريخي البداية والنهاية.') :
      ageRanges(values.ageRanges) ? '' : ageError();
    const html = `<form class="stock-report-filters panel" id="stock-report-filters" data-view="${E(view)}">
      ${fields.map(f => field({ ...f, id: 'stock-report-' + f.name })).join('')}
      <div class="actions">
        <button type="submit" class="btn primary">${I('search')}${E(tr('عرض التقرير'))}</button>
        ${btn(tr('مسح عوامل التصفية'), 'stock-report-reset', view, 'ghost')}
      </div>
      <div class="form-error" role="alert">${E(invalid)}</div>
    </form>`;
    return { html, values, invalid };
  }
  function ledgerLink(row, name, values, view) {
    const query = new URLSearchParams({ item: row.item, to: values.to });
    if (row.location) query.set('location', row.location);
    if (values.from) query.set('from', values.from);
    else query.set('from', model.state.start);
    if (view === 'consumption') query.set('type', 'consumption');
    if (view === 'landed-cost') query.set('ref', row.ref);
    if (monthly.has(view)) {
      if (row.month > values.from.slice(0, 7)) query.set('from', row.month + '-01');
      if (row.month < values.to.slice(0, 7)) query.set('to', endMonth(row.month));
    }
    return ui.stock.link('stock-ledger', name, query, 'stock-report-link');
  }
  function makeTable(view, values) {
    const { state } = model;
    const { columns, rows, hint, totals } = stockReportData(ui, view, values);
    const data = columns.filter(([, , kind]) => !['money','rate'].includes(kind) || finance());
    const heads = data.map(([, name]) => name);
    const items = new Map(state.inventory.map(i => [i.code, i.name]));
    const sites = new Map(state.locations.map(i => [i.code, i.name]));
    const groups = new Map(state.itemGroups.map(g => [g.code, g.name]));
    function cell(row, [key, , kind], plain) {
      const v = row[key];
      if (v == null || v === '') return plain ? '' : '—';
      if (kind === 'item') {
        const name = items.get(v) ?? v;
        if (plain) return v + ' · ' + name;
        const label = view === 'stock-ledger' ? E(name) : ledgerLink(row, name, values, view);
        return label + '<br>' + refText(v);
      }
      if (kind === 'group') {
        const name = groups.get(v) ?? v;
        if (plain) return v + ' · ' + name;
        return ui.stock.link('delivery-trends', name, { ...values, group:v }, 'stock-report-link') + '<br>' + refText(v);
      }
      if (kind === 'location') return plain ? v + ' · ' + sites.get(v) : E(sites.get(v) ?? v);
      if (kind === 'qty') {
        if (plain) return v / 1000;
        if (key === 'reorder' && v) return Q(v) + '<br>' +
          btn(tr('طلب مواد'), 'stock-request-suggest', JSON.stringify([row.item,row.location,v]), 'small');
        return (key === 'shortage' && v) || v < 0 ? '<span class="bad">' + Q(v) + '</span>' : Q(v);
      }
      if (kind === 'money') {
        if (plain) return v / moneyScale(state);
        return key === 'difference' && v ? '<span class="bad">' + M(v) + '</span>' : M(v);
      }
      if (kind === 'rate') return plain ? v / moneyScale(state) : N(v / moneyScale(state), 6);
      if (plain) return v;
      if (kind === 'number' || kind === 'days') return N(v, kind === 'days' ? 2 : 0);
      if (key==='operation' && row.stockNote && finance()) {
        const target=row.stockNote.kind==='stock-purchase-receipt'?'purchase-receipt':'delivery-note';
        return ui.stock.link(target,v,{ref:row.stockNote.code},'stock-report-link');
      }
      if (kind === 'ref') return refText(v);
      return E(v);
    }
    const total = totals && data.some(([key]) => totals.includes(key)) ?
      data.map(([key, , kind], index) => {
        if (!index) return E(tr('الإجمالي'));
        if (!totals.includes(key)) return '';
        const sum = rows.reduce((n, r) => n + r[key], 0);
        return kind === 'money' ? M(sum) : N(sum);
      }) : null;
    function page(n,all=false) {
      const start = n * pageSize;
      const end = all?rows.length:Math.min(rows.length, start + pageSize);
      const html = table(heads, rows.slice(start, end).map(r => data.map(c => cell(r, c, false))), {
        total: end === rows.length ? total : null,
        empty: tr('لا توجد حركات مطابقة'), hint: tr('راجع الفترة والفلاتر المحددة.'),
      });
      if (all || rows.length <= pageSize) return html;
      return html + `<div class="stock-report-page actions">
        ${n ? btn(tr('السابق'), 'stock-report-page', n - 1, 'small') : ''}
        <bdi dir="ltr">${F(start + 1)}–${F(end)} / ${F(rows.length)}</bdi>
        ${end < rows.length ? btn(tr('التالي'), 'stock-report-page', n + 1, 'small') : ''}
      </div>`;
    }
    function download() {
      csv(view, heads, rows.map(r => data.map(c => cell(r, c, true))));
    }
    return { state, view, rows, hint, download, page, n:0, financial:finance() };
  }
  function flows(view, rows, { from, to }) {
    // Quantities in unlike units must not share a scale. Compare carrying
    // amounts instead when financial access is available.
    const amounts = new Set(rows.map(r => r.unit)).size > 1;
    if (!rows.length || (amounts && !finance())) return '';
    const months = new Map();
    for (const { month } of model.state.history) {
      if (month >= from.slice(0, 7) && month <= to.slice(0, 7))
        months.set(month, { incoming: 0, outgoing: 0 });
    }
    let max = 0;
    for (const row of rows) {
      const col = months.get(row.month);
      if (!col) continue;
      col.incoming += amounts ? row.received : row.incoming;
      col.outgoing += amounts ? row.issued : row.outgoing;
      max = Math.max(max, col.incoming, col.outgoing);
    }
    if (!max) return '';
    const unit = amounts ? model.state.baseCurrency : rows[0].unit;
    const format = amounts ? M : Q;
    const bar = (value, kind, label) => `<span class="stock-flow-bar ${kind}" title="${E(label)}">
      <span class="screen-reader-only">${E(label)}</span>${format(value)}
      <i style="height:${value / max * 86}px"></i></span>`;
    let incoming = tr('الوارد'), outgoing = tr('الصادر');
    if (view === 'purchase-trends') {
      incoming = amounts ? tr('التكلفة قبل المرتجعات') : tr('الكمية المستلمة');
      outgoing = amounts ? tr('تكلفة المرتجعات') : tr('المرتجعات');
    } else if (view === 'delivery-trends') {
      incoming = amounts ? tr('تكلفة المرتجعات') : tr('المرتجعات');
      outgoing = amounts ? tr('التكلفة قبل المرتجعات') : tr('الكمية المسلّمة');
    }
    const legend = `<span class="stock-flow-key">${E(incoming)}</span>
      <span class="stock-flow-key out">${E(outgoing)}</span>`;
    return panel(tr('حركة الفترة'), unit, `<div class="stock-flow-chart" tabindex="0">
      ${[...months].map(([month, col]) => `<div class="stock-flow-month">
        ${bar(col.incoming, 'in', incoming)}${bar(col.outgoing, 'out', outgoing)}<bdi>${E(month)}</bdi>
      </div>`).join('')}</div>`, legend);
  }
  function distribution({ rows, view }, values) {
    if (monthly.has(view)) return flows(view, rows, values);
    if (view==='stock-ageing' && rows.length) {
      const ranked=rows.slice().sort((a,b)=>b.average-a.average).slice(0,10);
      if (!ranked[0].average) return '';
      return panel(tr('أعلى متوسط عمر للمخزون'),tr('متوسط العمر بالأيام'),ranked.map(row=>
        `<div class="barline"><span>${E(row.item)} · ${E(ui.widgets.locName(row.location))}</span>
          <div class="track"><span style="width:${row.average/ranked[0].average*100}%"></span></div>
          ${N(row.average,2)}</div>`).join(''));
    }
    if (view !== 'warehouse-balance' || !finance() || !rows.length) return '';
    const amounts = new Map();
    for (const row of rows) amounts.set(row.location, (amounts.get(row.location) ?? 0) + row.value);
    const ranked = [...amounts].sort((a,b) => b[1] - a[1]);
    if (!ranked[0][1]) return '';
    return panel(tr('قيمة المخزون'), model.state.baseCurrency, ranked.map(([code, value], i) =>
      `<div class="barline"><span>${E(ui.widgets.locName(code))}</span>
        <div class="track"><span class="${i ? '' : 'accent'}" style="width:${value / ranked[0][1] * 100}%"></span></div>
        ${M(value)}</div>`).join(''));
  }
  function render(view, params = new URLSearchParams()) {
    current = undefined;
    if (!finance() && privateReports.has(view)) return '';
    const title = reportTitles(tr)[view];
    const { html, values, invalid } = controls(view, params);
    if (invalid) return header(title, '') + html;
    current = makeTable(view, values);
    const actions = (view === 'landed-cost' ? ui.stock.link('landed-cost-voucher',tr('سند تكلفة الوصول')) : '') +
      (current.rows.length ? btn(tr('تصدير CSV'), 'stock-report-export', '', '', 'download') +
        btn(tr('طباعة'),'stock-report-print','','','audit') : '');
    const period = values.from ? values.from + ' – ' + values.to : values.to;
    const scope = model.state.name + ' · ' + period + (finance() ? ' · ' + model.state.baseCurrency : '');
    return `<div class="stock-report">${header(title, scope, actions)}${html}${distribution(current, values)}
      ${panel(tr('النتيجة') + ' · ' + F(current.rows.length), current.hint,
        '<div data-stock-report-table>' + current.page(0) + '</div>')}</div>`;
  }
  function action(action, id) {
    if (action === 'stock-report-reset') return ui.stock.go(id);
    if (!current || current.state !== model.state || current.financial!==finance()) return;
    if (action === 'stock-report-export') return current.download();
    if (action === 'stock-report-print') {
      const node=ui.root.querySelector('[data-stock-report-table]');
      node.innerHTML=current.page(0,true);
      try { window.print(); } finally { node.innerHTML=current.page(current.n); }
      return;
    }
    if (action === 'stock-report-page') {
      const node = ui.root.querySelector('[data-stock-report-table]');
      current.n=Number(id);
      node.innerHTML = current.page(current.n);
      node.scrollIntoView({ block: 'start' });
    }
  }
  function submit(form) {
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(form)) if (value.trim()) params.set(key, value.trim());
    if (params.has('from') && params.get('from') > params.get('to')) throw new Error(tr('راجع تاريخي البداية والنهاية.'));
    if (params.has('ageRanges')) {
      const limits=ageRanges(params.get('ageRanges'));
      if (!limits) throw new Error(ageError());
      params.set('ageRanges',limits.join(','));
    }
    return ui.stock.go(form.dataset.view, params);
  }
  return { render, action, submit };
}
