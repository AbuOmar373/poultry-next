import { indexChoice, filterChoices, normalizeSearch } from './search-text.js';
import { restoreChoiceFocus } from './choice-sheet.js';
import { showDialog } from './dialog-focus.js';

// The same picker serves the farm and the administration console.
const messages = {
  title: ['بحث متقدم', 'Advanced Search', 'उन्नत खोज'],
  search: ['بحث', 'Search', 'खोजें'],
  query: ['ابحث بالاسم أو الرمز', 'Search by name or code', 'नाम या कोड से खोजें'],
  mode: ['طريقة المطابقة', 'Match type', 'मिलान का तरीका'],
  contains: ['يحتوي على', 'Contains', 'इसमें शामिल है'],
  prefix: ['يبدأ بـ', 'Begins with', 'इससे शुरू होता है'],
  exact: ['يطابق تمامًا', 'Exact match', 'सटीक मिलान'],
  filters: ['فلاتر البحث', 'Search filters', 'खोज फ़िल्टर'],
  clear: ['مسح الكل', 'Clear all', 'सभी हटाएँ'],
  results: ['النتائج', 'Results', 'परिणाम'],
  of: ['من', 'of', 'में से'],
  more: ['المزيد', 'More', 'और दिखाएँ'],
  close: ['إغلاق البحث', 'Close search', 'खोज बंद करें'],
  empty: ['لا توجد نتائج مطابقة', 'No matching records', 'कोई मिलान नहीं मिला'],
  code: ['الرمز', 'Code', 'कोड'],
  name: ['الاسم', 'Name', 'नाम'],
  group: ['مجموعة الصنف', 'Item group', 'आइटम समूह'],
  unit: ['وحدة القياس', 'Unit of measure', 'माप की इकाई'],
  barcode: ['الباركود', 'Barcode', 'बारकोड'],
  brand: ['العلامة التجارية', 'Brand', 'ब्रांड'],
  description: ['الوصف', 'Description', 'विवरण'],
  category: ['الفئة', 'Category', 'श्रेणी'],
  symbol: ['رمز الوحدة', 'Symbol', 'इकाई चिह्न'],
  commonCode: ['الرمز المشترك', 'Common code', 'सामान्य कोड'],
  alias: ['اسم بديل', 'Alias', 'वैकल्पिक नाम'],
  parent: ['المجموعة الأم', 'Parent group', 'मूल समूह'],
  location: ['الموقع', 'Location', 'स्थान'],
  date: ['التاريخ', 'Date', 'तारीख'],
  party: ['الطرف', 'Party', 'पक्ष'],
  ref: ['المرجع', 'Reference', 'संदर्भ'],
};

function label(key) {
  const language = document.documentElement.lang;
  return messages[key][language === 'en' ? 1 : language === 'hi' ? 2 : 0];
}

export function advancedLabel() {
  return label('title');
}

// Only decorate the field's actual options. A full catalog may also include
// incompatible units, unavailable invoices or disabled items.
export function indexRecords(options, schema) {
  const records = [];
  for (const row of options) {
    if (!row.option.value || row.disabled) continue;
    const values = schema.describe(row.option);
    if (!values) continue;
    const fields = {};
    const keywords = [...(row.keywords || [])];
    for (const key of schema.fields) {
      const terms = [values[key]].flat().filter(Boolean);
      if (!terms.length) continue;
      fields[key] = normalizeSearch(terms.join(' '));
      keywords.push(...terms);
    }
    records.push(indexChoice({ ...row, values, fields, keywords }));
  }
  return records;
}

export function searchRecords(records, text, mode, filters) {
  const matches = filterChoices(records, text, { mode });
  const conditions = Object.entries(filters).map(([key, value]) => [key, normalizeSearch(value)])
    .filter(([, value]) => value).map(([key, value]) => [key, value.split(' ')]);
  if (!conditions.length) return matches;
  return matches.filter(({ fields }) =>
    conditions.every(([key, words]) => words.every((word) => fields[key]?.includes(word))));
}

const pageSize = 10;

function resultButton(row, keys) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.advancedResult = row.option.value;
  const first = (key) => [row.values[key]].flat()[0];
  const name = first('name') || first('ref') || first('code') || row.label;
  const title = document.createElement('bdi');
  title.textContent = name;
  const detail = document.createElement('small');
  // Show the display values, not all the alternative spellings in the index.
  const parts = keys.filter((key) => !['alias', 'description'].includes(key)).map(first);
  detail.textContent = [...new Set(parts.filter((part) => part && part !== name))].join(' · ');
  button.append(title, detail);
  if (row.selected) {
    button.setAttribute('aria-current', 'true');
    const check = document.createElement('span');
    check.textContent = '✓';
    button.append(check);
  }
  return button;
}

export function openAdvancedSearch({ root, control, title, query, schemaFor, readOptions, select, creation, signal }) {
  const schema = schemaFor(control);
  if (signal?.aborted || !schema || !control.isConnected || control.matches(':disabled') || control.readOnly) return;
  const source = control.list || control;
  const parent = control.closest('dialog');
  const mobile = window.matchMedia('(max-width: 720px)');
  const modal = document.createElement('dialog');
  modal.id = 'choice-advanced';
  modal.setAttribute('aria-labelledby', 'choice-advanced-title');
  modal.innerHTML = `
    <header>
      <h2 id="choice-advanced-title">${label('title')}<span></span></h2>
      <button type="button" data-advanced-close aria-label="${label('close')}">×</button>
    </header>
    <form autocomplete="off">
      <div class="advanced-query">
        <select aria-label="${label('mode')}">
          <option value="contains">${label('contains')}</option>
          <option value="prefix">${label('prefix')}</option>
          <option value="exact">${label('exact')}</option>
        </select>
        <input type="search" id="choice-advanced-query" dir="auto"
          placeholder="${label('query')}" aria-label="${label('query')}">
        <button type="submit" data-advanced-search>${label('search')}</button>
      </div>
      <div class="advanced-tools">
        <button type="button" data-advanced-filters aria-controls="advanced-fields" aria-expanded="false">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 5h16M2 15h16"/><circle cx="7" cy="5" r="2"/><circle cx="13" cy="15" r="2"/></svg>
          ${label('filters')} <span></span>
        </button>
        <button type="reset">${label('clear')}</button>
      </div>
      <div id="advanced-fields" hidden></div>
    </form>
    <div class="advanced-results" role="group" aria-label="${label('results')}"></div>
    <div class="advanced-empty" hidden>
      <p>${label('empty')}</p>
      <button type="button" data-advanced-create hidden></button>
    </div>
    <footer>
      <span role="status"></span>
      <button type="button" data-advanced-more>${label('more')}</button>
    </footer>`;
  const get = (selector) => modal.querySelector(selector);
  if (title) get('h2 span').textContent = title.replace(/\s*\*$/, '');
  const input = get('#choice-advanced-query');
  const mode = get('select');
  const toggle = get('[data-advanced-filters]');
  const fields = get('#advanced-fields');
  const results = get('.advanced-results');
  const empty = get('.advanced-empty');
  const add = get('[data-advanced-create]');
  const more = get('[data-advanced-more]');
  const count = get('[role=status]');
  input.value = query;
  let records = indexRecords(readOptions(), schema);
  let matches, shown;
  const filters = new Map();
  for (const key of schema.fields) {
    if (!records.some((row) => row.fields[key])) continue;
    const field = document.createElement('label');
    field.textContent = label(key);
    const text = document.createElement('input');
    text.type = 'text';
    text.dir = 'auto';
    text.dataset.advancedField = key;
    field.append(text);
    fields.append(field);
    filters.set(key, text);
  }
  toggle.hidden = !filters.size;
  toggle.onclick = () => {
    fields.hidden = !fields.hidden;
    toggle.setAttribute('aria-expanded', String(!fields.hidden));
  };
  function appendPage() {
    const start = shown;
    shown = Math.min(shown + pageSize, matches.length);
    for (const row of matches.slice(start, shown)) {
      const button = resultButton(row, schema.fields);
      button.onclick = () => {
        finish();
        select(row.option);
      };
      results.append(button);
    }
    more.hidden = shown === matches.length;
    const numbers = document.documentElement.lang === 'hi' ? [matches.length, shown] : [shown, matches.length];
    count.textContent = label('results') + '  ' + numbers.join(' ' + label('of') + ' ');
  }
  function search() {
    const terms = {};
    for (const [key, field] of filters) {
      if (field.value.trim()) terms[key] = field.value;
    }
    const n = Object.keys(terms).length;
    toggle.querySelector('span').textContent = n ? '(' + n + ')' : '';
    matches = searchRecords(records, input.value, mode.value, terms);
    results.replaceChildren();
    shown = 0;
    appendPage();
    results.scrollTop = 0;
    empty.hidden = !!shown;
    results.hidden = !shown;
    const create = !shown && creation?.(control);
    add.hidden = !create;
    if (create) add.textContent = '+ ' + create.label;
  }
  more.onclick = () => {
    const start = shown;
    appendPage();
    results.children[start]?.focus();
  };
  add.onclick = () => {
    finish();
    if (control.isConnected && !control.matches(':disabled') && !control.readOnly)
      creation?.(control)?.open(input.value.trim());
  };
  const form = get('form');
  form.oninput = search;
  form.onsubmit = (event) => {
    event.preventDefault();
    search();
  };
  form.onreset = (event) => {
    event.preventDefault();
    input.value = '';
    mode.value = 'contains';
    for (const field of filters.values()) field.value = '';
    search();
    if (!mobile.matches) input.focus();
  };
  modal.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      finish();
    } else if (['ArrowDown', 'ArrowUp'].includes(event.key) && event.target !== mode) {
      const row = event.target.closest('[data-advanced-result]');
      if (!row && event.key !== 'ArrowDown') return;
      event.preventDefault();
      const next = event.key === 'ArrowDown'
        ? (row ? row.nextElementSibling || (!more.hidden && more) : results.firstElementChild)
        : row.previousElementSibling || input;
      if (next) next.focus();
    }
  };
  const observer = new MutationObserver((changes) => {
    if (!root.contains(control) || (parent && !parent.open) ||
        control.matches(':disabled') || control.readOnly || (control.list || control) !== source)
      return finish();
    if (changes.some(({ target }) => source.contains(target))) {
      const latest = schemaFor(control);
      if (!latest) return finish();
      records = indexRecords(readOptions(), latest);
      search();
    }
  });
  function finish() {
    signal?.removeEventListener('abort', finish);
    observer.disconnect();
    modal.close();
    modal.remove();
    if (!signal?.aborted && control.isConnected && (!parent || parent.open))
      restoreChoiceFocus(control, mobile.matches);
  }
  get('[data-advanced-close]').onclick = finish;
  modal.oncancel = (event) => { event.preventDefault(); finish(); };
  // Stay outside the underlying form and its dialog handlers, including when
  // searching from a nested quick-create dialog.
  signal?.addEventListener('abort', finish, { once: true });
  document.body.append(modal);
  observer.observe(root, {
    childList: true, subtree: true, attributeFilter: ['disabled', 'readonly', 'hidden', 'open', 'value', 'label', 'list'],
  });
  search();
  input.autofocus = !mobile.matches;
  showDialog(modal);
  if (!mobile.matches) input.select();
}
