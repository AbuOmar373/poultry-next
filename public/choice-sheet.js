import { showDialog } from './dialog-focus.js';

// Use the same native modal and drag handle as the other phone dialogs.
const captions = {
  ar: ['اختيار قيمة', 'إغلاق', 'استخدام النص', 'مسح القيمة', 'تم'],
  en: ['Choose a value', 'Close', 'Use text', 'Clear value', 'Done'],
  hi: ['मान चुनें', 'बंद करें', 'टेक्स्ट का उपयोग करें', 'मान हटाएँ', 'हो गया'],
};

function caption() {
  return captions[document.documentElement.lang] || captions.ar;
}

export function choiceSheet(title, dismiss) {
  const [fallback, close] = caption();
  const panel = document.createElement('dialog');
  panel.id = 'choice-popup';
  panel.className = 'dialog choice-popup choice-sheet';
  panel.setAttribute('aria-labelledby', 'choice-heading');
  panel.innerHTML = `<div class="dialog-head">
    <h2 id="choice-heading"></h2>
    <button type="button" data-action="close-dialog" aria-label="${close}"></button>
  </div>`;
  panel.querySelector('h2').textContent = title || fallback;
  panel.querySelector('button').onclick = event => {
    event.stopPropagation();
    dismiss();
  };
  panel.oncancel = event => {
    event.preventDefault();
    dismiss();
  };
  panel.addEventListener('click', event => {
    if (event.target === panel && event.clientY < panel.getBoundingClientRect().top) dismiss();
  });
  panel.addEventListener('dismiss', dismiss);
  return panel;
}

export function textAction(value) {
  const [, , use, clear] = caption();
  return value ? use + ' «' + value + '»' : clear;
}

// An editable datalist may have a hidden search trigger when a record is
// selected. Don't fall back to focusing the text input between two sheets.
export function restoreChoiceFocus(control, mobile) {
  if (mobile && control.list) {
    const trigger = control.closest('.choice-entry')?.querySelector('[data-choice-list]');
    (trigger?.offsetWidth ? trigger : control.closest('dialog[open]'))?.focus({ preventScroll: true });
  } else {
    control.focus({ preventScroll: true });
  }
}

// Keep the original checkboxes inside their report so its existing search,
// dependent filters, selection counts and form submission keep working.
export function openChecklist(section, mobile, signal) {
  const summary = section.querySelector('summary');
  const search = section.querySelector('input[type=search]');
  const list = section.querySelector('.gl-checklist');
  const panel = choiceSheet(summary.firstChild.textContent.trim(), close);
  const done = document.createElement('button');
  done.type = 'button';
  done.className = 'btn primary choice-done';
  done.textContent = caption()[4];
  done.onclick = close;
  search.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      search.blur();
    }
  };
  function close() {
    mobile.removeEventListener('change', close);
    signal.removeEventListener('abort', close);
    search.onkeydown = null;
    panel.close();
    section.append(search, list);
    panel.remove();
    section.open = false;
    summary.focus({ preventScroll: true });
  }
  section.open = true;
  panel.append(search, list, done);
  section.append(panel);
  mobile.addEventListener('change', close);
  signal.addEventListener('abort', close);
  showDialog(panel);
}
