import { findUnit } from './units.js';
import { availableConversions, factorScale, scaledFactor } from './conversion-factors.js';

// The server resolves every conversion in the transaction. Preview the same decimal
// product here without rounding a fraction of a stock unit into a whole one.
function scaled(value, digits) {
  const text = String(value).trim();
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(text) || text.length > 30) return null;
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > digits) return null;
  return BigInt(whole + fraction.padEnd(digits, '0'));
}

export function stockThousandths(quantity, factor) {
  const count = scaled(quantity, 3);
  const multiplier = scaledFactor(factor);
  if (count == null || count > 1000000000000n || !multiplier) return null;
  const result = count * multiplier;
  if (result % factorScale || result / factorScale > 1000000000000n) return null;
  return Number(result / factorScale);
}

export function suggestedRate(rate, factor) {
  const base = scaled(rate, 4);
  const multiplier = scaledFactor(factor);
  if (!base || !multiplier) return '';
  const price = (base * multiplier + factorScale / 2n) / factorScale;
  return price > 0n && price <= 1000000000000n ? String(Number(price) / 10000) : '';
}

// Let Intl format decimal strings directly. Converting a large integer in
// billionths or a very small unit's equivalent quantity to Number loses digits.
function fixed(value, digits) {
  const text = String(value).padStart(digits + 1, '0');
  return text.slice(0, -digits) + '.' + text.slice(-digits);
}

function priceTotal(qty, price, freight) {
  const count = scaled(qty, 3);
  const rate = scaled(price, 4);
  const extra = scaled(freight, 2);
  if (count == null || rate == null || extra == null) return null;
  const total = (count * rate + 50000n) / 100000n + extra;
  return total > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(total);
}

// The item's own factors take precedence, including when its labels are in
// another language. A global conversion is only a fallback for an unused code.
export function stockConversions(data, item) {
  if (!item) return [];
  const base = findUnit(data, item.unit, item.unitCode);
  if (base?.enabled === false) return [];
  const rows = [{ unit: item.unit, code: base?.code, factor: '1' }];
  const seen = new Set([base?.code]);
  for (const row of item.uoms ?? []) {
    const unit = findUnit(data, row.unit);
    if (unit && (unit.enabled === false || seen.has(unit.code))) continue;
    if (unit) seen.add(unit.code);
    rows.push({ unit: row.unit, code: unit?.code, factor: row.factor });
  }
  if (base && data.unitConversions?.length) {
    for (const { code, factor } of availableConversions(data, base.code)) {
      if (seen.has(code)) continue;
      const unit = findUnit(data, '', code);
      if (!unit || unit.enabled === false) continue;
      rows.push({ unit: unit.name, code, factor });
      seen.add(code);
    }
  }
  return rows;
}

export function createStockUnits({ farm, tr, E, M, locale }) {
  const itemFor = (code) => farm().items.find((i) => i.code === code);
  const packCodes = { 1: 'each', 30: 'tray', 360: 'carton' };
  const packName = (size) => ({
    1: tr('حبة'), 30: tr('طبق 30 بيضة'), 360: tr('كرتون 360 بيضة'),
  })[size] ?? tr('عبوة أخرى');
  // Egg production belongs to a flock, so its pack sizes are independent of
  // conversions configured for specific purchased stock items.
  const eggOptions = () => [
    ...Object.entries(packCodes)
      .filter(([,code]) => findUnit(farm(), '', code)?.enabled)
      .map(([size]) => [size, packName(size)]),
    ...farm().units.filter((u) => u.enabled && (!u.builtIn || ['box', 'pack', 'piece'].includes(u.code)))
      .map((u) => [u.code, u.name]),
    ['custom', tr('عبوة أخرى')],
  ];
  const formats = new Map();
  const format = (value, decimals = 3) => {
    const language = locale();
    const key = language + ':' + decimals;
    if (!formats.has(key)) formats.set(key, new Intl.NumberFormat(language, { maximumFractionDigits: decimals }));
    return formats.get(key).format(value);
  };
  const amount = (qty, unit) =>
    `<span class="unit-amount"><bdi class="num">${E(format(qty))}</bdi> <bdi>${E(unit)}</bdi></span>`;
  const stockLabel = (code) => itemFor(code)?.unit ?? '';
  const entered = (event) => amount(event.enteredQty ?? event.qty, event.uom || stockLabel(event.item));
  const base = (event) => amount(event.stockQty ?? event.qty, stockLabel(event.item));
  function equivalents(row) {
    const data = farm();
    const item = itemFor(row.code);
    const units = stockConversions(data, item).slice(1);
    if (!units.length) return '—';
    // Keep the farm's chosen units and kg/g in view even when the catalog
    // contains dozens of other ways to express this balance.
    const chosen = new Set(item.uoms?.map((entry) => entry.unit));
    const preferred = new Set(['kg', 'gram']);
    for (const name of [item.purchaseUom, item.salesUom]) {
      if (name) preferred.add(findUnit(data, name)?.code);
    }
    const qty = BigInt(row.qty) * factorScale;
    const labels = [], more = [];
    for (const { unit, code, factor } of units) {
      const multiplier = scaledFactor(factor);
      if (!multiplier) continue;
      const rounded = (qty + multiplier / 2n) / multiplier;
      if (!rounded && qty) continue;
      const target = chosen.has(unit) || preferred.has(code) ? labels : more;
      target.push((qty % multiplier ? '≈ ' : '') + amount(fixed(rounded, 3), unit));
    }
    if (more.length <= 3) return labels.concat(more).join(' · ') || '—';
    const title = tr('وحدات أخرى ({count})', { count: more.length });
    return labels.join(' · ') + `<details><summary>${E(title)}</summary>${more.join('<br>')}</details>`;
  }
  function show(control, visible) {
    if (!control) return;
    control.disabled = !visible;
    control.closest('.field').hidden = !visible;
    if (!visible) control.setCustomValidity('');
  }
  function label(control, text) {
    control.closest('.field').querySelector('label').textContent = text + (control.required ? ' *' : '');
  }

  function layout(form) {
    const f = form.elements;
    const product = f.product?.value;
    if (form.dataset.type === 'sale') {
      const stock = product === 'item';
      show(f.flock, !stock);
      show(f.namedItem('item'), stock);
      show(f.location, stock);
      show(f.uom, stock);
      show(f.eggUnit, product === 'eggs');
      show(f.pack, product === 'eggs');
      f.qty.step = stock ? '0.001' : '1';
      label(f.qty, stock ? tr('الكمية') : tr('عدد الأطباق / العبوات / الدفعات'));
      label(f.price, tr('سعر البيع للوحدة'));
    }
    if (f.collected) {
      label(f.rejected, tr('المرفوض عند الجمع') + ' (' + tr('حبة') + ')');
      label(f.waste, tr('تالف بعد دخول المخزون') + ' (' + tr('حبة') + ')');
    }
  }
  function configure(form, previous) {
    const f = form.elements;
    if (!f.uom || f.uom.disabled) return;
    const item = itemFor(f.namedItem('item').value);
    const type = form.dataset.type;
    const unit = f.uom;
    unit.setCustomValidity('');
    unit.replaceChildren();
    if (!item) {
      unit.add(new Option(tr('اختر الصنف أولًا'), ''));
      return;
    }
    const preferred = type === 'purchase' ? item.purchaseUom : type === 'sale' ? item.salesUom : '';
    const units = stockConversions(farm(), item);
    // Keep insertion order so the stock unit stays at index zero, including
    // when another unit belongs to the same category as the stock unit.
    const byCategory = new Map();
    for (const row of units) {
      const definition = findUnit(farm(), row.unit, row.code);
      const option = new Option(row.unit, row.unit);
      if (row.code) option.dataset.code = row.code;
      option.dataset.factor = row.factor;
      option.dataset.whole = String(!!definition?.wholeUnit);
      const category = definition?.category || '';
      if (category) option.title = category;
      if (!byCategory.has(category)) byCategory.set(category, []);
      byCategory.get(category).push(option);
    }
    for (const [category, options] of byCategory) {
      if (!category || byCategory.size === 1) unit.append(...options);
      else {
        const group = document.createElement('optgroup');
        group.label = category;
        group.append(...options);
        unit.append(group);
      }
    }
    // Follow the unit code across translations. A changed factor requires
    // another choice, even if the name on screen is still the same.
    const wanted = previous ? previous.unit : preferred;
    const code = previous ? previous.code : findUnit(farm(), preferred)?.code;
    if (code || wanted) {
      const index = [...unit.options].findIndex((option) =>
        code ? option.dataset.code === code : option.value === wanted);
      if (previous || index >= 0) unit.selectedIndex = index;
    }
    if (previous && (unit.selectedIndex < 0 || unit.options[0]?.dataset.code !== previous.baseCode ||
      scaledFactor(factorOf(unit)) !== scaledFactor(previous.factor))) {
      unit.selectedIndex = -1;
      unit.setCustomValidity(tr('تغيّرت وحدات الصنف. اختر الوحدة من جديد.'));
    }
  }
  const factorOf = (select) => select.selectedOptions[0]?.dataset.factor;
  function suggestPrice(form) {
    const f = form.elements;
    if (!f.price || !f.uom || f.uom.disabled) return;
    const rate = form.dataset.type === 'sale' && itemFor(f.namedItem('item').value)?.standardRate;
    // Never re-use a bag price as the price of a gram.
    f.price.value = form.dataset.type === 'adjust' ? '0' : suggestedRate(rate, factorOf(f.uom));
    f.price.setCustomValidity('');
  }
  function line(title, text) {
    return `<div><span>${E(title)}</span><strong>${text}</strong></div>`;
  }
  function preview(form) {
    const f = form.elements;
    const panel = form.querySelector('#stock-unit-preview');
    if (!panel) return;
    const qty = f.qty || f.collected;
    qty.setCustomValidity('');
    const type = form.dataset.type;
    const stock = f.uom && !f.uom.disabled;
    const eggs = f.eggUnit && !f.eggUnit.disabled;
    const item = stock && itemFor(f.namedItem('item').value);
    const factor = stock ? factorOf(f.uom) : (f.pack || f.eggPack)?.value;
    const result = stockThousandths(qty.value, factor);
    let content = '';
    if (item && factor) {
      const chosen = f.uom.value;
      const origin = item.unit;
      const wholeStock = item.wholeUnit || findUnit(farm(), item.unit, item.unitCode)?.wholeUnit;
      const wholeInput = f.uom.selectedOptions[0].dataset.whole === 'true' || (wholeStock && f.uom.selectedIndex === 0);
      qty.step = wholeInput ? '1' : '0.001';
      const balance = farm().inventory.find((i) => i.code === item.code)?.locations[f.location.value];
      if (balance != null) content += line(tr('المتاح في الموقع بنهاية الشهر'), amount(balance / 1000, origin));
      if (f.uom.selectedIndex > 0)
        content += line(tr('معامل التحويل'), `${amount(1, chosen)} = ${amountWithFactor(factor, origin)}`);
      if (qty.value) {
        if (result == null)
          qty.setCustomValidity(tr('راجع الكمية. يقبل المخزون ثلاث منازل عشرية بعد التحويل.'));
        else if (wholeInput && !Number.isInteger(Number(qty.value)))
          qty.setCustomValidity(tr('أدخل عددًا صحيحًا بوحدة {unit}.', { unit: chosen }));
        else if (wholeStock && result % 1000)
          qty.setCustomValidity(tr('يجب أن تكون كمية المخزون عددًا صحيحًا.'));
        else content += line(tr('كمية المخزون'), amount(result / 1000, origin));
      }
      if (f.price) {
        const priceTitle =
          type === 'adjust' ? tr('تكلفة الوحدة عند زيادة من رصيد صفر') : tr('سعر الوحدة (ريال)');
        label(f.price, priceTitle + ' · ' + chosen);
        const price = scaled(f.price.value, 4);
        const multiplier = scaledFactor(factor);
        if (price != null && multiplier && f.uom.selectedIndex > 0) {
          const denominator = 10000n * multiplier;
          const unitPrice = (price * factorScale ** 2n + denominator / 2n) / denominator;
          content += line(
            tr('سعر وحدة المخزون'),
            `<bdi>${E(format(fixed(unitPrice, 9), 9))}</bdi> ${tr('ر.س')} / ${E(origin)}`,
          );
        }
      }
    } else if (eggs && result != null) {
      content += line(tr('عدد البيض'), amount(result / 1000, tr('بيضة')));
    }
    if (qty.validationMessage && qty.validity.customError)
      content += `<div class="bad">${E(qty.validationMessage)}</div>`;
    if ((type === 'purchase' || type === 'sale') && (!stock || (item && factor))) {
      const total = priceTotal(qty.value, f.price.value, f.freight?.value || '0');
      if (total != null) content += line(tr('إجمالي الفاتورة'), M(total) + ' ' + tr('ر.س'));
    }
    panel.hidden = !content;
    panel.innerHTML = content;
  }
  function amountWithFactor(factor, unit) {
    return `<bdi class="num">${E(format(factor, 9))}</bdi> <bdi>${E(unit)}</bdi>`;
  }

  function mount(form) {
    const f = form.elements;
    if (!f.uom && !f.eggUnit) return;
    f.note
      .closest('.field')
      .insertAdjacentHTML(
        'beforebegin',
        '<div id="stock-unit-preview" class="stock-unit-preview" role="status" hidden></div>',
      );
    layout(form);
    configure(form);
    if (f.product?.value === 'item') suggestPrice(form);
    preview(form);
  }
  function input(el) {
    const form = el.form;
    const f = form.elements;
    if (!f.uom && !f.eggUnit) return;
    if (el.name === 'product') {
      layout(form);
      f.price.value = '';
      f.price.setCustomValidity('');
    }
    if (['product', 'item'].includes(el.name)) {
      const item = itemFor(f.namedItem('item').value);
      if (item?.defaultLocation) f.location.value = item.defaultLocation;
      configure(form);
    }
    if (['product', 'item', 'uom'].includes(el.name)) suggestPrice(form);
    if (f.pack && (el.name === 'eggUnit' || el.name === 'pack')) {
      f.price.value = '';
      f.price.setCustomValidity('');
    }
    if (el.name === 'eggUnit') {
      const pack = f.pack || f.eggPack;
      pack.value = Object.hasOwn(packCodes, el.value) ? el.value : '';
      pack.setCustomValidity('');
      if (!pack.value) pack.focus();
    }
    if (['pack', 'eggPack'].includes(el.name) && Object.hasOwn(packCodes, f.eggUnit.value)) {
      f.eggUnit.value = Object.hasOwn(packCodes, el.value) &&
        findUnit(farm(), '', packCodes[el.value])?.enabled ? el.value : 'custom';
    }
    preview(form);
  }
  function capture(form) {
    const unit = form?.elements.uom;
    if (!unit && !form?.elements.eggUnit) return;
    const previous =
      unit && !unit.disabled
        ? {
            unit: unit.value,
            baseCode: unit.options[0]?.dataset.code,
            code: unit.selectedOptions[0]?.dataset.code,
            factor: factorOf(unit),
          }
        : undefined;
    return (next) => {
      if (!next) return;
      layout(next);
      configure(next, previous);
      preview(next);
    };
  }
  function prepare(form, raw) {
    for (const key of ['qty', 'price', 'freight', 'amount']) {
      if (raw[key]) raw[key] = raw[key].replace(/^\./, '0.');
    }
    if (raw.eggUnit && raw.eggUnit !== 'custom') {
      const definition = findUnit(farm(), '', packCodes[raw.eggUnit] || raw.eggUnit);
      if (!definition?.enabled) throw Error(tr('تغيّرت وحدات الصنف. اختر الوحدة من جديد.'));
      raw.eggUom = definition.name;
    }
    delete raw.eggUnit;
    const select = form.elements.uom;
    if (!select || select.disabled) return;
    const options = stockConversions(farm(), itemFor(form.elements.namedItem('item').value));
    const selected = select.selectedOptions[0];
    const current = options.find((row) => row.unit === select.value && row.code === selected?.dataset.code);
    const factor = scaledFactor(current?.factor);
    if (!factor || factor !== scaledFactor(factorOf(select)) || options[0].code !== select.options[0]?.dataset.code)
      throw Error(tr('تغيّرت وحدات الصنف. اختر الوحدة من جديد.'));
    raw.expectedFactor = factorOf(select);
    if (select.selectedIndex === 0) delete raw.uom;
    else raw.uom = current.unit;
  }
  return {
    mount,
    capture,
    input,
    prepare,
    eggOptions,
    entered,
    base,
    stockLabel,
    equivalents,
    packName,
    amount,
  };
}
