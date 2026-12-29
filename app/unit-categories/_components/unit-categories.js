import { pushPage } from '../../_client/mobile-back.js';
import { focusDialogField } from '../../../public/dialog-focus.js';
import { saveUnitCategory, categoryByName } from '../_api/unit-categories.js';
import { createUnitDirectory } from '../../units/_components/unit-directory.js';
import { matchesSearch } from '../../../public/search-text.js';

export const isCategoriesPath = () => /^\/unit-categories\/?$/.test(location.pathname);
export const categoryURL = (code) => '/unit-categories?code=' + encodeURIComponent(code);
export const unitsInCategoryURL = (code) => '/units' + (code ? '?category=' + encodeURIComponent(code) : '');

export { categoryByName };

// A category can be created explicitly or by saving a unit with a new
// category name. Update the controls underneath the modal without a redraw.
export function addLinkedCategory(data, category) {
  if (data.unitCategories.some((row) => row.code === category.code)) return;
  data.unitCategories = [...data.unitCategories, category];
  for (const list of document.querySelectorAll('datalist[id$="unit-categories"]'))
    list.append(new Option(category.name, category.name));
  for (const select of document.querySelectorAll('#unit-category, #item-unitCategory, #conversion-category, select[name=categoryCode]'))
    select.add(new Option(category.name, category.code));
}

export function createCategoryDesk({ tr, E, I, btn, field, csv, dialog, canLeave, draw, refresh, farm, showUnits, showItems }) {
  const byId = (id) => document.getElementById(id);
  const editor = () => byId('category-form');
  const get = (code) => farm().unitCategories.find((row) => row.code === code);
  const dirty = () => !!editor()?.dataset.dirty;
  const currentURL = () => !editor() ? '/unit-categories' :
    editor().dataset.original ? categoryURL(editor().dataset.original) : '/unit-categories?new=1';

  const initial = () => ({ search: '', usage: '', sort: 'created', descending: true });
  let filters = initial();
  function reset() {
    filters = initial();
    directory.reset();
  }
  function matches(category) {
    return matchesSearch(filters.search, category.name, category.code) &&
      (!filters.usage || Boolean(category.used) === (filters.usage === 'used'));
  }
  function filtered() {
    const collator = new Intl.Collator(document.documentElement.lang, { numeric: true, sensitivity: 'base' });
    const key = filters.sort;
    const rows = farm().unitCategories.filter(matches);
    // Standard categories have no creation timestamp. Keep their setup order for ties.
    if (filters.descending) rows.reverse();
    return rows.sort((a, b) => (filters.descending ? -1 : 1) * collator.compare(a[key] || '', b[key] || ''));
  }
  let indexedUnits;
  const unitsByCategory = new Map();
  function linkedUnits(code) {
    // A refresh or an inline addition replaces the catalog array.
    if (indexedUnits !== farm().units) {
      indexedUnits = farm().units;
      unitsByCategory.clear();
      for (const unit of indexedUnits) {
        if (!unitsByCategory.has(unit.categoryCode)) unitsByCategory.set(unit.categoryCode, []);
        unitsByCategory.get(unit.categoryCode).push(unit);
      }
    }
    return unitsByCategory.get(code) ?? [];
  }
  function unitLink(code, label) {
    return `<a href="${unitsInCategoryURL(code)}" data-action="category-units" data-value="${E(code)}">${E(label)}</a>`;
  }
  const directory = createUnitDirectory({
    prefix: 'category', tr, E, I, btn, filtered, url: categoryURL,
    columns: () => [tr('اسم الفئة'), tr('عدد الوحدات'), tr('وحدات القياس')],
    empty: () => tr('لا توجد فئات مطابقة'),
    cells(category, titles) {
      const units = linkedUnits(category.code);
      const names = units.slice(0, 3).map((unit) => `<bdi>${E(unit.name)}</bdi>`).join(' · ');
      return `<td>${unitLink(category.code, units.length)}</td>
        <td data-label="${titles[2]}">${names || '—'}${units.length > 3 ? ' …' : ''}</td>`;
    },
  });
  function list() {
    const { icon } = directory;
    const select = (key, title, values) => `<select data-category-filter="${key}" id="category-${key}" aria-label="${title}">
      ${values.map(([id, name]) => `<option value="${id}" ${id === filters[key] ? 'selected' : ''}>${name}</option>`).join('')}
    </select>`;
    return `<section class="item-desk item-directory category-directory">
      <header class="item-heading">
        <h1>${tr('فئات وحدات القياس')}</h1>
        <div class="actions">
          ${btn(tr('وحدات القياس'), 'nav', 'units', '', 'ruler')}
          ${icon('reload', 'refresh', tr('تحديث القائمة'))}
          ${icon('export', 'download', tr('تصدير CSV'))}
          ${btn(tr('أضف فئة'), 'category-add', '', 'primary', 'plus')}
        </div>
      </header>
      <div class="item-tools">
        <input type="search" dir="auto" data-category-filter="search" id="category-search" value="${E(filters.search)}"
          placeholder="${tr('اسم الفئة')}" aria-label="${tr('اسم الفئة')}">
        ${select('usage', tr('ارتباط الفئة بالوحدات'), [
          ['', tr('كل الفئات')], ['used', tr('مرتبطة بوحدات')], ['unused', tr('بدون وحدات')],
        ])}
        ${icon('clear', 'close', tr('مسح عوامل التصفية'))}
        <div class="item-sort">
          ${icon('direction', filters.descending ? 'sortDown' : 'sortUp', filters.descending ? tr('تنازلي') : tr('تصاعدي'))}
          ${select('sort', tr('ترتيب حسب'), [
            ['created', tr('تاريخ الإنشاء')], ['modified', tr('آخر تعديل')], ['name', tr('اسم الفئة')],
          ])}
        </div>
      </div>
      <div id="item-results">${directory.results()}</div>
    </section>`;
  }

  function nameField(name, readOnly = false, rename = false) {
    return field({
      id: rename ? 'category-new-name' : 'category-name', name: 'name',
      label: rename ? tr('الاسم الجديد') : tr('اسم الفئة'), maxLength: 80, value: name, readOnly,
    });
  }
  function quick({ targetInput, original, query } = {}) {
    let target = byId('dialog');
    let id = original ? 'category-rename-form' : 'category-quick';
    if (targetInput) {
      id = 'category-inline-form';
      target = document.createElement('dialog');
      target.id = 'category-overlay';
      target.className = 'dialog';
      target.addEventListener('close', () => target.remove(), { once: true });
      byId('dialog').after(target);
    } else target.reopen = () => quick({ original });
    const typed = targetInput?.tagName === 'SELECT' ? '' : targetInput?.value.trim() || '';
    const name = original?.name ?? query?.trim() ?? (categoryByName(farm(), typed) ? '' : typed);
    dialog(original ? tr('إعادة تسمية الفئة') : tr('فئة وحدة قياس جديدة'), '',
      `<form id="${id}" class="item-quick" data-original="${E(original?.code)}" data-modified="${E(original?.modified)}">
        ${nameField(name, false, !!original)}
        <div class="form-error" role="alert"></div>
        <div class="form-foot">
          ${original || targetInput ? btn(tr('رجوع'), 'close-dialog') : btn(tr('تعديل النموذج الكامل'), 'category-full')}
          <button type="submit" class="btn primary">${original ? tr('إعادة تسمية') : tr('حفظ')}</button>
        </div>
      </form>`, target);
    const form = target.querySelector('form');
    form.categoryTarget = targetInput;
    focusDialogField(form.elements.namedItem('name'), { select: true });
  }
  function createLinked(control, query) {
    if (control.disabled || control.readOnly) return;
    quick({ targetInput: control, query });
  }
  function render() {
    const params = new URLSearchParams(location.search);
    const code = params.get('code');
    if (!code && !params.has('new')) return list();
    const category = code ? get(code) : {};
    if (!category) return `<div class="empty"><strong>${tr('الفئة غير موجودة')}</strong>${btn(tr('فئات وحدات القياس'), 'category-list')}</div>`;
    const units = code ? linkedUnits(code) : [];
    return `<form id="category-form" class="item-desk" data-original="${E(code)}" data-modified="${E(category.modified)}">
      <header class="item-heading">
        <div class="item-crumbs">
          ${btn(tr('فئات وحدات القياس'), 'category-list', '', 'ghost')}<span>/</span>
          <h1><bdi>${E(category.name || tr('فئة وحدة قياس جديدة'))}</bdi></h1>
          ${code ? '' : `<span class="pill open">${tr('لم يتم الحفظ')}</span>`}
        </div>
        <div class="actions">${code ?
          btn(tr('إعادة تسمية'), 'category-rename', code, '', 'edit') + btn(tr('أضف فئة'), 'category-add', '', 'primary', 'plus') :
          `<button type="submit" class="btn primary">${tr('حفظ')}</button>`}
        </div>
      </header>
      <div class="form-error" role="alert"></div>
      <section class="item-section"><div class="form-grid">${nameField(category.name, !!code)}</div></section>
      ${code ? `<section class="item-section"><div>
        <h2>${tr('وحدات القياس')}</h2>
        <div class="actions">
          ${btn(tr('الوحدات المرتبطة ({count})', { count: units.length }), 'category-units', code, '', 'ruler')}
          ${btn(tr('أضف وحدة قياس'), 'category-new-unit', code, '', 'plus')}
          ${btn(tr('معاملات التحويل'), 'category-conversions', code, '', 'convert')}
          ${units.length ? btn(tr('الأصناف'), 'category-items', code, 'ghost', 'box') : ''}
        </div>
        <div class="category-units">${units.map((unit) =>
          `<a href="/units?code=${encodeURIComponent(unit.code)}" data-action="unit-edit" data-value="${E(unit.code)}"><bdi>${E(unit.name)}</bdi></a>`).join('')}</div>
      </div></section>` : ''}
    </form>`;
  }

  function input(el) {
    if (el.dataset.categoryFilter) {
      filters[el.dataset.categoryFilter] = el.value;
      directory.update();
    }
    if (el.form?.id === 'category-form') el.form.dataset.dirty = 'yes';
  }
  function navigate(url) {
    pushPage(url);
    draw();
    window.scrollTo(0, 0);
  }
  async function action(button) {
    const code = button.dataset.value;
    switch (button.dataset.action) {
      case 'category-add': return quick();
      case 'category-inline': return createLinked(button.form.elements.category ?? button.form.elements.categoryCode);
      case 'category-full': {
        const text = button.form.elements.namedItem('name').value;
        navigate('/unit-categories?new=1');
        const control = editor().elements.namedItem('name');
        control.value = text;
        if (text) editor().dataset.dirty = 'yes';
        control.focus();
        return;
      }
      case 'category-edit': return navigate(categoryURL(code));
      case 'category-rename': return quick({ original: get(code) });
      case 'category-list':
        if (await canLeave()) navigate('/unit-categories');
        return;
      case 'category-units': return showUnits(code);
      case 'category-new-unit': return showUnits(code, true);
      case 'category-items': return showItems(code);
      case 'category-size': return directory.resize(code);
      case 'category-more': return directory.update(true);
      case 'category-clear':
        reset();
        return draw();
      case 'category-direction':
        filters.descending = !filters.descending;
        directory.reset();
        return draw();
      case 'category-reload': return refresh();
      case 'category-export':
        return csv('unit-categories', [tr('اسم الفئة'), tr('عدد الوحدات')],
          directory.exportRows().map((row) => [row.name, linkedUnits(row.code).length]));
    }
  }
  async function submit(save, form, raw) {
    form.inert = true;
    const category = await saveUnitCategory(save, form, raw);
    saved(form, category);
  }

  function saved(form, category) {
    if (form.categoryTarget) {
      const control = form.categoryTarget;
      addLinkedCategory(farm(), category);
      form.closest('dialog').close();
      control.value = control.tagName === 'SELECT' ? category.code : category.name;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      focusDialogField(control);
      return;
    }
    if (!matches(category)) reset();
    directory.reset(category.code);
    if (editor()) {
      delete editor().dataset.dirty;
      history.replaceState(null, '', categoryURL(category.code));
    }
  }
  return {
    submit,
    render, mounted: directory.mounted, selectRows: directory.selectRows, dirty,
    reset, currentURL, input, action, saved, createLinked,
  };
}
