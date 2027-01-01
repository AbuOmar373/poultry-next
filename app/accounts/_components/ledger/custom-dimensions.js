import { postingCenter, postingCenterOptions } from '../../../../public/center-options.js';
import { dimensionDefinitions, dimensionKey, dimensionTypes, lineScope, projectTypes, rowPrefix } from '../../../../public/accounting-dimensions.js';
export { dimensionPayload, dimensionSourceLabel, openDimension } from './dimension-editor.js';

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
  const fields = rules.filter(rule => !rule.disabled && !rule.deleted).map(rule => {
    // The invoice branch can change after this form opens. Only an explicit
    // dimension selection overrides it, then the configured default applies.
    const automatic = rule.documentType==='Branch' && ['purchase','sale'].includes(type) &&
      state.professional?.some(row=>row.kind==='company' && row.branches?.some(branch=>!branch.disabled));
    const field = sf(dimensionKey(rule.code),rule.name,rule.options.filter(o=>!o.disabled).map(o=>[o.code,label(o)]),
      automatic ? '' : rule.defaultRef || '',automatic ? false : rule.required);
    if (automatic) field.emptyLabel=tr('فرع الفاتورة أو القيمة الافتراضية');
    return field;
  });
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
  const required = new Map(), inherited = new Map();
  const branch = form.elements.namedItem('branch');
  if (form.dataset.value !== 'template') {
    for (const row of state.professional ?? []) {
      if (row.disabled || row.deleted) continue;
      if (branch && row.kind==='custom-dimension' && row.documentType==='Branch') {
        const primary=state.professional.find(r=>r.kind==='company')?.defaultBranch;
        const option=row.options.find(o=>!o.disabled && o.code===(branch.value || primary || row.defaultRef));
        if (option) inherited.set(dimensionKey(row.code),label(option));
      }
      if (!row.required) continue;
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
    const selected = header?.value ? header.selectedOptions[0].textContent : inherited.get(name);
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
