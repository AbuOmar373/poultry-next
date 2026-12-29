import { pushPage } from '../../_client/mobile-back.js';
import { showDialog } from '../../../public/dialog-focus.js';

export function createDialogs(model, ui, { plans, farms, emailLog, tenantEditor }, {
  editorURL, address, setAddress, closeEditorRoute, loadSnapshot, refreshList, reload,
}) {
  const { t, byId, input, password, footer, iconBtn } = ui;
  const { planLabel, planTerms, planLanguage, localizedPlan } = plans;
  const { farmLabel, farmStatus, subLabel } = farms;
  const { planChoices, dateFields } = tenantEditor;

  function editor(action, row) {
    if (['add-plan', 'edit-plan', 'plan-status'].includes(action)) return plans.dialog(action, row);
    if (action === 'resend-email') return emailLog.dialog(row);
    if (action === 'password') {
      return {
        title: 'changePassword',
        content: `<form id="admin-password">
          ${input('current', 'current', 'type="password" dir="ltr" autocomplete="current-password"')}
          ${password('newPassword')}${footer('save')}
        </form>`,
      };
    }
    return tenantEditor.dialog(action, row);
  }

  function modal(action, row, restoring = false) {
    let dialog = byId('adm-dialog');
    if (action === 'edit-plan' && dialog.open) {
      // Keep the farm draft, including passwords and pending renewal terms, in its own form.
      dialog = dialog.appendChild(document.createElement('dialog'));
      dialog.id = 'adm-linked-plan';
      dialog.className = 'dialog';
      dialog.setAttribute('aria-labelledby', dialog.id + '-heading');
    }
    const { title, content } = editor(action, row);
    dialog.innerHTML = `<div class="dialog-head"><h2 id="${dialog.id}-heading">${t(title)}</h2>
      ${iconBtn('close', 'close', 'close')}</div>
      <div class="dialog-body">
        ${row?.tenant ? `<div class="adm-record"><div>${farmLabel(row)}${row.package ? `<small>${planLabel(row)} · ${planTerms(row.package)}</small>` : ''}</div>${farmStatus(row)}${subLabel(row)}</div>` : ''}
        ${content}
      </div>`;
    for (const form of dialog.querySelectorAll('form')) {
      form.record = row;
      if (form.id === 'plan-form') planLanguage(form, row ? localizedPlan(row).code : model.lang);
      if (form.elements.namedItem('plan')) {
        form.catalog = model.data.plans;
        planChoices(form);
        dateFields(form, row ? undefined : 'plan');
      }
    }
    showDialog(dialog);
    dialog.scrollTop = 0;
    // Nested plan pickers keep the parent form (including any unsaved
    // values) mounted. Only the top-level editor is a shareable address.
    if (dialog.id === 'adm-dialog') {
      const url = editorURL(action, row);
      if (url) {
        dialog.dataset.route = url;
        if (restoring) setAddress(url);
        else pushPage(url, { adminFrom: address() });
        document.title = t(title) + ' · ' + t('brand');
      }
    }
  }
  function closeDialog() {
    const linked = byId('adm-linked-plan');
    if (linked) {
      linked.close();
      linked.remove();
      if (linked.dataset.stale) return loadSnapshot().then(refreshList);
      return;
    }
    const dialog = byId('adm-dialog');
    for (const action of ['cancel', 'decline']) {
      const confirm = byId(action + '-form');
      if (confirm && !confirm.hidden) {
        confirm.hidden = true;
        byId('subscription-form').hidden = false;
        dialog.querySelector(`[data-action="${action}"]`).focus();
        return;
      }
    }
    dialog.close();
    closeEditorRoute(dialog);
    dialog.replaceChildren();
    if (dialog.dataset.stale) {
      delete dialog.dataset.stale;
      return reload();
    }
  }

  return { modal, closeDialog };
}
