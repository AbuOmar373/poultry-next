import { saveUnitConversion, unitConversionValue as value } from '../_api/unit-conversions.js';
import { createUnitDirectory } from '../../units/_components/unit-directory.js';
import { workspaceURL } from '../../../public/farm-routes.js';
import { matchesSearch, unitSearchFields } from '../../../public/search-text.js';
import { conversionValue, normalizeNumber } from '../../../public/conversion-factors.js';
import { decimalRatio, inverse, isExact, parts, ratio } from '../../../public/conversion-ratios.js';
import { convertFormula, formulaBetween, formulaText, requiresFormula } from '../../../public/conversion-formulas.js';
import { categoryURL } from '../../unit-categories/_components/unit-categories.js';
import { findUnit, unitURL } from '../../units/_components/units.js';

export const isConversionsPath = () => /^\/unit-conversions\/?$/.test(location.pathname);
const path = '/unit-conversions';
const readOnly = (row) => !!(row?.referenceOnly || row?.formula);
const standard = (unit) => unit?.standardCode ?? unit?.code;

function compareValues(a, b) {
  const [an, ad] = parts(a.ratio ?? a.value);
  const [bn, bd] = parts(b.ratio ?? b.value);
  return Number(an * bd - bn * ad);
}

export function createConversionDesk({ tr, E, I, btn, field, dialog, csv, draw, refresh, farm }) {
  const editor = () => document.querySelector('#conversion-form, #conversion-calculator');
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
    return (!filters.category || row.categoryCode === filters.category) &&
      (!filters.from || row.fromCode === filters.from) && (!filters.to || row.toCode === filters.to) &&
      (!filters.unit || row.fromCode === filters.unit || row.toCode === filters.unit) &&
      (!filters.search || matchesSearch(filters.search, row.code, row.erpId, row.category, row.value,
        unitSearchFields(unit(row.fromCode)), unitSearchFields(unit(row.toCode))));
  }
  function describe(row) {
    return {
      ...row, name: row.code, category: category(row.categoryCode)?.name ?? '',
      value: row.formula ? formulaText(row.formula) : row.value,
      from: unit(row.fromCode)?.name ?? '', to: unit(row.toCode)?.name ?? '',
    };
  }
  function filtered() {
    const collator = new Intl.Collator(document.documentElement.lang, { numeric: true, sensitivity: 'base' });
    const key = filters.sort;
    return farm().unitConversions.map(describe).filter(matches).sort((a, b) => {
      if (key === 'value' && !!a.formula !== !!b.formula) return a.formula ? 1 : -1;
      const order = key === 'value' && !a.formula ? compareValues(a, b)
        : collator.compare(a[key], b[key]);
      return (filters.descending ? -1 : 1) * (order || collator.compare(a.code, b.code));
    });
  }
  const columns = () => [tr('المعرّف'), tr('الفئة'), tr('من'), tr('إلى'), tr('القيمة أو المعادلة')];
  function powerNote(from, to) {
    if (standard(from) !== 'voltAmpere' && standard(to) !== 'voltAmpere') return '';
    return `<small class="conversion-power-note">${tr('يساوي الفولت أمبير واطًا واحدًا فقط عندما يكون معامل القدرة 1.')}</small>`;
  }
  const link = (kind, code, name) =>
    `<a href="${kind === 'unit' ? unitURL(code) : categoryURL(code)}" data-action="${kind}-edit" data-value="${E(code)}"><bdi>${E(name)}</bdi></a>`;
  const directory = createUnitDirectory({
    prefix: 'conversion', tr, E, I, btn, filtered, columns, url,
    empty: () => tr('لا توجد معاملات تحويل مطابقة'),
    cells(row, titles) {
      const rounded = row.ratio && !isExact(row.ratio);
      return `<td data-label="${titles[1]}">${link('category', row.categoryCode, row.category)}</td>
        <td data-label="${titles[2]}">${link('unit', row.fromCode, row.from)}</td>
        <td data-label="${titles[3]}">${link('unit', row.toCode, row.to)}</td>
        <td data-label="${titles[4]}"><span><span dir="ltr">${rounded ? '≈ ' : ''}<bdi class="num" dir="ltr">${E(row.value)}</bdi></span>
          ${row.referenceOnly ? `<span class="pill">${tr('مرجعي')}</span>` : ''}
          ${row.categoryCode === 'power' ? powerNote(unit(row.fromCode), unit(row.toCode)) : ''}</span></td>`;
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
          ${btn(tr('حاسبة التحويل'), 'unit-calculator', '', '', 'calculator')}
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
      items.href = workspaceURL('/items?disabled=all&unitCategory=' + encodeURIComponent(category));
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
      control.closest('.item-group-field').querySelector('[data-action=unit-inline]').disabled = !category;
    }
    preview(form);
  }
  function equivalent(source, target, scale, direction) {
    const places = 18;
    const decimal = decimalRatio(scale, places);
    // If a result is too small even here, show the fraction instead of zero.
    const value = decimal === '0' ? scale : decimal;
    const sign = decimal === '0' || isExact(scale, places) ? '=' : '≈';
    return `<span data-direction="${direction}"><bdi>1 ${E(source.name)}</bdi> ${sign} <bdi>${E(value)} ${E(target.name)}</bdi></span>`;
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
      output.textContent = tr('تحويل الوحدة إلى نفسها يساوي 1 دائمًا.');
      return;
    }
    const duplicate = from && to && farm().unitConversions.some((row) =>
      row.code !== form.dataset.original && ((row.fromCode === from.code && row.toCode === to.code) ||
        (row.fromCode === to.code && row.toCode === from.code)));
    const pairError = from && from === to ? tr('اختر وحدتين مختلفتين.') :
      from && to && requiresFormula(standard(from), standard(to)) ? tr('يتطلب هذا التحويل معادلة خاصة ولا يقبل معاملًا ثابتًا.') :
      duplicate ? tr('يوجد معامل تحويل بين هاتين الوحدتين بالفعل.') :
      from?.enabled === false || to?.enabled === false ? tr('اختر وحدات قياس مفعّلة.') : '';
    const normalized = conversionValue(number);
    const valueError = value.value && !normalized
      ? tr('أدخل معاملًا أكبر من صفر وحتى مليار، بتسع منازل عشرية كحد أقصى.') : '';
    toCode.setCustomValidity(pairError);
    value.setCustomValidity(valueError);
    output.classList.toggle('bad', !!(pairError || valueError));
    output.textContent = pairError || valueError;
    if (!output.textContent && from && to && normalized) {
      // The server preserves the underlying standard while this pair and
      // its displayed value are unchanged. Never invert a rounded preview.
      const scale = original?.ratio && original.fromCode === from.code &&
        original.toCode === to.code && normalized === original.value ? original.ratio : normalized;
      output.innerHTML = equivalent(from, to, scale, 'forward') +
        equivalent(to, from, inverse(scale), 'reverse') + powerNote(from, to);
    }
    form.querySelector('.form-error').textContent = '';
  }
  // A formula is a calculator, never an editable multiplier. Its form has
  // its own ID so pressing Enter cannot submit a conversion master record.
  function calculator(record) {
    const group = category(record.categoryCode);
    const enabled = formulaBetween(unit(record.fromCode), unit(record.toCode));
    const heading = `<h2>${tr('حاسبة التحويل')} · ${link('category', group.code, group.name)}</h2>`;
    if (!enabled) return heading + `<p class="caption">${tr('فعّل وحدتي القياس لاستخدام المعادلة.')}</p>`;
    return `${heading}<div class="conversion-fields">
      <div class="conversion-pair">
        ${field({ id: 'conversion-fromCode', name: 'fromCode', label: tr('من'), options: [] })}
        ${field({ id: 'conversion-toCode', name: 'toCode', label: tr('إلى'), options: [] })}
      </div>
      <div class="conversion-entry">
        ${field({ id: 'conversion-value', name: 'value', label: tr('القيمة المراد تحويلها'),
          value: '1', maxLength: 30, inputMode: group.code === 'temperature' ? 'text' : 'decimal' })}
        ${btn(tr('تبديل الوحدتين'), 'conversion-swap', '', 'small')}
      </div>
      <output class="conversion-equivalent" for="conversion-value conversion-fromCode conversion-toCode" aria-live="polite"></output>
      <bdi class="conversion-formula" dir="ltr"></bdi>
      ${group.code === 'frequencyAndWavelength' ? `<small>${tr('يُحسب الطول الموجي باستخدام سرعة الضوء في الفراغ.')}</small>` : ''}
    </div>`;
  }
  function calculate(form) {
    const { fromCode, toCode, value } = form.elements;
    const from = unit(fromCode.value), to = unit(toCode.value);
    const formula = formulaBetween(from, to);
    form.querySelector('[data-action=conversion-swap]').disabled = !formula;
    const output = form.querySelector('.conversion-equivalent');
    const equation = form.querySelector('.conversion-formula');
    if (!formula) {
      value.setCustomValidity('');
      output.classList.remove('bad');
      output.textContent = equation.textContent = '';
      return;
    }
    const number = normalizeNumber(value.value);
    const temperature = from.categoryCode === 'temperature';
    const result = convertFormula(formula, number, temperature ? 9 : 15);
    let error = '';
    if (number && result === undefined)
      error = temperature ? tr('أدخل درجة حرارة تساوي الصفر المطلق أو تزيد عليه.') : tr('أدخل قيمة موجبة للتردد أو الطول الموجي.');
    else if (!temperature && result === '0') error = tr('القيمة المحوّلة أصغر من دقّة العرض.');
    value.setCustomValidity(error);
    output.classList.toggle('bad', !!error);
    output.textContent = error;
    if (!error && result !== undefined) output.innerHTML = `<bdi dir="ltr">${E(result)}</bdi> <bdi>${E(to.name)}</bdi>`;
    equation.textContent = formulaText(formula);
    if (!error) return result;
  }
  function updateCalculator(form, selected) {
    const { fromCode, toCode, value } = form.elements;
    if (!value) return;
    const record = get(form.dataset.original);
    const units = farm().units.filter((u) => u.enabled && u.categoryCode === record.categoryCode);
    function populate(control, rows, code) {
      control.replaceChildren(...choices(rows).map(([id, name]) => new Option(name, id)));
      if ((selected && !code) || rows.some((u) => u.code === code)) control.value = code || '';
    }
    if (selected) {
      const from = unit(record.fromCode), to = unit(record.toCode);
      populate(fromCode, units.filter((u) => formulaBetween(from, u) || formulaBetween(to, u)), selected.fromCode);
      value.value = selected.value ?? '1';
    }
    const source = unit(fromCode.value);
    toCode.disabled = !source;
    populate(toCode, units.filter((u) => formulaBetween(source, u)), selected?.toCode ?? toCode.value);
    calculate(form);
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
    return `<form id="${record.formula ? 'conversion-calculator' : 'conversion-form'}" class="item-desk" data-original="${E(code)}" data-modified="${E(record.modified)}">
      <header class="item-heading">
        <div class="item-crumbs">
          ${btn(tr('معاملات التحويل'), 'conversion-list', '', 'ghost')}<span>/</span>
          <h1><bdi>${E(code || tr('معامل تحويل جديد'))}</bdi></h1>
          <span class="pill open" id="conversion-state" ${code ? 'hidden' : ''}>${tr('لم يتم الحفظ')}</span>
        </div>
        <div class="actions">
          ${btn(tr('حاسبة التحويل'), 'unit-calculator', '', '', 'calculator')}
          <a class="btn" id="conversion-items" target="_blank" rel="noopener" href="/items?disabled=all&amp;unitCategory=${encodeURIComponent(record.categoryCode)}" ${record.categoryCode ? '' : 'hidden'}>${I('box')}${tr('أصناف الفئة')}</a>
          ${readOnly(record) ? '' : `<button type="submit" class="btn primary">${tr('حفظ')}</button>`}
        </div>
      </header>
      <div class="form-error" role="alert"></div>
      <section class="item-section"><div>
        ${record.formula ? calculator(record) : fields(record, false)}
        ${readOnly(record) ? '' : `<p class="caption conversion-help">${tr('يُطبّق المعامل في الاتجاهين على الحركات الجديدة. لمعامل الصنف الخاص الأولوية.')}</p>`}
        ${record.erpId ? `<p class="caption">ERPNext · <bdi>${E(record.erpId)}</bdi></p>` : ''}
      </div></section>
    </form>`;
  }
  function mounted() {
    const form = editor();
    if (!form) return directory.mounted();
    const record = get(form.dataset.original) ?? draft();
    if (record?.formula) updateCalculator(form, { ...record, value: '1' });
    else updateChoices(form, record);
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
    const form = dirty() ? editor() : document.querySelector('#conversion-calculator, dialog[open] #conversion-quick');
    if (!form) return;
    const draft = Object.fromEntries(new FormData(form));
    const version = form.dataset.modified;
    return () => {
      const target = document.getElementById(form.id);
      if (!target) return;
      if (target.id === 'conversion-calculator') return updateCalculator(target, draft);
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
      history.replaceState(null, '', workspaceURL(url()));
      if (key === 'category') {
        directory.reset();
        draw();
        document.getElementById('conversion-category').focus({ preventScroll: true });
      } else directory.update();
      return;
    }
    const form = el.form;
    if (form?.id === 'conversion-calculator') {
      if (el.name === 'fromCode') updateCalculator(form);
      else calculate(form);
      return;
    }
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
      case 'conversion-swap': {
        const { fromCode, toCode, value } = button.form.elements;
        const result = calculate(button.form);
        return updateCalculator(button.form, {
          fromCode: toCode.value, toCode: fromCode.value, value: result ?? value.value,
        });
      }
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
        return csv('unit-conversions', [...columns(), tr('النسبة الدقيقة')], directory.exportRows().map((row) =>
          [row.code, row.category, row.from, row.to, row.value, row.formula ? '' : row.ratio ?? ratio(...parts(row.value))]));
      default: return;
    }
    directory.reset();
    history.replaceState(null, '', url());
    draw();
  }

  function calculatorPreset() {
    const form = editor();
    if (!form) return draft();
    const { fromCode, toCode, categoryCode, value } = form.elements;
    const preset = { fromCode: fromCode?.value, toCode: toCode?.value, categoryCode: categoryCode?.value };
    if (form.id === 'conversion-calculator') return { ...preset, quantity: value?.value };
    if (dirty() && form.checkValidity()) {
      const code = form.dataset.original;
      const number = conversionValue(normalizeNumber(value.value));
      const original = get(code);
      if (number && (original?.value !== number || original.fromCode !== preset.fromCode || original.toCode !== preset.toCode))
        preset.factor = { ...preset, code: code || '@draft', value: number };
    }
    return preset;
  }
  async function submit(save, form) {
    form.inert = true;
    const record = await saveUnitConversion(save, form);
    saved(record);
  }

  function saved(record) {
    if (!matches(describe(record))) reset();
    directory.reset(record.code);
    if (editor()) delete editor().dataset.dirty;
    history.replaceState(null, '', url(editor() ? record.code : undefined));
  }
  return {
    submit,
    render, mounted, reset, selectRows: directory.selectRows, input, action, dirty, canLeave,
    capture, currentURL, value, saved, calculatorPreset,
  };
}
