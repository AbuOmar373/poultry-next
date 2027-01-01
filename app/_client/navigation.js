import { stockURL } from '../../public/stock-routes.js';
import { farmRoute, workspaceURL, pagePath } from '../../public/farm-routes.js';
import { adminReturnURL } from '../../public/admin-routes.js';
import { accountingURL } from '../accounts/_components/index.js';
import { isProfessional } from '../accounts/_components/professional-menu.js';
import { pushPage } from './mobile-back.js';
import { clearancePath } from '../../public/bank-filters.js';
import { needsBudgetVariance } from '../../public/variance-range.js';

export function createRouting(ui) {
  const { model } = ui;
  const { today } = ui.format;
  const { finance, owner } = ui.permissions;
  const { loadView } = ui.workspace;

  // These are only display preferences. A private browser can block storage
  // without affecting registration or session authentication.
  function farmPreference(key, value) {
    try {
      const storage = key === 'farmTenant' ? localStorage : sessionStorage;
      const name = key === 'farmTenant' ? key : key + ':' + model.user.tenant + ':' + model.user.username;
      if (value === null) return storage.removeItem(name);
      if (value === undefined) return storage.getItem(name);
      storage.setItem(name, value);
    } catch {
      return null;
    }
  }
  function initialMonth() {
    return today().slice(0, 7);
  }
  const isLoginPath = () => ['/login', '/login/'].includes(window.location.pathname);
  const masterDirty = () => Object.values(ui.masters.masterDesks).some((desk) => desk.dirty());
  const canLeave = () => !masterDirty() ||
    ui.fields.confirmAction(ui.i18n.tr('مغادرة النموذج وتجاهل التغييرات غير المحفوظة؟'));
  const address = () => location.pathname + location.search + location.hash;
  const requestedURL = () => isLoginPath() ? new URLSearchParams(location.search).get('next') : address();
  function writeURL(url, push = false) {
    if (ui.signal.aborted || address() === url) return;
    if (push) pushPage(url);
    else history.replaceState(null, '', url);
  }
  function loginURL(step) {
    const params = new URLSearchParams();
    const target = requestedURL();
    const next = farmRoute(target)?.url || adminReturnURL(target);
    if (next && next !== '/') params.set('next', next);
    if (step === 'register') params.set('step', step);
    // A recovery code and its email address live only in the open form.
    if (step === 'forgot-password' || step === 'reset-password') params.set('step', 'forgot-password');
    return '/login' + (params.size ? '?' + params : '');
  }
  function withPeriod(href) {
    const params = new URLSearchParams();
    if (model.month !== initialMonth()) params.set('month', model.month);
    return workspaceURL(href, params);
  }
  function reportURL(tab = model.reportTab) {
    const params = new URLSearchParams();
    if (tab !== 'cost') params.set('tab', tab);
    if (model.flockFilter && tab !== 'close') params.set('flock', model.flockFilter);
    if (tab === 'journal' && model.ledgerAccount) params.set('account', model.ledgerAccount);
    return withPeriod('/reports' + (params.size ? '?' + params : ''));
  }
  function accountingTarget(code) {
    return accountingURL(code, {}, model.page === 'accounts' && isProfessional(model.accountingPath));
  }
  function navURL(destination, code) {
    if (destination === 'stock') return withPeriod(stockURL(code));
    if (destination === 'reports') return reportURL();
    if (destination === 'accounts') return withPeriod(accountingTarget(code));
    const query = code ? '?code=' + encodeURIComponent(code) : destination === 'items' ? '?disabled=0' : '';
    return withPeriod(pagePath(destination) + query);
  }
  function currentURL() {
    if (model.page === 'stock') return withPeriod(model.stockPath);
    if (model.page === 'accounts') return withPeriod(model.accountingPath);
    if (ui.masters.masterDesks[model.page]) return withPeriod(ui.masters.masterDesks[model.page].currentURL());
    if (model.translationView) return withPeriod('/settings?view=translations');
    return navURL(model.page);
  }
  function translations(restore) {
    return { rows: [], query: '', kind: '', origin: '', index: 0, restore };
  }
  // Select the screen before fetching its data. Only some roles can load
  // users, translations, audit entries or subscription information.
  function selectRoute(route) {
    if (!route || !ui.shell.navItems().some(([id]) => id === route.page)) route = farmRoute('/');
    if (route.page === 'stock' && !ui.stock.allowed(route.url))
      route = farmRoute(workspaceURL('/stock',route.params));
    model.page = route.page;
    model.stockPath = model.page === 'stock' ? route.url : '/stock';
    model.accountingPath = model.page === 'accounts' ? route.url : '/accounts';
    model.month = route.params.get('month') || initialMonth();
    const end=route.params.get('bfTo')?.slice(0,7);
    if (clearancePath(route.url) && !route.params.has('bfInvalid') && end>model.month &&
        end<=initialMonth()) model.month=end;
    if (model.month > initialMonth()) model.month = initialMonth();
    if (model.state && model.month < model.state.start.slice(0, 7)) model.month = model.state.start.slice(0, 7);
    model.reportTab = route.params.get('tab') || 'cost';
    model.flockFilter = route.params.get('flock') || '';
    model.ledgerAccount = route.params.get('account') || '';
    model.translationView = finance() && route.params.get('view') === 'translations' ? translations() : null;
    model.search = '';
    writeURL(withPeriod(route.url));
  }
  async function loadRoute() {
    try {
      return await loadView(model.language);
    } catch (error) {
      // A bookmark may predate the farm's first accounting period.
      if (![400, 422].includes(error.status) || model.month === initialMonth()) throw error;
      model.month = initialMonth();
      return loadView(model.language);
    }
  }
  async function navigate(destination, code) {
    if (model.loading || !ui.shell.navItems().some(([id]) => id === destination) || !(await canLeave())) return;
    model.loading = true;
    try {
      if (destination === 'subscription' && owner()) model.state.subscription = await ui.subscriptions.current();
      if (destination === 'settings' && owner()) model.users = await ui.preferences.users();
      if (destination === 'audit' && finance()) model.audit = await ui.records.entries();
      ui.masters.masterDesks[destination]?.reset();
      writeURL(navURL(destination, code), true);
      model.translationView = null;
      if (destination === 'accounts') model.accountingPath = accountingTarget(code);
      if (destination === 'stock') model.stockPath = stockURL(code);
      model.page = destination;
      model.search = '';
      if (destination==='accounts' && (model.accountingPath.split('?')[0]==='/accounts/bank-reconciliation' ||
          clearancePath(model.accountingPath) || needsBudgetVariance(model.state,model.accountingPath)))
        await ui.workspace.refresh();
      else ui.shell.draw();
      window.scrollTo(0, 0);
    } finally {
      model.loading = false;
    }
  }

  return {
    navURL, accountingTarget, withPeriod, loginURL, masterDirty, writeURL, farmPreference, requestedURL,
    selectRoute, loadRoute, isLoginPath, canLeave, address, currentURL, reportURL,
    translations, navigate, initialMonth,
  };
}
