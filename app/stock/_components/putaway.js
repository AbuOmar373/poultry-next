import { minorUnits } from '../../../public/invoice-currency.js';
import { stockControls } from './shared.js';
import { heldUnits } from '../../../public/stock-reservations.js';

export function capacityRows(state) {
  const items = new Map(state.inventory.map(row => [row.code, row]));
  const rejected = new Set(state.stockRecords.filter(row => row.kind === 'stock-warehouse' && row.isRejected)
    .map(row => row.code));
  return state.stockRecords.filter(row => row.kind === 'stock-putaway').map(rule => {
    const item = items.get(rule.item);
    const actual = item?.locations[rule.location] ?? 0;
    return { ...rule, actual, free:Math.max(0, rule.capacity - actual), unit:item?.unit,
      rejected:rejected.has(rule.location) };
  }).sort((a, b) => a.priority - b.priority || b.free - a.free || a.code.localeCompare(b.code));
}

// Suggest only free stock at the selected source. Each proposed leg opens
// the ordinary transfer form, so posting still checks the live balance.
export function putawayPlan(state, rows, item, source, requested) {
  const stock = state.inventory.find(row => row.code === item);
  const master = state.items.find(row => row.code === item);
  const whole = master?.wholeUnit || state.units.find(unit => unit.code === master?.unitCode)?.wholeUnit;
  let available = stock?.locations[source] ?? 0;
  for (const request of state.stockRecords) {
    if (request.kind !== 'stock-request' || !request.reserved) continue;
    for (const line of request.lines) if (line.item === item && line.location === source)
      available -= heldUnits(request,line);
  }
  const legs = [];
  let remaining = requested;
  if (master && !master.disabled) for (const row of rows) {
    if (row.item !== item || row.disabled || row.rejected || row.location === source) continue;
    let qty = Math.min(remaining, available, row.free);
    if (whole) qty = Math.floor(qty / 1000) * 1000;
    if (qty <= 0) continue;
    legs.push({ to:row.location, qty, priority:row.priority });
    remaining -= qty;
    available -= qty;
    if (!remaining || !available) break;
  }
  return { legs, remaining };
}

export function createPutaway(ui) {
  const { model, format:{ E, Q, F }, widgets:{ header, panel, btn, table, itemName, locName, pill },
    i18n:{ tr }, fields:{ field, tf, nf, sf, flag, formHTML, newRef }, permissions:{ finance } } = ui;
  const { rows, chooseItems, locations, attrs, filters, matches } = stockControls(ui);
  const ruleTitle = () => tr('قواعد التخزين');
  const capacityTitle = () => tr('سعة المستودعات');
  const hint = () => tr('تبدأ الأولوية من 1. السعة بوحدة المخزون.');

  function suggestions(params, rules) {
    const item = params.get('item'), source = params.get('source');
    const requested = minorUnits(params.get('qty'), 3);
    const controls = [
      sf('item', tr('الصنف'), chooseItems(), item),
      sf('source', tr('المستودع المصدر'), locations(), source),
      nf('qty', tr('الكمية'), requested ? requested / 1000 : '', '0.001', '0.001'),
    ];
    const form = `<form class="stock-filters" id="stock-putaway-plan">
      ${controls.map(f => field({ ...f, id:'putaway-' + f.name })).join('')}
      <button type="submit" class="btn primary">${E(tr('اقتراح النقل'))}</button>
      ${ui.stock.link('putaway-rule', tr('مسح الفلاتر'), {}, 'btn ghost')}</form>`;
    let result = '';
    if (item && source && requested) {
      const { legs, remaining } = putawayPlan(model.state, rules, item, source, requested);
      if (legs.length) result = table([tr('الأولوية'), tr('الموقع المستلم'), tr('الكمية المقترحة'), ''],
        legs.map(({ to, priority, qty }) => [F(priority), E(locName(to)), Q(qty),
          btn(tr('نقل'), 'stock-putaway-transfer', JSON.stringify({ item, location:source, to, qty:qty / 1000 }), 'small')]));
      if (remaining) result += `<p class="callout">${E(tr('المتبقي للتوزيع'))} · ${Q(remaining)}</p>`;
    }
    return panel(tr('اقتراح النقل'), tr('تُوزّع الكمية المتاحة حسب الأولوية دون المحجوز ومستودعات المرفوضات.'), form + result);
  }

  function render(view, params = new URLSearchParams()) {
    const summary = view === 'warehouse-capacity';
    const rules = capacityRows(model.state);
    const title = summary ? capacityTitle() : ruleTitle();
    const description = summary ? tr('تُحتسب السعة لكل صنف على حدة. تظهر المستودعات ذات القواعد النشطة فقط.') : hint();
    const other = summary ? ui.stock.link('putaway-rule', ruleTitle()) : ui.stock.link('warehouse-capacity', capacityTitle());
    const add = !summary && finance() ? btn(tr('إضافة قاعدة'), 'stock-putaway-edit', '', 'primary', 'plus') : '';
    const visible = rules.filter(row => (!summary || !row.disabled) &&
      matches(params, row.code, row.item, itemName(row.item), row.location, locName(row.location)));
    const heads = [tr('الصنف'), tr('المستودع'), tr('وحدة المخزون'), tr('الأولوية'), tr('سعة الصنف'),
      tr('الرصيد'), tr('السعة المتاحة'), tr('نسبة الإشغال')];
    if (!summary) heads.push(tr('الحالة'), '');
    const lines = visible.map(row => {
      const cells = [E(itemName(row.item)), ui.stock.link('stock-balance', locName(row.location),
        { item:row.item, location:row.location }, 'stock-text'), E(row.unit), F(row.priority), Q(row.capacity),
        Q(row.actual), Q(row.free), `<span class="${row.actual > row.capacity ? 'bad' : ''}">
          ${F(row.actual * 100 / row.capacity, 1)}%</span>`];
      if (!summary) cells.push(row.disabled ? pill(tr('معطّل')) : pill(tr('نشط'), 'closed'),
        finance() ? btn(tr('تعديل'), 'stock-putaway-edit', row.code, 'small', 'edit') : '');
      return cells;
    });
    return header(title, description, add + other + btn(tr('طباعة'), 'stock-print', '', '', 'audit')) +
      (summary ? '' : suggestions(params, rules)) +
      panel(title + ' · ' + F(lines.length), model.month, filters(params) + table(heads, lines,
        { mobileLabels:true, empty:tr('لا توجد نتائج'), hint:finance() ? tr('إضافة قاعدة') : '' }));
  }

  function dialog(action, id) {
    if (!finance()) return;
    const row = rows('putaway').find(rule => rule.code === id);
    const fields = [
      { ...tf('code', tr('الرمز'), row?.code || newRef('PUT')), readOnly:!!row, maxLength:50 },
      sf('item', tr('الصنف'), chooseItems(), row?.item),
      sf('location', tr('المستودع'), locations(), row?.location),
      nf('capacity', tr('سعة الصنف'), row ? row.capacity / 1000 : '', '0.001', '0.001'),
      nf('priority', tr('الأولوية'), row?.priority ?? 1, '1', 1),
      flag('disabled', tr('معطّل'), row?.disabled ? 'yes' : 'no'),
    ];
    ui.fields.dialog(ruleTitle(), hint(), formHTML('stock-putaway-form', fields, '', attrs(row)));
  }
  function submit(form, raw) {
    if (form.id === 'stock-putaway-plan') return ui.stock.go('putaway-rule', raw);
    if (!finance()) return;
    const { code, ...values } = raw;
    return ui.stock.save({ kind:'stock-putaway', code, version:Number(form.dataset.version),
      values:{ ...values, disabled:values.disabled === 'yes' } });
  }
  function action(name, id) {
    if (name === 'stock-putaway-transfer') {
      ui.dialogs.openDialog('event', 'transfer', JSON.parse(id));
      const uom = document.getElementById('event-form')?.elements.uom;
      if (uom) {
        uom.selectedIndex = 0;
        uom.dispatchEvent(new Event('change', { bubbles:true }));
      }
      return;
    }
    if (finance()) return ui.dialogs.openDialog(name, id);
  }
  return { render, action, dialog, submit };
}
