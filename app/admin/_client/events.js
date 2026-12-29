import { planLimits } from '../plans/_components/plans.js';
import { focusDialogField } from '../../../public/dialog-focus.js';
import { historyFields } from '../renewal-history/_components/renewal-history.js';
import { installMobileBack } from '../../_client/mobile-back.js';
import { installNumberInput } from '../../_client/number-input.js';

export function bindAdminEvents(root, model, ui, signal, handlers) {
  installNumberInput(root, signal);
  const { t, byId } = ui;
  const {
    run, start, session, sessionEnded, stopRenewals, setLanguage,
    submitForm, reload, modal, closeDialog, dashboard, renderList,
    address, setAddress, syncFilters, restoreAddress, loadHistory,
    loadSmtp, updateSmtp, exportHistory, planLanguage, planChoices, dateFields,
  } = handlers;
  const listen = (target, type, handler, capture = false) =>
    target.addEventListener(type, handler, { capture, signal });

  listen(root, 'submit', (e) => {
    e.preventDefault();
    if (e.target.dataset.stale) return;
    run(() => submitForm(e.target), e.target);
  });
  listen(
    root,
    'cancel',
    (e) => {
      e.preventDefault();
      if (!model.busy) run(closeDialog);
    },
    true,
  );
  listen(root, 'click', (e) => {
    const button = e.target.closest('button[data-action], a[data-action]');
    if (button?.tagName === 'A') {
      if (e.defaultPrevented || e.button || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return;
      e.preventDefault();
    }
    if (!button || model.busy) return;
    const action = button.dataset.action;
    if (action === 'renewal-xlsx' || action === 'renewal-pdf') return exportHistory(action);
    const id = button.closest('tr')?.dataset.tenant;
    run(async () => {
      switch (action) {
        case 'retry':
          return start();
        case 'refresh':
          if (model.view === 'email-log') return loadHistory();
          return model.view === 'smtp' ? loadSmtp() : reload();
        case 'retry-history':
          loadHistory();
          return;
        case 'logout':
          await session.logout();
          return sessionEnded(true);
        case 'activity':
        case 'plans':
        case 'smtp':
        case 'email-log':
        case 'renewal-history':
        case 'farms':
          if (model.view === 'smtp' && action === 'smtp') return;
          setAddress(button.getAttribute('href'), true);
          return restoreAddress();
        case 'prev':
        case 'next':
          if (model.view === 'renewal-history') model.historyFilter.page += action === 'prev' ? -1 : 1;
          else if (model.view === 'email-log') model.emailFilter.page += action === 'prev' ? -1 : 1;
          else model.page += action === 'prev' ? -1 : 1;
          syncFilters(true);
          renderList();
          byId('adm-results').scrollIntoView({ block: 'start' });
          return;
        case 'filter':
          model.status =
            button.dataset.filter === 'total' || button.dataset.filter === model.status ? '' : button.dataset.filter;
          model.page = 0;
          syncFilters();
          return renderList();
        case 'clear':
          if (model.view === 'email-log') {
            for (const key of ['recipient', 'type', 'status']) model.emailFilter[key] = byId('email-' + key).value = '';
            model.emailFilter.page = 1;
            syncFilters();
            loadHistory();
            return byId('email-recipient').focus();
          }
          if (model.view === 'renewal-history') {
            for (const key of historyFields) model.historyFilter[key] = byId('renewal-' + key).value = '';
            model.historyFilter.page = 1;
            syncFilters();
            loadHistory();
            return byId('renewal-tenant').focus();
          }
          model.query = model.status = model.plan = '';
          model.page = 0;
          syncFilters();
          dashboard();
          return byId('tenant-search').focus();
        case 'resend-email': {
          const emailId = button.closest('tr').dataset.emailId;
          const row = model.emailRows.find((record) => String(record.id) === emailId);
          if (row?.canResend) modal(action, row);
          return;
        }
        case 'add-plan':
          return modal(action);
        case 'edit-plan':
        case 'plan-status': {
          const item = model.data.plans.find((entry) => entry.id === button.closest('[data-plan-id]').dataset.planId);
          if (item) return modal(action, item);
          return;
        }
        case 'plan-language':
          return planLanguage(button.form, button.dataset.planLang);
        case 'create':
        case 'password':
        case 'status':
        case 'subscription':
          return modal(action, id && model.data.tenants.find((row) => row.tenant === id));
        case 'renew': {
          const form = byId('subscription-form');
          form.dataset.renew = 'yes';
          form.querySelector('[data-renewal]').hidden = false;
          form.querySelector('button[type=submit]').textContent = t('saveRenewal');
          planChoices(form, true);
          dateFields(form, 'renew');
          focusDialogField(form.elements.plan.value ? form.elements.end : form.elements.plan);
          return;
        }
        case 'decline':
        case 'cancel': {
          const confirm = byId(action + '-form');
          byId('subscription-form').hidden = true;
          confirm.hidden = false;
          focusDialogField(confirm.elements.namedItem('reason') ?? confirm.querySelector('[data-action=close]'));
          return;
        }
        case 'close':
          return closeDialog();
      }
    }, undefined, action === 'refresh' ? button : undefined);
  });
  listen(root, 'input', (e) => {
    if (e.target.form?.id === 'plan-form' && !e.target.form.dataset.stale) {
      e.target.form.querySelector('.form-error').textContent = '';
    }
    if (e.target.id === 'email-recipient') {
      model.emailFilter.recipient = e.target.value;
      model.emailFilter.page = 1;
      syncFilters();
      model.historyRequest?.abort();
      clearTimeout(model.emailSearchTimer);
      model.emailSearchTimer = setTimeout(loadHistory, 300);
      return;
    }
    if (e.target.form?.id === 'smtp-form') updateSmtp();
    if (e.target.id === 'smtp-recipient') byId('smtp-test-result').textContent = '';
    if (e.target.name === 'reason') {
      e.target.form.querySelector('[data-reason-count]').textContent = e.target.value.length;
    }
    if (e.target.id === 'tenant-search') {
      model.query = e.target.value;
      model.page = 0;
      syncFilters();
      renderList();
    }
  });
  listen(root, 'change', (e) => {
    const field = e.target;
    if (field.id === 'admin-language') return run(() => setLanguage(field.value));
    if (field.id === 'adm-unit') {
      field.form.elements.duration.max = planLimits[field.value];
      return;
    }
    if (field.id === 'email-type' || field.id === 'email-status') {
      model.emailFilter.type = byId('email-type').value;
      model.emailFilter.status = byId('email-status').value;
      model.emailFilter.page = 1;
      syncFilters();
      return loadHistory();
    }
    if (field.form?.id === 'smtp-form') {
      const port = field.form.elements.port;
      if (field.name === 'secure' && ['465', '587'].includes(port.value)) {
        port.value = field.value === 'true' ? '465' : '587';
      }
      return updateSmtp();
    }
    if (field.closest('.renewal-filters')) {
      for (const key of historyFields) model.historyFilter[key] = byId('renewal-' + key).value;
      model.historyFilter.page = 1;
      syncFilters();
      return loadHistory();
    }
    if (field.id === 'tenant-status' || field.id === 'tenant-plan') {
      model.status = byId('tenant-status').value;
      model.plan = byId('tenant-plan').value;
      model.page = 0;
      syncFilters();
      renderList();
    }
    if (field.form && ['plan', 'start', 'end'].includes(field.name)) dateFields(field.form, field.name);
  });
  const { handlePopState } = installMobileBack(root, signal);
  listen(window, 'popstate', () => {
    if (handlePopState()) return;
    const alreadyClosed = model.closingTo === address();
    model.closingTo = undefined;
    if (alreadyClosed || !model.admin || model.redirecting) return;
    if (model.busy) model.routePending = true;
    else run(restoreAddress);
  });
  listen(window, 'pagehide', () => {
    clearTimeout(model.emailSearchTimer);
    if (byId('smtp-password')) byId('smtp-password').value = '';
    model.historyRequest?.abort();
    stopRenewals();
  });
  // A restored history entry can predate a logout in another tab.
  listen(window, 'pageshow', (event) => {
    if (!event.persisted) return;
    run(async () => {
      root.hidden = true;
      try {
        await start(true);
      } catch (error) {
        if (!signal.aborted) root.replaceChildren();
        throw error;
      } finally {
        if (!signal.aborted) root.hidden = false;
      }
    });
  });
}
