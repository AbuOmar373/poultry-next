import { indexChoice, filterChoices } from './search-text.js';
import { advancedLabel, openAdvancedSearch } from './advanced-search.js';
import { choiceSheet, openChecklist, restoreChoiceFocus, textAction } from './choice-sheet.js';
import { showDialog } from './dialog-focus.js';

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
    if (window.matchMedia('(max-width: 720px)').matches) {
      for (const key of ['width', 'max-height', 'left', 'top']) panel.style.removeProperty(key);
      return;
    }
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

function notifySelection(control) {
  control.dispatchEvent(new Event('input', { bubbles: true }));
  if (control.isConnected) control.dispatchEvent(new Event('change', { bubbles: true }));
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
  notifySelection(control);
}

export function installChoiceSearch(root, { details, jumpRows, navigate, icon, creation, recordSearch } = {}) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const mobile = window.matchMedia('(max-width: 720px)');
  let active;
  const supported = (el) => el instanceof HTMLSelectElement && !el.multiple && el.size <= 1 && !el.matches(':disabled');
  const editable = (el) => el instanceof HTMLInputElement && el.list && !el.readOnly && !el.matches(':disabled');

  function fieldName(control) {
    const label = control?.labels?.[0];
    return control?.getAttribute('aria-label') || label?.firstChild?.textContent?.trim() || control?.placeholder;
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
    const sheet = !jump && mobile.matches;
    const mobileJump = jump && mobile.matches;
    const inlineList = list && !sheet;
    const create = control && creation?.(control);
    const canSearch = control && recordSearch?.(control);
    const readRows = () => (jump ? jumpRows() : optionsFor(control, details, list)).map(indexChoice);
    let rows = readRows();
    const [search, quick, empty, dismiss] = labels[document.documentElement.lang] || labels.ar;
    const name = fieldName(control);
    const panel = sheet ? choiceSheet(name, () => close(true, true)) :
      element('div', 'choice-popup' + (jump ? ' choice-jump' : ''));
    if (!sheet) {
      panel.id = 'choice-popup';
      panel.setAttribute('popover', 'manual');
      if (mobileJump) {
        panel.tabIndex = -1;
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', quick);
      }
    }
    if (jump || sheet) panel.insertAdjacentHTML('beforeend', `<div class="choice-tools">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
      <span class="choice-count" role="status"></span>
      ${jump ? '<button type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg></button>' : ''}
    </div>`);
    const results = element('div', 'choice-results');
    results.id = 'choice-results';
    results.setAttribute('role', 'listbox');
    panel.append(results);
    const input = inlineList ? control : element('input', jump || sheet ? '' : 'choice-editor');
    const original = control?.value;
    if (sheet && list && !typed && original && !rows.some(row => row.selected)) typed = original;
    const count = panel.querySelector('.choice-count');
    if (inlineList) {
      // Suppress the second, browser-native suggestion menu during editing.
      input.removeAttribute('list');
    } else {
      input.type = 'search';
      input.id = 'choice-search';
      input.dir = 'auto';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = jump ? quick : sheet ? search : control.selectedOptions[0]?.label || search;
      input.setAttribute('aria-label', name ? search + ' · ' + name : input.placeholder);
      input.value = typed;
      if (sheet) {
        input.enterKeyHint = 'search';
        if (list && control.maxLength >= 0) input.maxLength = control.maxLength;
        count.before(input);
      } else if (jump) {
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
    if (sheet) {
      // A separate top-layer dialog traps focus without adding a search
      // field to the underlying form or triggering its cancel listeners.
      document.body.append(panel);
      showDialog(panel);
    } else {
      (dialog || root).append(panel);
      panel.showPopover?.();
    }
    const events = new AbortController();
    const { signal } = events;
    const place = () => position(panel, control, input);
    const observer = new MutationObserver((changes) => {
      if (!anchor.isConnected || !panel.isConnected || control?.matches(':disabled') || control?.readOnly ||
          (sheet && control.list !== list)) return close();
      // Live updates can replace the options of an open admin filter.
      if (control && changes.some(({ target }) => (list || control).contains(target))) {
        rows = readRows();
        render();
      }
    });
    observer.observe(root, { childList: true, subtree: true });
    if (control) observer.observe(control, { childList: true, subtree: true, attributeFilter: ['disabled', 'readonly', 'list'] });
    function close(focus = false, restore = false) {
      if (signal.aborted) return;
      events.abort();
      observer.disconnect();
      if (sheet) panel.close();
      panel.remove();
      if (!sheet) control?.removeAttribute('data-choice-query');
      active = undefined;
      if (inlineList) {
        input.setAttribute('list', list.id);
        for (const attr of ['role','aria-expanded','aria-autocomplete','aria-controls','aria-activedescendant'])
          input.removeAttribute(attr);
        // Partial queries must not change dependent defaults (e.g. a stock
        // unit's selling unit). Commit free text only once on leaving.
        if (restore) input.value = original;
        else if (input.isConnected && input.value !== original)
          input.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (!jump && !sheet) {
        input.remove();
        control.removeAttribute('aria-hidden');
      }
      if (focus && anchor.isConnected) restoreChoiceFocus(anchor, sheet);
    }
    active = { anchor, close };
    if (!sheet) panel.addEventListener('dismiss', () => close(true, true), { signal });
    let current, visible;
    let query = typed;
    // A datalist is a suggestion, not a constraint. Search without changing
    // the form value until a row or the explicit free-text action is chosen.
    const custom = sheet && list && element('button', 'choice-custom');
    if (custom) {
      custom.type = 'button';
      custom.id = 'choice-custom';
      custom.dataset.choiceCustom = '';
      custom.onclick = () => {
        if (custom.hidden || control.list !== list || !control.isConnected ||
            control.readOnly || control.matches(':disabled')) return;
        close(true);
        control.value = query;
        notifySelection(control);
      };
      panel.append(custom);
    }
    const add = create && element('button', 'choice-create');
    if (add) {
      add.type = 'button';
      add.dataset.choiceCreate = '';
      if (!sheet) add.tabIndex = -1;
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
      if (!sheet) advanced.tabIndex = -1;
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
    if (sheet && add && advanced) {
      const actions = element('div', 'choice-actions');
      actions.append(add, advanced);
      panel.append(actions);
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
      if (node && (node === add || node === advanced || node === custom)) return node.click();
      if (!node || node.row.disabled) return;
      const row = node.row;
      close(true, !!list);
      if (jump) return navigate(row);
      selectOption(control, list || control, row.option);
    }
    function render() {
      if (!sheet) control?.toggleAttribute('data-choice-query', !!query);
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
      if (custom) {
        custom.hidden = query === original || rows.some(row => row.option.value === query);
        custom.classList.remove('is-active');
        custom.textContent = textAction(query);
        if (!custom.hidden) visible.push(custom);
      }
      if (add) {
        add.classList.remove('is-active');
        add.replaceChildren(element('span', 'choice-plus', '+'), document.createTextNode(create.label));
        if (query.trim() && !sheet) add.append(element('bdi', '', '«' + query.trim() + '»'));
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
    (mobileJump ? panel : input).addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Tab' && !sheet && e.target === input) return close(true);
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
    if (control && !inlineList) {
      input.addEventListener('change', (e) => e.stopPropagation(), { signal });
      control.addEventListener('input', () => close(), { signal });
    }
    results.addEventListener('mousedown', (e) => e.preventDefault());
    results.addEventListener('click', (e) => choose(e.target.closest('[role=option]')));
    const outside = (e) => {
      if (input !== e.target && !panel.contains(e.target) && !anchor.contains(e.target)) close();
    };
    if (!sheet) {
      document.addEventListener('pointerdown', outside, { capture: true, signal });
      document.addEventListener('focusin', outside, { signal });
      window.addEventListener('resize', place, { signal });
      window.visualViewport?.addEventListener('resize', place, { signal });
      window.visualViewport?.addEventListener('scroll', place, { signal });
      document.addEventListener('scroll', (e) => { if (!panel.contains(e.target)) place(); }, { capture: true, signal });
      place();
    }
    if (!jump) mobile.addEventListener('change', () => close(true, true), { signal });
    dialog?.addEventListener('close', () => close(), { signal });
    render();
    // Keep the search box in place when filtering a long list down to a
    // single result. The sheet's viewport limit still follows the keyboard.
    if (sheet && !typed) panel.style.setProperty('--choice-height', panel.offsetHeight + 'px');
    if (mobileJump) {
      panel.focus({ preventScroll: true });
    } else if (!sheet) {
      input.focus({ preventScroll: true });
      if (inlineList && !typed) input.select();
    }
  }

  // The advanced search dialog is mounted outside the app root.
  const owns = el => root.contains(el) || el.closest?.('#choice-advanced');
  const isChoice = el => (supported(el) || editable(el)) && owns(el);
  // Block the native picker on press, but keep the field under the pointer
  // until click. Inserting the editor earlier sends the click to a wrapping
  // label, which focuses the select again and steals input from the editor.
  function preventNativePicker(e) {
    if (e.button === 0 && e.pointerType !== 'touch' && isChoice(e.target)) e.preventDefault();
  }
  document.addEventListener('pointerdown', preventNativePicker, { capture: true, signal });
  document.addEventListener('mousedown', preventNativePicker, { capture: true, signal });

  // WebKit can drop the click after a cancelled touch pointerdown. Cancel
  // only a completed tap, before the browser focuses the native picker or
  // sends a synthetic click. Scrolling and multi-touch remain native.
  let tap;
  document.addEventListener('touchstart', (e) => {
    tap = e.touches.length === 1 && isChoice(e.target) ? e.touches[0] : null;
  }, { capture: true, passive: true, signal });
  document.addEventListener('touchcancel', () => { tap = null; }, { capture: true, signal });
  document.addEventListener('touchend', (e) => {
    const start = tap;
    tap = null;
    if (!start || e.touches.length || !e.cancelable || e.defaultPrevented ||
        start.target !== e.target || !isChoice(e.target)) return;
    const end = e.changedTouches[0];
    if (Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) > 10) return;
    e.preventDefault();
    open(e.target, e.target);
  }, { capture: true, passive: false, signal });

  document.addEventListener('click', (e) => {
    if (!owns(e.target)) return;
    const multi = mobile.matches && e.target.closest('details.gl-multi > summary');
    if (multi && !multi.parentElement.open) {
      e.preventDefault();
      return openChecklist(multi.parentElement, mobile, signal);
    }
    if (isChoice(e.target)) {
      e.preventDefault();
      return open(e.target, e.target);
    }
    const trigger = e.target.closest('[data-choice-list], [data-jump]');
    if (trigger?.hasAttribute('data-jump')) open(trigger);
    else if (trigger) {
      const input = trigger.closest('.choice-entry')?.querySelector('input');
      if (editable(input)) open(input, input);
    }
  }, { signal });
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || active) return;
    if (jumpRows && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]:not(.mobile-drawer)')) {
      const anchor = [...root.querySelectorAll('[data-jump]')].find((button) => button.offsetWidth) ??
        root.querySelector('.mobile-menu-toggle');
      if (anchor) { e.preventDefault(); open(anchor); }
      return;
    }
    if (!owns(e.target) || e.ctrlKey || e.metaKey) return;
    if (e.altKey && e.key === 'Enter' && (editable(e.target) || supported(e.target)) && recordSearch?.(e.target)) {
      e.preventDefault();
      return openRecords(e.target, '');
    }
    if (editable(e.target) && (e.key.length === 1 || e.key === 'ArrowDown')) {
      if (e.key === 'ArrowDown' || mobile.matches) e.preventDefault();
      return open(e.target, e.target, mobile.matches && e.key.length === 1 ? e.key : '');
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
