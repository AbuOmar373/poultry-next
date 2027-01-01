import { pushPage } from '../../_client/mobile-back.js';
import { layerMethod } from '../../inventory/_components/stock-fields.js';
import { focusDialogField } from '../../../public/dialog-focus.js';
import { saveItem, unitDefaults, importItemRow, saveLinkedItem, itemValue as value } from '../_api/items.js';
import { itemGroupCode, itemTaxLinks } from '../../item-groups/_components/item-groups.js';
import { syncWorkspaceLinks, workspaceURL } from '../../../public/farm-routes.js';
import { matchesSearch } from '../../../public/search-text.js';
import { findUnit, itemUsesUnit, unitURL } from '../../units/_components/units.js';
import { isEggCountUnit } from '../../../public/egg-units.js';
import { availableConversions, formulaText, maxConversionFactor, requiresFormula, scaledFactor } from '../../../public/conversion-factors.js';
import { isExact } from '../../../public/conversion-ratios.js';
import { itemAccounting, mountItemAccounting } from './item-accounting.js';
import { packagingUnitFields, salePackaging, syncPackagingUnits, syncSalePackaging } from './sale-packaging.js';

// The list and the editor share the farm session, translations and master-data endpoint.
export const isItemsPath = () => /^\/items\/?$/.test(location.pathname);

export function createItemDesk({
  tr,
  E,
  I,
  btn,
  field,
  today,
  csv,
  dialog,
  canLeave,
  confirmAction,
  assetCategories,
  farm,
  groups,
  showItems,
  refresh,
  toast,
  importItem,
}) {
  const initialFilters = () => ({
    code: '',
    name: '',
    group: '',
    unitCategory: '',
    unit: '',
    variantOf: '',
    variants: false,
    status: '0',
    sort: 'created',
    descending: true,
  });
  let filters = initialFilters();
  let size = 20,
    limit = size;
  const selected = new Set();
  const byId = (id) => document.getElementById(id);
  const itemForm = () => byId('item-form');
  const quickForm = () => document.querySelector('dialog[open] #master-form[data-kind=item]');
  function suggestedUnit() {
    const unit = findUnit(farm(), '', farm().defaultItemUnitCode ?? 'kg');
    return unit?.enabled ? unit.name : '';
  }
  const listParams = () =>
    'disabled=' + filters.status +
    (filters.group ? '&group=' + encodeURIComponent(filters.group) : '') +
    (filters.unitCategory ? '&unitCategory=' + encodeURIComponent(filters.unitCategory) : '') +
    (filters.unit ? '&unit=' + encodeURIComponent(filters.unit) : '');
  const listURL = () => '/items?' + listParams();
  const editURL = (code, tab = 'details') =>
    '/items?' + (code ? 'code=' + encodeURIComponent(code) : 'new=1') +
    (filters.unitCategory ? '&' + listParams() : '') + '#' + tab;
  const groupName = (item) => groups.get(itemGroupCode(item))?.name ?? '';
  function currentURL() {
    const form = itemForm();
    if (!form) return listURL();
    const key = form.querySelector('[aria-selected=true]').dataset.value;
    return editURL(form.dataset.original, key);
  }
  const dirty = () => Boolean(itemForm()?.dataset.dirty);

  function reset() {
    filters = initialFilters();
    selected.clear();
    limit = size;
  }

  function navigate(url, draft, quick) {
    pushPage(url);
    showItems();
    if (draft) {
      const form = itemForm();
      form.beforeFeedUnit = quick?.beforeFeedUnit;
      form.flockProductChoice = quick?.flockProductChoice;
      for (const [key, value] of Object.entries(draft)) {
        const control = form.elements.namedItem(key);
        if (!control || value === undefined) continue;
        if (control.type === 'checkbox') control.checked = value;
        else control.value = value;
      }
      if (draft.uoms) byId('item-uoms').innerHTML = draft.uoms.map(conversionRow).join('');
      mounted(draft);
      if (
        draft.code ||
        draft.name ||
        draft.group ||
        draft.variantOf ||
        draft.linkedToFlock ||
        !draft.isStockItem ||
        draft.unit !== suggestedUnit()
      )
        markDirty(form);
    }
    window.scrollTo(0, 0);
  }
  const statusLabel = (item, date = today()) => {
    if (item.disabled) return tr('معطل');
    if (item.endOfLife && item.endOfLife < date) return tr('منتهي الصلاحية');
    if (item.hasVariants) return tr('قالب');
    if (item.variantOf) return tr('متغيّر');
    return tr('نشط');
  };
  const typeLabel = (item) =>
    item.isFixedAsset ? tr('أصل ثابت') : item.isStockItem === false ? tr('خدمة') : tr('مخزني');
  function purpose(item) {
    if (item.isSalesItem !== false) return item.isPurchaseItem !== false ? tr('مبيعات ومشتريات') : tr('مبيعات');
    return item.isPurchaseItem !== false ? tr('مشتريات') : '—';
  }
  function matchesUnit(item) {
    if (filters.unit) return itemUsesUnit(farm(), item, filters.unit);
    if (!filters.unitCategory) return true;
    const inCategory = (name, code) => findUnit(farm(), name, code)?.categoryCode === filters.unitCategory;
    return inCategory(item.unit, item.unitCode) || inCategory(item.weightUom) ||
      inCategory(item.purchaseUom) || inCategory(item.salesUom) ||
      item.uoms?.some((row) => inCategory(row.unit));
  }
  function matches(item) {
    return (
      (filters.status === 'all' || Boolean(item.disabled) === (filters.status === '1')) &&
      (!filters.group || groups.contains(filters.group, itemGroupCode(item))) &&
      matchesUnit(item) &&
      (!filters.variants || item.hasVariants) &&
      (!filters.variantOf || item.variantOf === filters.variantOf) &&
      matchesSearch(filters.code, item.code, item.barcode) &&
      matchesSearch(filters.name, item.name)
    );
  }
  function filteredItems() {
    const key = filters.sort;
    const collator = new Intl.Collator(document.documentElement.lang, { numeric: true, sensitivity: 'base' });
    const value = (x) => (key === 'group' ? groupName(x) : (x[key] ?? ''));
    return farm()
      .items.filter(matches)
      .sort(
        (a, b) =>
          (filters.descending ? -1 : 1) * collator.compare(value(a), value(b)) ||
          collator.compare(a.code, b.code),
      );
  }
  const columns = () => [
    tr('اسم الصنف'),
    tr('الحالة'),
    tr('مجموعة الصنف'),
    tr('وحدة القياس'),
    tr('نوع الصنف'),
    tr('الغرض'),
    tr('المعرّف'),
  ];
  const rowValues = (x, date) => [
    x.name,
    statusLabel(x, date),
    groupName(x),
    x.unit,
    typeLabel(x),
    purpose(x),
    x.code,
  ];
  const optionList = (name, options) => options
    .map(([value, title]) => `<option value="${E(value)}" ${filters[name] === value ? 'selected' : ''}>${E(title)}</option>`)
    .join('');
  const select = (name, label, options) =>
    `<select id="item-${name}" data-filter="${name}" aria-label="${label}">${optionList(name, options)}</select>`;
  const unitOptions = () => [
    ['', tr('وحدة القياس')],
    ...farm().units.filter((unit) => !filters.unitCategory || unit.categoryCode === filters.unitCategory)
      .map((unit) => [unit.code, unit.name]),
  ];
  const iconButton = (
    action,
    icon,
    label,
    value = '',
  ) => `<button type="button" class="btn icon-only" data-action="${action}" data-value="${E(value)}"
      aria-label="${label}" title="${label}">${I(icon)}</button>`;

  const templates = () => farm().items.filter((x) => x.hasVariants);
  const templateOptions = (items) => items.map((x) => [x.code, x.code + ' · ' + x.name]);
  function compatibleUnit(code) {
    const unit = findUnit(farm(), '', code);
    return unit && (!filters.unitCategory || unit.categoryCode === filters.unitCategory) ? unit.code : '';
  }
  function readListFilters(params) {
    const status = params.get('disabled');
    filters.group = groups.get(params.get('group'))?.code ?? '';
    filters.unitCategory = farm().unitCategories?.find((c) => c.code === params.get('unitCategory'))?.code ?? '';
    filters.unit = compatibleUnit(params.get('unit'));
    filters.status = ['0', '1', 'all'].includes(status) ? status : '0';
  }
  function itemList() {
    const search = (key, title) => `<input type="search" data-filter="${key}" value="${E(filters[key])}"
      id="item-${key}" placeholder="${title}" aria-label="${title}" dir="auto">`;
    return `<section class="item-desk item-directory">
      <header class="item-heading">
        <h1>${tr('الأصناف')}</h1>
        <div class="actions">
          <a href="/item-groups" class="btn item-groups-link" data-action="nav" data-value="item-groups"
            aria-label="${tr('مجموعات الأصناف')}" title="${tr('مجموعات الأصناف')}">${I('tree')}<span>${tr('مجموعات الأصناف')}</span></a>
          <a href="/units" class="btn item-units-link" data-action="nav" data-value="units"
            aria-label="${tr('وحدات القياس')}" title="${tr('وحدات القياس')}">${I('ruler')}<span>${tr('وحدات القياس')}</span></a>
          ${btn(tr('حاسبة التحويل'), 'unit-calculator', '', '', 'calculator')}
          ${iconButton('item-reload', 'refresh', tr('تحديث القائمة'))}
          ${iconButton('item-export', 'download', tr('تصدير CSV'))}
          <div class="item-add">
            ${btn(tr('أضف صنفًا'), 'master', 'item', 'primary', 'plus')}
            <details><summary aria-label="${tr('المزيد من الخيارات')}">${I('arrow')}</summary>
              <div>${btn(tr('النموذج الكامل'), 'item-full', '', 'ghost', 'edit')}
                ${btn(tr('استيراد من جدول بيانات'), 'item-import', '', 'ghost', 'upload')}</div>
            </details>
          </div>
        </div>
      </header>
      <div class="item-tools">
        ${search('code', tr('المعرّف أو الباركود'))}
        ${search('name', tr('اسم الصنف'))}
        ${select('group', tr('مجموعة الصنف'), [['', tr('مجموعة الصنف')], ...groups.options(false)])}
        ${select('unitCategory', tr('فئة وحدة القياس'), [
          ['', tr('فئة وحدة القياس')], ...(farm().unitCategories ?? []).map((c) => [c.code, c.name]),
        ])}
        ${select('unit', tr('وحدة القياس'), unitOptions())}
        ${select('variantOf', tr('متغيّر من'), [['', tr('متغيّر من')], ...templateOptions(templates())])}
        <label class="item-check"><input type="checkbox" data-filter="variants" ${filters.variants ? 'checked' : ''}>${tr('يحتوي على متغيرات')}</label>
        ${select('status', tr('الحالة'), [
          ['0', tr('نشط')],
          ['1', tr('معطل')],
          ['all', tr('كل الحالات')],
        ])}
        ${iconButton('item-clear', 'close', tr('مسح عوامل التصفية'))}
        <div class="item-sort">
          ${iconButton('item-direction', filters.descending ? 'sortDown' : 'sortUp', filters.descending ? tr('تنازلي') : tr('تصاعدي'))}
          ${select('sort', tr('ترتيب حسب'), [
            ['created', tr('تاريخ الإنشاء')],
            ['modified', tr('آخر تعديل')],
            ['name', tr('اسم الصنف')],
            ['code', tr('المعرّف')],
            ['group', tr('مجموعة الصنف')],
            ['unit', tr('وحدة القياس')],
          ])}
        </div>
      </div>
      <div id="item-results">${results()}</div>
    </section>`;
  }

  function results() {
    const all = filteredItems();
    const rows = all.slice(0, limit);
    const total = tr('{shown} من {count}', { shown: rows.length, count: all.length });
    const date = today();
    const visible = new Set(rows.map((x) => x.code));
    for (const code of selected) if (!visible.has(code)) selected.delete(code);
    const headings = columns();
    const record = (item) => {
      const values = rowValues(item, date);
      const unit = findUnit(farm(), item.unit, item.unitCode);
      const tone =
        item.disabled || (item.endOfLife && item.endOfLife < date)
          ? 'neutral'
          : item.hasVariants
            ? 'open'
            : 'enabled';
      return `<tr><td><input type="checkbox" data-select-item="${E(item.code)}" aria-label="${E(tr('تحديد {name}', { name: item.name }))}"
        ${selected.has(item.code) ? 'checked' : ''}></td>
        <td><a data-action="item-edit" data-value="${E(item.code)}" href="${E(editURL(item.code))}"><bdi>${E(item.name)}</bdi></a></td>
        <td><span class="pill ${tone}">${E(values[1])}</span></td>
        <td data-label="${E(headings[2])}"><a data-action="group-edit" data-value="${E(itemGroupCode(item))}"
          href="${groups.editURL(itemGroupCode(item))}"><bdi>${E(values[2])}</bdi></a></td>
        <td data-label="${E(headings[3])}">${unit ?
          `<a data-action="unit-edit" data-value="${E(unit.code)}" href="${unitURL(unit.code)}"><bdi>${E(item.unit)}</bdi></a>` :
          E(item.unit)}</td>
        ${values
          .slice(4)
          .map((v, i) => `<td data-label="${E(headings[i + 4])}"><bdi>${E(v)}</bdi></td>`)
          .join('')}</tr>`;
    };
    const empty = !farm().items.length;
    return `<div class="item-table">
      ${
        rows.length
          ? `<table><thead><tr>
        <th><input type="checkbox" id="item-select-all" aria-label="${tr('تحديد الكل')}" ${rows.every((x) => selected.has(x.code)) ? 'checked' : ''}></th>
        ${headings.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(record).join('')}</tbody></table>`
          : `<div class="empty">${I('stock')}<strong>${empty ? tr('لا توجد أصناف بعد') : tr('لا توجد أصناف مطابقة')}</strong>
          ${empty ? tr('اضغط على «أضف صنفًا» لتسجيل أول صنف.') : btn(tr('مسح عوامل التصفية'), 'item-clear', '', 'small')}</div>`
      }
      </div>
      <footer class="item-pagination">
        <div class="item-sizes" role="group" aria-label="${tr('حجم الصفحة')}">
          ${[20, 100, 500, 2500].map((n) => `<button type="button" data-action="item-size" data-value="${n}" aria-pressed="${size === n}">${n}</button>`).join('')}
        </div>
        <span role="status">${total}</span>
        <div id="item-selection" class="actions" ${selected.size ? '' : 'hidden'}>
          <span>${tr('المحدد')} <bdi>${selected.size}</bdi></span>
          ${btn(tr('تصدير المحدد'), 'item-export', '', 'small ghost', 'download')}
        </div>
        ${all.length > limit ? btn(tr('تحميل المزيد'), 'item-more', '', 'small') : ''}
      </footer>`;
  }
  function updateResults(clearSelection = false) {
    if (clearSelection) {
      limit = size;
      selected.clear();
    }
    const box = byId('item-results');
    const { scrollTop, scrollLeft } = box.querySelector('.item-table');
    box.innerHTML = results();
    syncWorkspaceLinks(box);
    const next = box.querySelector('.item-table');
    if (!clearSelection) next.scrollTo(scrollLeft, scrollTop);
    const check = byId('item-select-all');
    if (check) check.indeterminate = selected.size > 0 && !check.checked;
  }

  function check(item, name, label, fallback = false, help = '') {
    return `<label class="item-check"><input type="checkbox" name="${name}" ${(item[name] ?? fallback) ? 'checked' : ''}>
      <span>${label}${help ? `<small>${help}</small>` : ''}</span></label>`;
  }

  function flockFields(item, input) {
    return `<div data-flock-link class="item-stack">
      ${check(item, 'linkedToFlock', tr('المنتج مرتبط بالقطيع'))}
      <small class="caption" data-flock-requires-stock hidden>${tr('لربط المنتج بالقطيع، فعّل تتبّع المخزون والسماح بالمبيعات.')}</small>
      ${input({ name: 'flockProduct', label: tr('نوع المنتج المرتبط بالقطيع'), value: item.flockProduct,
        options: [['eggs', tr('بيض من إنتاج القطيع')], ['manure', tr('سماد')],
          ['item', tr('صنف من المخزون مع تحديد القطيع')]] })}
      <small class="bad" data-flock-error role="status" hidden></small>
    </div>`;
  }

  function syncFlockLink(form) {
    const { linkedToFlock, flockProduct, unit, isFixedAsset, hasVariants, isStockItem, isSalesItem } = form.elements;
    if (!linkedToFlock) return;
    const container = linkedToFlock.closest('[data-flock-link]');
    container.hidden = !!(isFixedAsset?.checked || hasVariants?.checked);
    const unavailable = isStockItem?.checked === false || isSalesItem?.checked === false;
    container.querySelector('[data-flock-requires-stock]').hidden = !unavailable;
    linkedToFlock.disabled = container.hidden || unavailable;
    if (linkedToFlock.disabled) linkedToFlock.checked = false;
    flockProduct.disabled = flockProduct.closest('.field').hidden = !linkedToFlock.checked;
    const error = container.querySelector('[data-flock-error]');
    let message = '';
    if (linkedToFlock.checked) {
      const saved = form.dataset.original ? farm().items.find(row => row.code === form.dataset.original) : undefined;
      const name = unit.value.trim();
      const base = findUnit(farm(), name, name === saved?.unit ? saved.unitCode : undefined);
      const count = isEggCountUnit(base ?? { name, enabled: true });
      // Suggest a type until the user picks one. A saved type is also an explicit choice.
      flockProduct.value = form.flockProductChoice ?? saved?.flockProduct ?? (count ? 'eggs' : 'item');
      if (flockProduct.value === 'eggs' && !count)
        message = tr('لبيع بيض القطيع، اختر وحدة مخزون من فئة العدد مثل حبة.');
    }
    error.hidden = !message;
    error.textContent = message;
    flockProduct.setCustomValidity(message);
  }

  function basicFields(item, { quick = false, linked = false, linkedSale = false } = {}) {
    // A linked stock item can be created over the calculator while another
    // item is being edited. Its labels and datalist must stay local.
    const input = (options) => field({ ...options, id: linked ? 'linked-' + options.name : undefined });
    const stockList = linked ? 'linked-stock-units' : 'stock-units';
    const units = farm().units.filter((u) => u.enabled);
    const suggestions = (rows) => rows.map((u) =>
      `<option value="${E(u.name)}">${E([u.symbol, u.category].filter(Boolean).join(' · '))}</option>`,
    ).join('');
    const massFirst = (a, b) => Number(b.categoryCode === 'mass') - Number(a.categoryCode === 'mass');
    return `<div class="item-pair">
      <div class="item-stack">
        ${input({ name: 'code', label: tr('رمز الصنف'), maxLength: 50, value: item.code, readOnly: !!item.code })}
        ${input({ name: 'name', label: tr('اسم الصنف'), value: item.name, required: false })}
        <div class="item-group-field">
          ${input({ name: 'group', label: tr('مجموعة الصنف'), options: groups.options(), value: itemGroupCode(item) ?? (isItemsPath() ? filters.group : ''), disabled: item.used })}
          ${item.used ? '' : iconButton('group-inline', 'plus', tr('أضف مجموعة أصناف'), isItemsPath() ? filters.group : '')}
        </div>
        <div class="item-group-field">
          ${input({ name: 'unit', label: tr('وحدة القياس الافتراضية'), value: item.unit ?? suggestedUnit(), list: stockList, maxLength: 30, readOnly: item.used })}
          ${item.used ? '' : iconButton('unit-inline', 'plus', tr('أضف وحدة قياس'), 'unit')}
        </div>
        <datalist id="${stockList}">${suggestions(units)}</datalist>
        ${quick ? '' : `<datalist id="weight-units">${suggestions([...units].sort(massFirst))}</datalist>`}
        ${item.used ? `<p class="caption">${tr('لا يمكن تغيير المجموعة أو الوحدة أو نوع الصنف بعد تسجيل حركة مخزون.')}</p>` : ''}
      </div>
      ${linkedSale ? flockFields(item, input) : ''}
      ${linked ? '' : `<div class="item-stack">
        ${quick ? '' : check(item, 'disabled', tr('معطل'))}
        ${check(item, 'isStockItem', tr('تتبّع المخزون'), true, tr('تُسجّل حركات هذا الصنف في المخزون. أزل التحديد للخدمات والأصول الثابتة.'))}
        ${check(item, 'isFixedAsset', tr('أصل ثابت'), false, tr('اختره للمعدات والمباني ونحوها. تُسجّل تكلفة الأصل في صفحة الحظائر والأصول.'))}
        <div data-asset-category ${item.isFixedAsset ? '' : 'hidden'}>
          ${field({ name: 'assetCategory', label: tr('نوع الأصل'), options: Object.entries(assetCategories()), value: item.assetCategory })}
        </div>
        ${flockFields(item, input)}
      </div>`}
    </div>`;
  }

  function quick(target, query = '', template = false, control) {
    const linked = !!target;
    const fixedAsset = control?.name === 'assetItem';
    const expense = control?.name === 'serviceItem';
    const allowService = control?.form?.id.startsWith('acc-ptax-');
    const linkedSale = linked && !fixedAsset && !expense && !template && control?.form?.dataset.type === 'sale';
    dialog(
      template ? tr('قالب صنف جديد') : fixedAsset ? tr('صنف أصل ثابت جديد') :
        expense ? tr('خدمة جديدة للمصروفات') : tr('صنف جديد'),
      template ? tr('يُحفظ كقالب لا يقبل حركات مخزون مباشرة.') : '',
      `<form id="${linked ? 'linked-master-form' : 'master-form'}" data-kind="item" ${template ? 'data-template="yes"' : ''} class="item-quick">
      ${basicFields({ name: query }, { quick: true, linked, linkedSale })}
      ${fixedAsset ? field({ id: 'linked-assetCategory', name: 'assetCategory', label: tr('نوع الأصل'),
        options: Object.entries(assetCategories()) }) : ''}
      ${allowService ? check({}, 'isStockItem', tr('تتبّع المخزون'), true, tr('أزل التحديد إذا كان الصنف خدمة.')) : ''}
      <div class="form-error" role="alert"></div>
      <div class="form-foot">
        ${linked ? btn(tr('رجوع'), 'close-dialog') : btn(tr('تعديل النموذج الكامل'), 'item-full')}
        <button class="btn primary" type="submit">${tr('حفظ')}</button>
      </div>
    </form>`,
      target,
    );
    const form = target?.querySelector('form') ?? quickForm();
    syncFields(form);
    focusDialogField(form.elements.code);
  }

  function syncFields(form) {
    const inputs = form.elements;
    const locked = form.dataset.used === 'true';
    // Linked forms only expose the settings applicable to the source field.
    if (inputs.isFixedAsset) {
      inputs.isFixedAsset.disabled = locked || inputs.isStockItem.checked;
      inputs.isStockItem.disabled = locked || inputs.isFixedAsset.checked;
      form.querySelector('[data-asset-category]').hidden = !inputs.isFixedAsset.checked;
      inputs.assetCategory.required = inputs.isFixedAsset.checked;
      inputs.assetCategory.disabled = !inputs.isFixedAsset.checked;
      if (inputs.assetCategory.disabled) inputs.assetCategory.setCustomValidity('');
    }
    const feed = groups.get(inputs.group.value)?.stockGroup === 'feed';
    inputs.unit.readOnly = locked || feed;
    const addUnit = form.querySelector('[data-action=unit-inline][data-value=unit]');
    if (addUnit) addUnit.hidden = inputs.unit.readOnly;
    if (feed) {
      form.beforeFeedUnit ??= inputs.unit.value;
      inputs.unit.value = tr('كجم');
    } else if (form.beforeFeedUnit !== undefined) {
      inputs.unit.value = form.beforeFeedUnit;
      delete form.beforeFeedUnit;
    }
    if (inputs.hasVariants) inputs.hasVariants.disabled = locked || !!inputs.variantOf?.value;
    if (inputs.variantOf) inputs.variantOf.disabled = inputs.hasVariants.checked;
    if (inputs.isPurchaseItem) {
      inputs.isCustomerProvidedItem.disabled = inputs.isPurchaseItem.checked;
      if (inputs.isPurchaseItem.checked) inputs.isCustomerProvidedItem.checked = false;
    }
    syncFlockLink(form);
  }

  function conversionRow(row = {}) {
    return `<div class="item-uom-row">
      <div class="item-group-field">
        <span class="choice-entry">
          <input aria-label="${tr('وحدة القياس')}" type="text" dir="auto" maxlength="30" list="stock-units"
            name="altUnit" value="${E(row.unit)}" required>
          <button type="button" data-choice-list aria-label="${tr('البحث في القائمة')}">${I('search')}</button>
        </span>
        ${iconButton('unit-inline', 'plus', tr('أضف وحدة قياس'), 'altUnit')}
      </div>
      <input aria-label="${tr('معامل التحويل')}" aria-describedby="item-factor-hint" type="number" name="factor" value="${E(row.factor)}"
        step="0.000000001" min="0.000000001" max="${maxConversionFactor}" inputmode="decimal" required>
      <output class="item-equivalent"></output>
      ${iconButton('item-drop-unit', 'close', tr('حذف الصف'))}
    </div>`;
  }

  function unitEditor(item) {
    return `<div class="item-conversions">
      <p class="caption">${tr('أدخل عدد الوحدات الأساسية في كل وحدة إضافية. إذا كان الصندوق يضم 12 قطعة، فمعامل التحويل 12.')}</p>
      <div class="actions">
        <a id="item-conversion-link" class="btn small" href="/unit-conversions" target="_blank" rel="noopener">${tr('معاملات التحويل')}</a>
        ${btn(tr('حاسبة التحويل'), 'unit-calculator', '', 'small', 'calculator')}
        <span id="item-factor-hint" class="caption"></span>
      </div>
      <div class="actions">
        <span class="caption">${tr('أمثلة قابلة للتعديل')}</span>
        ${btn(tr('وحدات البيض'), 'item-unit-preset', 'eggs', 'small', 'egg')}
        ${btn(tr('وحدات العلف'), 'item-unit-preset', 'feed', 'small', 'box')}
      </div>
      <div class="item-unit-grid">
        <div class="item-uom-row item-unit-head" aria-hidden="true">
          <span>${tr('وحدة القياس')}</span><span>${tr('معامل التحويل')}</span><span>${tr('ما يعادلها في المخزون')}</span>
        </div>
        <div class="item-uom-row item-unit-base">
          <input id="item-base-unit" aria-label="${tr('وحدة المخزون')}" dir="auto" readonly>
          <input id="item-base-factor" aria-label="${tr('معامل التحويل')}" value="1" readonly>
          <span>${tr('وحدة المخزون')}</span>
          ${iconButton('item-unit-link', 'edit', tr('تعديل وحدة المخزون'), 'unit')}
        </div>
        <div id="item-uoms">${(item.uoms ?? []).map(conversionRow).join('')}</div>
      </div>
      <div>${btn(tr('إضافة صف'), 'item-add-unit', '', 'small', 'plus')}</div>
      ${check(item, 'wholeUnit', tr('كميات صحيحة فقط بوحدة المخزون'), false,
        tr('بعد التحويل يجب أن تكون الكمية عددًا صحيحًا، مثل عدد حبات البيض.'))}
      <small class="caption" id="unit-whole-rule" hidden>${tr('تسمح وحدة المخزون المختارة بأعداد صحيحة فقط لجميع الأصناف.')}</small>
      <div class="item-unit-defaults">
        ${unitDefaults.map((name) => `<button type="button" data-action="item-unit-link" data-value="${name}">
          ${name === 'purchaseUom' ? tr('وحدة الشراء الافتراضية') : tr('وحدة البيع الافتراضية')}
          <bdi></bdi>${I('edit')}</button>`).join('')}
      </div>
    </div>`;
  }

  function editorTabs(item) {
    const description=farm().stockRecords?.find(r=>r.kind==='stock-custom-fields' && r.code==='stock-item')
      ?.standard?.find(f=>f.fieldname==='description');
    const input = (name, label, options = {}) =>
      field({ name, label, value: item[name], required: false, ...options });
    const number = (name, label, step = 1, max) => input(name, label, { type: 'number', min: 0, step, max });
    const section = (title, ...content) => `<section class="item-section"><div>
      ${title ? `<h2>${title}</h2>` : ''}<div class="form-grid">${content.join('')}</div>
    </div></section>`;
    const unit = (name, label) => input(name, label, {
      emptyLabel: item.unit || tr('وحدة المخزون'),
      // Keep a saved global default until syncUnits builds the live choices.
      options: item[name] ? [[item[name], item[name]]] : [],
    });
    const parents = templates().filter(
      (x) => x.code !== item.code && (!x.disabled || x.code === item.variantOf),
    );
    const balance = farm().inventory.find((i) => i.code === item.code);
    const levels = balance
      ? Object.entries(balance.locations)
          .map(
            ([key, qty]) =>
              `<div><span>${E(farm().locations.find((l) => l.code === key)?.name ?? key)}</span>
        <bdi>${E(qty / 1000)} ${E(item.unit)}</bdi></div>`,
          )
          .join('')
      : '';
    return [
      [
        'details',
        tr('تفاصيل'),
        `<section class="item-section"><div>${basicFields(item)}</div></section>` +
          section(
            tr('خصائص الصنف'),
            check(item, 'isSalesItem', tr('السماح بالمبيعات'), true),
            check(item, 'isPurchaseItem', tr('السماح بالشراء'), true),
            check(item, 'allowAlternativeItem', tr('السماح بصنف بديل')),
            check(item, 'hasBatchNo', tr('تتبّع الدفعات إلزامي'), false,
              tr('يتطلب تخصيص كامل الكمية للدفعات عند الترحيل. اربط الحركات السابقة قبل التفعيل.')),
            check(item, 'hasSerialNo', tr('تتبّع الأرقام التسلسلية إلزامي'), false,
              tr('يتطلب رقمًا فريدًا لكل وحدة ويمنع الكميات الكسرية.')),
            check(item, 'isCustomerProvidedItem', tr('يقدّم العميل الصنف')),
            check(
              item,
              'hasVariants',
              tr('يحتوي على متغيرات'),
              false,
              tr('يُحفظ كقالب لا يقبل حركات مخزون مباشرة.'),
            ),
            input('variantOf', tr('متغيّر من'), { options: templateOptions(parents) }),
          ) +
          section(
            '',
            number('standardRate', tr('سعر البيع القياسي (ريال)') + ' · ' + tr('وحدة المخزون'), '0.0001'),
            input('brand', tr('العلامة التجارية')),
            description?.hidden?'':input('description',description?.label || tr('الوصف'),{type:'textarea',
              maxLength:2000,full:true,readOnly:description?.role_read_only || description?.read_only,help:description?.description}),
          ),
      ],
      [
        'accounting',
        tr('المحاسبة'),
        itemAccounting(item, farm(), { tr, E, I, field, check, section }),
      ],
      [
        'uom',
        tr('وحدة القياس'),
        section(tr('تفاصيل تحويل وحدة القياس'), unitEditor(item)) +
          salePackaging(item, farm(), { tr, field, check, section }),
      ],
      [
        'tax',
        tr('الضريبة'),
        section(
          tr('فئات الاستقطاع'),
          input('purchaseTaxCategory', tr('فئة ضريبة المشتريات')),
          input('salesTaxCategory', tr('فئة ضريبة المبيعات')),
          itemTaxLinks(farm(), 'item', item.code, tr, E),
          `<p class="caption field full">${tr('تُطبّق فئة المبيعات أو المشتريات قالبها الساري عند غياب ضريبة صنف أو قاعدة أكثر تحديدًا.')}</p>`,
        ),
      ],
      [
        'inventory',
        tr('المخزون'),
        (levels ? section(tr('أرصدة المواد'), `<div class="summary-list field full">${levels}</div>`) : '') +
          section(
            tr('إعدادات المخزون'),
            input('endOfLife', tr('تاريخ انتهاء الصلاحية'), {
              type: 'date',
              min: '2000-01-01',
              max: '2099-12-31',
            }),
            number('warrantyPeriod', tr('مدة الضمان بالأيام'), 1, 36500),
            number('weightPerUnit', tr('الوزن لكل وحدة'), '0.0001'),
            `<div class="item-group-field">
              ${input('weightUom', tr('وحدة الوزن'), { maxLength: 30, list: 'weight-units' })}
              ${iconButton('unit-inline', 'plus', tr('أضف وحدة قياس'), 'weightUom')}
            </div>`,
            input('barcode', tr('الباركود'), { maxLength: 80 }),
            `<div class="field"><b>${tr('طريقة التقييم')}</b>${layerMethod(farm()) || tr('المتوسط المتحرك')}</div>`,
          ),
      ],
      [
        'purchasing',
        tr('المشتريات'),
        section(
          '',
          unit('purchaseUom', tr('وحدة الشراء الافتراضية')),
          number('minOrderQty', tr('الحد الأدنى لكمية الطلب'), '0.001'),
          number('safetyStock', tr('مخزون الأمان'), '0.001'),
          number('leadTimeDays', tr('مهلة التوريد بالأيام'), 1, 36500),
          input('supplier', tr('المورد'), { partyType: 'item', partyKey: item.supplierKey }),
        ),
      ],
      [
        'sales',
        tr('المبيعات'),
        section(
          '',
          unit('salesUom', tr('وحدة البيع الافتراضية')),
          number('maxDiscount', tr('أقصى خصم (%)'), '0.01', 100),
        ),
      ],
      [
        'manufacturing',
        tr('التصنيع'),
        section(
          '',
          check(item, 'includeInManufacturing', tr('تضمين الصنف في التصنيع'), true),
          check(item, 'isSubcontractedItem', tr('تصنيع لدى الغير')),
        ),
      ],
      [
        'quality',
        tr('الجودة'),
        section(
          '',
          check(item, 'inspectionBeforePurchase', tr('الفحص قبل الشراء')),
          check(item, 'inspectionBeforeDelivery', tr('الفحص قبل التسليم')),
          input('qualityTemplate', tr('قالب فحص الجودة')),
        ),
      ],
    ];
  }

  function editor(item) {
    const tabs = editorTabs(item);
    const current = tabs.find(([key]) => '#' + key === location.hash)?.[0] ?? 'details';
    return `<form id="item-form" class="item-desk" data-kind="item" data-used="${!!item.used}"
        data-original="${E(item.code)}" data-modified="${E(item.modified)}" novalidate>
      <header class="item-heading">
        <div class="item-crumbs">
          ${btn(tr('الأصناف'), 'item-list', '', 'ghost')}<span>/</span>
          <h1><bdi>${E(item.name || tr('صنف جديد'))}</bdi></h1>
          <span class="pill ${item.code ? 'neutral' : 'open'}" id="item-state">${item.code ? statusLabel(item) : tr('لم يتم الحفظ')}</span>
        </div>
        <div class="actions">
          ${item.hasVariants && !item.disabled ? btn(tr('إضافة متغيّر'), 'item-variant', item.code, '', 'plus') : ''}
          <button class="btn primary" type="submit">${tr('حفظ')}</button>
        </div>
      </header>
      <div class="item-tabs" role="tablist" aria-label="${tr('بيانات الصنف')}">
        ${tabs
          .map(
            ([key, title]) => `<button type="button" role="tab" data-action="item-tab" data-value="${key}"
          aria-controls="item-panel-${key}" id="item-tab-${key}" aria-selected="${current === key}"
          tabindex="${current === key ? 0 : -1}">${title}</button>`,
          )
          .join('')}
      </div>
      <div class="form-error" role="alert"></div>
      ${tabs
        .map(
          ([key, , content]) => `<div role="tabpanel" id="item-panel-${key}" aria-labelledby="item-tab-${key}"
          ${current === key ? '' : 'hidden'}>${content}</div>`,
        )
        .join('')}
    </form>`;
  }
  function render() {
    const params = new URLSearchParams(location.search);
    const code = params.get('code');
    const list = !code && !params.has('new');
    if (list || params.has('unitCategory')) readListFilters(params);
    if (list && params.has('unitCategory') && (!filters.unitCategory || (params.has('unit') && !filters.unit)))
      history.replaceState(null, '', workspaceURL(listURL()));
    if (code) {
      const item = farm().items.find((x) => x.code === code);
      if (item) return editor(item);
      return `<div class="empty"><strong>${tr('الصنف غير موجود')}</strong>${btn(tr('الأصناف'), 'item-list')}</div>`;
    }
    return list ? itemList() : editor({});
  }

  // The catalog identifies the same unit across localized names.
  const unitKey = (value) => {
    const unit = findUnit(farm(), value);
    return unit ? unit.code : value.trim().normalize().replace(/\s+/gu, ' ').toLowerCase();
  };
  function syncUnits(form, defaults = {}, changed) {
    const base = form.elements.unit;
    const stock = base.value.trim();
    byId('item-base-unit').value = stock;
    const original = farm().items.find((x) => x.code === form.dataset.original);
    const baseUnit = findUnit(farm(), stock, stock === original?.unit ? original.unitCode : undefined);
    byId('item-conversion-link').href = workspaceURL('/unit-conversions' +
      (baseUnit ? '?unit=' + encodeURIComponent(baseUnit.code) : ''));
    const available = baseUnit ? availableConversions(farm(), baseUnit.code) : [];
    const conversions = new Map(available.map((row) => [row.code, row]));
    byId('item-factor-hint').textContent = available.some((row) => row.formula)
      ? tr('تُطبّق معادلات التحويل على الكمية عند تسجيل الحركة ولا تقبل معاملًا ثابتًا.')
      : tr('عند اختيار وحدة إضافية، يُقترح معامل التحويل العام إن وُجد. يمكنك تعديله لهذا الصنف.');
    const requiredWhole = !!baseUnit?.wholeUnit;
    byId('unit-whole-rule').hidden = !requiredWhole;
    form.elements.wholeUnit.closest('.item-check').hidden = requiredWhole;
    form.querySelector('[data-action=item-unit-link][data-value=unit]').hidden = base.readOnly;
    for (const button of form.querySelectorAll('[data-action=item-unit-preset]')) {
      const compatible = button.dataset.value === 'eggs' ? tr('حبة') : tr('كجم');
      const labels = button.dataset.value === 'eggs' ? [compatible, tr('طبق'), tr('كرتون')] :
        [compatible, tr('كيس علف 20 كجم'), tr('جرام')];
      button.disabled = (base.readOnly && unitKey(stock) !== unitKey(compatible)) ||
        labels.some((value) => findUnit(farm(), value)?.enabled === false);
    }
    const seen = new Set([baseUnit?.code ?? unitKey(stock)]);
    const inactiveRows = new Set();
    const rows = [...byId('item-uoms').children];
    form.querySelector('[data-action=item-add-unit]').disabled = rows.length >= 50;
    for (const row of rows) {
      const label = row.querySelector('[name=altUnit]');
      const factor = row.querySelector('[name=factor]');
      const output = row.querySelector('output');
      const key = unitKey(label.value);
      const duplicate = key && seen.has(key);
      seen.add(key);
      label.setCustomValidity(duplicate ? tr('لا يمكن تكرار وحدة القياس.') :
        label.value && !key ? tr('هذا الحقل مطلوب.') : '');
      const alt = findUnit(farm(), label.value);
      const conversion = conversions.get(alt?.code);
      const saved = stock === original?.unit && original.uoms?.find((entry) => unitKey(entry.unit) === key);
      const formula = saved?.formula?.startsWith('ratio:') ? saved.formula : conversion?.formula;
      // Retain the full rule behind the preview for the draft calculator.
      row.calculatorRule = undefined;
      const special = requiresFormula(alt?.standardCode ?? alt?.code, baseUnit?.standardCode ?? baseUnit?.code) ||
        (formula?.startsWith('ratio:') && !saved?.factor);
      if (alt?.enabled === false || (special && !formula)) inactiveRows.add(row);
      factor.disabled = special;
      factor.required = !special;
      factor.placeholder = special ? tr('معادلة تلقائية') : '';
      if (special) {
        // Preserve an inactive saved row when editing other fields. Active
        // equations always use the movement quantity, never a typed factor.
        const prior = !formula && saved;
        factor.value = prior?.factor ?? '';
        factor.setCustomValidity('');
        delete factor.dataset.suggested;
        if (!formula && !prior && !duplicate)
          label.setCustomValidity(tr('التحويل غير متاح. راجع تفعيل الوحدتين وفئتيهما.'));
        if (formula && label.validity.valid) row.calculatorRule = { unit: label.value.trim(), formula };
        output.classList.toggle('bad', !label.validity.valid);
        if (!label.validity.valid) output.textContent = label.validationMessage;
        else if (!formula) output.textContent = tr('معطّلة');
        else output.innerHTML = `<bdi dir="ltr">${E(formulaText(formula))}</bdi>`;
        continue;
      }
      // Only track suggestions on the input itself. Saved values, presets and
      // typed overrides never become automatic, even after a language change.
      if (changed === factor) delete factor.dataset.suggested;
      // Restoring an open draft also picks up factors created in the linked tab.
      if ((!changed || changed === label || changed === base || changed === form.elements.group) &&
          (!factor.value || factor.value === factor.dataset.suggested) && !factor.validity.badInput) {
        const suggestion = conversion?.factor;
        factor.value = suggestion ?? '';
        if (suggestion) factor.dataset.suggested = suggestion;
        else delete factor.dataset.suggested;
      }
      const validFactor = scaledFactor(factor.value) !== undefined;
      factor.setCustomValidity(factor.value && !validFactor ?
        tr('أدخل معاملًا أكبر من صفر وحتى مليار، بتسع منازل عشرية كحد أقصى.') : '');
      const error = label.validity.customError ? label.validationMessage :
        factor.validity.customError ? factor.validationMessage : '';
      output.classList.toggle('bad', Boolean(error));
      if (error || !key || !validFactor || !stock) output.textContent = error || '—';
      else {
        const rule = saved?.factor === factor.value ? saved : conversion;
        row.calculatorRule = { unit: label.value.trim(), factor: factor.value };
        if (rule?.ratio && rule.factor === factor.value) row.calculatorRule.ratio = rule.ratio;
        const approx = rule?.ratio && rule.factor === factor.value && !isExact(rule.ratio);
        output.innerHTML = `1 <bdi>${E(label.value.trim())}</bdi> ${approx ? '≈' : '='} <bdi>${E(factor.value)}</bdi> <bdi>${E(stock)}</bdi>`;
      }
    }
    const globals = [...conversions.keys()].filter((code) => !seen.has(code)).map((code) => findUnit(farm(), '', code));
    for (const name of unitDefaults) {
      const select = form.elements[name];
      // Follow the selected row through renames. Removing it restores the stock unit.
      const previous = select.selectedOptions[0]?.unitRow;
      const value = defaults[name] ?? select.value;
      const followRow = previous && defaults[name] === undefined;
      const wanted = value && unitKey(value);
      const options = [new Option(stock || tr('وحدة المخزون'), '')];
      for (const row of rows) {
        const label = row.querySelector('[name=altUnit]');
        const option = new Option(label.value.trim() || '—', label.value.trim());
        option.unitRow = row;
        const inactive = inactiveRows.has(row);
        if (inactive) option.text += ' · ' + tr('معطّلة');
        option.disabled = inactive || !label.validity.valid;
        option.selected = followRow ? previous === row : !!wanted && unitKey(option.value) === wanted;
        options.push(option);
      }
      for (const unit of globals) {
        const option = new Option(unit.name, unit.name);
        option.selected = !followRow && wanted === unit.code;
        options.push(option);
      }
      if (!followRow && value && value === original?.[name] && stock === original.unit &&
          !options.some((option) => option.selected)) {
        const unavailable = new Option(value + ' · ' + tr('معطّلة'), value);
        unavailable.selected = unavailable.disabled = true;
        options.push(unavailable);
      }
      select.replaceChildren(...options);
      form.querySelector(`[data-action=item-unit-link][data-value=${name}] bdi`).textContent = select.value || stock || '—';
    }
    syncPackagingUnits(form, farm(), { baseUnit, rows, defaults, unitKey, tr });
  }

  function selectNewUnit(control, unit) {
    const form = control.form;
    const table = byId('item-uoms');
    let row = [...table.children].find((entry) =>
      unitKey(entry.querySelector('[name=altUnit]').value) === unit.code);
    if (!row && unitKey(form.elements.unit.value) !== unit.code) {
      table.insertAdjacentHTML('beforeend', conversionRow({ unit: unit.name }));
      row = table.lastElementChild;
    }
    syncUnits(form, { [control.name]: row ? unit.name : '' });
    markDirty(form);
    activate('uom', false);
    focusDialogField(row?.querySelector('[name=factor]') ?? control);
  }

  async function applyUnitPreset(form, kind) {
    const eggs = kind === 'eggs';
    const base = form.elements.unit;
    const stock = eggs ? tr('حبة') : tr('كجم');
    const changing = unitKey(base.value) !== unitKey(stock);
    if (base.readOnly && changing) return;
    const table = byId('item-uoms');
    if ((table.childElementCount || (changing && (form.dataset.original || base.value !== base.defaultValue))) &&
        !(await confirmAction(tr('استبدال وحدات الصنف ومعاملات التحويل ووحدتي الشراء والبيع بالمثال؟')))) return;
    const uoms = eggs
      ? [{ unit: tr('طبق'), factor: '30' }, { unit: tr('كرتون'), factor: '360' }]
      : [{ unit: tr('كيس علف 20 كجم'), factor: '20' }, { unit: tr('جرام'), factor: '0.001' }];
    if (!base.readOnly) base.value = stock;
    base.setCustomValidity('');
    syncFlockLink(form);
    form.elements.wholeUnit.checked = eggs;
    table.innerHTML = uoms.map(conversionRow).join('');
    syncUnits(form, { purchaseUom: eggs ? uoms[1].unit : uoms[0].unit, salesUom: eggs ? uoms[0].unit : '' });
    markDirty(form);
  }

  function mounted(defaults) {
    const toggle = byId('item-select-all');
    if (toggle) toggle.indeterminate = selected.size > 0 && !toggle.checked;
    const form = itemForm();
    if (form) {
      syncFields(form);
      syncUnits(form, defaults);
      mountItemAccounting(form, { farm, tr, markDirty, confirmAction });
      syncAccountingTab(form);
      if (form.reopenItemDefault) {
        delete form.reopenItemDefault;
        byId('item-edit-default').click();
      }
    } else if (quickForm()) syncFields(quickForm());
  }

  function syncAccountingTab(form) {
    const tab = byId('item-tab-accounting');
    tab.hidden = form.elements.isFixedAsset.checked;
    if (tab.hidden && tab.getAttribute('aria-selected') === 'true') activate('details', false);
  }

  function markDirty(form) {
    if (form.dataset.dirty) return;
    form.dataset.dirty = 'yes';
    byId('item-state').className = 'pill open';
    byId('item-state').textContent = tr('لم يتم الحفظ');
  }

  // Dynamic unit rows are handled together. Their labels and delete buttons
  // need the new language, but any partially typed factors must survive.
  function capture() {
    const form = itemForm();
    const previousQuick = quickForm();
    const edited = dirty();
    const defaults = edited && Object.fromEntries(
      [...unitDefaults, ...packagingUnitFields].map((key) => [key, form.elements[key].value]));
    const before = farm();
    // Unit inputs store labels. Follow a renamed master by code without
    // replacing free text or a valid alias the user chose to type.
    function currentLabel(value) {
      const old = value && findUnit(before, value);
      if (!old || findUnit(farm(), value)?.code === old.code) return value;
      return findUnit(farm(), '', old.code)?.name ?? value;
    }
    return () => {
      const next = itemForm();
      const quick = quickForm();
      if (quick) {
        quick.beforeFeedUnit = currentLabel(previousQuick?.beforeFeedUnit);
        quick.flockProductChoice = previousQuick?.flockProductChoice;
        quick.elements.unit.value = currentLabel(quick.elements.unit.value);
      }
      if (edited && next) {
        next.dataset.modified = form.dataset.modified;
        next.flockProductChoice = form.flockProductChoice;
        next.elements.itemDefaultCompany.value = form.elements.itemDefaultCompany.value;
        next.beforeFeedUnit = currentLabel(form.beforeFeedUnit);
        // Changing the physical base is part of the conversion draft, even
        // when the new language has a different label for the saved unit.
        const unit = form.elements.unit;
        if (unit && unit.value !== unit.defaultValue && !next.elements.unit.readOnly)
          next.elements.unit.value = unit.value;
        for (const key of ['unit', 'weightUom']) {
          const field = next.elements[key];
          if (field.value !== field.defaultValue) field.value = currentLabel(field.value);
        }
        for (const key of Object.keys(defaults)) defaults[key] = currentLabel(defaults[key]);
        const rows = [...form.querySelectorAll('#item-uoms .item-uom-row')];
        byId('item-uoms').innerHTML = rows.map(() => conversionRow()).join('');
        for (const key of ['factor', 'altUnit']) {
          const replacements = next.querySelectorAll('[name=' + key + ']');
          form.querySelectorAll('[name=' + key + ']').forEach((input, i) => {
            if (key === 'altUnit') input.value = currentLabel(input.value);
            input.setAttribute('aria-label', replacements[i].getAttribute('aria-label'));
            replacements[i].replaceWith(input);
          });
        }
        markDirty(next);
      }
      mounted(defaults || undefined);
    };
  }

  function activate(key, focus = true) {
    for (const tab of itemForm().querySelectorAll('[role=tab]')) {
      const selected = tab.dataset.value === key;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      byId(tab.getAttribute('aria-controls')).hidden = !selected;
      if (selected && focus) tab.focus();
    }
    history.replaceState(null, '', '#' + key);
  }

  function keydown(event) {
    if (event.key === 'Escape') {
      const menu = document.querySelector('.item-add details[open]');
      if (menu) {
        menu.open = false;
        menu.querySelector('summary').focus();
      }
    }
    const tabs = event.target.closest('.item-tabs');
    if (!tabs) return;
    const list = [...tabs.querySelectorAll('[role=tab]:not([hidden])')];
    const step = document.dir === 'rtl' ? -1 : 1;
    const index = list.indexOf(event.target);
    const target = { Home: 0, End: list.length - 1, ArrowLeft: index - step, ArrowRight: index + step }[
      event.key
    ];
    if (target === undefined) return;
    event.preventDefault();
    activate(list[(list.length + target) % list.length].dataset.value);
  }


  function calculatorPreset() {
    const form = itemForm();
    if (!form) return { fromCode: filters.unit, categoryCode: filters.unitCategory,
      item: selected.size === 1 ? [...selected][0] : '' };
    const original = form.dataset.original;
    if (original && !dirty()) return { item: original };
    const { unit, purchaseUom, salesUom } = form.elements;
    const saved = farm().items.find((row) => row.code === original);
    const draft = {
      code: original || '@draft', name: form.elements.namedItem('name').value || tr('صنف جديد'),
      unit: unit.value.trim(), unitCode: saved?.unit === unit.value ? saved.unitCode : undefined,
      purchaseUom: purchaseUom.value, salesUom: salesUom.value,
      uoms: [...byId('item-uoms').children].map((row) => row.calculatorRule).filter(Boolean),
    };
    return { item: draft.code, draft };
  }

  function validate(form) {
    syncFlockLink(form);
    syncUnits(form);
    const invalid = form.querySelector(':invalid');
    if (!invalid) return true;
    const panel = invalid.closest('[role=tabpanel]');
    if (panel) activate(panel.id.slice('item-panel-'.length), false);
    invalid.reportValidity();
    return false;
  }

  async function submit(save, form) {
    form.inert = true;
    const item = await saveItem(save, form);
    saved(form, item);
  }

  function saved(form, item) {
    if (form.id === 'item-form') {
      delete form.dataset.dirty;
      if (!form.dataset.original && !matches(item)) reset();
      history.replaceState(null, '', editURL(item.code, location.hash.slice(1) || 'details'));
    } else if (isItemsPath()) {
      limit = size;
      selected.clear();
      if (!matches(item)) reset();
      history.replaceState(null, '', listURL());
    }
  }

  function input(el) {
    if (el.dataset.filter) {
      filters[el.dataset.filter] = el.type === 'checkbox' ? el.checked : el.value;
      if (el.dataset.filter === 'unitCategory') {
        filters.unit = compatibleUnit(filters.unit);
        byId('item-unit').innerHTML = optionList('unit', unitOptions());
      }
      if (['status', 'group', 'unitCategory', 'unit'].includes(el.dataset.filter))
        history.replaceState(null, '', workspaceURL(listURL()));
      updateResults(true);
    }
    if (el.form?.dataset.kind !== 'item') return;
    const form = el.form;
    if (el.name === 'flockProduct') form.flockProductChoice = el.value;
    if (['linkedToFlock', 'flockProduct', 'unit'].includes(el.name)) syncFlockLink(form);
    if (
      ['group', 'isStockItem', 'isFixedAsset', 'isSalesItem', 'isPurchaseItem', 'variantOf', 'hasVariants'].includes(el.name)
    )
      syncFields(form);
    if (form === itemForm()) {
      if (el.matches('[data-select-default], #item-default-columns input')) return;
      if (el.name === 'isFixedAsset') syncAccountingTab(form);
      markDirty(form);
      if (['altUnit', 'factor', 'unit', 'group', 'variantOf', ...unitDefaults].includes(el.name)) syncUnits(form, {}, el);
      else if (el.closest('[data-sale-packaging]') ||
          ['isStockItem', 'isFixedAsset', 'isSalesItem', 'hasVariants', 'linkedToFlock', 'flockProduct'].includes(el.name))
        syncSalePackaging(form, tr);
    }
  }

  function selectRows(el) {
    const table = el.closest('table');
    const toggle = byId('item-select-all');
    if (el.id === 'item-select-all') {
      selected.clear();
      for (const row of table.querySelectorAll('[data-select-item]')) {
        row.checked = el.checked;
        if (el.checked) selected.add(row.dataset.selectItem);
      }
    } else if (el.dataset.selectItem) {
      if (el.checked) selected.add(el.dataset.selectItem);
      else selected.delete(el.dataset.selectItem);
    } else return;
    toggle.checked = selected.size === table.tBodies[0].rows.length;
    toggle.indeterminate = selected.size > 0 && !toggle.checked;
    const summary = byId('item-selection');
    summary.hidden = !selected.size;
    summary.querySelector('bdi').textContent = selected.size;
  }

  async function action(button) {
    const key = button.dataset.value;
    const menu = document.querySelector('.item-add details[open]');
    if (menu) menu.open = false;
    switch (button.dataset.action) {
      case 'item-edit':
        return navigate(editURL(key));
      case 'item-list':
        if (await canLeave()) navigate(listURL());
        return;
      case 'item-full': {
        const quick = quickForm();
        return navigate(editURL(), quick ? value(quick) : null, quick);
      }
      case 'item-variant': {
        if (!(await canLeave())) return;
        const template = farm().items.find((x) => x.code === key);
        const { unit, isStockItem, isFixedAsset, assetCategory, isPurchaseItem, isSalesItem } = template;
        return navigate(editURL(), {
          variantOf: key,
          group: itemGroupCode(template),
          unit,
          uoms: template.uoms,
          purchaseUom: template.purchaseUom,
          salesUom: template.salesUom,
          wholeUnit: template.wholeUnit,
          isStockItem,
          isFixedAsset,
          assetCategory,
          isPurchaseItem,
          isSalesItem,
        });
      }
      case 'item-tab':
        return activate(key);
      case 'item-unit-preset':
        return applyUnitPreset(itemForm(), key);
      case 'item-unit-link': {
        const input = itemForm().elements[key];
        activate(input.closest('[role=tabpanel]').id.slice('item-panel-'.length), false);
        return input.focus();
      }
      case 'item-add-unit':
        if (byId('item-uoms').children.length >= 50) return;
        byId('item-uoms').insertAdjacentHTML('beforeend', conversionRow());
        syncUnits(itemForm());
        byId('item-uoms').lastElementChild.querySelector('input').focus();
        markDirty(itemForm());
        return;
      case 'item-drop-unit':
        button.closest('.item-uom-row').remove();
        syncUnits(itemForm());
        markDirty(itemForm());
        return;
      case 'item-export': {
        const rows = filteredItems().filter((x) => !selected.size || selected.has(x.code));
        if (!rows.length) return toast(tr('لا توجد أصناف للتصدير.'), true);
        const date = today();
        const { itemUnitSheet } = await import('./item-import.js');
        const units = itemUnitSheet(rows, tr, farm());
        return csv(
          'items',
          [...columns(), ...units.headings],
          rows.map((x) => [...rowValues(x, date), ...units.cells(x)]),
        );
      }
      case 'item-import':
        return importItem();
      case 'item-reload':
        selected.clear();
        return refresh();
      case 'item-clear':
        reset();
        filters.status = 'all';
        history.replaceState(null, '', listURL());
        showItems();
        return;
      case 'item-direction':
        filters.descending = !filters.descending;
        button.innerHTML = I(filters.descending ? 'sortDown' : 'sortUp');
        button.title = filters.descending ? tr('تنازلي') : tr('تصاعدي');
        button.setAttribute('aria-label', button.title);
        return updateResults(true);
      case 'item-more':
        limit += size;
        return updateResults();
      case 'item-size':
        size = Number(key);
        return updateResults(true);
    }
  }

  return {
    submit, importRow: importItemRow, saveLinked: saveLinkedItem,
    render,
    calculatorPreset,
    reset,
    quick,
    mounted,
    capture,
    action,
    input,
    selectNewUnit,
    selectRows,
    keydown,
    validate,
    value,
    saved,
    dirty,
    currentURL,
  };
}
