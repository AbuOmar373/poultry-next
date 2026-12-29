import { focusDialogField } from './dialog-focus.js';

// All actions use the existing form control, including its validation,
// selected option, language and keyboard focus.
const selector = 'select:not([multiple]), input[list], .choice-entry input, #item-base-unit, input[readonly][name=category]';
const clearLabels = { ar: 'مسح الاختيار', en: 'Clear selection', hi: 'चयन हटाएँ' };
const editable = (control) => !control.readOnly && !control.matches(':disabled');

function container(control) {
  const parent = control.parentElement;
  if (parent.matches('.choice-entry, .record-field')) return parent;
  const field = document.createElement('div');
  field.className = 'record-field';
  control.before(field);
  if (field.moveBefore) field.moveBefore(control, null);
  else {
    const focused = document.activeElement === control;
    field.append(control);
    if (focused) control.focus({ preventScroll: true });
  }
  return field;
}

function previewCard(record, arrow, open) {
  const card = document.createElement('div');
  card.id = 'record-preview';
  card.setAttribute('popover', 'manual');
  card.setAttribute('role', 'group');
  card.setAttribute('aria-label', record.type);
  card.innerHTML = `<div class="preview-content">
    <div class="preview-heading">
      <span class="preview-avatar" aria-hidden="true"></span>
      <div>
        <div class="preview-name"></div>
        <div class="preview-meta"><span></span><bdi data-preview-code></bdi></div>
      </div>
    </div>
    <dl data-preview-fields></dl>
  </div>`;
  const title = document.createElement(arrow ? 'button' : 'bdi');
  title.dataset.previewTitle = '';
  title.textContent = record.title;
  if (arrow) {
    title.type = 'button';
    title.dataset.previewOpen = '';
    title.title = arrow.title;
    title.append(arrow.querySelector('svg').cloneNode(true));
    // Keep the draft field focused. Blurring it can commit a change and
    // redraw the form before the link receives its click.
    title.onmousedown = (event) => event.preventDefault();
    title.onclick = open;
  }
  card.querySelector('.preview-avatar').textContent = Array.from(record.title.trim())[0] || '';
  card.querySelector('.preview-name').append(title);
  card.querySelector('.preview-meta span').textContent = record.type;
  if (record.code !== record.title) card.querySelector('[data-preview-code]').textContent = record.code;
  const fields = card.querySelector('dl');
  for (const [label, value] of record.fields) {
    if (value == null || value === '') continue;
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    term.textContent = label;
    const text = Array.from(String(value));
    detail.textContent = text.length > 280 ? text.slice(0, 279).join('') + '…' : value;
    fields.append(term, detail);
  }
  return card;
}

function positionPreview(card, control, pointerX) {
  const rect = control.getBoundingClientRect();
  const view = window.visualViewport;
  const x = view?.offsetLeft || 0, y = view?.offsetTop || 0;
  const width = view?.width || innerWidth, height = view?.height || innerHeight;
  const spaceAbove = rect.top - y - 18, spaceBelow = y + height - rect.bottom - 18;
  const center = pointerX ?? rect.left + rect.width / 2;
  card.style.width = Math.min(348, width - 20) + 'px';
  const above = card.offsetHeight <= spaceAbove || spaceAbove >= spaceBelow;
  const left = Math.max(x + 10, Math.min(x + width - card.offsetWidth - 10, center - card.offsetWidth / 2));
  card.dataset.side = above ? 'above' : 'below';
  card.style.setProperty('--preview-tip', Math.max(20, Math.min(center - left, card.offsetWidth - 20)) + 'px');
  card.firstElementChild.style.maxHeight = Math.max(60, above ? spaceAbove : spaceBelow) + 'px';
  card.style.left = left + 'px';
  card.style.top = (above ? rect.top - card.offsetHeight - 9 : rect.bottom + 9) + 'px';
}

// Only the active field owns timers. A short exit delay lets the pointer
// cross the gap between the control and the card without losing its link.
function installPreviews(root, describe, signal) {
  let control, value, card, keyboard, pending, leaving, expiry;

  function close() {
    clearTimeout(pending);
    clearTimeout(leaving);
    clearTimeout(expiry);
    if (card) {
      const ids = control.getAttribute('aria-describedby')?.split(/\s+/).filter((id) => id !== card.id);
      if (ids?.length) control.setAttribute('aria-describedby', ids.join(' '));
      else control.removeAttribute('aria-describedby');
      card.remove();
    }
    control = card = undefined;
  }
  function current() {
    return control && root.contains(control) && control.value === value &&
      !control.closest('[hidden], dialog:not([open])') && !control.matches(':disabled, [aria-expanded=true]') &&
      !control.selectedOptions?.[0]?.matches(':disabled, [hidden], optgroup[hidden] option') &&
      !document.querySelector('#choice-popup, #choice-advanced');
  }
  function show(pointerX) {
    if (!current() || (!keyboard && (!control.matches(':hover') || control.matches(':focus')))) return close();
    const record = describe(control);
    if (!record) return close();
    const arrow = control.parentElement.querySelector(':scope > .record-link');
    card = previewCard(record, arrow, () => {
      const valid = current() && arrow.isConnected;
      close();
      // Use exactly the same permission checks and destination as the arrow.
      if (valid) arrow.click();
    });
    card.onpointerenter = () => clearTimeout(leaving);
    card.onpointerleave = leave;
    card.addEventListener('dismiss', close, { once: true });
    (control.closest('dialog') || root).append(card);
    card.showPopover?.();
    positionPreview(card, control, pointerX);
    const ids = control.getAttribute('aria-describedby');
    control.setAttribute('aria-describedby', ids ? ids + ' ' + card.id : card.id);
    if (!keyboard) expiry = setTimeout(close, 10000);
  }
  function start(field, pointerX) {
    close();
    if (!field.value) return;
    control = field;
    value = control.value;
    keyboard = pointerX == null;
    if (keyboard) show();
    else pending = setTimeout(() => show(pointerX), 1000);
  }
  function leave() {
    if (keyboard) return;
    if (!card) return close();
    clearTimeout(leaving);
    leaving = setTimeout(close, 180);
  }
  root.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'touch' || event.buttons || !event.target.matches(selector)) return;
    if (control === event.target) clearTimeout(leaving);
    else if (!event.target.matches(':focus')) start(event.target, event.clientX);
  }, { signal });
  root.addEventListener('pointerout', (event) => {
    if (event.target === control) leave();
  }, { signal });
  // After a field is blurred the document body can be the key target.
  // Escape must dismiss this card before a containing dialog.
  document.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.altKey && (event.code === 'KeyP' || event.key.toLowerCase() === 'p') &&
        root.contains(event.target) && event.target.matches(selector) && !document.getElementById('choice-popup')) {
      event.preventDefault();
      if (control === event.target && card) close();
      else start(event.target);
    } else if (card && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (control && !card?.contains(event.target)) close();
  }, { capture: true, signal });
  const dismissOutside = (event) => {
    if (control && !card?.contains(event.target)) close();
  };
  for (const event of ['pointerdown', 'focusin', 'reset', 'scroll'])
    document.addEventListener(event, dismissOutside, { capture: true, signal });
  for (const event of ['input', 'change'])
    root.addEventListener(event, (event) => { if (event.target === control) close(); }, { capture: true, signal });
  for (const event of ['resize', 'blur', 'pagehide']) window.addEventListener(event, close, { signal });
  signal.addEventListener('abort', close, { once: true });
  return () => {
    if (control && (!current() || (card && !card.isConnected))) close();
  };
}

export function installRecordLinks(root, resolve, preview) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const added = new WeakSet();
  const syncPreview = preview && installPreviews(root, preview, signal);
  function clearSelection(control) {
    if (!control.isConnected || !editable(control) || !resolve(control)) return;
    // Some lists have a meaningful empty option (all records, stock unit).
    // A list without one, e.g. stock movement units, gets selectedIndex -1.
    control.value = '';
    control.dispatchEvent(new Event('input', { bubbles: true }));
    if (control.isConnected) control.dispatchEvent(new Event('change', { bubbles: true }));
    // Changing a report filter can redraw the control itself.
    const field = control.isConnected ? control : document.getElementById(control.id);
    if (field) focusDialogField(field, { preventScroll: true });
  }

  function update(control) {
    const target = resolve(control);
    const parent = control.parentElement;
    const wrapped = parent.matches('.choice-entry, .record-field');
    if (!target && !wrapped) return;
    const field = wrapped ? parent : container(control);
    if (!wrapped) added.add(field);
    let clear = field.querySelector(':scope > .record-clear');
    if (target && editable(control)) {
      if (!clear) {
        clear = document.createElement('button');
        clear.type = 'button';
        clear.className = 'record-clear';
        clear.dataset.recordClear = control.id || control.name;
        clear.textContent = '×';
        clear.addEventListener('click', () => clearSelection(control), { signal });
        added.add(clear);
        field.append(clear);
      }
      const label = clearLabels[document.documentElement.lang] || clearLabels.ar;
      const name = control.getAttribute('aria-label') || control.labels?.[0]?.textContent.trim();
      clear.title = label;
      clear.setAttribute('aria-label', name ? label + ' · ' + name : label);
    } else if (clear) {
      clear.remove();
      clear = null;
    }

    let arrow = field.querySelector(':scope > .record-link');
    if (!target || target.clearOnly) return arrow?.remove();
    if (!arrow) {
      arrow = document.createElement(target.href ? 'a' : 'button');
      if (target.href) {
        arrow.target = '_blank';
        arrow.rel = 'noopener';
      } else arrow.type = 'button';
      arrow.className = 'record-link';
      arrow.dataset.recordLink = control.id || control.name;
      arrow.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" width="17" height="17"
        fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 12h16m-7-7 7 7-7 7"/></svg>`;
      // Re-resolve after blur and after any live update to the choice list.
      arrow.addEventListener('click', (event) => {
        const current = control.isConnected && resolve(control);
        if (!current || !current.href) event.preventDefault();
        if (current?.href) arrow.setAttribute('href', current.href);
        else current?.open();
      }, { signal });
      added.add(arrow);
      // Preserve the arrow as the first tab stop after the field.
      field.insertBefore(arrow, clear ?? null);
    }
    if (target.href) arrow.setAttribute('href', target.href);
    arrow.title = target.label;
    arrow.setAttribute('aria-label', target.label);
  }

  function sync() {
    if (signal.aborted) return;
    syncPreview?.();
    for (const control of root.querySelectorAll(selector)) update(control);
  }
  // Dependent fields (e.g. a purchase's unit or the calculator's other
  // direction) are also changed programmatically without firing change.
  const observer = new MutationObserver((changes) => {
    if (changes.some(({ target }) => !target.closest('#choice-popup'))) sync();
  });
  observer.observe(root, { childList: true, subtree: true, attributeFilter: ['list', 'readonly', 'disabled', 'hidden', 'open'] });
  for (const event of ['input', 'change', 'reset'])
    root.addEventListener(event, () => queueMicrotask(sync), { signal });
  sync();
  return () => {
    if (signal.aborted) return;
    observer.disconnect();
    lifetime.abort();
    for (const button of root.querySelectorAll('.record-link, .record-clear')) {
      if (added.has(button)) button.remove();
    }
    for (const field of root.querySelectorAll('.record-field')) {
      if (added.has(field)) field.replaceWith(...field.childNodes);
    }
  };
}
