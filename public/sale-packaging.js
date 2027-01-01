import { findUnit } from './units.js';
import { packagingMaterial, salePackagingPlan } from './packaging-rules.js';

export function readPackaging(container) {
  const controls = container.querySelectorAll('[data-packaging-field]');
  if (controls.length) return Object.fromEntries([...controls].map(el => [el.dataset.packagingField, el.value]));
}

export function renderPackaging({ state, tr, E }, item, unit, qty, previous = {}, day) {
  const lookup = (label, code) => findUnit(state, label, code);
  const plan = salePackagingPlan(state, item, unit, lookup);
  if (!plan) return '';
  if (!plan.trays)
    return '<p class="callout error">' + E(tr('راجع وحدات الصنف. يجب أن يحتوي الكرتون على عدد صحيح من الأطباق أكبر من واحد.')) + '</p>';

  const defaults = item.salePackaging ?? {};
  const materials = state.items.filter(row => packagingMaterial(row, item.code) &&
    (!day || !row.endOfLife || row.endOfLife >= day) && lookup(row.unit, row.unitCode)?.enabled !== false);
  const balances = new Map(state.inventory.map(row => [row.code, row.locations]));
  const amount = (id, loc) => (balances.get(id)?.[loc] ?? 0) / 1000;
  const size = row => lookup(row.unit, row.unitCode)?.code;
  const trays = materials.filter(row => size(row) !== 'carton');
  const cartons = materials.filter(row => size(row) !== 'tray');
  const warehouses = state.locations;
  const stocked = (rows, id, loc) => rows.some(r => (!id || r.code === id) && amount(r.code, loc) >= 1);
  const suggested = warehouses.find(({ code }) => stocked(trays, defaults.trayItem, code) &&
    (!plan.boxed || stocked(cartons, defaults.cartonItem, code)));
  const location = previous.location ?? suggested?.code ?? warehouses[0]?.code ?? '';
  const count = Number(qty);
  const whole = Number.isSafeInteger(count) && count > 0;
  let shortage = false, empty = false;

  function field(key, title, options, value, hint = '') {
    const list = options.map(([code, name]) =>
      '<option value="' + E(code) + '"' + (code === value ? ' selected' : '') + '>' + E(name) + '</option>').join('');
    return '<div class="field"><label>' + E(title) + ' *<select data-packaging-field="' + key +
      '" required aria-label="' + E(title) + '"><option value="">' + E(tr('— اختر —')) + '</option>' + list +
      '</select></label>' + (hint ? '<small>' + E(hint) + '</small>' : '') + '</div>';
  }

  function pick(rows, key, title, required, other) {
    const available = rows.filter(row => row.code !== other && amount(row.code, location) >= 1);
    const preferred = previous[key] ?? defaults[key] ?? (available.length === 1 ? available[0].code : '');
    const selected = available.find(row => row.code === preferred);
    if (!available.length) empty = true;
    if (selected && whole && amount(selected.code, location) < required) shortage = true;
    const balance = row => tr('المتاح {qty}', { qty: amount(row.code, location) });
    const options = available.map(row => [row.code, row.name + ' · ' + row.code +
      (row === selected ? '' : ' · ' + balance(row))]);
    return { code: selected?.code, html: field(key, title, options, selected?.code, selected && balance(selected)) };
  }

  const tray = pick(trays, 'trayItem', tr('مقاس الطبق الفارغ'), count * plan.trays,
    plan.boxed && (previous.cartonItem || defaults.cartonItem));
  const carton = plan.boxed && pick(cartons, 'cartonItem', tr('الكرتون الفارغ'), count, tray.code);
  const summary = !qty ? '' : !whole ? tr('أدخل عددًا صحيحًا من وحدات البيع المعبأة.')
    : plan.boxed ? tr('عدد الأطباق المخصومة {trays} · عدد الكراتين المخصومة {cartons}', { trays: count * plan.trays, cartons: count })
    : tr('عدد الأطباق المخصومة {trays}', { trays: count });
  return '<section class="sale-packaging"><strong>' + E(tr('مواد التعبئة للفاتورة')) + '</strong><div class="form-grid">' +
    field('location', tr('مستودع التعبئة'), warehouses.map(w => [w.code, w.name + ' · ' + w.code]), location) +
    tray.html + (carton?.html ?? '') + '</div><div role="status">' + E(summary) +
    (empty ? '<p class="bad">' + E(tr('لا تتوفر مواد التعبئة المطلوبة. اختر مستودعًا آخر أو أضف رصيدًا لأصناف التعبئة.')) + '</p>'
      : shortage ? '<p class="bad">' + E(tr('رصيد مواد التعبئة غير كافٍ. راجع المقاس أو المستودع.')) + '</p>' : '') +
    '</div></section>';
}
