export const draftButtons = '[data-save-draft], [data-pe-draft], [data-je-draft]';

// Keep the original label, icon and dimensions, including on compact toolbars.
export function buttonProgress(button, message, signal, detail) {
  if (!button || signal.aborted) return;
  const controls = button.form && button.matches('[type=submit], ' + draftButtons)
    ? button.form.querySelectorAll('button:is([type=submit], ' + draftButtons + '):enabled')
    : [button];
  for (const control of controls) control.disabled = true;
  function unlock() {
    for (const control of controls) if (!control.form?.dataset.stale) control.disabled = false;
  }
  if (!message) return unlock;

  const face = button.closest('details[data-dash-menu]')?.querySelector('summary') ?? button;
  face.classList.add('button-pending');
  face.setAttribute('aria-busy', 'true');
  const wave = document.createElement('span');
  wave.className = 'button-wave';
  wave.setAttribute('aria-hidden', 'true');
  wave.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
  face.append(wave);

  // A modal makes the rest of the document inert. Keep the live region outside
  // the disabled form, and follow it back to the page during the final refresh.
  const dialog = button.closest('dialog[open]');
  const status = document.createElement('div');
  status.className = 'button-status';
  status.setAttribute('role', 'status');
  (dialog ?? document.body).append(status);
  status.textContent = message;
  const onClose = () => document.body.append(status);
  dialog?.addEventListener('close', onClose, { once: true });
  const timer = detail && setTimeout(() => { status.textContent = message + ' ' + detail; }, 3000);

  function finish() {
    signal.removeEventListener('abort', finish);
    dialog?.removeEventListener('close', onClose);
    clearTimeout(timer);
    status.remove();
    wave.remove();
    face.classList.remove('button-pending');
    face.removeAttribute('aria-busy');
    unlock();
  }
  signal.addEventListener('abort', finish, { once: true });
  return finish;
}
