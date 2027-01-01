import { stockConversions } from './stock-conversions.js';
import { previewInvoiceWithholding } from './withholding-history.js';
import { applyStockPrice, bundlePreview, priceInput, saleItem } from './invoice-stock.js';
import { suggestBranchCenter, suggestWarehouse } from './invoice-branch.js';
import { findUnit } from './units.js';
import { eggPackSize } from './egg-units.js';
import { saleProduct } from './sale-products.js';
import { readPackaging, renderPackaging } from './sale-packaging.js';
import { focusDialogField } from './dialog-focus.js';
import { priceForeignInvoice } from './invoice-currency.js';
import { priceLines } from './invoice-lines.js';
import { combineItemTaxes, syncItemTax } from './item-tax.js';
import { invoiceTemplates } from './sales-tax-templates.js';
import { currencyPrecision } from './base-currency.js';
import { formulaNeedsRounding } from './conversion-formulas.js';
import { isExact, parts, stockByRatio } from './conversion-ratios.js';
import {
  convertFormula, factorScale, formulaText,
  reverseFormula, scaledFactor, stockFormulaQuantity,
} from './conversion-factors.js';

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

// Formula prices depend on the actual quantity posted to stock, so keep
// its ratio to the entered amount exact even after rounding to thousandths.
function movementAmounts(quantity, factor, formula, allowZero, ratio) {
  if (ratio) {
    const [stockPart, enteredPart] = parts(ratio);
    const converted = stockByRatio(scaled(quantity, 3), ratio);
    return { result: null, ...converted, stockPart, enteredPart };
  }
  if (!formula) return {
    result: stockThousandths(quantity, factor), stockPart: scaledFactor(factor), enteredPart: factorScale,
  };
  const converted = stockFormulaQuantity(formula, quantity, allowZero);
  if (converted == null) return { result: null };
  const stockPart = scaled(converted, 3);
  return {
    result: Number(stockPart), stockPart, enteredPart: scaled(quantity, 3),
    rounded: formulaNeedsRounding(formula, quantity),
  };
}

export function suggestedRate(rate, factor) {
  return rateAtRatio(rate, scaledFactor(factor), factorScale);
}

function rateAtRatio(rate, stock, entered) {
  const base = scaled(rate, 4);
  if (!base || !stock || !entered) return '';
  const price = (base * stock + entered / 2n) / entered;
  return price > 0n && price <= 1000000000000n ? String(Number(price) / 10000) : '';
}

// Let Intl format decimal strings directly. Converting a large integer in
// billionths or a very small unit's equivalent quantity to Number loses digits.
function fixed(value, digits) {
  const text = String(value).padStart(digits + 1, '0');
  return text.slice(0, -digits) + '.' + text.slice(-digits);
}

export { stockConversions };

export function createStockUnits({ farm, tr, E, M, locale }) {
  const itemFor = (code) => saleItem(farm(),code,tr);
  const selectedItem = f => itemFor(f.namedItem('item')?.value);
  function movementUnits(type, item) {
    if (item?.bundle) return [{unit:item.unit,factor:'1'}];
    const rows = stockConversions(farm(), item, type);
    return type === 'sale' && saleProduct(item) === 'eggs' ? rows.filter(eggPackSize) : rows;
  }
  const packCodes = { 1: 'each', 30: 'tray', 360: 'carton' };
  const packName = (size) => ({
    1: tr('حبة'), 30: tr('طبق 30 بيضة'), 360: tr('كرتون 360 بيضة'),
  })[size] ?? tr('عبوة أخرى');
  // Production entries use standalone packs.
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
    const labels = [], more = [];
    for (const { unit, code, factor, formula, ratio } of units) {
      const target = chosen.has(unit) || preferred.has(code) ? labels : more;
      if (formula) {
        // Empty stock has no reading. Applying an offset to zero would show a
        // fictitious balance, and a wavelength cannot be derived from zero Hz.
        if (row.qty <= 0) continue;
        const reverse = reverseFormula(formula);
        const balance = fixed(row.qty, 3);
        const value = convertFormula(reverse, balance, 3);
        if (!value || Number(value) <= 0) continue;
        const approx = formulaNeedsRounding(reverse, balance);
        target.push((approx ? '≈ ' : '') + amount(value, unit));
        continue;
      }
      const [multiplier, denominator] = ratio ? parts(ratio) : [scaledFactor(factor), factorScale];
      if (!multiplier) continue;
      const qty = BigInt(row.qty) * denominator;
      const rounded = (qty + multiplier / 2n) / multiplier;
      if (!rounded && qty) continue;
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
    if (form.dataset.type === 'sale') {
      const item = selectedItem(f);
      const linked = !!item?.linkedToFlock;
      const warehouse = !!item && saleProduct(item) === 'item';
      show(f.flock, linked);
      show(f.location, warehouse);
      f.flock.required = linked;
      f.location.required = warehouse;
      if (!linked) f.flock.value = '';
    }
    if (f.collected) {
      label(f.rejected, tr('المرفوض عند الجمع') + ' (' + tr('حبة') + ')');
      label(f.waste, tr('تالف بعد دخول المخزون') + ' (' + tr('حبة') + ')');
    }
  }
  function configure(form, previous) {
    const f = form.elements;
    if (!f.uom || f.uom.disabled) return;
    const item = selectedItem(f);
    const type = form.dataset.type;
    const unit = f.uom;
    unit.setCustomValidity('');
    unit.replaceChildren();
    if (!item) {
      unit.add(new Option(tr('اختر الصنف أولًا'), ''));
      return;
    }
    const preferred = type === 'purchase' ? item.purchaseUom : type === 'sale' ? item.salesUom : '';
    const units = movementUnits(type, item);
    // Keep insertion order so the stock unit stays at index zero, including
    // when another unit belongs to the same category as the stock unit.
    const byCategory = new Map();
    for (const row of units) {
      const definition = findUnit(farm(), row.unit, row.code);
      const option = new Option(row.unit, row.unit);
      if (row.code) option.dataset.code = row.code;
      if (row.formula) option.dataset.formula = row.formula;
      else option.dataset.factor = row.factor;
      if (row.ratio) option.dataset.ratio = row.ratio;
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
    // An intentionally blank required choice remains blank on a live refresh.
    if (previous && !wanted) {
      unit.selectedIndex = -1;
      return;
    }
    const code = previous ? previous.code : findUnit(farm(), preferred)?.code;
    if (code || wanted) {
      const index = [...unit.options].findIndex((option) =>
        code ? option.dataset.code === code : option.value === wanted);
      if (previous || index >= 0 || type === 'sale') unit.selectedIndex = index;
    }
    if (previous && (unit.selectedIndex < 0 || unit.options[0]?.dataset.code !== previous.baseCode ||
      formulaOf(unit) !== previous.formula || ratioOf(unit) !== previous.ratio ||
      scaledFactor(factorOf(unit)) !== scaledFactor(previous.factor))) {
      unit.selectedIndex = -1;
      unit.setCustomValidity(tr('تغيّرت وحدات الصنف. اختر الوحدة من جديد.'));
    }
  }
  function selectNewUnit(control, unit) {
    if (control.name === 'eggUnit') {
      control.add(new Option(unit.name, unit.code), control.options.length - 1);
    } else configure(control.form);
    control.selectedIndex = [...control.options].findIndex((option) =>
      (control.name === 'eggUnit' ? option.value : option.dataset.code) === unit.code);
    control.dispatchEvent(new Event('input', { bubbles: true }));
    control.dispatchEvent(new Event('change', { bubbles: true }));
    if (control.name !== 'eggUnit') control.focus();
  }
  const factorOf = (select) => select.selectedOptions[0]?.dataset.factor;
  const formulaOf = (select) => select.selectedOptions[0]?.dataset.formula;
  const ratioOf = (select) => select.selectedOptions[0]?.dataset.ratio;
  const manualPrices = new WeakSet();
  const packingSlots = new WeakMap();
  function refreshPackaging(form, previous) {
    const slot = packingSlots.get(form);
    if (!slot) return;
    const f = form.elements, item = selectedItem(f);
    const values = previous ?? (slot.dataset.product === item?.code ? readPackaging(slot) : undefined);
    slot.dataset.product = item?.code ?? '';
    slot.innerHTML = renderPackaging({ state: farm(), tr, E }, item, f.uom.value, f.qty.value, values, f.date.value);
    slot.hidden = !slot.innerHTML;
    f.qty.min = slot.hidden ? '0' : '1';
  }
  function line(title, text) {
    return `<div><span>${E(title)}</span><strong>${text}</strong></div>`;
  }
  function preview(form, changed = '') {
    const f = form.elements;
    const panel = form.querySelector('#stock-unit-preview');
    if (!panel) return;
    const qty = f.qty || f.collected;
    qty.setCustomValidity('');
    const type = form.dataset.type;
    const stock = f.uom && !f.uom.disabled;
    const eggs = f.eggUnit && !f.eggUnit.disabled;
    const item = stock && selectedItem(f);
    const product = type === 'sale' && saleProduct(item);
    const flockEggs = product === 'eggs';
    const factor = stock ? factorOf(f.uom) : f.eggPack?.value;
    const formula = stock && formulaOf(f.uom);
    const ratio = stock && ratioOf(f.uom);
    const { result, stockPart, enteredPart, rounded } = movementAmounts(qty.value, factor, formula, type === 'adjust', ratio);
    const quote = f.invoiceRateRef?.value && farm().fx.rates.find(row => row.ref === f.invoiceRateRef.value);
    const basePrecision = currencyPrecision(farm());
    const precision = quote ? farm().fx.accounts.find(a => a.currency === quote.currency).precision : basePrecision;
    if (f.invoiceRateRef) {
      f.invoiceRateRef.setCustomValidity(quote && quote.date > f.date.value ?
        tr('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.') : '');
      if (f.freight) {
        f.freight.step = String(1 / 10 ** precision);
        label(f.freight,tr('نقل مباشر للمواد') + (quote ? ' · ' + quote.currency : ''));
      }
      if (!stock) label(f.price, tr('سعر البيع للوحدة') + (quote ? ' · ' + quote.currency : ''));
    }
    const unitLabel = quote ? tr('سعر الوحدة') + ' · ' + quote.currency : tr('سعر الوحدة (ريال)');
    if (stock && f.price) {
      // A manual number from the old currency cannot become the new
      // list price when a replacement quote is unavailable.
      const resetPrice = ['item', 'uom'].includes(changed) || (changed==='invoiceRateRef' && f.priceList);
      if (resetPrice) manualPrices.delete(f.price);
      if (changed === 'price') manualPrices.add(f.price);
      if (resetPrice || (!manualPrices.has(f.price) &&
          (changed === 'invoiceRateRef' || (formula && type === 'sale' && changed === 'qty')))) {
        // Inventory suggestions are in the company currency. Never reuse
        // that number as a foreign-currency quote.
        const rate = !quote && type === 'sale' && item?.standardRate;
        f.price.value = type === 'adjust' ? '0' : rateAtRatio(rate, stockPart, enteredPart);
        f.price.setCustomValidity('');
      }
    }
    if (stock && ['sale','purchase'].includes(type))
      applyStockPrice(farm(),form,{item:f.namedItem('item'),price:f.price,qty:f.qty,uom:f.uom},changed,tr);
    let content = '';
    if (type === 'sale' && item?.linkedToFlock && !farm().flocks.length)
      content += `<div class="bad">${E(tr('لا يوجد قطيع متاح. أضف قطيعًا قبل بيع هذا المنتج.'))}</div>`;
    if (stock && !f.uom.value) {
      qty.step = '0.001';
      if (f.price) label(f.price, type === 'adjust' ? tr('تكلفة الوحدة عند زيادة من رصيد صفر') : unitLabel);
    }
    if (item && (factor || formula)) {
      const chosen = f.uom.value;
      const origin = item.unit;
      const stockUnit = findUnit(farm(), item.unit, item.unitCode);
      const wholeStock = flockEggs || item.wholeUnit || stockUnit?.wholeUnit;
      const wholeInput = !!packingSlots.get(form)?.querySelector('.sale-packaging') ||
        f.uom.selectedOptions[0].dataset.whole === 'true' || (wholeStock && f.uom.selectedIndex === 0);
      qty.step = wholeInput ? '1' : '0.001';
      if (item.bundle) {
        content+=bundlePreview({state:farm(),E,tr},item.bundle,f.location.value,qty.value);
      } else if (flockEggs) {
        const balance = farm().flocks.find(row => row.code === f.flock.value)?.eggQty;
        if (balance != null) content += line(tr('مخزون بيض القطيع'), amount(balance, tr('بيضة')));
      } else if (product !== 'manure') {
        const balance = farm().inventory.find((i) => i.code === item.code)?.locations[f.location.value];
        if (balance != null) content += line(tr('المتاح في الموقع بنهاية الشهر'), amount(balance / 1000, origin));
      }
      if (f.uom.selectedIndex > 0 && [stockUnit, findUnit(farm(), chosen)].some((unit) =>
          (unit?.standardCode ?? unit?.code) === 'voltAmpere'))
        content += `<small>${tr('يساوي الفولت أمبير واطًا واحدًا فقط عندما يكون معامل القدرة 1.')}</small>`;
      if (formula)
        content += line(tr('معادلة تحويل الكمية'), `<bdi dir="ltr">${E(formulaText(formula))}</bdi>`);
      else if (f.uom.selectedIndex > 0)
        content += line(tr('معامل التحويل'), `${amount(1, chosen)} ${ratio && !isExact(ratio) ? '≈' : '='} ${amountWithFactor(factor, origin)}`);
      if (qty.value) {
        if ((formula || ratio) && result == null)
          qty.setCustomValidity(tr('أدخل كمية موجبة. يجب أن يظل الناتج موجبًا بعد التقريب إلى ثلاث منازل عشرية، ويُسمح بالصفر التام عند الجرد.'));
        else if (result == null)
          qty.setCustomValidity(tr('راجع الكمية. يقبل المخزون ثلاث منازل عشرية بعد التحويل.'));
        else if (wholeInput && !Number.isInteger(Number(qty.value)))
          qty.setCustomValidity(tr('أدخل عددًا صحيحًا بوحدة {unit}.', { unit: chosen }));
        else if (wholeStock && (rounded || result % 1000))
          qty.setCustomValidity(tr('يجب أن تكون كمية المخزون عددًا صحيحًا.'));
        else if (flockEggs) content += line(tr('عدد البيض'), amount(result / 1000, tr('بيضة')));
        else content += line(product === 'manure' || item.bundle ? tr('الكمية') : tr('كمية المخزون'),
          (rounded ? '≈ ' : '') + amount(result / 1000, origin));
      }
      if (f.price) {
        const priceTitle =
          type === 'adjust' ? tr('تكلفة الوحدة عند زيادة من رصيد صفر') : unitLabel;
        label(f.price, priceTitle + ' · ' + chosen);
        const price = scaled(f.price.value, 4);
        if (price != null && stockPart && enteredPart && f.uom.selectedIndex > 0) {
          const denominator = 10000n * stockPart;
          const unitPrice = (price * enteredPart * factorScale + denominator / 2n) / denominator;
          content += line(
            tr('سعر وحدة المخزون'),
            `<bdi>${E(format(fixed(unitPrice, 9), 9))}</bdi> ${quote ? E(quote.currency) : tr('ر.س')} / ${E(origin)}`,
          );
        }
      }
    } else if (eggs && result != null) {
      content += line(tr('عدد البيض'), amount(result / 1000, tr('بيضة')));
    }
    if (qty.validationMessage && qty.validity.customError)
      content += `<div class="bad">${E(qty.validationMessage)}</div>`;
    const invoice = type === 'purchase' || type === 'sale';
    const selected = invoice && f.taxTemplate?.value;
    const preset = selected && invoiceTemplates(farm()).find(t =>
      t.appliesTo === type && t.ref === selected && t.date <= f.date.value);
    const itemTax = invoice && syncItemTax(farm(),form,f,preset,f.price.value,undefined,tr);
    const template=itemTax?combineItemTaxes(type,[{template:preset || undefined,itemTax}])[0]:preset;
    const custom=!!itemTax || !!template?.version;
    if (invoice) f.taxTemplate?.setCustomValidity('');
    if (selected && !preset) {
      f.taxTemplate.setCustomValidity(tr('غير متاح'));
      content += line(tr('قالب ضريبة'), E(tr('غير متاح')));
    } else if (invoice && (!stock || (item && (factor || result != null)))) {
      const values = { quantity:scaled(qty.value,3), price:scaled(f.price.value,4),
        freight:scaled(f.freight?.value || '0',precision), vat:custom ? 0 : scaled(f.taxRate?.value || '0',2),
        rate:scaled(quote?.fxRate ?? '1',6), precision, basePrecision };
      const base = Object.values(values).every(v => v != null) && priceForeignInvoice(values);
      // Pass the pre-tax line to the same calculator as a posted invoice.
      // Inclusive rates extract VAT, while valuation-only fees affect stock.
      const total = base && custom ? priceLines([
        {net:base.net, qty:fixed(values.quantity,3), vat:0, template},
      ], precision, Number(values.rate), basePrecision) : base;
      if (base && custom && (!total ||
          (type === 'purchase' && (base.net || total.lines[0].charges.some(Boolean)) &&
            (total.total <= 0 || total.bookNet + total.bookTax <= 0)))) {
        const message = tr('راجع بند الفاتورة والكمية والسعر ونسبة الضريبة.');
        (f.taxTemplate || f.itemTaxTemplate).setCustomValidity(message);
        content += `<div class="bad">${E(message)}</div>`;
      } else if (total) {
        if (custom) {
          const money = value => quote ? amount(value / 10 ** precision, quote.currency) : M(value) + ' ' + tr('ر.س');
          if (preset) content += line(tr('قالب ضريبة'), E(preset.name));
          if (itemTax) content += line(tr('قالب ضريبة الصنف'),E(itemTax.name));
          content += line(tr('الضرائب والرسوم'), money(total.tax));
          if (total.valuation) content += line(tr('أثر الرسوم على المخزون'), money(total.valuation));
        }
        const wh=previewInvoiceWithholding(farm(),form,total,tr);
        if (wh?.error) content += '<div class="bad">'+E(wh.error)+'</div>';
        else if (wh) content += line(tr('الاستقطاع'),quote ? amount(wh.delta/10**precision,quote.currency) : M(wh.delta));
        if (quote) content += line(tr('إجمالي الفاتورة'), amount((wh?.total ?? total.total) / 10 ** precision, quote.currency));
        content += line(quote ? tr('المقابل بالريال') : tr('إجمالي الفاتورة'),
          M(wh?.bookTotal ?? total.bookNet + total.bookTax) + ' ' + tr('ر.س'));
      }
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
    if (form.dataset.type === 'sale') {
      const slot = document.createElement('div');
      slot.className = 'sale-packaging-slot';
      form.querySelector('#stock-unit-preview').before(slot);
      packingSlots.set(form, slot);
      slot.addEventListener('change', ({ target }) => {
        const field = target.dataset.packagingField;
        if (!field) return;
        const focus = document.activeElement === target;
        refreshPackaging(form);
        if (focus) slot.querySelector('[data-packaging-field="' + field + '"]')?.focus({ preventScroll: true });
      });
      refreshPackaging(form);
    }
    preview(form, form.dataset.type === 'sale' ? 'item' : '');
  }
  function input(el) {
    const form = el.form;
    const f = form.elements;
    if (!f.uom && !f.eggUnit) return;
    const invoice=['sale','purchase'].includes(form.dataset.type);
    if (invoice && el.name==='center') el.dataset.manualCenter='yes';
    if (invoice && el.name==='location') el.dataset.manualLocation='yes';
    if (invoice && el.name==='branch') {
      suggestBranchCenter(farm(),f);
      suggestWarehouse(farm(),el.value,f.location,selectedItem(f));
    }
    if (el.name === 'item') {
      if (form.dataset.type === 'sale') {
        f.flock.value = '';
        layout(form);
      }
      const item = selectedItem(f);
      if (invoice) suggestWarehouse(farm(),f.branch?.value,f.location,item);
      else if (item?.defaultLocation && !f.location.disabled) f.location.value = item.defaultLocation;
      configure(form);
    }
    if (el.name === 'eggUnit') {
      const pack = f.eggPack;
      pack.value = Object.hasOwn(packCodes, el.value) ? el.value : '';
      pack.setCustomValidity('');
      if (!pack.value) focusDialogField(pack);
    }
    if (el.name === 'eggPack' && Object.hasOwn(packCodes, f.eggUnit.value)) {
      f.eggUnit.value = Object.hasOwn(packCodes, el.value) &&
        findUnit(farm(), '', packCodes[el.value])?.enabled ? el.value : 'custom';
    }
    if (['item', 'uom', 'qty', 'date'].includes(el.name)) refreshPackaging(form);
    preview(form, el.name);
  }
  function capture(form) {
    const unit = form?.elements.uom;
    if (!unit && !form?.elements.eggUnit) return;
    const priorItem = form.dataset.type === 'sale' && selectedItem(form.elements);
    const priorPrice=priceInput(form.elements);
    const packaging = packingSlots.has(form) && readPackaging(packingSlots.get(form));
    const { taxRate, taxTemplate } = form.elements;
    const taxDraft = taxRate && {
      rate:taxRate.value, template:taxTemplate?.value, manual:taxRate.dataset.manualTax,
      itemTemplate:form.elements.itemTaxTemplate?.value,
      itemSuggested:form.elements.itemTaxTemplate?.dataset.suggested,
      itemRevision:form.elements.itemTaxTemplate?.dataset.revision,
      automatic:taxRate.dataset.salesTemplate, revision:taxRate.dataset.taxRevision,
    };
    const previous =
      unit && !unit.disabled
        ? {
            unit: unit.value,
            baseCode: unit.options[0]?.dataset.code,
            code: unit.selectedOptions[0]?.dataset.code,
            factor: factorOf(unit),
            ratio: ratioOf(unit),
            formula: formulaOf(unit),
          }
        : undefined;
    return (next) => {
      if (!next) return;
      // The same unit and factor can be valid for both production and
      // warehouse stock. A live change of source needs a fresh selection.
      const currentItem = priorItem && selectedItem(next.elements);
      const changed = priorItem && (currentItem?.bundle?.version!==priorItem.bundle?.version ||
        saleProduct(currentItem) !== saleProduct(priorItem) ||
        !!currentItem?.linkedToFlock !== !!priorItem.linkedToFlock);
      if (changed) next.elements.namedItem('item').value = '';
      layout(next);
      configure(next,currentItem?.bundle ? undefined : previous);
      if (next.elements.price) {
        Object.assign(next.elements.price.dataset,priorPrice);
        if (priorPrice.priceRevision==='manual') manualPrices.add(next.elements.price);
      }
      refreshPackaging(next, changed ? {} : packaging);
      if (taxDraft) next.dispatchEvent(new CustomEvent('draft-restored', {detail:taxDraft}));
      preview(next, changed ? 'item' : '');
      if (taxDraft?.itemRevision && taxDraft.itemRevision!==next.elements.itemTaxTemplate?.dataset.revision) {
        next.querySelector('button[type=submit]').disabled=true;
        next.querySelector('.form-error').textContent=tr('تغيّرت إعدادات المحاسبة. حدّث الصفحة قبل التعديل.');
      }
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
    const item = selectedItem(form.elements);
    const type = form.dataset?.type;
    if (['purchase','sale'].includes(type)) {
      if (!raw.priceList) delete raw.priceList;
      Object.assign(raw,priceInput(form.elements));
    }
    if (type==='sale' && item?.bundle) {
      raw.product='item';
      raw.expectedBundleVersion=item.bundle.version;
      delete raw.uom;
      delete raw.flock;
      return;
    }
    const options = movementUnits(type, item);
    const selected = select.selectedOptions[0];
    const current = options.find((row) => row.unit === select.value && row.code === selected?.dataset.code);
    const factor = scaledFactor(current?.factor);
    if (!current || (!current.formula && !factor) || current.formula !== formulaOf(select) || current.ratio !== ratioOf(select) ||
        factor !== scaledFactor(factorOf(select)) || options[0].code !== select.options[0]?.dataset.code)
      throw Error(tr('تغيّرت وحدات الصنف. اختر الوحدة من جديد.'));
    if (current.formula) raw.expectedFormula = current.formula;
    else raw.expectedFactor = factorOf(select);
    if (current.ratio) raw.expectedRatio = current.ratio;
    if (type === 'sale') {
      raw.product = saleProduct(item);
      const packaging = packingSlots.has(form) && readPackaging(packingSlots.get(form));
      if (packaging) raw.packaging = packaging;
      if (item.linkedToFlock && !raw.flock) throw Error(tr('اختر القطيع المرتبط بالمنتج.'));
      if (!item.linkedToFlock) delete raw.flock;
      if (raw.product !== 'item') {
        raw[raw.product === 'eggs' ? 'eggItem' : 'manureItem'] = item.code;
        delete raw.item;
        delete raw.location;
      }
    }
    if (raw.product === 'eggs') {
      // Keep the item out of warehouse postings. The server resolves the
      // pack size again and freezes it with the unit used on the invoice.
      raw.eggUom = findUnit(farm(), current.unit, current.code).name;
      delete raw.uom;
    } else if (select.selectedIndex === 0) delete raw.uom;
    else raw.uom = current.unit;
  }
  return {
    mount,
    capture,
    input,
    prepare,
    selectNewUnit,
    eggOptions,
    entered,
    base,
    stockLabel,
    equivalents,
    packName,
    amount,
  };
}
