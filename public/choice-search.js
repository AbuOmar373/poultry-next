import { indexChoice, filterChoices } from './search-text.js';
import { advancedLabel, openAdvancedSearch } from './advanced-search.js';

// The farm and admin console have separate dictionaries. This shared control
// reads the active page language each time the user opens it.
const labels = {
  ar: ['ابحث بالاسم أو الرمز', 'ابحث في الصفحات والسجلات', 'لا توجد نتائج مطابقة', 'إغلاق البحث'],
  en: ['Search by name or code', 'Search pages and records', 'No matching results', 'Close search'],
  hi: ['नाम या कोड से खोजें', 'पृष्ठ और रिकॉर्ड खोजें', 'कोई मिलान नहीं मिला', 'खोज बंद करें'],
};

function optionsFor(control, details, list) {
  return Array.from((list || control).options, (option) => {
    const group = option.closest('optgroup');
    return {
      option, label: list ? option.value : option.label, group: group?.label,
      selected: list ? option.value === control.value : option.selected,
      disabled: option.disabled || group?.disabled,
      hint: list ? option.label : '',
      ...details?.(control, option),
    };
  }).filter(({ option }) => !option.hidden && !option.closest('optgroup[hidden]'));
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function position(panel, anchor, editor) {
  const view = window.visualViewport;
  const x = view?.offsetLeft || 0, y = view?.offsetTop || 0;
  const w = view?.width ?? document.documentElement.clientWidth, h = view?.height ?? innerHeight;
  if (!anchor) {
    const width = Math.min(w - 20, 540), height = Math.min(488, h - 24);
    Object.assign(panel.style, { width: width + 'px', maxHeight: height + 'px',
      left: x + (w - width) / 2 + 'px', top: y + Math.min(96, (h - height) / 2) + 'px' });
    return;
  }
  const rect = anchor.getBoundingClientRect();
  // While editing, keep the input in the same field. The select continues
  // to own layout, validation, option values and form submission.
  if (editor !== anchor) {
    Object.assign(editor.style, {
      left: anchor.offsetLeft + 'px', top: anchor.offsetTop + 'px',
      width: rect.width + 'px', height: rect.height + 'px',
    });
  }
  const width = Math.min(w - 16, Math.max(rect.width, 265));
  const below = h + y - rect.bottom - 12, above = rect.top - y - 12;
  const up = below < 235 && above > below;
  const rtl = document.documentElement.dir === 'rtl';
  const left = rtl ? rect.right - width : rect.left;
  Object.assign(panel.style, {
    width: width + 'px', maxHeight: Math.max(80, Math.min(340, up ? above : below)) + 'px',
    left: Math.min(x + w - width - 8, Math.max(x + 8, left)) + 'px',
    top: (up ? rect.top - 4 : rect.bottom + 4) + 'px', transform: up ? 'translateY(-100%)' : '',
  });
}

// Both pickers commit the original option, preserving duplicate labels,
// dependent fields and native validation. Recheck live constraints on click.
function selectOption(control, source, option) {
  if (!control.isConnected || control.readOnly || control.matches(':disabled') ||
      (control.list || control) !== source || !source.contains(option) ||
      option.disabled || option.hidden || option.closest('optgroup[disabled], optgroup[hidden]')) return;
  if (control.list) {
    if (control.value === option.value) return;
    control.value = option.value;
  } else {
    if (option.selected) return;
    control.selectedIndex = option.index;
  }
  control.dispatchEvent(new Event('input', { bubbles: true }));
  if (control.isConnected) control.dispatchEvent(new Event('change', { bubbles: true }));
}

export function installChoiceSearch(root, { details, jumpRows, navigate, icon, creation, recordSearch } = {}) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let active;
  const supported = (el) => el instanceof HTMLSelectElement && !el.multiple && el.size <= 1 && !el.matches(':disabled');
  const editable = (el) => el instanceof HTMLInputElement && el.list && !el.readOnly && !el.matches(':disabled');

  function fieldName(control) {
    return control?.getAttribute('aria-label') || control?.labels?.[0]?.firstChild?.textContent?.trim();
  }

  function openRecords(control, query) {
    const list = control.list;
    openAdvancedSearch({
      root, control, query, title: fieldName(control), creation, schemaFor: recordSearch, signal,
      readOptions: () => optionsFor(control, undefined, list),
      select: (option) => selectOption(control, list || control, option),
    });
  }

  function open(anchor, control, typed = '') {
    if (active?.anchor === anchor) return;
    active?.close();
    const jump = !control;
    const list = control?.list;
    const create = control && creation?.(control);
    const canSearch = control && recordSearch?.(control);
    const readRows = () => (jump ? jumpRows() : optionsFor(control, details, list)).map(indexChoice);
    let rows = readRows();
    const [search, quick, empty, dismiss] = labels[document.documentElement.lang] || labels.ar;
    const panel = element('div', 'choice-popup' + (jump ? ' choice-jump' : ''));
    panel.id = 'choice-popup';
    panel.setAttribute('popover', 'manual');
    if (jump) panel.innerHTML = `<div class="choice-tools">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
      <span class="choice-count" role="status"></span>
      <button type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg></button>
    </div>`;
    const results = element('div', 'choice-results');
    results.id = 'choice-results';
    results.setAttribute('role', 'listbox');
    panel.append(results);
    const name = fieldName(control);
    const input = list ? control : element('input', jump ? '' : 'choice-editor');
    const original = control?.value;
    const count = panel.querySelector('.choice-count');
    if (list) {
      // Suppress the second, browser-native suggestion menu during editing.
      input.removeAttribute('list');
    } else {
      input.type = 'search';
      input.id = 'choice-search';
      input.dir = 'auto';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = jump ? quick : control.selectedOptions[0]?.label || search;
      input.setAttribute('aria-label', name ? search + ' · ' + name : input.placeholder);
      input.value = typed;
      if (jump) {
        count.before(input);
        const closeButton = panel.querySelector('button');
        closeButton.setAttribute('aria-label', dismiss);
        closeButton.tabIndex = -1;
        closeButton.onclick = () => close(true);
      } else {
        control.after(input);
        control.setAttribute('aria-hidden', 'true');
      }
    }
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-controls', results.id);
    results.setAttribute('aria-label', name || (jump ? quick : search));
    const dialog = anchor.closest('dialog');
    (dialog || root).append(panel);
    panel.showPopover?.();
    const events = new AbortController();
    const { signal } = events;
    const place = () => position(panel, control, input);
    const observer = new MutationObserver((changes) => {
      if (!anchor.isConnected || !panel.isConnected || control?.matches(':disabled')) return close();
      // Live updates can replace the options of an open admin filter.
      if (control && changes.some(({ target }) => (list || control).contains(target))) {
        rows = readRows();
        render();
      }
    });
    observer.observe(root, { childList: true, subtree: true });
    if (control) observer.observe(control, { childList: true, subtree: true, attributeFilter: ['disabled'] });
    function close(focus = false, restore = false) {
      if (signal.aborted) return;
      events.abort();
      observer.disconnect();
      panel.remove();
      control?.removeAttribute('data-choice-query');
      active = undefined;
      if (list) {
        input.setAttribute('list', list.id);
        for (const attr of ['role','aria-expanded','aria-autocomplete','aria-controls','aria-activedescendant'])
          input.removeAttribute(attr);
        // Partial queries must not change dependent defaults (e.g. a stock
        // unit's selling unit). Commit free text only once on leaving.
        if (restore) input.value = original;
        else if (input.isConnected && input.value !== original)
          input.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (!jump) {
        input.remove();
        control.removeAttribute('aria-hidden');
      }
      if (focus && anchor.isConnected) anchor.focus({ preventScroll: true });
    }
    active = { anchor, close };
    let current, visible;
    let query = typed;
    const add = create && element('button', 'choice-create');
    if (add) {
      add.type = 'button';
      add.dataset.choiceCreate = '';
      add.tabIndex = -1;
      add.id = 'choice-create';
      add.addEventListener('mousedown', (e) => e.preventDefault());
      add.onclick = () => {
        close(true, true);
        if (control.isConnected && !control.matches(':disabled')) create.open(query.trim());
      };
      panel.append(add);
    }
    const advanced = canSearch && element('button', 'choice-advanced');
    if (advanced) {
      advanced.type = 'button';
      advanced.id = 'choice-advanced-button';
      advanced.dataset.choiceAdvanced = '';
      advanced.tabIndex = -1;
      advanced.setAttribute('aria-haspopup', 'dialog');
      advanced.setAttribute('aria-keyshortcuts', 'Alt+Enter');
      advanced.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>';
      const shortcut = element('kbd', '', 'Alt+Enter');
      shortcut.dir = 'ltr';
      shortcut.setAttribute('aria-hidden', 'true');
      advanced.append(document.createTextNode(advancedLabel()), shortcut);
      advanced.onmousedown = (event) => event.preventDefault();
      advanced.onclick = () => {
        close(true, true);
        openRecords(control, query);
      };
      panel.append(advanced);
    }
    function move(next) {
      if (!next) return;
      current?.classList.remove('is-active');
      current = next;
      current.classList.add('is-active');
      input.setAttribute('aria-activedescendant', current.id);
      current.scrollIntoView({ block: 'nearest' });
    }
    function choose(node) {
      if (node && (node === add || node === advanced)) return node.click();
      if (!node || node.row.disabled) return;
      const row = node.row;
      close(true, !!list);
      if (jump) return navigate(row);
      selectOption(control, list || control, row.option);
    }
    function render() {
      control?.toggleAttribute('data-choice-query', !!query);
      const matches = filterChoices(rows, query, { jump });
      if (count) count.textContent = String(matches.length);
      const list = document.createDocumentFragment();
      current = undefined;
      visible = [];
      input.removeAttribute('aria-activedescendant');
      let group;
      for (const [i, row] of matches.entries()) {
        if (!query && row.group && row.group !== group)
          list.append(element('div', 'choice-group', row.group));
        group = row.group;
        const node = element('div', 'choice-option');
        node.id = 'choice-' + i;
        node.row = row;
        node.setAttribute('role', 'option');
        node.setAttribute('aria-selected', String(!!row.selected));
        if (row.disabled) node.setAttribute('aria-disabled', 'true');
        else visible.push(node);
        if (jump && row.icon) {
          const marker = element('span', 'choice-icon');
          marker.innerHTML = icon(row.icon);
          node.append(marker);
        }
        const body = element('span', 'choice-label');
        body.append(element('bdi', '', row.label));
        const primary = row.label.split(' · ');
        const extra = [...(row.hint || '').split(' · '), query && row.group];
        const hint = [...new Set(extra.filter((text) => text && !primary.includes(text)))].join(' · ');
        if (hint) body.append(element('small', '', hint));
        node.append(body);
        if (row.selected) node.append(element('span', 'choice-check', '✓'));
        list.append(node);
      }
      if (!matches.length) list.append(element('div', 'choice-empty', empty));
      if (add) {
        add.classList.remove('is-active');
        add.replaceChildren(element('span', 'choice-plus', '+'), document.createTextNode(create.label));
        if (query.trim()) add.append(element('bdi', '', '«' + query.trim() + '»'));
        visible.push(add);
      }
      if (advanced) {
        advanced.classList.remove('is-active');
        visible.push(advanced);
      }
      results.replaceChildren(list);
      results.scrollTop = 0;
      move((!query && visible.find((node) => node.row?.selected)) || visible[0]);
    }
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Tab') return close(true);
      if (!['Escape', 'Enter', 'ArrowDown', 'ArrowUp', 'PageUp', 'PageDown'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return close(true, true);
      if (e.key === 'Enter') return choose(e.altKey && advanced ? advanced : current);
      const delta = { ArrowDown: 1, ArrowUp: -1, PageDown: 6, PageUp: -6 }[e.key];
      move(visible[Math.max(0, Math.min(visible.length - 1, visible.indexOf(current) + delta))]);
    }, { signal });
    input.addEventListener('input', (e) => {
      e.stopPropagation();
      query = input.value;
      render();
    }, { signal });
    if (control && !list) {
      input.addEventListener('change', (e) => e.stopPropagation(), { signal });
      control.addEventListener('input', () => close(), { signal });
    }
    results.addEventListener('mousedown', (e) => e.preventDefault());
    results.addEventListener('click', (e) => choose(e.target.closest('[role=option]')));
    const outside = (e) => {
      if (input !== e.target && !panel.contains(e.target) && !anchor.contains(e.target)) close();
    };
    document.addEventListener('pointerdown', outside, { capture: true, signal });
    document.addEventListener('focusin', outside, { signal });
    dialog?.addEventListener('close', () => close(), { signal });
    window.addEventListener('resize', place, { signal });
    window.visualViewport?.addEventListener('resize', place, { signal });
    window.visualViewport?.addEventListener('scroll', place, { signal });
    document.addEventListener('scroll', (e) => { if (!panel.contains(e.target)) place(); }, { capture: true, signal });
    place();
    render();
    input.focus({ preventScroll: true });
    if (list && !typed) input.select();
  }

  root.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !supported(e.target)) return;
    e.preventDefault();
    open(e.target, e.target);
  }, { signal });
  root.addEventListener('click', (e) => {
    if (supported(e.target)) {
      e.preventDefault();
      return open(e.target, e.target);
    }
    if (editable(e.target)) return open(e.target, e.target);
    const trigger = e.target.closest('[data-choice-list], [data-jump]');
    if (trigger?.hasAttribute('data-jump')) open(trigger);
    else if (trigger) {
      const input = trigger.closest('.choice-entry')?.querySelector('input');
      if (editable(input)) open(input, input);
    }
  }, { signal });
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || active) return;
    if (jumpRows && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
      const anchor = [...root.querySelectorAll('[data-jump]')].find((button) => button.offsetWidth);
      if (anchor) { e.preventDefault(); open(anchor); }
      return;
    }
    if (!root.contains(e.target) || e.ctrlKey || e.metaKey) return;
    if (e.altKey && e.key === 'Enter' && (editable(e.target) || supported(e.target)) && recordSearch?.(e.target)) {
      e.preventDefault();
      return openRecords(e.target, '');
    }
    if (editable(e.target) && (e.key.length === 1 || e.key === 'ArrowDown')) {
      if (e.key === 'ArrowDown') e.preventDefault();
      return open(e.target, e.target);
    }
    if (!supported(e.target)) return;
    const typed = e.key.length === 1 && e.key !== ' ' && !e.altKey ? e.key : '';
    if (typed || ['Enter', ' ', 'ArrowDown', 'ArrowUp', 'F4'].includes(e.key)) {
      e.preventDefault();
      open(e.target, e.target, typed);
    }
  }, { signal });

  return () => {
    lifetime.abort();
    // Unmounting with a partial datalist query must not submit an edit.
    active?.close(false, true);
  };
}
