import { farmRoute, loginStep } from '../../../public/farm-routes.js';
import { adminReturnURL } from '../../../public/admin-routes.js';

export function createSession(ui) {
  const { model } = ui;
  const { today, E } = ui.format;
  const { writeURL, farmPreference, requestedURL, selectRoute, loadRoute, isLoginPath, canLeave } = ui.routing;
  const { loadMessages, rememberLanguage, tr, languagePicker, setLanguage } = ui.i18n;
  const { toast } = ui.widgets;
  const { showView } = ui.workspace;

  function endSession() {
    model.stopLanguageUpdates?.();
    model.stopLanguageUpdates = undefined;
    model.user = null;
    model.state = null;
    model.users = [];
    model.audit = [];
    model.renewalLog = null;
    model.renewalExport?.controller.abort();
    model.renewalExport = null;
    model.translationView = null;
    for (const desk of Object.values(ui.masters.masterDesks)) desk.reset();
    model.page = 'dashboard';
    model.mode = 'live';
    model.month = today().slice(0, 7);
    model.reportTab = 'cost';
    model.flockFilter = '';
    model.search = '';
    model.ledgerAccount = '';
    model.accountingPath = '/accounts';
    document.querySelector('.toast')?.remove();
    writeURL('/login');
    ui.login.loginScreen();
  }

  async function useAccount(account) {
    model.stopLanguageUpdates?.();
    model.user = account;
    if (!model.user?.language || model.user.language === model.language) return;
    try {
      await loadMessages(model.user.language);
      rememberLanguage(model.user.language);
    } catch {
      // A missing dictionary must never overwrite the stored preference.
      toast(tr('تعذر تغيير اللغة. حاول مرة أخرى.'), true);
    }
  }

  async function enterFarm(account, resume = false) {
    if (ui.signal.aborted) return;
    await useAccount(account);
    if (model.user !== account) return;
    farmPreference('farmTenant', account.tenant);
    model.sidebarCollapsed = farmPreference('farmSidebar') === 'collapsed';
    const requested = requestedURL();
    const preferred = resume && !requested && farmPreference('farmMode') === 'demo' ? '/?mode=demo' : '/';
    selectRoute(farmRoute(requested || preferred));
    try {
      const view = await loadRoute();
      if (model.user !== account) return;
      showView(view);
      farmPreference('farmMode', model.mode);
    } catch (error) {
      // Registration has already succeeded. Retrying must resume the saved
      // session without posting the owner and farm details a second time.
      if (model.user === account) initializationError(error);
      return;
    }
    ui.localeSync.watchLanguage();
  }
  function initializationError(e) {
    if (ui.signal.aborted) return;
    model.user = null;
    ui.render({ kind: 'loading', html: `<div class="login-card"><div class="login-tools">${languagePicker()}</div><h2>${tr('تعذر تهيئة النظام')}</h2><p>${E(e.message)}</p><button class="btn primary" data-action="retry">${tr('إعادة المحاولة')}</button></div>` });
  }
  async function initial() {
    try {
      await loadMessages(model.language);
    } catch {
      model.language = 'ar';
    }
    if (ui.signal.aborted) return;
    setLanguage(model.language);
    try {
      const session = await ui.auth.session();
      if (session.user) return await enterFarm(session.user, true);
      // The platform cookie is deliberately scoped to /api/admin.
      const platform = await ui.auth.platformSession();
      if (platform.admin) return window.location.replace(adminReturnURL(requestedURL()) || '/admin');
      ui.login.loginScreen(isLoginPath() ? loginStep(location.search) : 'login');
    } catch (e) {
      initializationError(e);
    }
  }
  async function logout() {
    if (!(await canLeave())) return;
    model.loading = true;
    // Stop any in-flight view refresh before revoking its session.
    model.stopLanguageUpdates?.();
    try {
      await ui.auth.logout();
      // Let the profile menu finish going back before replacing the URL with /login.
      await ui.mobileBack.settled();
      endSession();
    } finally {
      model.loading = false;
      if (model.user) ui.localeSync.watchLanguage();
    }
  }

  return { endSession, initial, enterFarm, logout, useAccount };
}
