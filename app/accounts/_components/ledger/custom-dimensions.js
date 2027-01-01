import { postingCenter, postingCenterOptions } from '../../../../public/center-options.js';
import { dimensionDefinitions, dimensionEntries, dimensionKey, dimensionTypes, lineScope, projectTypes, rowPrefix } from '../../../../public/accounting-dimensions.js';
import { focusDialogField } from '../../../../public/dialog-focus.js';

const label = option => option.name + ' · ' + option.code;

// Project names originate in budgets. Include historical and draft scopes
// so reopening a voucher never drops its project after budget cancellation.
const projectLists = new WeakMap();
function projectChoices(state) {
  if (projectLists.has(state)) return projectLists.get(state);
  const names = new Set();
  for (const rule of state.professional ?? []) {
    if (rule.kind==='budget-document' && rule.against==='project' && !rule.deleted && rule.status!=='cancelled')
      names.add(rule.target);
  }
  for (const source of [state.journal,state.events,state.setup,state.journalDrafts,state.salesDrafts,state.purchaseDrafts,
    state.cancelledJournals,state.cancelledSales,state.cancelledPurchases]) {
    for (const entry of source ?? []) {
      if (entry.project) names.add(entry.project);
      for (const line of entry.lines ?? []) if (line.project) names.add(line.project);
    }
  }
  const choices = [...names].map(name=>[name,name]);
  projectLists.set(state,choices);
  return choices;
}

export function customDimensionFields(type, state, sf, tr) {
  if (!dimensionTypes.has(type)) return [];
  const rules = !state.professional && type === 'purchase' ? state.purchaseDimensions ?? [] : dimensionDefinitions(state);
  const fields = rules.filter(rule => !rule.disabled).map(rule => sf(dimensionKey(rule.code), rule.name,
    rule.options.filter(o => !o.disabled).map(o => [o.code, label(o)]), rule.defaultRef || '', rule.required));
  const projects = projectTypes.has(type) ? projectChoices(state) : [];
  if (projects.length) fields.unshift(sf('project',tr('المشروع'),projects,'',false));
  return fields;
}

// On a multi-line document a required dimension can be supplied once in the
// header or independently on every line. A blank line field always inherits.
export function dimensionHeaders(fields, tr) {
  return fields.map(field => field.required && (['center','book'].includes(field.name) || field.name.startsWith('dimension-'))
    ? { ...field, required:false, help:tr('اختر قيمة هنا أو حدّدها في كل بند.') } : field);
}

export function rowDimensionFields({ state, tr, sf, field }, index) {
  const prefix = rowPrefix(index);
  const fields = [];
  for (const [key, type, title] of [['center','cost_center',tr('مركز تكلفة')],['book','finance_book',tr('دفتر مالي')]]) {
    const rule = state.professional?.find(row => row.kind === 'dimension' && row.code === key && !row.disabled);
    const choices = key === 'center' ? postingCenterOptions(state) : (state.setup ?? []).filter(row => row.type === type && !row.isGroup)
      .map(row => [row.ref, row.name + ' · ' + row.ref]);
    if (choices.length) fields.push(sf(key, rule?.name || title, choices));
  }
  fields.push(...customDimensionFields('journal', state, sf, tr));
  if (!fields.length) return '';
  return `<div class="acc-row-dimensions" data-dimension-row="${index}">${fields.map(f =>
    field({ ...f, name:prefix + f.name, value:'', required:false, emptyLabel:tr('حسب المستند') })).join('')}</div>`;
}

export function updateRowDimensions(form, { state, tr }) {
  const required = new Map();
  if (form.dataset.value !== 'template') {
    for (const row of state.professional ?? []) {
      if (row.disabled || !row.required) continue;
      if (row.kind === 'custom-dimension') required.set(dimensionKey(row.code),row.defaultRef);
      if (row.kind === 'dimension' && form.id === 'acc-journal') {
        const usable = row.code !== 'center' || state.setup?.some(c => postingCenter(c) && c.ref === row.defaultRef);
        required.set(row.code,usable ? row.defaultRef : '');
      }
    }
  }
  for (const input of form.querySelectorAll('[data-dimension-row] select')) {
    const name = input.name.replace(/^row-\d+-/,'');
    const header = form.elements.namedItem(name);
    const selected = header?.value ? header.selectedOptions[0].textContent : '';
    input.required = required.has(name) && !selected && !required.get(name);
    const text = selected ? tr('حسب المستند') + ' · ' + selected : input.required ? tr('— اختر —') : tr('حسب المستند');
    if (input.options[0].textContent !== text) input.options[0].textContent = text;
  }
}

export function scopeLabel(state, header, line) {
  const { center, book, project, dimensions } = lineScope(header, line);
  const names = [];
  if (center) names.push(state.setup?.find(row => row.ref === center)?.name || center);
  if (book) names.push(state.setup?.find(row => row.ref === book)?.name || book);
  if (project) names.push(project);
  for (const rule of dimensionDefinitions(state)) {
    const value = dimensions?.[rule.code];
    if (value) names.push(rule.name + ' · ' + (rule.options.find(o => o.code === value)?.name || value));
  }
  return names.join(' / ');
}

export function customDimensionPanel(ctx) {
  const { state, E, tr, panel, table, btn, link, periodRows, pill } = ctx;
  const rules = dimensionDefinitions(state);
  const counts = new Map();
  for (const entry of periodRows(state.journal).flatMap(dimensionEntries)) {
    for (const [key, value] of Object.entries(entry.dimensions ?? {})) {
      const tag = key + ':' + value;
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  const action = 'acc-pconfig-custom-dimension';
  const intro = panel(tr('الأبعاد المحاسبية المخصصة'),
    tr('صنّف القيود والفواتير والمصروفات وسندات القبض والصرف حسب المشروع أو الفرع أو أي بُعد تضيفه.'),
    '', btn(tr('إضافة بُعد مخصص'), action, '', 'primary', 'plus'));
  return intro + rules.map(rule => {
    const rows = rule.options.map(option => [
      E(option.code), link('general-ledger', option.name, { [dimensionKey(rule.code)]:option.code }),
      counts.get(rule.code + ':' + option.code) ?? 0,
      option.code === rule.defaultRef ? tr('نعم') : '—',
      rule.disabled || option.disabled ? pill(tr('معطّل'),'closed') : pill(tr('نشط'),'open'),
    ]);
    const status = rule.disabled ? tr('معطّل') : rule.required ? tr('إلزامي') : tr('اختياري');
    return panel(rule.name, rule.code + ' · ' + status,
      table([tr('الرمز'), tr('الاسم'), tr('قيود الشهر'), tr('القيمة الافتراضية'), tr('الحالة')], rows),
      btn(tr('تعديل'), action, rule.code, 'small', 'edit'));
  }).join('');
}

export function openDimension(ctx, action, row) {
  const { tr, E, I, state, tf, sf, field, formHTML, dialog } = ctx;
  const flag = (key, title) => sf(key, title, [['no',tr('لا')],['yes',tr('نعم')]], row?.[key] ? 'yes' : 'no');
  const fields = [
    { ...tf('code', tr('الرمز'), row?.code), maxLength:50, readOnly:!!row },
    tf('name', tr('الاسم'), row?.name),
    flag('required', tr('إلزامي')), flag('disabled', tr('تعطيل')),
  ];
  const optionRow = (index, option) => {
    const suffix = ' · ' + index;
    const code = tf('optionCode' + index, tr('رمز القيمة') + suffix, option?.code, index === 1 || !!option);
    const name = tf('optionName' + index, tr('اسم القيمة') + suffix, option?.name, index === 1 || !!option);
    const status = sf('optionStatus' + index, tr('الحالة') + suffix,
      [['active',tr('نشط')],['disabled',tr('معطّل')]], option?.disabled ? 'disabled' : 'active');
    return `<div class="form-grid acc-dimension-row" data-dimension-option="${index}">
      ${field({ ...code, maxLength:50, readOnly:!!option })}${field(name)}${field(status)}
    </div>`;
  };
  const count = Math.max(row?.options.length ?? 0, 2);
  const rows = Array.from({length:count}, (_, i) => optionRow(i + 1, row?.options[i]));
  const extra = `<p class="caption">${E(tr('تبقى الرموز ثابتة بعد الحفظ. يمكنك تعطيل قيمة دون التأثير على القيود السابقة.'))}</p>
    <div data-dimension-options>${rows.join('')}</div>
    <button type="button" class="btn small" data-dimension-add>${I('plus')}${E(tr('إضافة صف'))}</button>
    ${field(sf('defaultRef', tr('القيمة الافتراضية'), [], '', false))}`;
  dialog(tr('بُعد محاسبي مخصص'), state.name, formHTML(action, fields, extra, `data-version="${row?.version ?? 0}"`));
  const form = document.getElementById(action);
  const add = form.querySelector('[data-dimension-add]');
  const container = form.querySelector('[data-dimension-options]');
  const selection = form.elements.defaultRef;
  function choices(selected) {
    selection.length = 1;
    for (const { dataset } of container.children) {
      const index = dataset.dimensionOption;
      const code = form.elements['optionCode' + index].value.trim();
      const name = form.elements['optionName' + index].value.trim();
      if (code && name && form.elements['optionStatus' + index].value === 'active')
        selection.add(new Option(label({ code, name }), code));
    }
    selection.value = selected;
    if (selection.selectedIndex < 0) selection.selectedIndex = 0;
    add.disabled = container.children.length >= 500;
  }
  function append() {
    const index = container.children.length + 1;
    container.insertAdjacentHTML('beforeend', optionRow(index));
    add.disabled = index >= 500;
    return form.elements['optionCode' + index];
  }
  add.addEventListener('click', () => focusDialogField(append()));
  container.addEventListener('input', () => choices(selection.value));
  choices(row?.defaultRef ?? '');
  form.addEventListener('dimension-draft', ({ detail:previous }) => {
    const size = previous.querySelectorAll('[data-dimension-option]').length;
    while (container.children.length < size) append();
    queueMicrotask(() => choices(previous.elements.defaultRef.value));
  });
}

export function dimensionPayload(raw) {
  const options = [];
  for (let i = 1; Object.hasOwn(raw, 'optionCode' + i); i++) {
    const code = raw['optionCode' + i].trim(), name = raw['optionName' + i].trim();
    if (code || name) options.push({ code, name, disabled:raw['optionStatus' + i] === 'disabled' });
  }
  return { name:raw.name, required:raw.required === 'yes', disabled:raw.disabled === 'yes',
    defaultRef:raw.defaultRef ?? '', options };
}

function reportBook(state, tr) {
  const rule = state.professional?.find(row => row.kind === 'dimension' && row.code === 'book' && !row.disabled);
  const options = (state.setup ?? []).filter(row => row.type === 'finance_book')
    .map(row => [row.ref, row.name + ' · ' + row.ref]);
  return { title:rule?.name || tr('دفتر مالي'), options };
}

// Disabled dimensions and values remain available as filters for historical reports.
export function dimensionReport(state, params, tr) {
  const { title, options } = reportBook(state, tr);
  const rules = dimensionDefinitions(state);
  const filters = {}, selected = [];
  const book = params.get('book');
  if (book && options.some(([ref]) => ref === book)) filters.book = book;
  for (const rule of rules) {
    const key = dimensionKey(rule.code);
    const value = params.get(key);
    if (value && rule.options.some(option => option.code === value)) {
      filters[key] = value;
      selected.push([rule.code, value]);
    }
  }
  return {
    filters,
    matches:entry => (!filters.book || entry.book === filters.book) &&
      selected.every(([code, value]) => entry.dimensions?.[code] === value),
    heads:[...(options.length ? [title] : []), ...rules.map(rule => rule.name)],
    cells:entry => [...(options.length ? [entry.book ?? ''] : []), ...rules.map(rule => entry.dimensions?.[rule.code] ?? '')],
  };
}

export function dimensionControls(state, tr, filter, values) {
  const { title, options } = reportBook(state, tr);
  const book = options.length ? filter('book', title, values.book || '', [['',tr('الكل')], ...options]) : '';
  return book + dimensionDefinitions(state).map(rule => {
    const key = dimensionKey(rule.code);
    const options = rule.options.map(o => [o.code, label(o) + (o.disabled || rule.disabled ? ' · ' + tr('معطّل') : '')]);
    return filter(key, rule.name, values[key] || '', [['',tr('الكل')], ...options]);
  }).join('');
}
