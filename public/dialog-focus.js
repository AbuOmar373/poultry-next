function mobile() {
  return window.matchMedia('(max-width: 720px)').matches;
}

export function showDialog(panel) {
  const phone = mobile();
  if (phone) {
    // showModal remembers the active element and restores it on close.
    // Leave text editing before opening a second dialog over a form.
    const previous = document.activeElement;
    if (previous?.matches('input, textarea') || previous?.isContentEditable) previous.blur();
  }
  // Focus the sheet itself before the browser can pick its first field.
  panel.autofocus = phone;
  panel.showModal();
}

// Only for automatic focus when a form opens or changes, never a user tap.
export function focusDialogField(field, { select = false, preventScroll = false } = {}) {
  if (mobile() && field.matches('input, textarea')) return;
  field.focus({ preventScroll });
  if (select) field.select();
}
