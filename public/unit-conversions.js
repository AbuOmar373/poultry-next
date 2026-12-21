import { createUnitDirectory } from './unit-directory.js';
import { conversionValue, requiresFormula, scaledFactor } from './conversion-factors.js';
import { categoryURL } from './unit-categories.js';
import { findUnit, unitURL } from './units.js';

export const isConversionsPath = () => /^\/unit-conversions\/?$/.test(location.pathname);
const path = '/unit-conversions';
const readOnly = (row) => row?.referenceOnly === 'identity' || row?.referenceOnly === 'formula';

function normalizeNumber(text) {
  return text.trim().replace(/[٠-٩۰-۹०-९]/gu, (digit) => {
    const zero = digit >= '०' ? '०' : digit >= '۰' ? '۰' : '٠';
    return digit.charCodeAt(0) - zero.charCodeAt(0);
  }).replace('٫', '.').replace(/^\./, '0.');
}

export function createConversionDesk({ tr, E, I, btn, field, dialog, csv, draw, refresh, farm }) {
  const editor = () => document.getElementById('conversion-form');
  const dirty = () => !!editor()?.dataset.dirty;
  const canLeave = () => !dirty() || window.confirm(tr('مغادرة النموذج وتجاهل التغييرات غير المحفوظة؟'));
  const unit = (code) => findUnit(farm(), '', code);
  const category = (code) => farm().unitCategories.find((row) => row.code === code);
  const get = (code) => farm().unitConversions.find((row) => row.code === code);
  const initial = () => ({ search: '', category: '', unit: '', from: '', to: '', sort: 'created', descending: true });
  let filters = initial();
  function reset() {
    filters = initial();
    directory.reset();
  }
  function url(code) {
    const params = new URLSearchParams();
    if (code === '') params.set('new', '1');
    else if (code) params.set('code', code);
    for (const key of ['unit', 'category', 'from', 'to']) if (filters[key]) params.set(key, filters[key]);
    return path + (params.size ? '?' + params : '');
  }
  const currentURL = () => url(editor()?.dataset.original);
  function readFilters(params) {
    filters.category = category(params.get('category'))?.code ?? '';
    for (const key of ['unit', 'from', 'to']) filters[key] = unit(params.get(key))?.code ?? '';
  }
  function matches(row) {
    const term = filters.search.trim().toLowerCase();
    return (!filters.category || row.categoryCode === filters.category) &&
      (!filters.from || row.fromCode === filters.from) && (!filters.to || row.toCode === filters.to) &&
      (!filters.unit || row.fromCode === filters.unit || row.toCode === filters.unit) &&
      (!term || [row.code, row.category, row.from, row.to, row.value,
        ...(unit(row.fromCode)?.aliases ?? []), ...(unit(row.toCode)?.aliases ?? [])]
        .some((s) => s.toLowerCase().includes(term)));
  }
  function describe(row) {
    return {
      ...row, name: row.code, category: category(row.categoryCode)?.name ?? '',
      from: unit(row.fromCode)?.name ?? '', to: unit(row.toCode)?.name ?? '',
    };
  }
  function filtered() {
    const collator = new Intl.Collator(document.documentElement.lang, { numeric: true, sensitivity: 'base' });
    const key = filters.sort;
    return farm().unitConversions.map(describe).filter(matches).sort((a, b) => {
      const order = key === 'value' ? Number((scaledFactor(a.value) ?? 0n) - (scaledFactor(b.value) ?? 0n))
        : collator.compare(a[key], b[key]);
      return (filters.descending ? -1 : 1) * (order || collator.compare(a.code, b.code));
    });
  }
  const columns = () => [tr('المعرّف'), tr('الفئة'), tr('من'), tr('إلى'), tr('القيمة')];
  const link = (kind, code, name) =>
    `<a href="${kind === 'unit' ? unitURL(code) : categoryURL(code)}" data-action="${kind}-edit" data-value="${E(code)}"><bdi>${E(name)}</bdi></a>`;
  const directory = createUnitDirectory({
    prefix: 'conversion', tr, E, I, btn, filtered, columns, url,
    empty: () => tr('لا توجد معاملات تحويل مطابقة'),
    cells(row, titles) {
      return `<td data-label="${titles[1]}">${link('category', row.categoryCode, row.category)}</td>
        <td data-label="${titles[2]}">${link('unit', row.fromCode, row.from)}</td>
        <td data-label="${titles[3]}">${link('unit', row.toCode, row.to)}</td>
        <td data-label="${titles[4]}"><bdi class="num">${E(row.value)}</bdi>
          ${row.referenceOnly ? `<span class="pill">${tr('مرجعي')}</span>` : ''}</td>`;
    },
  });
  function choices(rows) {
    const collator = new Intl.Collator(document.documentElement.lang, { numeric: true });
    return rows.map(({ code, name }) => [code, name]).sort((a, b) => collator.compare(a[1], b[1]));
  }
  function list() {
    const { icon } = directory;
    const units = choices(farm().units.filter((row) => !filters.category || row.categoryCode === filters.category));
    const select = (key, label, values) =>
      `<select id="conversion-${key}" data-conversion-filter="${key}" aria-label="${E(label)}">
        ${values.map(([code, name]) => `<option value="${E(code)}" ${filters[key] === code ? 'selected' : ''}>${E(name)}</option>`).join('')}
      </select>`;
    return `<section class="item-desk item-directory conversion-directory">
      <header class="item-heading">
        <h1>${tr('معاملات التحويل بين وحدات القياس')}</h1>
        <div class="actions">
          ${btn(tr('وحدات القياس'), 'nav', 'units', '', 'ruler')}
          ${icon('reload', 'refresh', tr('تحديث القائمة'))}
          ${icon('export', 'download', tr('تصدير CSV'))}
          ${btn(tr('أضف معامل تحويل'), 'conversion-add', '', 'primary', 'plus')}
        </div>
      </header>
      <div class="item-tools">
        <input type="search" dir="auto" data-conversion-filter="search" id="conversion-search" value="${E(filters.search)}"
          aria-label="${tr('المعرّف أو الوحدة')}" placeholder="${tr('المعرّف أو الوحدة')}">
        ${select('category', tr('الفئة'), [['', tr('الفئة')], ...choices(farm().unitCategories)])}
        ${select('from', tr('من'), [['', tr('من')], ...units])}
        ${select('to', tr('إلى'), [['', tr('إلى')], ...units])}
        ${icon('clear', 'close', tr('مسح عوامل التصفية'))}
        <div class="item-sort">
          ${icon('direction', filters.descending ? 'sortDown' : 'sortUp', filters.descending ? tr('تنازلي') : tr('تصاعدي'))}
          ${select('sort', tr('ترتيب حسب'), [
            ['created', tr('تاريخ الإنشاء')], ['modified', tr('آخر تعديل')], ['name', tr('المعرّف')],
            ['category', tr('الفئة')], ['from', tr('من')], ['to', tr('إلى')], ['value', tr('القيمة')],
          ])}
        </div>
        ${filters.unit ? btn(tr('من أو إلى {unit}', { unit: unit(filters.unit).name }), 'conversion-unscope', '', 'small', 'close') : ''}
      </div>
      <div id="item-results">${directory.results()}</div>
    </section>`;
  }

  function draft() {
    const from = unit(filters.from || filters.unit);
    const to = unit(filters.to);
    const categoryCode = filters.category || from?.categoryCode || to?.categoryCode || '';
    return {
      categoryCode, fromCode: from?.enabled && from.categoryCode === categoryCode ? from.code : '',
      toCode: to?.enabled && to.categoryCode === categoryCode ? to.code : '',
    };
  }
  function fields(record, quick) {
    const select = (name, label, options) => {
      const isCategory = name === 'categoryCode';
      const add = isCategory ? tr('أضف فئة') : tr('أضف وحدة قياس');
      return `<div class="item-group-field">
        ${field({ id: 'conversion-' + name, name, label, options, value: record[name] })}
        <button type="button" class="btn icon-only" data-action="${isCategory ? 'category-inline' : 'unit-inline'}"
          data-value="${name}" aria-label="${add}" title="${add}">${I('plus')}</button>
      </div>`;
    };
    return `<div class="conversion-fields ${quick ? 'item-stack' : ''}">
      ${select('categoryCode', tr('الفئة'), choices(farm().unitCategories))}
      <div class="conversion-pair">
        ${select('fromCode', tr('من'), [])}
        ${select('toCode', tr('إلى'), [])}
      </div>
      ${field({ name: 'value', id: 'conversion-value', label: tr('القيمة'), inputMode: 'decimal',
        value: record.value, maxLength: 24, help: readOnly(record) ? '' : tr('أدخل ما يعادل وحدة واحدة من المصدر بوحدة الوجهة.') })}
      <output class="conversion-equivalent" aria-live="polite"></output>
    </div>`;
  }
  function updateChoices(form, selected) {
    const { categoryCode, fromCode, toCode } = form.elements;
    const category = categoryCode.value;
    const items = form.querySelector('#conversion-items');
    if (items) {
      items.hidden = !category;
      items.href = '/items?disabled=all&unitCategory=' + encodeURIComponent(category);
    }
    const original = get(form.dataset.original);
    const eligible = farm().units.filter((u) => category && u.categoryCode === category &&
      (u.enabled || u.code === original?.fromCode || u.code === original?.toCode));
    const options = choices(eligible);
    for (const control of [fromCode, toCode]) {
      const code = selected?.[control.name] ?? control.value;
      control.replaceChildren(new Option(tr('— اختر —'), ''));
      for (const [value, name] of options) control.add(new Option(name, value));
      control.value = options.some(([id]) => id === code) ? code : '';
      control.disabled = !category;
      control.closest('.item-group-field').querySelector('button').disabled = !category;
    }
    preview(form);
  }
  function preview(form) {
    const { fromCode, toCode, value } = form.elements;
    const from = unit(fromCode.value);
    const to = unit(toCode.value);
    const number = normalizeNumber(value.value);
    const output = form.querySelector('.conversion-equivalent');
    const original = get(form.dataset.original);
    if (readOnly(original)) {
      for (const control of form.querySelectorAll('.conversion-fields :is(input, select, button)')) control.disabled = true;
      output.textContent = original.referenceOnly === 'identity'
        ? tr('تحويل الوحدة إلى نفسها يساوي 1 دائمًا.')
        : tr('يتطلب هذا التحويل معادلة خاصة. تُعرض قيمة ERPNext للرجوع إليها فقط ولا تُستخدم في حركات المخزون.');
      return;
    }
    const duplicate = from && to && farm().unitConversions.some((row) =>
      row.code !== form.dataset.original && ((row.fromCode === from.code && row.toCode === to.code) ||
        (row.fromCode === to.code && row.toCode === from.code)));
    const pairError = from && from === to ? tr('اختر وحدتين مختلفتين.') :
      from && to && requiresFormula(from.code, to.code) ? tr('يتطلب هذا التحويل معادلة خاصة ولا يقبل معاملًا ثابتًا.') :
      duplicate ? tr('يوجد معامل تحويل بين هاتين الوحدتين بالفعل.') :
      from?.enabled === false || to?.enabled === false ? tr('اختر وحدات قياس مفعّلة.') : '';
    const valueError = original?.referenceOnly === 'zero' && number === '0'
      ? tr('القيمة المسجلة في ERPNext صفر. أدخل معاملًا صحيحًا لتفعيل التحويل في المخزون.')
      : value.value && !conversionValue(number)
        ? tr('أدخل معاملًا أكبر من صفر وحتى مليار، بتسع منازل عشرية كحد أقصى.') : '';
    toCode.setCustomValidity(pairError);
    value.setCustomValidity(valueError);
    output.classList.toggle('bad', !!(pairError || valueError));
    output.textContent = pairError || valueError;
    if (!output.textContent && from && to && number)
      output.innerHTML = `<bdi>1 ${E(from.name)}</bdi> = <bdi>${E(number)} ${E(to.name)}</bdi>`;
    form.querySelector('.form-error').textContent = '';
  }
  function quick() {
    const target = document.getElementById('dialog');
    target.reopen = quick;
    const record = draft();
    dialog(tr('معامل تحويل جديد'), '',
      `<form class="item-quick" id="conversion-quick">
        ${fields(record, true)}
        <div class="form-error" role="alert"></div>
        <div class="form-foot">
          ${btn(tr('تعديل النموذج الكامل'), 'conversion-full')}
          <button type="submit" class="btn primary">${tr('حفظ')}</button>
        </div>
      </form>`, target);
    const form = target.querySelector('form');
    updateChoices(form, record);
    form.elements.categoryCode.focus();
  }
  function render() {
    const params = new URLSearchParams(location.search);
    readFilters(params);
    const code = params.get('code');
    if (!code && !params.has('new')) return list();
    const record = code ? get(code) : draft();
    if (!record) return `<div class="empty"><strong>${tr('معامل التحويل غير موجود')}</strong>
      ${btn(tr('معاملات التحويل'), 'conversion-list')}</div>`;
    return `<form id="conversion-form" class="item-desk" data-original="${E(code)}" data-modified="${E(record.modified)}">
      <header class="item-heading">
        <div class="item-crumbs">
          ${btn(tr('معاملات التحويل'), 'conversion-list', '', 'ghost')}<span>/</span>
          <h1><bdi>${E(code || tr('معامل تحويل جديد'))}</bdi></h1>
          <span class="pill open" id="conversion-state" ${code ? 'hidden' : ''}>${tr('لم يتم الحفظ')}</span>
        </div>
        <div class="actions">
          <a class="btn" id="conversion-items" target="_blank" rel="noopener" hidden>${I('box')}${tr('أصناف الفئة')}</a>
          ${readOnly(record) ? '' : `<button type="submit" class="btn primary">${tr('حفظ')}</button>`}
        </div>
      </header>
      <div class="form-error" role="alert"></div>
      <section class="item-section"><div>
        ${fields(record, false)}
        ${readOnly(record) ? '' : `<p class="caption conversion-help">${tr('يُطبّق المعامل في الاتجاهين على الحركات الجديدة. لمعامل الصنف الخاص الأولوية.')}</p>`}
        ${record.erpId ? `<p class="caption">ERPNext · <bdi>${E(record.erpId)}</bdi></p>` : ''}
      </div></section>
    </form>`;
  }
  function mounted() {
    if (editor()) updateChoices(editor(), get(editor().dataset.original) ?? draft());
    else directory.mounted();
  }
  function markDirty(form) {
    form.dataset.dirty = 'yes';
    form.querySelector('#conversion-state').hidden = false;
  }
  function restore(form, record) {
    form.elements.categoryCode.value = record.categoryCode;
    form.elements.value.value = record.value;
    updateChoices(form, record);
    if (form === editor()) markDirty(form);
  }
  function capture() {
    const form = dirty() ? editor() : document.querySelector('dialog[open] #conversion-quick');
    if (!form) return;
    const draft = Object.fromEntries(new FormData(form));
    const version = form.dataset.modified;
    return () => {
      const target = document.getElementById(form.id);
      if (!target) return;
      if (version !== undefined) target.dataset.modified = version;
      restore(target, draft);
    };
  }

  function input(el) {
    const key = el.dataset.conversionFilter;
    if (key) {
      filters[key] = el.value;
      if (key === 'category') {
        for (const k of ['from', 'to', 'unit']) {
          if (el.value && unit(filters[k])?.categoryCode !== el.value) filters[k] = '';
        }
      }
      history.replaceState(null, '', url());
      if (key === 'category') {
        directory.reset();
        draw();
        document.getElementById('conversion-category').focus({ preventScroll: true });
      } else directory.update();
      return;
    }
    const form = el.form;
    if (!form || !['conversion-form', 'conversion-quick'].includes(form.id)) return;
    if (el.name === 'categoryCode' || (el.tagName === 'SELECT' && !el.isTrusted)) updateChoices(form);
    else preview(form);
    if (form === editor()) markDirty(form);
  }
  function navigate(location) {
    history.pushState(null, '', location);
    draw();
    window.scrollTo(0, 0);
  }
  function action(button) {
    const code = button.dataset.value;
    switch (button.dataset.action) {
      case 'conversion-add': return quick();
      case 'conversion-full': {
        const draft = Object.fromEntries(new FormData(button.form));
        navigate(url(''));
        restore(editor(), draft);
        return;
      }
      case 'conversion-edit': return navigate(url(code));
      case 'conversion-list':
        if (canLeave()) navigate(url());
        return;
      case 'conversion-size': return directory.resize(code);
      case 'conversion-more': return directory.update(true);
      case 'conversion-clear': reset(); break;
      case 'conversion-unscope': filters.unit = ''; break;
      case 'conversion-direction': filters.descending = !filters.descending; break;
      case 'conversion-reload': return refresh();
      case 'conversion-export':
        return csv('unit-conversions', columns(), directory.exportRows().map((row) =>
          [row.code, row.category, row.from, row.to, row.value]));
      default: return;
    }
    directory.reset();
    history.replaceState(null, '', url());
    draw();
  }
  function value(form) {
    const record = Object.fromEntries(new FormData(form));
    record.value = normalizeNumber(record.value);
    if (form.dataset.original) record.modified = form.dataset.modified;
    return record;
  }
  function saved(record) {
    if (!matches(describe(record))) reset();
    directory.reset(record.code);
    if (editor()) delete editor().dataset.dirty;
    history.replaceState(null, '', url(editor() ? record.code : undefined));
  }
  return {
    render, mounted, reset, selectRows: directory.selectRows, input, action, dirty, canLeave,
    capture, currentURL, value, saved,
  };
}
