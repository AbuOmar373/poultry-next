// Both actions use the existing form control, including its validation,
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

export function installRecordLinks(root, resolve) {
  function clearSelection(control) {
    if (!control.isConnected || !editable(control) || !resolve(control)) return;
    // Some lists have a meaningful empty option (all records, stock unit).
    // A list without one, e.g. stock movement units, gets selectedIndex -1.
    control.value = '';
    control.dispatchEvent(new Event('input', { bubbles: true }));
    if (control.isConnected) control.dispatchEvent(new Event('change', { bubbles: true }));
    // Changing a report filter can redraw the control itself.
    const field = control.isConnected ? control : document.getElementById(control.id);
    field?.focus({ preventScroll: true });
  }

  function update(control) {
    const target = resolve(control);
    const parent = control.parentElement;
    const wrapped = parent.matches('.choice-entry, .record-field');
    if (!target && !wrapped) return;
    const field = wrapped ? parent : container(control);
    let clear = field.querySelector(':scope > .record-clear');
    if (target && editable(control)) {
      if (!clear) {
        clear = document.createElement('button');
        clear.type = 'button';
        clear.className = 'record-clear';
        clear.dataset.recordClear = control.id || control.name;
        clear.textContent = '×';
        clear.addEventListener('click', () => clearSelection(control));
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
      });
      // Preserve the arrow as the first tab stop after the field.
      field.insertBefore(arrow, clear ?? null);
    }
    if (target.href) arrow.setAttribute('href', target.href);
    arrow.title = target.label;
    arrow.setAttribute('aria-label', target.label);
  }

  function sync() {
    for (const control of root.querySelectorAll(selector)) update(control);
  }
  // Dependent fields (e.g. a purchase's unit or the calculator's other
  // direction) are also changed programmatically without firing change.
  const observer = new MutationObserver((changes) => {
    if (changes.some(({ target }) => !target.closest('#choice-popup'))) sync();
  });
  observer.observe(root, { childList: true, subtree: true, attributeFilter: ['list', 'readonly', 'disabled'] });
  for (const event of ['input', 'change', 'reset'])
    root.addEventListener(event, () => queueMicrotask(sync));
  sync();
}
