import { pushPage } from '../../_client/mobile-back.js';
import { focusDialogField } from '../../../public/dialog-focus.js';
import { saveUnit, importUnitRow, unitValue } from '../_api/units.js';
import { createUnitDirectory } from './unit-directory.js';
import { workspaceURL } from '../../../public/farm-routes.js';
import { matchesSearch, unitSearchFields } from '../../../public/search-text.js';
import { addLinkedCategory, categoryByName, categoryURL, unitsInCategoryURL } from '../../unit-categories/_components/unit-categories.js';

export const isUnitsPath = () => /^\/units\/?$/.test(location.pathname);
export const unitURL = (code) => '/units?code=' + encodeURIComponent(code);

const key = (value) => (value || '').normalize().trim().replace(/\s+/gu, ' ').toLowerCase();
const indexes = new WeakMap();

// A stock unit may have a user-translated label. Use its persistent code when
// available, and match alternative labels against the farm's own dictionary.
export function findUnit(data, name, code) {
  const rows = data.units;
  if (!rows) return;
  let index = indexes.get(rows);
  if (!index) {
    index = { codes: new Map(), labels: new Map() };
    for (const unit of rows) {
      index.codes.set(unit.code, unit);
      for (const alias of [unit.name, ...(unit.aliases ?? [])]) index.labels.set(key(alias), unit);
    }
    indexes.set(rows, index);
  }
  return index.codes.get(code) ?? index.labels.get(key(name));
}

export function itemUsesUnit(data, item, code) {
  return findUnit(data, item.unit, item.unitCode)?.code === code ||
    findUnit(data, item.purchaseUom)?.code === code ||
    findUnit(data, item.salesUom)?.code === code ||
    findUnit(data, item.weightUom)?.code === code ||
    item.uoms?.some((row) => findUnit(data, row.unit)?.code === code);
}

export function createUnitDesk({
  tr, E, I, btn, field, csv, dialog, canLeave, draw, refresh, farm, showItems, importUnits, toast,
}) {
  const byId = (id) => document.getElementById(id);
  const editor = () => byId('unit-form');
  const dirty = () => !!editor()?.dataset.dirty;
  const listURL = () => unitsInCategoryURL(filters.category);
  const createURL = () => filters.category ? listURL() + '&new=1' : '/units?new=1';
  const editURL = (code) => unitURL(code) + (filters.category ? '&category=' + encodeURIComponent(filters.category) : '');
  const currentURL = () => !editor() ? listURL() :
    editor().dataset.original ? editURL(editor().dataset.original) : createURL();
  const initial = () => ({ search: '', category: '', status: '', whole: '', sort: 'created', descending: false });
  let filters = initial();
  function reset(imported = 0) {
    filters = initial();
    filters.descending = imported > 0;
    directory.reset();
  }
  function matches(unit) {
    return (!filters.category || filters.category === unit.categoryCode) &&
      (!filters.status || String(+unit.enabled) === filters.status) &&
      (!filters.whole || String(+!!unit.wholeUnit) === filters.whole) &&
      (!filters.search || matchesSearch(filters.search, unitSearchFields(unit), unit.category));
  }
  function filtered() {
    const col = filters.sort;
    const compare = new Intl.Collator(document.documentElement.lang, { numeric: true, sensitivity: 'base' });
    return farm().units.filter(matches).sort((a, b) =>
      (filters.descending ? -1 : 1) * compare.compare(a[col] || '', b[col] || ''));
  }
  const categories = () => [...farm().unitCategories].sort((a, b) => a.name.localeCompare(b.name, document.documentElement.lang));
  const categoryName = () => farm().unitCategories.find((row) => row.code === filters.category)?.name ?? '';
  const directory = createUnitDirectory({
    tr, E, I, btn, prefix: 'unit', filtered, url: editURL,
    columns: () => [tr('اسم الوحدة'), tr('الحالة'), tr('الفئة'), tr('الرمز'), tr('الرمز المشترك'), tr('الكسور')],
    empty: () => tr('لا توجد وحدات قياس مطابقة'),
    cells(u, columns) {
      return `<td><span class="pill ${u.enabled ? 'enabled' : 'neutral'}">${u.enabled ? tr('مفعّلة') : tr('معطّلة')}</span>
        ${u.code === farm().defaultItemUnitCode ? `<span class="pill open">${tr('افتراضية للأصناف')}</span>` : ''}</td>
        <td data-label="${columns[2]}">${u.categoryCode ?
          `<a href="${categoryURL(u.categoryCode)}" data-action="category-edit" data-value="${E(u.categoryCode)}"><bdi>${E(u.category)}</bdi></a>` : '—'}</td>
        ${[u.symbol, u.commonCode, u.wholeUnit ? tr('أعداد صحيحة فقط') : tr('تقبل الكسور')]
          .map((v, i) => `<td data-label="${columns[i + 3]}"><bdi>${E(v || '—')}</bdi></td>`).join('')}`;
    },
  });
  const { icon, results, update, selectRows } = directory;
  function list() {
    const select = (name, title, options) => `<select id="unit-${name}" data-unit-filter="${name}" aria-label="${title}">
      ${options.map(([v, text]) => `<option value="${E(v)}" ${filters[name] === v ? 'selected' : ''}>${E(text)}</option>`).join('')}
    </select>`;
    return `<section class="item-desk item-directory unit-directory">
      <header class="item-heading">
        <h1>${tr('وحدات القياس')}</h1>
        <div class="actions">
          ${btn(tr('فئات وحدات القياس'), 'nav', 'unit-categories', '', 'categories')}
          ${btn(tr('معاملات التحويل'), 'nav', 'unit-conversions', '', 'convert')}
          ${btn(tr('حاسبة التحويل'), 'unit-calculator', '', '', 'calculator')}
          ${icon('reload', 'refresh', tr('تحديث القائمة'))}
          ${icon('export', 'download', tr('تصدير CSV'))}
          <div class="item-add">
            ${btn(tr('أضف وحدة قياس'), 'unit-add', '', 'primary', 'plus')}
            <details><summary aria-label="${tr('المزيد من الخيارات')}">${I('arrow')}</summary>
              <div>${btn(tr('النموذج الكامل'), 'unit-new', '', 'ghost', 'edit')}
                ${btn(tr('استيراد من جدول بيانات'), 'unit-import', '', 'ghost', 'upload')}</div>
            </details>
          </div>
        </div>
      </header>
      <div class="item-tools">
        <input type="search" id="unit-search" data-unit-filter="search" value="${E(filters.search)}" dir="auto"
          placeholder="${tr('اسم الوحدة أو الرمز')}" aria-label="${tr('اسم الوحدة أو الرمز')}">
        ${select('category', tr('الفئة'), [['', tr('الفئة')], ...categories().map((c) => [c.code, c.name])])}
        ${select('status', tr('الحالة'), [['', tr('كل الحالات')], ['1', tr('مفعّلة')], ['0', tr('معطّلة')]])}
        ${select('whole', tr('الكسور'), [['', tr('الكسور')], ['1', tr('أعداد صحيحة فقط')], ['0', tr('تقبل الكسور')]])}
        ${icon('clear', 'close', tr('مسح عوامل التصفية'))}
        <div class="item-sort">
          ${icon('direction', filters.descending ? 'sortDown' : 'sortUp', filters.descending ? tr('تنازلي') : tr('تصاعدي'))}
          ${select('sort', tr('ترتيب حسب'), [
            ['created', tr('تاريخ الإنشاء')], ['modified', tr('آخر تعديل')], ['name', tr('اسم الوحدة')], ['category', tr('الفئة')],
          ])}
        </div>
      </div>
      <div id="item-results">${results()}</div>
    </section>`;
  }

  const nameField = (unit, prefix = '') => field({
    id: prefix + 'unit-name', name: 'name', label: tr('اسم الوحدة'), value: unit.name, maxLength: 30, readOnly: unit.builtIn,
    help: unit.builtIn ? tr('اسم الوحدة المدمجة ثابت.') : '',
  });
  function categoryField(unit, fixed = false, prefix = '') {
    const input = field({
      id: prefix + 'unit-category-input', name: 'category', label: tr('الفئة'), value: unit.category, maxLength: 80,
      list: fixed ? undefined : prefix + 'unit-categories', readOnly: fixed, required: false,
    });
    if (fixed) return input;
    return `<div class="item-group-field">${input}
      <button type="button" class="btn icon-only" data-action="category-inline"
        title="${tr('أضف فئة')}" aria-label="${tr('أضف فئة')}">${I('plus')}</button>
      <datalist id="${prefix}unit-categories">${categories().map(({name}) => `<option value="${E(name)}"></option>`).join('')}</datalist>
    </div>`;
  }
  function fields(unit, fixedCategory = false, prefix = '') {
    const optional = (name, label, maxLength, extra = {}) =>
      field({ id: prefix + 'unit-' + name, name, label, value: unit[name], maxLength, required: false, ...extra });
    const check = (name, text, checked, help, attrs = '') => `<label class="item-check">
      <input type="checkbox" name="${name}" ${checked ? 'checked' : ''} ${attrs}>
      <span>${text}<small>${help}</small></span></label>`;
    return `<div class="item-pair">
      <div class="item-stack">
        ${nameField(unit, prefix)}
        ${optional('symbol', tr('الرمز'), 30)}
        ${optional('commonCode', tr('الرمز المشترك'), 3, { help: tr('رمز الوحدة وفق معيار UN/CEFACT، مثل KGM للكيلوجرام.') })}
        ${optional('description', tr('الوصف'), 2000, { type: 'textarea' })}
      </div>
      <div class="item-stack">
        ${categoryField(unit, fixedCategory, prefix)}
        ${check('enabled', tr('مفعّلة'), unit.enabled !== false, tr('عند التعطيل تبقى السجلات السابقة وتُمنع الحركات الجديدة بهذه الوحدة.'))}
        ${check('wholeUnit', tr('أعداد صحيحة فقط'), unit.wholeUnit, tr('امنع الكسور في الكمية المدخلة بهذه الوحدة، أو في الرصيد المحوّل إليها.'))}
        ${check('defaultForItems', tr('الوحدة الافتراضية للأصناف الجديدة'), unit.code && unit.code === farm().defaultItemUnitCode,
          tr('تظهر عند إضافة صنف جديد. تبقى الأعلاف بالكيلوجرام ولا تتغير الأصناف المحفوظة.'),
          `data-expected="${E(farm().defaultItemUnitCode)}" ${unit.enabled === false ? 'disabled' : ''}`)}
      </div>
    </div>`;
  }

  function linkedCategory(control) {
    if (control?.id === 'item-unit') return byId('item-unitCategory')?.value;
    if (control?.dataset.conversionFilter) return byId('conversion-category')?.value;
    return control?.form?.elements.categoryCode?.value;
  }
  function createLinked(control, query, options = {}) {
    if (control.disabled || control.readOnly) return;
    const categoryCode = options.base?.categoryCode ?? linkedCategory(control);
    if (control.form?.elements.categoryCode && !categoryCode) return;
    if (categoryCode && !farm().unitCategories.some((row) => row.code === categoryCode)) return;
    quick(control, query, options);
  }
  function quick(targetInput, query, { base, selected } = {}) {
    let target = byId('dialog');
    if (targetInput) {
      target = document.createElement('dialog');
      target.id = 'unit-overlay';
      target.className = 'dialog';
      target.addEventListener('close', () => target.remove(), { once: true });
      byId('dialog').after(target);
    } else target.reopen = () => quick();
    const prefix = targetInput && editor() ? 'linked-' : '';
    const categoryCode = base?.categoryCode ?? linkedCategory(targetInput);
    const name = targetInput?.tagName === 'INPUT' ? targetInput.value.trim() : '';
    const unit = {
      name: query?.trim() ?? (name && !findUnit(farm(), name) ? name : ''),
      category: categoryCode ? farm().unitCategories.find((c) => c.code === categoryCode).name :
        targetInput ? '' : categoryName(),
    };
    const factor = base ? field({
      name: 'linkedFactor', label: tr('معامل التحويل'), inputMode: 'decimal', maxLength: 30,
      help: tr('أدخل ما يعادل وحدة واحدة بوحدة {unit}. يسري هذا المعامل على جميع الأصناف.', { unit: base.name }),
    }) : '';
    dialog(base ? tr('أضف وحدة ومعامل تحويل عام') : tr('وحدة قياس جديدة'), '', `<form id="${targetInput ? 'unit-inline-form' : 'unit-quick'}" class="item-quick">
      <div class="item-stack">${nameField(unit, prefix)}${categoryField(unit, !!categoryCode, prefix)}</div>
      ${factor}
      <div class="form-error" role="alert"></div>
      <div class="form-foot">
        ${btn(tr('تعديل النموذج الكامل'), 'unit-full')}
        <button type="submit" class="btn primary">${tr('حفظ')}</button>
      </div></form>`, target);
    const form = target.querySelector('form');
    form.unitTarget = targetInput;
    form.unitBase = base;
    form.unitSelected = selected;
    focusDialogField(target.querySelector('[name=name]'));
  }
  function render() {
    const params = new URLSearchParams(location.search);
    const code = params.get('code');
    filters.category = params.get('category') || '';
    if (filters.category && !categoryName()) filters.category = '';
    if (!code && !params.has('new')) return list();
    const unit = code ? findUnit(farm(), '', code) : { category: categoryName() };
    if (!unit) return `<div class="empty"><strong>${tr('وحدة القياس غير موجودة')}</strong>${btn(tr('وحدات القياس'), 'unit-list')}</div>`;
    const uses = code ? farm().items.filter((x) => itemUsesUnit(farm(), x, code)).length : 0;
    return `<form id="unit-form" class="item-desk" data-original="${E(code)}" data-modified="${E(unit.modified)}">
      <header class="item-heading">
        <div class="item-crumbs">
          ${btn(tr('وحدات القياس'), 'unit-list', '', 'ghost')}<span>/</span>
          <h1><bdi>${E(unit.name || tr('وحدة قياس جديدة'))}</bdi></h1>
          <span class="pill open" id="unit-state" ${code ? 'hidden' : ''}>${tr('لم يتم الحفظ')}</span>
        </div>
        <div class="actions">
          ${code ? btn(tr('معاملات التحويل'), 'unit-conversions', code, '', 'convert') : ''}
          ${btn(tr('حاسبة التحويل'), 'unit-calculator', '', '', 'calculator')}
          ${uses ? btn(tr('الأصناف المرتبطة ({count})', { count: uses }), 'unit-items', code, '', 'box') : ''}
          <button class="btn primary" type="submit">${tr('حفظ')}</button>
        </div>
      </header>
      <div class="form-error" role="alert"></div>
      <section class="item-section"><div>${fields(unit)}</div></section>
    </form>`;
  }
  function markDirty() {
    editor().dataset.dirty = 'yes';
    byId('unit-state').hidden = false;
  }
  function input(el) {
    if (el.name === 'enabled' && el.form?.elements.defaultForItems) {
      const choice = el.form.elements.defaultForItems;
      choice.disabled = !el.checked;
      if (!el.checked) {
        choice.beforeDisable = choice.checked;
        choice.checked = false;
      } else choice.checked = choice.beforeDisable ?? false;
    }
    if (el.dataset.unitFilter) {
      filters[el.dataset.unitFilter] = el.value;
      if (el.dataset.unitFilter === 'category') history.replaceState(null, '', workspaceURL(listURL()));
      update();
    }
    if (el.form?.id === 'unit-form') markDirty();
  }
  function capture() {
    const form = dirty() ? editor() : document.querySelector('dialog[open] #unit-quick');
    if (!form) return;
    const modified = form.dataset.modified;
    const field = form.elements.category;
    const selected = categoryByName(farm(), field.value);
    return () => {
      const next = byId(form.id);
      if (!next) return;
      // Reusing the old label after a rename would create a second category.
      const category = selected && farm().unitCategories.find((row) => row.code === selected.code);
      if (category && category.name !== selected.name && next.elements.category.value === field.value)
        next.elements.category.value = category.name;
      if (next !== editor()) return;
      next.dataset.modified = modified;
      const choice = form.elements.defaultForItems;
      const restored = next.elements.defaultForItems;
      if (choice.checked !== choice.defaultChecked || choice.disabled) {
        restored.dataset.expected = choice.dataset.expected;
        restored.defaultChecked = choice.defaultChecked;
        restored.checked = choice.checked;
        restored.beforeDisable = choice.beforeDisable;
      } else restored.checked = restored.defaultChecked;
      restored.disabled = !next.elements.enabled.checked;
      markDirty();
    };
  }
  const value = (form) => unitValue(form, farm());

  function navigate(url) {
    pushPage(url);
    draw();
    window.scrollTo(0, 0);
  }
  async function action(button) {
    const menu = document.querySelector('.item-add details[open]');
    if (menu) menu.open = false;
    const code = button.dataset.value;
    switch (button.dataset.action) {
      case 'unit-add': return quick();
      case 'unit-inline': {
        const control = button.closest('.item-uom-row')?.querySelector('[name=altUnit]') ||
          button.form.elements.namedItem(code);
        return createLinked(control);
      }
      case 'unit-new': return navigate(createURL());
      case 'unit-full': {
        const form = button.form;
        const draft = value(form);
        if (form.unitTarget) {
          form.firstElementChild.outerHTML = fields(draft, form.elements.category.readOnly, editor() ? 'linked-' : '');
          button.remove();
          focusDialogField(form.querySelector('[name=symbol]'));
        } else {
          navigate(createURL());
          editor().elements.namedItem('name').value = draft.name;
          editor().elements.category.value = draft.category;
          if (draft.name || draft.category) markDirty();
        }
        return;
      }
      case 'unit-edit': return navigate(editURL(code));
      case 'unit-list':
        if (await canLeave()) navigate(listURL());
        return;
      case 'unit-items':
        if (await canLeave()) showItems(code);
        return;
      case 'unit-size':
        return directory.resize(code);
      case 'unit-more': return update(true);
      case 'unit-clear':
        reset();
        history.replaceState(null, '', listURL());
        return draw();
      case 'unit-direction':
        filters.descending = !filters.descending;
        directory.reset();
        return draw();
      case 'unit-reload': return refresh();
      case 'unit-import': return importUnits();
      case 'unit-export': {
        const rows = directory.exportRows();
        const { exportUnits } = await import('./unit-import.js');
        return exportUnits({ csv, tr }, rows);
      }
    }
  }
  async function submit(save, form) {
    form.inert = true;
    const unit = await saveUnit(save, form, farm());
    saved(form, unit);
  }

  function saved(form, record) {
    const { linkedConversion, defaultItemUnitCode, ...unit } = record;
    if (form.unitTarget) {
      if (defaultItemUnitCode !== undefined) farm().defaultItemUnitCode = defaultItemUnitCode;
      const control = form.unitTarget;
      farm().units = [...farm().units, unit];
      if (linkedConversion) farm().unitConversions = [...farm().unitConversions, linkedConversion];
      if (unit.categoryCode) addLinkedCategory(farm(), { code: unit.categoryCode, name: unit.category, used: true });
      form.closest('dialog').close();
      if (unit.enabled) {
        const label = [unit.symbol, unit.category].filter(Boolean).join(' · ');
        for (const list of document.querySelectorAll('datalist[id$="stock-units"], datalist[id$="weight-units"]'))
          list.append(new Option(label, unit.name));
        for (const filter of document.querySelectorAll('#item-unit, #conversion-from, #conversion-to')) {
          const category = linkedCategory(filter);
          if (filter !== control && (!category || unit.categoryCode === category)) filter.add(new Option(unit.name, unit.code));
        }
        if (form.unitSelected) return form.unitSelected(control, unit);
        if (control.tagName === 'SELECT') {
          control.add(new Option(unit.name, unit.code));
          control.value = unit.code;
        } else control.value = unit.name;
        control.dispatchEvent(new Event('input', { bubbles: true }));
        if (control.id === 'calculator-from') control.dispatchEvent(new Event('change', { bubbles: true }));
      } else toast(tr('حُفظت الوحدة معطّلة. فعّلها قبل ربطها بصنف.'));
      focusDialogField(control);
      return;
    }
    if (!matches(unit)) reset();
    directory.reset(unit.code);
    if (form.id === 'unit-form') {
      delete form.dataset.dirty;
      history.replaceState(null, '', editURL(unit.code));
    } else history.replaceState(null, '', listURL());
  }
  function calculatorPreset() {
    return { fromCode: editor()?.dataset.original, categoryCode: filters.category };
  }
  return {
    submit, importRow: importUnitRow,
    render, mounted: directory.mounted, dirty, reset, capture, input, currentURL, selectRows, action,
    value, saved, calculatorPreset, createLinked,
  };
}
