import { currencyStep } from '../../public/base-currency.js';
import { showDialog } from '../../public/dialog-focus.js';
import { mountPartyPicker, partyField } from './party-picker.js';
export function createFields(ui) {
  const { model } = ui;
  const { E, I, today, endMonth, nextDay } = ui.format;
  const { tr } = ui.i18n;
  const { periodRows } = ui.widgets;

  function field(f) {
    const linkedParty = f.partyType && ui.permissions.finance();
    if (linkedParty) f = partyField(f, tr);
    const {
      name,
      label,
      type = 'text',
      value = '',
      options,
      required = true,
      help,
      full = false,
      autocomplete,
      step,
      min,
      readOnly = false,
    } = f;
    const id = f.id || 'f-' + name;
    const common = `id="${E(id)}" name="${E(name)}" ${required ? 'required' : ''} ${autocomplete ? `autocomplete="${E(autocomplete)}"` : ''} ${readOnly ? 'readonly' : ''}
      ${linkedParty ? `data-party-type="${E(f.partyType)}" data-party-key="${E(f.partyKey ?? '')}"` : ''}
      ${f.disabled ? 'disabled' : ''} ${f.list ? `list="${E(f.list)}"` : ''} ${f.max !== undefined ? `max="${E(f.max)}"` : ''}`;
    let input;
    if (options) {
      input = `<select ${common}><option value="">${E(f.emptyLabel ?? tr('— اختر —'))}</option>${options.map(([v, l]) => `<option value="${E(v)}" ${String(v) === String(value) ? 'selected' : ''}>${E(l)}</option>`).join('')}</select>`;
    } else if (type === 'textarea') {
      input = `<textarea ${common} dir="auto" maxlength="${f.maxLength || 500}">${E(value)}</textarea>`;
    } else {
      input = `<input ${common} type="${E(type)}" value="${E(value)}" ${step ? `step="${E(step)}"` : ''} ${min !== undefined ? `min="${E(min)}"` : ''} ${type === 'text' ? `dir="auto" maxlength="${f.maxLength || 160}"` : ''} ${type === 'email' ? 'dir="ltr" maxlength="254"' : ''} ${f.inputMode ? `inputmode="${E(f.inputMode)}"` : ''}>`;
    }
    if (f.list && !readOnly)
      input = `<span class="choice-entry">${input}<button type="button" data-choice-list
        aria-label="${tr('البحث في القائمة')}">${I('search')}</button></span>`;
    return `<div class="field ${full ? 'full' : ''}"><label for="${E(id)}">${E(label)}${required ? ' <span class="required-mark">*</span>' : ''}</label>${input}${help ? `<small>${E(help)}</small>` : ''}</div>`;
  }
  const tf = (name, label, value = '', required = true, help = '') => ({ name, label, value, required, help });
  const nf = (name, label, value = '', step = currencyStep(model.state), min = 0, help = '') => ({
    name,
    label,
    type: 'number',
    value,
    step,
    min,
    help,
  });
  const sf = (name, label, options, value = '', required = true, help = '') => ({
    name,
    label,
    options,
    value,
    required,
    help,
  });
  const df = (name, label, value = '', required = true) => ({ name, label, type: 'date', value, required });
  const flag = (name, label, value = 'no') =>
    sf(
      name,
      label,
      [
        ['no', tr('لا')],
        ['yes', tr('نعم')],
      ],
      value,
    );
  const noteField = (required = false) => ({
    name: 'note',
    label: tr('ملاحظة / سبب الحركة'),
    type: 'textarea',
    required,
    full: true,
  });
  function newRef(t) {
    return (
      t.toUpperCase().slice(0, 7) +
      '-' +
      (globalThis.crypto?.randomUUID?.().slice(0, 8).toUpperCase() ?? String(Date.now()).slice(-8))
    );
  }
  function defaultDate(t) {
    let d = model.month === today().slice(0, 7) ? today() : endMonth(model.month);
    if (t.startsWith('open_')) return model.state.start;
    if (
      t === 'daily' &&
      model.mode === 'demo' &&
      periodRows(model.state.dailyRecords).length >= Number(endMonth(model.month).slice(8)) &&
      model.state.flocks.length === 1
    )
      d = nextDay(endMonth(model.month));
    if (model.state.closedThrough && d <= model.state.closedThrough) d = nextDay(model.state.closedThrough);
    return d;
  }
  function dialog(title, subtitle, form, d = document.getElementById('dialog')) {
    if (!d) return;
    d.innerHTML = `<div class="dialog-head"><div><h2>${E(title)}</h2>${subtitle ? `<p class="caption">${E(subtitle)}</p>` : ''}</div><button type="button" class="btn icon-only ghost" aria-label="${tr('إغلاق')}" data-action="close-dialog">${I('close')}</button></div><div class="dialog-body">${form}</div>`;
    mountPartyPicker(d, model.state, tr);
    showDialog(d);
  }
  async function confirmAction(message) {
    if (!ui.mobileBack.mobile.matches) return window.confirm(message);
    const panel = document.createElement('dialog');
    panel.id = 'action-confirm';
    panel.className = 'dialog';
    panel.setAttribute('aria-label', tr('تأكيد'));
    panel.setAttribute('aria-describedby', 'action-question');
    ui.root.append(panel);
    const closed = new Promise(resolve => panel.addEventListener('close', resolve, { once: true }));
    dialog(tr('تأكيد'), '', `<p id="action-question">${E(message)}</p>
      <div class="form-foot">
        <button type="button" class="btn" data-action="close-dialog" autofocus>${tr('رجوع')}</button>
        <button type="button" class="btn primary" data-confirm>${tr('تأكيد')}</button>
      </div>`, panel);
    panel.querySelector('[data-confirm]').onclick = () => panel.close('confirmed');
    await closed;
    panel.remove();
    await ui.mobileBack.settled();
    return !ui.signal.aborted && panel.returnValue === 'confirmed';
  }
  function formHTML(id, fields, extra = '', attrs = '') {
    const translate = ['master-form', 'event-form', 'user-form'].includes(id);
    const hint = translate
      ? `<p class="caption">${tr('تُترجم النصوص تلقائيًا إلى اللغتين الأخريين عند الحفظ.')}</p>`
      : '';
    return `<form id="${E(id)}" ${attrs}><div class="form-grid">${fields.map(field).join('')}</div>${extra}${hint}<div class="form-error" role="alert"></div><div class="form-foot"><button type="submit" class="btn primary">${I('check')} ${tr('حفظ واعتماد')}</button><button type="button" class="btn" data-action="close-dialog">${tr('رجوع')}</button></div></form>`;
  }

  return { field, dialog, confirmAction, sf, formHTML, tf, nf, df, defaultDate, newRef, noteField, flag };
}
