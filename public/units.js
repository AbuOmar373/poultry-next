import { createUnitDirectory } from './unit-directory.js';
import { categoryByName, categoryURL, unitsInCategoryURL } from './unit-categories.js';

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
  tr, E, I, btn, field, csv, dialog, draw, refresh, farm, showItems, importUnits, toast,
}) {
  const byId = (id) => document.getElementById(id);
  const editor = () => byId('unit-form');
  const dirty = () => !!editor()?.dataset.dirty;
  const canLeave = () => !dirty() || window.confirm(tr('مغادرة النموذج وتجاهل التغييرات غير المحفوظة؟'));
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
    const q = key(filters.search);
    return (!q || [unit.name, unit.symbol, unit.commonCode, ...(unit.aliases ?? [])].some((s) => key(s).includes(q))) &&
      (!filters.category || filters.category === unit.categoryCode) &&
      (!filters.status || String(+unit.enabled) === filters.status) &&
      (!filters.whole || String(+!!unit.wholeUnit) === filters.whole);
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
      return `<td><span class="pill ${u.enabled ? 'enabled' : 'neutral'}">${u.enabled ? tr('مفعّلة') : tr('معطّلة')}</span></td>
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

  const nameField = (unit) => field({
    id: 'unit-name', name: 'name', label: tr('اسم الوحدة'), value: unit.name, maxLength: 30, readOnly: unit.builtIn,
    help: unit.builtIn ? tr('اسم الوحدة المدمجة ثابت.') : '',
  });
  function categoryField(unit, standalone = false, fixed = false) {
    const input = field({
      id: 'unit-category-input', name: 'category', label: tr('الفئة'), value: unit.category, maxLength: 80,
      list: fixed ? undefined : 'unit-categories', readOnly: fixed, required: false,
    });
    if (fixed) return input;
    return `<div class="item-group-field">${input}
      ${standalone ? `<a id="unit-open-category" class="btn icon-only" data-action="category-edit" hidden
        title="${tr('فتح الفئة')}" aria-label="${tr('فتح الفئة')}">${I('categories')}</a>` : ''}
      <button type="button" class="btn icon-only" data-action="category-inline"
        title="${tr('أضف فئة')}" aria-label="${tr('أضف فئة')}">${I('plus')}</button>
      <datalist id="unit-categories">${categories().map(({name}) => `<option value="${E(name)}"></option>`).join('')}</datalist>
    </div>`;
  }
  function syncCategoryLink() {
    const link = byId('unit-open-category');
    if (!link) return;
    const category = categoryByName(farm(), editor().elements.category.value);
    link.hidden = !category;
    if (category) {
      link.dataset.value = category.code;
      link.href = categoryURL(category.code);
    }
  }
  function mounted() {
    directory.mounted();
    syncCategoryLink();
  }
  function fields(unit, standalone = false, fixedCategory = false) {
    const optional = (name, label, maxLength, extra = {}) =>
      field({ id: 'unit-' + name, name, label, value: unit[name], maxLength, required: false, ...extra });
    const check = (name, text, checked, help) => `<label class="item-check">
      <input type="checkbox" name="${name}" ${checked ? 'checked' : ''}>
      <span>${text}<small>${help}</small></span></label>`;
    return `<div class="item-pair">
      <div class="item-stack">
        ${nameField(unit)}
        ${optional('symbol', tr('الرمز'), 30)}
        ${optional('commonCode', tr('الرمز المشترك'), 3, { help: tr('رمز الوحدة وفق معيار UN/CEFACT، مثل KGM للكيلوجرام.') })}
        ${optional('description', tr('الوصف'), 2000, { type: 'textarea' })}
      </div>
      <div class="item-stack">
        ${categoryField(unit, standalone, fixedCategory)}
        ${check('enabled', tr('مفعّلة'), unit.enabled !== false, tr('عند التعطيل تبقى السجلات السابقة وتُمنع الحركات الجديدة بهذه الوحدة.'))}
        ${check('wholeUnit', tr('أعداد صحيحة فقط'), unit.wholeUnit, tr('امنع الكسور في الكمية المدخلة بهذه الوحدة، أو في الرصيد المحوّل إليها.'))}
      </div>
    </div>`;
  }

  function quick(targetInput) {
    let target = byId('dialog');
    if (targetInput) {
      target = document.createElement('dialog');
      target.id = 'unit-overlay';
      target.className = 'dialog';
      target.addEventListener('close', () => target.remove(), { once: true });
      byId('dialog').after(target);
    } else target.reopen = () => quick();
    const categoryCode = targetInput?.form.elements.categoryCode?.value;
    const name = categoryCode ? '' : targetInput?.value.trim();
    const unit = {
      name: name && !findUnit(farm(), name) ? name : '',
      category: categoryCode ? farm().unitCategories.find((c) => c.code === categoryCode).name :
        targetInput ? '' : categoryName(),
    };
    dialog(tr('وحدة قياس جديدة'), '', `<form id="${targetInput ? 'unit-inline-form' : 'unit-quick'}" class="item-quick">
      <div class="item-stack">${nameField(unit)}${categoryField(unit, false, !!categoryCode)}</div>
      <div class="form-error" role="alert"></div>
      <div class="form-foot">
        ${btn(tr('تعديل النموذج الكامل'), 'unit-full')}
        <button type="submit" class="btn primary">${tr('حفظ')}</button>
      </div></form>`, target);
    target.querySelector('form').unitTarget = targetInput;
    target.querySelector('[name=name]').focus();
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
          ${uses ? btn(tr('الأصناف المرتبطة ({count})', { count: uses }), 'unit-items', code, '', 'box') : ''}
          <button class="btn primary" type="submit">${tr('حفظ')}</button>
        </div>
      </header>
      <div class="form-error" role="alert"></div>
      <section class="item-section"><div>${fields(unit, true)}</div></section>
    </form>`;
  }
  function markDirty() {
    editor().dataset.dirty = 'yes';
    byId('unit-state').hidden = false;
  }
  function input(el) {
    if (el.dataset.unitFilter) {
      filters[el.dataset.unitFilter] = el.value;
      if (el.dataset.unitFilter === 'category') history.replaceState(null, '', listURL());
      update();
    }
    if (el.form?.id === 'unit-form') {
      if (el.name === 'category') syncCategoryLink();
      markDirty();
    }
  }
  function capture() {
    if (!dirty()) return;
    const modified = editor().dataset.modified;
    return () => {
      if (!editor()) return;
      editor().dataset.modified = modified;
      syncCategoryLink();
      markDirty();
    };
  }
  function value(form) {
    const unit = Object.fromEntries(new FormData(form));
    unit.categoryCode = categoryByName(farm(), unit.category)?.code;
    unit.enabled = form.elements.enabled?.checked ?? true;
    unit.wholeUnit = !!form.elements.wholeUnit?.checked;
    if (form.dataset.original) unit.modified = form.dataset.modified;
    return unit;
  }

  function navigate(url) {
    history.pushState(null, '', url);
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
        return quick(control);
      }
      case 'unit-new': return navigate(createURL());
      case 'unit-full': {
        const form = button.form;
        const draft = value(form);
        if (form.unitTarget) {
          form.firstElementChild.outerHTML = fields(draft, false, !!form.unitTarget.form.elements.categoryCode);
          button.remove();
          form.querySelector('[name=symbol]').focus();
        } else {
          navigate(createURL());
          editor().elements.namedItem('name').value = draft.name;
          editor().elements.category.value = draft.category;
          syncCategoryLink();
          if (draft.name || draft.category) markDirty();
        }
        return;
      }
      case 'unit-edit': return navigate(editURL(code));
      case 'unit-list':
        if (canLeave()) navigate(listURL());
        return;
      case 'unit-items':
        if (canLeave()) showItems(code);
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
        const { exportUnits } = await import('/unit-import.js');
        return exportUnits({ csv, tr }, rows);
      }
    }
  }
  function saved(form, unit) {
    if (form.unitTarget) {
      const control = form.unitTarget;
      farm().units = [...farm().units, unit];
      form.closest('dialog').close();
      if (unit.enabled) {
        if (control.tagName === 'SELECT') {
          control.add(new Option(unit.name, unit.code));
          control.value = unit.code;
        } else {
          const label = [unit.symbol, unit.category].filter(Boolean).join(' · ');
          for (const id of ['stock-units', 'weight-units']) byId(id)?.append(new Option(label, unit.name));
          control.value = unit.name;
        }
        control.dispatchEvent(new Event('input', { bubbles: true }));
      } else toast(tr('حُفظت الوحدة معطّلة. فعّلها قبل ربطها بصنف.'));
      control.focus();
      return;
    }
    if (!matches(unit)) reset();
    directory.reset(unit.code);
    if (form.id === 'unit-form') {
      delete form.dataset.dirty;
      history.replaceState(null, '', editURL(unit.code));
    } else history.replaceState(null, '', listURL());
  }
  return { render, mounted, canLeave, dirty, reset, capture, input, currentURL, selectRows, action, value, saved };
}
