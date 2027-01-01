import { packagingMaterial, packagingUnits, traysPerCarton } from '../../../public/packaging-rules.js';
import { findUnit } from '../../units/_components/units.js';

export const packagingUnitFields = ['trayUnit', 'cartonUnit'];

export function salePackaging(item, data, { tr, field, check, section }) {
  const saved = item.salePackaging;
  const materials = data.items.filter((row) => packagingMaterial(row, item.code));
  const optionsFor = (excluded) => materials.filter((row) => {
    const unit = findUnit(data, row.unit, row.unitCode);
    return unit?.enabled !== false && unit?.code !== excluded;
  }).map((row) => [row.code, row.code + ' · ' + row.name + ' (' + row.unit + ')']);
  const choice = (name, label, options) => {
    const value = saved?.[name];
    return field({ name, label, value, required: name.startsWith('tray'),
      help: options?.length === 0 ? tr('أضف أصناف الأطباق أو الكراتين الفارغة إلى مجموعة التعبئة وفعّل تتبّع المخزون لها.') : '',
      options: options ?? (value ? [[value, value]] : []) });
  };
  return section(tr('التعبئة'), `<div class="item-conversions" data-sale-packaging>
    ${check(item, 'enableSalePackaging', tr('تحديد مواد التعبئة الافتراضية للبيع'), !!saved)}
    <p class="caption" data-egg-packaging hidden>${tr('يتطلب بيع البيض بالطبق أو الكرتون القياسي رصيدًا كافيًا من مواد التعبئة. تُحسب الكميات تلقائيًا، ويمكنك اختيار المقاسات الافتراضية هنا.')}</p>
    <div class="form-grid" data-packaging-fields hidden>
      <p class="caption field full">${tr('اختر وحدة البيع وصنف العبوة الفارغة لكل مقاس. الكرتون اختياري، ويمكن تغيير مواد التعبئة في فاتورة البيع.')}</p>
      ${choice('trayUnit', tr('وحدة بيع الطبق'))}
      ${choice('trayItem', tr('صنف الطبق الفارغ'), optionsFor('carton'))}
      ${choice('cartonUnit', tr('وحدة بيع الكرتون'))}
      ${choice('cartonItem', tr('صنف الكرتون الفارغ'), optionsFor('tray'))}
      <p class="caption field full" data-packaging-summary role="status"></p>
    </div>
  </div>`);
}

// Match invoice rules, including inherited units. Keep a draft choice attached to
// its row through renames, and let a local conversion override the template.
export function syncPackagingUnits(form, data, { baseUnit, rows, defaults, unitKey, tr }) {
  const base = form.elements.unit;
  const label = base.value.trim();
  // A translated item label need not be a catalog alias. In that case keep the
  // label visible, but match and submit the stock unit by its catalog name.
  const item = {
    unit: baseUnit && unitKey(label) !== baseUnit.code ? baseUnit.name : label,
    unitCode: baseUnit?.code, variantOf: form.elements.variantOf.value,
    uoms: rows.map(row => ({ ...row.calculatorRule, unit: row.querySelector('[name=altUnit]').value.trim() })),
  };
  const lookup = (name, code) => findUnit(data, name, code);
  const sources = [base, ...rows];
  const units = new Map();
  packagingUnits(data, item, lookup).forEach((rule, index) => {
    const key = unitKey(rule.unit);
    if (!units.has(key)) units.set(key, { rule, row: sources[index] });
  });
  for (const name of packagingUnitFields) {
    const select = form.elements[name];
    const previous = select.selectedOptions[0]?.unitRow;
    const follow = defaults[name] === undefined && sources.includes(previous);
    const wanted = unitKey(defaults[name] ?? select.value);
    const options = [new Option(tr('— اختر —'), '')];
    for (const [key, { rule, row }] of units) {
      const option = new Option((row === base ? label : rule.unit) || '—', rule.unit);
      option.unitRow = row;
      option.rule = rule;
      option.disabled = !key || !rule.factor || !!rule.formula || lookup(rule.unit, rule.code)?.enabled === false;
      option.selected = follow ? row === previous : !!wanted && key === wanted;
      options.push(option);
    }
    select.replaceChildren(...options);
  }
  syncSalePackaging(form, tr);
}

export function syncSalePackaging(form, tr) {
  const { isSalesItem, isStockItem, isFixedAsset, hasVariants, linkedToFlock, flockProduct,
    enableSalePackaging, trayUnit, trayItem, cartonUnit, cartonItem } = form.elements;
  const section = enableSalePackaging.closest('.item-section');
  section.hidden = enableSalePackaging.disabled = !isSalesItem.checked || !isStockItem.checked ||
    isFixedAsset.checked || hasVariants.checked;
  section.querySelector('[data-egg-packaging]').hidden = !linkedToFlock.checked || flockProduct.value !== 'eggs';
  const enabled = !section.hidden && enableSalePackaging.checked;
  section.querySelector('[data-packaging-fields]').hidden = !enabled;
  for (const select of [trayUnit, trayItem, cartonUnit, cartonItem]) {
    select.disabled = !enabled;
    select.setCustomValidity('');
  }
  if (!enabled) return;
  cartonUnit.required = cartonItem.required = !!(cartonUnit.value || cartonItem.value);
  const summary = section.querySelector('[data-packaging-summary]');
  const tray = trayUnit.selectedOptions[0];
  const carton = cartonUnit.selectedOptions[0];
  const count = trayUnit.value && cartonUnit.value && traysPerCarton(tray.rule, carton.rule);
  let error = '';
  if (tray.disabled || carton.disabled) {
    error = tr('اختر وحدة مفعّلة بمعامل تحويل ثابت.');
    (tray.disabled ? trayUnit : cartonUnit).setCustomValidity(error);
  } else if (trayUnit.value && cartonUnit.value && !count) {
    error = tr('يجب أن يضم الكرتون طبقين على الأقل وأن يكون عدد الأطباق صحيحًا. راجع معاملات التحويل.');
    cartonUnit.setCustomValidity(error);
  } else if (trayItem.value && trayItem.value === cartonItem.value) {
    error = tr('اختر صنفين مختلفين للطبق والكرتون الفارغين.');
    cartonItem.setCustomValidity(error);
  }
  summary.classList.toggle('bad', !!error);
  summary.textContent = error || (count ? tr('عدد الأطباق في كل كرتون هو {count} حسب معاملات التحويل.', { count }) : '');
  summary.hidden = !summary.textContent;
}
