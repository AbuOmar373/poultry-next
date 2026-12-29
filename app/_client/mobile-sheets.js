// The drawer and the expanded bank editor keep their own positioning.
const sheets = 'dialog.dialog[open]:not(:has(#acc-feed-entry[data-expanded])), #choice-advanced[open], #choice-popup.choice-jump';

export function installMobileSheets(mobile, signal, dismiss) {
  // The software keyboard can shrink just the visual viewport on phones.
  const view = window.visualViewport;
  let frame;
  function revealField() {
    // Scroll only the sheet, leaving the page (and any parent sheet) alone.
    const field = document.activeElement;
    if (!field?.matches('input, textarea, select')) return;
    const sheet = field.closest('dialog.dialog[open]');
    if (!sheet?.matches(sheets) || sheet.matches('.choice-sheet')) return;
    const rect = field.getBoundingClientRect();
    const head = sheet.querySelector(':scope > .dialog-head');
    const foot = field.form?.querySelector('.form-foot');
    const top = (head?.getBoundingClientRect().bottom ?? sheet.getBoundingClientRect().top) + 8;
    const bottom = (foot?.offsetHeight ? foot.getBoundingClientRect().top : sheet.getBoundingClientRect().bottom) - 8;
    if (rect.top < top || rect.bottom > bottom) {
      sheet.scrollTop += rect.top - top - Math.max(0, (bottom - top - rect.height) / 2);
    }
  }
  function size() {
    cancelAnimationFrame(frame);
    const style = document.documentElement.style;
    const active = !signal.aborted && mobile.matches && view?.scale === 1;
    document.documentElement.toggleAttribute('data-sheet-compact', active && view.height < 330);
    if (active && view.height < innerHeight) {
      style.setProperty('--sheet-viewport', view.height + 'px');
      style.setProperty('--sheet-bottom', Math.max(0, innerHeight - view.height - view.offsetTop) + 'px');
      frame = requestAnimationFrame(revealField);
    } else {
      style.removeProperty('--sheet-viewport');
      style.removeProperty('--sheet-bottom');
    }
  }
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
    if (commit && sheet.isConnected && sheet.matches(sheets)) dismiss(sheet);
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
}
