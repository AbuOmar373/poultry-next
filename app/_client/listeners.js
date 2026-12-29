import { loginStep, farmRoute } from '../../public/farm-routes.js';
import { bankStart } from '../../public/bank-filters.js';
import { bankShortcut, bankSelection } from '../accounts/_client/bank-feed.js';
import { revealNavigationLink } from '../accounts/_components/professional-navigation.js';
import { installDrawerSwipe } from './drawer-swipe.js';
import { installMobileBack } from './mobile-back.js';
import { matchesSearch } from '../../public/search-text.js';
import {ledgerInput} from '../accounts/_client/general-ledger.js';
import {trialInput} from '../accounts/_client/trial-balance.js';
import {profitInput,printProfit} from '../accounts/_client/profit-loss.js';
import {receivableInput} from '../accounts/_client/receivables.js';
import { accountingInput, templateInput, settlementInput, suggestDueDate } from '../accounts/_components/index.js';

export function createListeners(ui) {
  const { model, root } = ui;
  const { loginScreen } = ui.login;
  const {
    isLoginPath, currentURL, canLeave, writeURL, selectRoute, address, loadRoute,
    farmPreference, masterDirty,
  } = ui.routing;
  const {
    itemDialogBusy, masterDesks, itemDesk, groupDesk, unitDesk, categoryDesk, conversionDesk,
  } = ui.masters;
  const { showView } = ui.workspace;
  const { draw } = ui.shell;
  const { toast, stockUnits } = ui.widgets;
  const { endSession } = ui.session;
  const { watchLanguage } = ui.localeSync;
  const { action } = ui.actions;
  const { change } = ui.changes;
  const { tr } = ui.i18n;
  const { F } = ui.format;
  const { accountingContext } = ui.accounts;
  const { updateAssetForm } = ui.allocation;
  const { expiredOffer } = ui.plans;
  const { documentResults } = ui.audit;
  const { updateTranslationResults } = ui.translations;
  const { dailyPreview } = ui.daily;
  const { submit } = ui.forms;

  const listen = (target, name, handler, capture = false) =>
    target.addEventListener(name, handler, { capture, signal: ui.signal });
  listen(window,'beforeprint',()=>printProfit(root,true));
  listen(document,'keydown',e=>bankShortcut(root,e));
  listen(root,'click',e=>bankSelection(root,e));
  listen(window,'afterprint',()=>printProfit(root,false));
  ui.mobileBack = installMobileBack(root, ui.signal, ui.shell.openMobileMenu);
  const { mobile, sync, handlePopState } = ui.mobileBack;
  listen(window, 'popstate', async () => {
    if (handlePopState()) return;
    if (!model.user) {
      if (!model.loading) loginScreen(isLoginPath() ? loginStep(location.search) : 'login');
      return;
    }
    if (!model.state) return;
    const previousURL = currentURL();
    if (model.loading || itemDialogBusy() || !(await canLeave())) {
      writeURL(previousURL, true);
      return;
    }
    const account = model.user;
    const previous = {
      page: model.page, mode: model.mode, month: model.month, reportTab: model.reportTab,
      flockFilter: model.flockFilter, ledgerAccount: model.ledgerAccount, translationView: model.translationView,
      search: model.search, accountingPath: model.accountingPath,
    };
    model.loading = true;
    try {
      selectRoute(farmRoute(address()));
      if (previous.mode !== model.mode || previous.month !== model.month ||
          bankStart(previous.accountingPath)!==bankStart(model.accountingPath) ||
          ['settings', 'audit', 'subscription'].includes(model.page)) {
        const view = await loadRoute();
        if (account !== model.user) return;
        if (previous.mode !== model.mode) for (const desk of Object.values(masterDesks)) desk.reset();
        showView(view);
        farmPreference('farmMode', model.mode);
      } else draw();
      if (previous.translationView && model.page === 'settings' && !model.translationView && previous.mode === model.mode)
        previous.translationView.restore?.();
    } catch (error) {
      if (account !== model.user) return;
      Object.assign(model, previous);
      writeURL(previousURL, true);
      toast(error.message, true);
    } finally {
      model.loading = false;
    }
  });
  listen(window, 'beforeunload', (event) => {
    if (masterDirty()) event.preventDefault();
  });
  listen(window, 'storage', (e) => {
    if (e.key === 'farmTenant' && model.user && e.newValue && e.newValue !== model.user.tenant) endSession();
  });
  listen(window, 'pagehide', () => model.stopLanguageUpdates?.());
  listen(window, 'pageshow', (e) => {
    if (e.persisted) watchLanguage();
  });
  installDrawerSwipe(ui, mobile, sync);
  let lastY = window.scrollY;
  listen(mobile, 'change', () => {
    if (!mobile.matches) root.querySelector('.mobile-drawer[open]')?.close();
    lastY = window.scrollY;
    root.querySelector('.app-controls')?.classList.remove('toolbar-hidden');
  });
  listen(window, 'scroll', () => {
    if (!mobile.matches) return;
    const controls = root.querySelector('.app-controls');
    if (!controls) return;
    // Ignore elastic overscroll and small changes of direction on touch screens.
    const y = Math.max(0, Math.min(window.scrollY, document.documentElement.scrollHeight - window.innerHeight));
    const delta = y - lastY;
    if (y > 0 && Math.abs(delta) < 8) return;
    lastY = y;
    const hide = delta > 0 && y >= controls.offsetHeight &&
      !controls.querySelector('.userbox[open], .mobile-drawer[open], :focus-visible');
    controls.classList.toggle('toolbar-hidden', hide);
  });
  listen(root, 'focusin', event => event.target.closest('.app-controls')?.classList.remove('toolbar-hidden'));
  function dismissUserMenu(event) {
    const menu = root.querySelector('.userbox[open]');
    if (menu && !menu.contains(event.target)) menu.open = false;
  }
  listen(document, 'pointerdown', dismissUserMenu, true);
  listen(document, 'focusin', dismissUserMenu);
  listen(document, 'keydown', event => {
    if (event.key !== 'Escape') return;
    const menu = root.querySelector('.userbox[open]');
    if (!menu) return;
    event.preventDefault();
    menu.open = false;
    menu.querySelector('summary').focus({ preventScroll: true });
  });
  listen(root, 'click', action);
  // Labels float outside the scrollable sidebar. Keep them aligned after keyboard or wheel scrolling.
  function positionSidebarLabel(item) {
    if (!item) return;
    const box = item.getBoundingClientRect();
    item.style.setProperty('--label-y', (box.top + box.height / 2) + 'px');
  }
  const sidebarItem = '.sidebar-collapsed #sidebar-navigation :is(a, button, summary)';
  const labelItem = event => positionSidebarLabel(event.target.closest(sidebarItem));
  listen(root, 'pointerover', labelItem);
  listen(root, 'focusin', labelItem);
  listen(root, 'scroll', ({ target }) => {
    if (target.matches('.sidebar-collapsed .sidebar')) {
      target.querySelectorAll(sidebarItem + ':is(:hover, :focus-visible)').forEach(positionSidebarLabel);
    }
  }, true);
  listen(root, 'toggle', ({ target }) => {
    if (!target.open || !target.matches('.acc-nav-group')) return;
    if (target.matches('.sidebar-collapsed .sidebar .acc-nav-group')) ui.shell.toggleSidebar();
    revealNavigationLink(target.querySelector('[aria-current="page"]') ?? target.querySelector('a'));
  }, true);
  listen(root, 'keydown', itemDesk.keydown);
  listen(root, 'keydown', ui.accounts.chart.keydown);
  listen(root, 'cancel', (e) => {
    if (model.loading && e.target.querySelector('.item-quick')) e.preventDefault();
  }, true);
  listen(root, 'change', change);
  listen(root,
    'invalid',
    ({ target }) => {
      if (!target.form) return;
      const valid = target.validity;
      if (valid.badInput) target.setCustomValidity(tr('أدخل قيمة صحيحة.'));
      else if (valid.valueMissing) target.setCustomValidity(tr('هذا الحقل مطلوب.'));
      else if (valid.typeMismatch && target.type === 'email')
        target.setCustomValidity(tr('أدخل بريدًا إلكترونيًا صحيحًا.'));
      else if (valid.rangeUnderflow)
        target.setCustomValidity(tr('أدخل قيمة لا تقل عن {min}.', { min: target.min }));
      else if (valid.stepMismatch)
        target.setCustomValidity(tr('أدخل رقمًا بزيادة قدرها {step}.', { step: target.step }));
    },
    true,
  );
  listen(root, 'input', (e) => {
    e.target.setCustomValidity?.('');
    if (e.target.closest('.ar-report')) return receivableInput(e.target);
    if (e.target.closest('.tb-report')) {
      if (e.target.form?.id==='acc-profit-filters') profitInput(e.target);
      return trialInput(e.target);
    }
    if (e.target.closest('.gl-options, .gl-report [data-column-search]')) return ledgerInput(e.target);
    if (e.target.matches('input[data-sales-filter]')) return ui.accounts.sales.filter(e.target);
    if (e.target.matches('input[data-payment-filter]')) return ui.accounts.payments.filter(e.target);
    if (e.target.matches('input[data-journal-filter]')) return ui.accounts.journals.filter(e.target);
    if (e.target.id==='coa-search') return ui.accounts.chart.filter(e.target);
    if (e.target.id === 'acc-search') {
      let count = 0;
      for (const section of root.querySelectorAll('.acc-group')) {
        const name = section.querySelector('h2').textContent;
        const before = count;
        for (const link of section.querySelectorAll('a')) {
          link.hidden = !matchesSearch(e.target.value, name, link.textContent, link.pathname);
          if (!link.hidden) count++;
        }
        section.hidden = before === count;
      }
      root.querySelector('[data-acc-count]').textContent = count ? F(count,0) : tr('لا توجد حركات مطابقة');
      return;
    }
    if (model.page === 'accounts' && (e.target.form?.id.startsWith('acc-') || e.target.id === 'f-statement'))
      accountingInput(e.target, accountingContext());
    itemDesk.input(e.target);
    groupDesk.input(e.target);
    unitDesk.input(e.target);
    categoryDesk.input(e.target);
    conversionDesk.input(e.target);
    if (e.target.form?.id === 'event-form') {
      templateInput(e.target, model.state);
      stockUnits.input(e.target);
      settlementInput(e.target.form, accountingContext(), e.target.name);
      if (e.target.name === 'dueDate') e.target.dataset.edited = 'yes';
      if (['date','termRef'].includes(e.target.name)) suggestDueDate(e.target.form, model.state.accountingSettings, model.state.setup);
    }
    if (e.target.form?.elements.allocationScope &&
        (e.target.closest('.asset-distribution') || ['allocationScope', 'assetItem', 'category', 'amount'].includes(e.target.name))) {
      const form = e.target.form;
      if (!form.querySelector('button[type=submit]').disabled) form.querySelector('.form-error').textContent = '';
      updateAssetForm(form, e.target.name);
    }
    if (e.target.form?.id === 'login-form' && ['username', 'password'].includes(e.target.name))
      e.target.form.elements.accountType?.closest('.field').remove();
    if (e.target.form?.expiredSubscription) expiredOffer(e.target.form);
    if (e.target.name === 'code' && e.target.form?.id === 'reset-password-form') {
      // Accept Arabic, Eastern Arabic and Devanagari digits without losing leading zeros.
      e.target.value = e.target.value.replace(/[٠-٩۰-۹०-९]/g, (digit) => {
        const offset = digit >= '०' ? '०' : digit >= '۰' ? '۰' : '٠';
        return digit.charCodeAt(0) - offset.charCodeAt(0);
      });
    }
    if (e.target.id === 'search') {
      model.search = e.target.value;
      document.getElementById('document-results').innerHTML = documentResults();
    }
    if (e.target.id === 'translation-search' && model.translationView) {
      model.translationView.query = e.target.value;
      updateTranslationResults();
    }
    if (e.target.closest('#event-form')?.dataset.type === 'daily') dailyPreview();
  });
  listen(root, 'submit', submit);
}
