// The drawer and the expanded bank editor keep their own positioning.
const sheets = 'dialog.dialog[open]:not(:has(#acc-feed-entry[data-expanded])), #choice-advanced[open], #choice-popup.choice-jump';

function editingPanel(mobile) {
  const field = document.activeElement;
  if (!mobile.matches || !field?.matches('textarea, input:not([type=checkbox], [type=radio], [type=file], [type=range]), [contenteditable=true]')) return;
  return field.closest('dialog[open], #choice-popup.choice-jump');
}

function outsidePanel(panel, event) {
  const box = panel.getBoundingClientRect();
  return event.clientX < box.left || event.clientX >= box.right ||
    event.clientY < box.top || event.clientY >= box.bottom;
}

function installSheetTaps(mobile, signal, keyboardVisible, dismiss) {
  // A native backdrop targets the dialog itself, including taps in its
  // padding. Only a gesture that starts and ends outside should close it.
  let backdrop;
  window.addEventListener('pointerdown', event => {
    backdrop = null;
    if (!mobile.matches || !event.isPrimary || event.button !== 0) return;
    // Quick search is a manual popover, so the target may be a link behind it.
    const panel = document.querySelector('#choice-popup.choice-jump') ?? event.target;
    if (!panel.matches(sheets) || !outsidePanel(panel, event)) return;
    backdrop = { panel, keyboard: editingPanel(mobile) === panel && keyboardVisible() };
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal });
  window.addEventListener('pointercancel', () => { backdrop = null; }, { capture: true, signal });
  window.addEventListener('click', event => {
    const tap = backdrop;
    backdrop = null;
    if (!mobile.matches) return;
    if (tap && event.detail > 0) {
      event.preventDefault();
      event.stopPropagation();
      const { panel } = tap;
      if (!panel.isConnected || !panel.matches(sheets) || !outsidePanel(panel, event)) return;
      if (tap.keyboard) panel.focus({ preventScroll: true });
      else dismiss(panel);
      return;
    }
    // A tap inside the form can leave text editing but never dismisses the sheet.
    if (event.target.closest('input, textarea, select, [contenteditable=true], label')) return;
    editingPanel(mobile)?.focus({ preventScroll: true });
  }, { capture: true, signal });
}

export function installMobileSheets(mobile, signal, dismiss) {
  const view = window.visualViewport;
  const keyboard = navigator.virtualKeyboard;
  const root = document.documentElement;
  let fullHeight = root.clientHeight;
  let width = root.clientWidth;
  let frame;
  let editing;

  function keyboardVisible() {
    // A phone can consume Back itself and leave the input focused. Count
    // only keyboard-sized viewport loss, ignoring zoom and browser chrome.
    const visible = view ? view.height * view.scale : root.clientHeight;
    return keyboard?.boundingRect?.height > 0 || Math.max(fullHeight, root.clientHeight) - visible >= 100;
  }

  installSheetTaps(mobile, signal, keyboardVisible, dismiss);

  function hideKeyboard(layer) {
    const panel = editingPanel(mobile);
    if (!panel || !layer?.contains(panel) || !keyboardVisible()) return false;
    panel.focus({ preventScroll: true });
    return true;
  }

  function revealField() {
    const field = document.activeElement;
    const sheet = field?.matches('input, textarea, select')
      ? field.closest('dialog.dialog[open], #choice-advanced[open]') : null;
    if (editing && editing !== sheet) editing.removeAttribute('data-scroll-actions');
    editing = sheet;
    if (!sheet) return;

    // Long captions and wrapped actions can otherwise cover the entire field.
    const head = sheet.querySelector(':scope > .dialog-head, :scope > header');
    const foot = field.form?.querySelector('.plan-actions, .form-foot');
    const reserved = (head?.offsetHeight ?? 0) + (foot?.offsetHeight ?? 0);
    const tight = reserved + field.offsetHeight + 16 > sheet.clientHeight;
    sheet.toggleAttribute('data-scroll-actions', tight);
    const panel = sheet.getBoundingClientRect();
    const top = (tight || !head ? panel.top : head.getBoundingClientRect().bottom) + 8;
    const bottom = (tight || !foot?.offsetHeight ? panel.bottom : Math.min(panel.bottom, foot.getBoundingClientRect().top)) - 8;
    const rect = field.getBoundingClientRect();
    // Avoid scrollIntoView, which can also move the page or a parent dialog.
    if (rect.top < top || rect.bottom > bottom) {
      sheet.scrollTop += rect.top - top - Math.max(0, (bottom - top - rect.height) / 2);
    }
  }
  function size(event) {
    cancelAnimationFrame(frame);
    // Some browsers resize the layout, others pan or shrink only the visual
    // viewport. An overlay keyboard may instead expose its own top edge.
    const active = !signal.aborted && mobile.matches;
    const layout = root.clientHeight;
    // Keep the pre-keyboard layout height across field changes, but not rotation.
    if (root.clientWidth !== width || (event?.type !== 'focusout' && !editingPanel(mobile))) {
      fullHeight = layout;
      width = root.clientWidth;
    }
    const top = Math.max(0, view?.offsetTop ?? 0);
    const overlay = keyboard?.boundingRect;
    const bottom = Math.min(layout, top + (view?.height ?? layout), overlay?.height ? overlay.top : layout);
    const height = bottom - top;
    root.toggleAttribute('data-sheet-compact', active && height < 330);
    if (active && height > 0 && height < layout) {
      root.style.setProperty('--sheet-viewport', height + 'px');
      root.style.setProperty('--sheet-bottom', (layout - bottom) + 'px');
    } else {
      root.style.removeProperty('--sheet-viewport');
      root.style.removeProperty('--sheet-bottom');
    }
    if (active) frame = requestAnimationFrame(revealField);
    else {
      editing?.removeAttribute('data-scroll-actions');
      editing = null;
    }
  }
  // Next/Previous on the keyboard does not trigger another viewport resize.
  function focusChanged(event) {
    if (mobile.matches && event.target.matches('input, textarea, select') && event.target.closest('dialog')) size(event);
  }
  document.addEventListener('focusin', focusChanged, { signal });
  document.addEventListener('focusout', focusChanged, { signal });
  window.addEventListener('resize', size, { signal });
  keyboard?.addEventListener('geometrychange', size, { signal });
  view?.addEventListener('resize', size, { signal });
  view?.addEventListener('scroll', size, { signal });
  mobile.addEventListener('change', size, { signal });
  signal.addEventListener('abort', size, { once: true });
  size();

  let drag;
  function finish(commit = false) {
    if (!drag) return;
    const { sheet } = drag;
    drag = null;
    document.removeEventListener('touchmove', move);
    sheet.classList.remove('sheet-dragging');
    sheet.style.removeProperty('--sheet-offset');
    if (commit && sheet.isConnected && sheet.matches(sheets)) {
      // An explicit swipe should still dismiss the sheet in one gesture.
      hideKeyboard(sheet);
      dismiss(sheet);
    }
  }
  function start(event) {
    finish();
    if (!mobile.matches || event.touches.length !== 1 || view?.scale > 1) return;
    const head = event.target.closest('.dialog-head, #choice-advanced > header, .choice-jump > .choice-tools');
    if (!head || !head.parentElement.matches(sheets) || event.target.closest('input, [data-entry-expand]')) return;
    const { clientX: x, clientY: y } = event.touches[0];
    drag = { sheet: head.parentElement, x, y };
    document.addEventListener('touchmove', move, { passive: false, signal });
  }
  function move(event) {
    if (event.touches.length !== 1) return finish();
    const { sheet, x, y } = drag;
    const point = event.touches[0];
    const distance = point.clientY - y;
    if (!drag.moved) {
      if (Math.max(Math.abs(distance), Math.abs(point.clientX - x)) < 6) return;
      if (distance <= Math.abs(point.clientX - x)) return finish();
      drag.moved = true;
      sheet.classList.add('sheet-dragging');
    }
    if (event.cancelable) event.preventDefault();
    sheet.style.setProperty('--sheet-offset', Math.max(0, distance) + 'px');
  }
  function end(event) {
    if (!drag?.moved) return finish();
    // A short pull snaps back without also clicking the close button.
    if (event.cancelable) event.preventDefault();
    const point = event.changedTouches[0];
    const distance = point.clientY - drag.y;
    finish(distance >= 64 && distance > Math.abs(point.clientX - drag.x));
  }
  document.addEventListener('touchstart', start, { passive: true, signal });
  document.addEventListener('touchend', end, { passive: false, signal });
  document.addEventListener('touchcancel', () => finish(), { signal });
  mobile.addEventListener('change', () => finish(), { signal });
  signal.addEventListener('abort', () => finish(), { once: true });
  return hideKeyboard;
}
