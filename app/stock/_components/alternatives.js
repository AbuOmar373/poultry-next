import { stockReport } from '../../../public/stock-reports.js';
import { stockControls } from './shared.js';

const kind = 'stock-alternative';

export function createAlternatives(ui) {
  const { model } = ui;
  const { F, today } = ui.format;
  const quantity = n => F(n / 1000, n % 1000 ? 3 : 0);
  const { tr } = ui.i18n;
  const { finance } = ui.permissions;
  const { sf, tf, flag, newRef, formHTML } = ui.fields;
  const { header, panel, table, btn, pill, refText, locName } = ui.widgets;
  const { rows, filters, matches, locations, attrs, asOf } = stockControls(ui);
  const current = id => rows('alternative').find(row => row.code === id);
  const guidance = () => tr('فعّل السماح بصنف بديل في بطاقة الصنف الأساسي وفي بطاقتي الصنفين للاستبدال في الاتجاهين.');

  function catalogue() {
    const state = model.state;
    const masters = new Map(state.items.map(item => [item.code, item]));
    const units = new Map(state.units.map(unit => [unit.code, unit]));
    const day = today();
    const items = new Map();
    for (const row of state.inventory) {
      const item = masters.get(row.code);
      if (!item || item.disabled || item.endOfLife && item.endOfLife < day ||
          item.linkedToFlock && ['eggs','manure'].includes(item.flockProduct) ||
          units.get(item.unitCode)?.enabled === false) continue;
      items.set(row.code, item);
    }
    return items;
  }

  const options = entries => [...entries].map(row => [row.code, [row.name, row.code, row.unit].join(' · ')]);

  function render(view, params = new URLSearchParams()) {
    const financial = finance();
    const items = catalogue();
    const selected = params.get('item');
    const site = params.get('location');
    const status = { active:tr('نشط'), disabled:tr('معطّل') };
    const stocks = new Map();
    for (const bin of stockReport(model.state, { plan:true, to:asOf(), location:site }).bins) {
      if (!stocks.has(bin.item)) stocks.set(bin.item, []);
      stocks.get(bin.item).push(bin);
    }
    const available = id => {
      const bins = stocks.get(id) ?? [];
      const total = bins.reduce((sum, bin) => sum + bin.available, 0);
      const all = ui.stock.link('stock-balance', quantity(total), { item:id, location:site || '' }, 'stock-text');
      const breakdown = !site && bins.filter(bin => bin.available).map(bin =>
        ui.stock.link('stock-balance', locName(bin.location) + ' · ' + quantity(bin.available),
          { item:id, location:bin.location }, 'stock-text')).join('<br>');
      return breakdown ? all + '<br><small>' + breakdown + '</small>' : all;
    };
    const label = id => ui.stock.link('item', items.get(id)?.name || id, {item:id}, 'stock-text') +
      '<br>' + refText(id);
    const entries = [];
    for (const row of rows('alternative')) {
      if (selected && selected !== row.item && !(row.twoWay && selected === row.alternative)) continue;
      // Searching for the other side of a reciprocal pair reverses the lookup,
      // without changing the saved direction in the editor.
      const [item, alternative] = selected === row.alternative ? [row.alternative, row.item] : [row.item, row.alternative];
      const enabled = !row.disabled && items.has(item) && items.has(alternative);
      if (!financial && !enabled) continue;
      if (params.get('status') && params.get('status') !== (enabled ? 'active' : 'disabled')) continue;
      if (!matches(params, row.code, item, alternative, items.get(item)?.name, items.get(alternative)?.name)) continue;
      const actions = enabled ? ui.stock.link('stock-ledger', tr('دفتر المخزون'),
        { item:alternative, location:site || '' }) : '';
      const edit = financial ? btn(tr('تعديل'), 'stock-alternative-edit', row.code, 'small', 'edit') +
        (row.disabled ? '' : btn(tr('تعطيل'), 'stock-alternative-disable', row.code, 'small ghost')) : '';
      entries.push([
        label(item), label(alternative), ui.format.E(items.get(item)?.unit || '—'),
        pill(row.twoWay ? tr('في الاتجاهين') : tr('اتجاه واحد')),
        enabled ? available(alternative) : '—',
        ...(financial ? [pill(enabled ? status.active : status.disabled, enabled ? 'closed' : 'neutral')] : []),
        '<div class="actions">' + actions + edit + '</div>',
      ]);
    }
    const controls = filters(params, financial ? status : null, [
      sf('item', tr('الصنف'), options(items.values()), selected, false),
      sf('location', tr('المستودع'), locations(), site, false),
    ]);
    const create = financial ? btn(tr('إضافة بديل'), 'stock-alternative-new', selected || '', 'primary', 'plus') +
      btn(tr('الأصناف'), 'nav', 'items', '', 'stock') : ui.stock.link('item', tr('الأصناف'));
    return header(tr('بدائل الأصناف'), tr('تظهر الكمية المتاحة من البديل بعد خصم الحجوزات.'), create) +
      panel(tr('بدائل الأصناف') + ' · ' + entries.length, financial ? guidance() : '', controls +
        table([tr('الصنف'), tr('الصنف البديل'), tr('وحدة المخزون'), tr('النوع'), tr('المتاح'),
          ...(financial ? [tr('الحالة')] : []), tr('الإجراءات')], entries,
          { mobileLabels:true, empty:tr('لا توجد نتائج'), hint:tr('مسح عوامل التصفية') }));
  }

  function dialog(action, id) {
    if (!finance()) return;
    const edit = action === 'stock-alternative-edit';
    const row = edit ? current(id) : null;
    if (edit && !row) return;
    const items = [...catalogue().values()];
    const sources = items.filter(item => item.allowAlternativeItem);
    if (!sources.length) return ui.fields.dialog(tr('إضافة بديل'), guidance(),
      btn(tr('الأصناف'), 'nav', 'items', 'primary', 'stock'));
    const source = row?.item || (sources.some(item => item.code === id) ? id : '');
    const fields = [
      { ...tf('code', tr('الرمز'), row?.code || newRef('ALT')), readOnly:true },
      sf('item', tr('الصنف'), options(sources), source),
      sf('alternative', tr('الصنف البديل'), options(items), row?.alternative),
      flag('twoWay', tr('في الاتجاهين'), row?.twoWay ? 'yes' : 'no'),
      ...(row?.disabled ? [flag('disabled', tr('معطّل'), 'yes')] : []),
    ];
    ui.fields.dialog(edit ? tr('تعديل البديل') : tr('إضافة بديل'), guidance(),
      formHTML('stock-alternative-form', fields, '', attrs(row)));
    const form = ui.root.querySelector('#stock-alternative-form');
    const byCode = new Map(items.map(item => [item.code, item]));
    function sync() {
      const {item, alternative, twoWay} = form.elements;
      const original = byCode.get(item.value);
      for (const option of alternative.options) {
        const target = byCode.get(option.value);
        if (!target) continue;
        option.disabled = original === target || (original && target.unitCode !== original.unitCode) ||
          (twoWay.value === 'yes' && !target.allowAlternativeItem);
        if (option.disabled && option.selected) alternative.value = '';
      }
    }
    form.addEventListener('change', sync);
    form.addEventListener('draft-restored', sync);
    sync();
  }

  async function action(name, id) {
    if (!finance()) return;
    if (name !== 'stock-alternative-disable') return ui.dialogs.openDialog(name, id);
    const row = current(id);
    if (row && await ui.fields.confirmAction(tr('تعطيل') + ' · ' + row.item + ' / ' + row.alternative + '؟'))
      return ui.stock.save({ kind, code:id, version:row.version, values:{disabled:true} });
  }

  function submit(form, values) {
    if (!finance()) return;
    const { code, item, alternative, twoWay, disabled } = values;
    return ui.stock.save({ kind, code:form.dataset.original || code, version:Number(form.dataset.version),
      values:{ item, alternative, twoWay:twoWay === 'yes', disabled:disabled === 'yes' } });
  }

  return { render, action, dialog, submit };
}
