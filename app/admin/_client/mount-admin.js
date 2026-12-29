import { adminReturnURL } from '../../../public/admin-routes.js';
import { pushPage } from '../../_client/mobile-back.js';
import { buttonProgress } from '../../_components/button-progress.js';
import { createAdminRequest } from '../_api/request.js';
import { sessionApi } from '../_api/session.js';
import { createControls } from '../_components/controls.js';
import { createDashboard } from '../_components/dashboard.js';
import { createDialogs } from '../_components/dialogs.js';
import { renderSetup } from '../_components/setup.js';
import { loadActivitySnapshot } from '../activity/_api/activity.js';
import { createActivity } from '../activity/_components/activity.js';
import { emailLogApi } from '../email-log/_api/email-log.js';
import { createEmailLog } from '../email-log/_components/email-log.js';
import { farmsApi } from '../farms/_api/farms.js';
import { createFarms } from '../farms/_components/farms.js';
import { createTenantEditor } from '../farms/_components/tenant-editor.js';
import { plansApi } from '../plans/_api/plans.js';
import { createPlans } from '../plans/_components/plans.js';
import { renewalsApi } from '../renewal-history/_api/renewals.js';
import { watchRenewals } from '../renewal-history/_api/watch-renewals.js';
import { createRenewalHistory, historyFields } from '../renewal-history/_components/renewal-history.js';
import { smtpApi } from '../smtp/_api/smtp.js';
import { createSmtp } from '../smtp/_components/smtp.js';
import { bindAdminEvents } from './events.js';
import { createAdminModel } from './model.js';
import { installAdminRecords } from './record-controls.js';

export function mountAdmin(root, section = 'farms') {
  const lifetime = new AbortController();
  const model = createAdminModel(section, document.documentElement.lang);
  const ui = createControls(model, editorURL);
  const { t, byId, languages, escape, btn, date } = ui;
  const request = createAdminRequest(model, t, lifetime.signal);
  const session = sessionApi(request);
  const tenants = farmsApi(request);
  const renewals = renewalsApi(request);
  const loadSnapshot = () => model.view === 'activity' ? loadActivitySnapshot(request) : tenants.overview();

  const plans = createPlans(model, ui, plansApi(request));
  const farms = createFarms(root, model, ui, plans);
  const tenantEditor = createTenantEditor(root, model, ui, plans, farms, tenants);
  const smtp = createSmtp(ui, smtpApi(request));
  const emailLog = createEmailLog(model, ui, emailLogApi(request));
  const historyView = createRenewalHistory(root, model, ui, plans, farms, renewals, { notice, sessionEnded });
  const views = {
    farms, plans, smtp,
    activity: createActivity(model, ui, plans, farms),
    'renewal-history': historyView,
    'email-log': emailLog,
  };
  const { dashboard, renderList, loadHistory } = createDashboard(root, model, ui, views, { syncFilters, sessionEnded });
  const address = () => location.pathname + location.search;
  const { modal, closeDialog } = createDialogs(model, ui, { plans, farms, emailLog, tenantEditor }, {
    editorURL, address, setAddress, closeEditorRoute, loadSnapshot, refreshList, reload,
  });
  const { planSelection, planChoices, dateFields } = tenantEditor;
  const removeRecords = installAdminRecords(root, model, ui, plans, { planSelection, run, modal });

  function localize(value) {
    model.lang = Object.hasOwn(languages, value) ? value : model.lang;
    document.documentElement.lang = model.lang;
    document.documentElement.dir = model.lang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('welcome') + ' · ' + t('brand');
  }
  function notice(message, bad = false) {
    if (lifetime.signal.aborted) return;
    clearTimeout(model.noticeTimer);
    root.querySelector('.toast')?.remove();
    const el = document.createElement('div');
    el.className = 'toast' + (bad ? ' error' : '');
    el.setAttribute('role', bad ? 'alert' : 'status');
    el.textContent = message;
    root.append(el);
    model.noticeTimer = setTimeout(() => el.remove(), 5500);
  }

  function setAddress(url, push = false) {
    if (model.routePending || model.closingTo || address() === url) return;
    if (push) pushPage(url);
    else history.replaceState(null, '', url);
  }
  function listURL() {
    const fields = model.view === 'renewal-history' ? model.historyFilter
      : model.view === 'email-log' ? { type: model.emailFilter.type, status: model.emailFilter.status, page: model.emailFilter.page }
      : { status: model.status, plan: model.plan, page: model.page + 1 };
    return adminReturnURL('/admin/' + model.view + '?' + new URLSearchParams(fields));
  }
  function syncFilters(push = false) {
    if (byId('adm-dialog')?.open) return;
    setAddress(listURL(), push);
    // The toolbar stays mounted as the filtered table is redrawn.
    const create = root.querySelector('a[data-action=create]');
    if (create) create.href = editorURL('create');
  }
  function editorURL(action, row) {
    const list = listURL();
    const field = action === 'subscription' ? 'subscription=' + encodeURIComponent(row.tenant)
      : action === 'edit-plan' ? 'edit=' + encodeURIComponent(row.id)
      : action === 'create' || action === 'add-plan' ? 'new=1' : '';
    return field ? list + (list.includes('?') ? '&' : '?') + field : null;
  }
  function closeEditorRoute(dialog) {
    if (!dialog.dataset.route || model.routePending) return;
    delete dialog.dataset.route;
    document.title = root.querySelector('.adm-title h1').textContent + ' · ' + t('brand');
    // Closing a dialog entered from this list should consume its history
    // entry. A bookmarked editor has no in-app parent to navigate back to.
    const previous = history.state?.adminFrom;
    const list = listURL();
    if (previous === list || (previous === '/admin' && list === '/admin/farms')) {
      model.closingTo = previous;
      history.back();
    } else setAddress(list);
  }
  function restoreAddress() {
    const url = adminReturnURL(address()) || '/admin';
    setAddress(url);
    const [path, search] = url.split('?');
    const params = new URLSearchParams(search);
    const value = (key) => params.get(key) || '';
    model.view = path.split('/')[2] || 'farms';
    model.page = Number(value('page') || 1) - 1;
    if (model.view === 'farms') {
      model.query = '';
      model.status = value('status');
      model.plan = value('plan');
    } else if (model.view === 'renewal-history') {
      for (const key of historyFields) model.historyFilter[key] = value(key);
      model.historyFilter.page = model.page + 1;
    } else if (model.view === 'email-log') {
      Object.assign(model.emailFilter, { type: value('type'), status: value('status'), recipient: '', page: model.page + 1 });
    }
    const rendered = dashboard();
    if (params.has('new')) modal(model.view === 'plans' ? 'add-plan' : 'create', undefined, true);
    if (params.has('subscription') || params.has('edit')) {
      const edit = params.has('edit');
      const record = edit ? model.data.plans.find((item) => item.id === value('edit'))
        : model.data.tenants.find((item) => item.tenant === value('subscription'));
      if (record) modal(edit ? 'edit-plan' : 'subscription', record, true);
      else syncFilters();
    }
    return rendered;
  }
  function sessionEnded(loggedOut = false) {
    if (model.redirecting) return;
    model.redirecting = true;
    clearTimeout(model.noticeTimer);
    clearTimeout(model.emailSearchTimer);
    model.emailRows = [];
    model.historyRequest?.abort();
    model.historyExport?.controller.abort();
    stopRenewals();
    model.admin = model.data = null;
    root.replaceChildren();
    const next = !loggedOut && adminReturnURL(address());
    window.location.replace(next && next !== '/admin' ? '/login?next=' + encodeURIComponent(next) : '/login');
  }

  async function reload(preserveSmtp = false, restore = false) {
    model.data = await loadSnapshot();
    if (restore) return restoreAddress();
    // Capture raw input only when replacing the DOM. This keeps edits made
    // while switching languages, including an empty or partially edited port.
    const form = preserveSmtp && byId('smtp-form');
    if (!form) return dashboard();
    return dashboard({
      settings: form.settings,
      values: { ...Object.fromEntries(new FormData(form)), enabled: form.elements.enabled.checked },
      recipient: byId('smtp-recipient').value,
    });
  }
  // Refresh only the figures and list. Search input, selectors and any open
  // dialog keep their DOM nodes, focus, and the version the edit started with.
  function refreshList(next) {
    const focused = document.activeElement?.closest('#adm-results [data-action]');
    const tenant = focused?.closest('tr')?.dataset.tenant;
    const packageId = focused?.closest('[data-plan-id]')?.dataset.planId;
    const previous = model.data;
    model.data = next;
    byId('adm-today').textContent = date(model.data.today);
    if (model.view === 'smtp' || model.view === 'email-log') return;
    if (model.view === 'plans' && JSON.stringify(model.data.plans) === JSON.stringify(previous.plans)) return;
    const planFilter = byId('tenant-plan');
    if (planFilter)
      planFilter.innerHTML = `<option value="">${t('allPlans')}</option>${plans.planOptions(model.plan, model.data.plans, true)}`;
    if (model.view === 'renewal-history') {
      if (
        next.tenants.length !== previous.tenants.length ||
        next.tenants.some(
          (row, i) => row.tenant !== previous.tenants[i].tenant || row.farmName !== previous.tenants[i].farmName,
        )
      )
        byId('renewal-tenant').innerHTML = historyView.farmChoices();
      return loadHistory(true);
    }
    for (const filter of root.querySelectorAll('[data-filter]')) {
      const value = String(model.data.tenants.filter((row) => farms.match(row, filter.dataset.filter)).length);
      const counter = filter.querySelector('strong');
      if (counter.textContent !== value) counter.textContent = value;
    }
    renderList();
    if (focused) {
      const scope = tenant
        ? `tr[data-tenant="${CSS.escape(tenant)}"] `
        : packageId
          ? `[data-plan-id="${CSS.escape(packageId)}"] `
          : '';
      const target = byId('adm-results').querySelector(
        `${scope}[data-action="${focused.dataset.action}"]:not(:disabled)`,
      );
      (target ?? byId('tenant-search') ?? root.querySelector('[data-action=refresh]')).focus({
        preventScroll: true,
      });
    }
  }
  let renewalFeed;
  function stopRenewals() {
    renewalFeed?.stop();
    renewalFeed = undefined;
  }

  async function start(restore = false) {
    const state = await session.current();
    if (restore && model.admin && state.admin?.username === model.admin.username && byId('adm-dialog')?.open) return;
    model.admin = state.admin;
    localize(model.admin?.language);
    if (model.admin) return reload(false, true);
    if (state.setup) return renderSetup(root, ui);
    sessionEnded();
  }
  async function setLanguage(value) {
    if (model.admin) {
      model.admin = (await session.language(value)).admin;
      localize(model.admin.language);
      await reload(model.view === 'smtp');
      byId('admin-language')?.focus();
      return;
    }
    const draft = new FormData(root.querySelector('form'));
    localize(value);
    renderSetup(root, ui);
    for (const [name, entry] of draft) root.querySelector('form').elements.namedItem(name).value = entry;
    byId('admin-language').focus();
  }
  async function submitForm(form) {
    if (form.id === 'smtp-form' || form.id === 'smtp-test-form') return smtp.submitSmtp(form.id === 'smtp-test-form');
    const raw = Object.fromEntries(new FormData(form));
    if (form.id === 'plan-form' || form.id === 'plan-status-form')
      return plans.submitPlan(form, { closeDialog, planChoices, dateFields, refreshList, notice });
    if (form.id === 'resend-email-form') return emailLog.resend(form, { notice, closeDialog, loadHistory });
    if (form.id === 'admin-setup') {
      model.admin = (await session.setup(raw)).admin;
      localize(model.admin.language);
      root.innerHTML = `<div class="loading">${t('loading')}</div>`;
      return reload(false, true);
    }
    if (form.id === 'admin-password') {
      model.admin = (await session.password(raw)).admin;
      stopRenewals();
      closeDialog();
      notice(t('saved'));
      return;
    }
    return tenantEditor.save(form, raw, { closeDialog, closeEditorRoute, reload, notice });
  }

  async function run(work, form, refreshButton) {
    if (model.busy || model.redirecting) return;
    model.busy = true;
    root.setAttribute('aria-busy', 'true');
    const button = form?.querySelector('button[type=submit]');
    const saving = form?.matches('#tenant-form, #subscription-form, #admin-password, #plan-form, #smtp-form');
    const message = refreshButton ? t('refreshing') : saving ? t('saving') : null;
    const finish = buttonProgress(refreshButton ?? button, message, lifetime.signal);
    if (form) form.querySelector('.form-error').textContent = '';
    try {
      await work();
    } catch (err) {
      if (model.redirecting) return;
      if (err.status === 401 && (model.admin || form?.id !== 'admin-setup')) {
        sessionEnded();
      } else if (form?.isConnected) {
        if (err.status === 409 && (form.record || form.id === 'tenant-form')) {
          form.closest('dialog').dataset.stale = 'yes';
          form.dataset.stale = 'yes';
          form.querySelector('.form-error').textContent = t('stale');
        } else form.querySelector('.form-error').textContent = err.message;
      } else if (!root.querySelector('form, .adm-header')) {
        root.innerHTML = `<div class="adm-empty"><p role="alert">${escape(err.message)}</p>${btn('retry', 'retry', 'refresh')}${model.admin ? btn('logout', 'logout', 'logout', 'ghost') : ''}</div>`;
      } else notice(err.message, true);
    } finally {
      finish?.();
      if (lifetime.signal.aborted) return;
      model.busy = false;
      root.removeAttribute('aria-busy');
      if (byId('admin-language')) byId('admin-language').value = model.lang;
      if (model.admin && byId('adm-results')) {
        renewalFeed ??= watchRenewals(model, ui, renewals, {
          pending: farms.pending, loadSnapshot, refreshList, notice, sessionEnded, loadHistory,
        });
        renewalFeed.sync();
      } else stopRenewals();
      if (model.routePending) {
        model.routePending = false;
        if (model.admin && model.data && !model.redirecting) run(restoreAddress);
      }
    }
  }

  bindAdminEvents(root, model, ui, lifetime.signal, {
    run, start, session, sessionEnded, stopRenewals, setLanguage,
    submitForm, reload, modal, closeDialog, dashboard, renderList,
    address, setAddress, syncFilters, restoreAddress, loadHistory,
    loadSmtp: smtp.loadSmtp, updateSmtp: smtp.updateSmtp, exportHistory: historyView.exportHistory,
    planLanguage: plans.planLanguage, planChoices, dateFields,
  });
  // Strict Mode can dispose the first mount before its initial request starts.
  let started = false;
  queueMicrotask(() => {
    if (lifetime.signal.aborted) return;
    started = true;
    run(start);
  });

  return () => {
    if (lifetime.signal.aborted) return;
    model.redirecting = true;
    lifetime.abort();
    clearTimeout(model.noticeTimer);
    clearTimeout(model.emailSearchTimer);
    model.historyRequest?.abort();
    model.historyExport?.controller.abort();
    stopRenewals();
    removeRecords();
    root.removeAttribute('aria-busy');
    root.hidden = false;
    if (started) root.replaceChildren();
  };
}
