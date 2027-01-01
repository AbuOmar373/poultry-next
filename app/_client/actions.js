import { pushPage } from './mobile-back.js';
import { invoiceAmount } from '../accounts/_components/index.js';
import { buttonProgress } from '../_components/button-progress.js';

export function createActions(ui) {
  const { model, root } = ui;
  const { tr } = ui.i18n;
  const { finance, owner } = ui.permissions;
  const { accountAction } = ui.accounts;
  const { editTextDialog } = ui.recordDialogs;
  const { openCalculator, conversionDesk, masterDesks, groupDesk, itemDesk } = ui.masters;
  const { canLeave, writeURL, currentURL, navigate, reportURL } = ui.routing;
  const { draw } = ui.shell;
  const { initial, logout } = ui.session;
  const { selectLoginStep, resendCode } = ui.login;
  const { exportRenewalLog, loadRenewalLog } = ui.history;
  const { readRenewal } = ui.subscription;
  const { openTranslations, translationKey, updateTranslationResults } = ui.translations;
  const { openDialog, dialogRenderers } = ui.dialogs;
  const { refresh } = ui.workspace;
  const { defaultDate } = ui.fields;
  const { exportData } = ui.reportExport;
  const { toggleUser, backup } = ui.settings;
  const { viewMonthly, retryMonthly, closePeriod } = ui.monthly;
  const { toast } = ui.widgets;

  async function action(e) {
    if (e.target.matches('.mobile-drawer')) return e.target.close();
    for (const open of root.querySelectorAll('[data-dash-menu][open]')) {
      if (!open.contains(e.target)) open.open = false;
    }
    const menu = root.querySelector('.item-add details[open]');
    if (menu && !menu.contains(e.target)) menu.open = false;
    const b = e.target.closest('[data-action]');
    if (!b) return;
    const a = b.dataset.action,
      v = b.dataset.value ?? '';
    if (a === 'toggle-sidebar') return ui.shell.toggleSidebar();
    if (a === 'open-mobile-menu') return ui.shell.openMobileMenu();
    if (b.tagName === 'A') {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0 || b.target === '_blank') return;
      e.preventDefault();
    }
    if (model.loading && (a !== 'close-dialog' || b.closest('dialog')?.querySelector('.item-quick'))) return;
    const userMenu = b.closest('.userbox[open]');
    if (userMenu) {
      userMenu.open = false;
      userMenu.querySelector('summary').focus({ preventScroll: true });
    }
    const updating = a.endsWith('-reload') || a.endsWith('-refresh') || a === 'reload-translations' || a === 'acc-coa-rebuild';
    if (updating && model.refreshing) return;
    const finish = updating ? buttonProgress(b, tr('جارٍ التحديث…'), ui.signal) : undefined;
    try {
      if (a.startsWith('stock-') && ui.permissions.wh()) return await ui.stock.action(a,v,b);
      if (a.startsWith('acc-') && finance() && model.page === 'accounts') return await accountAction(a, b, v);

      if (a === 'record-text' && finance()) {
        const target = b.closest('.record-overlay');
        if (target) editTextDialog(JSON.stringify(['event', v]), target);
        return;
      }
      if (a === 'unit-calculator' && finance()) return openCalculator();
      if (['unit-conversions', 'category-conversions'].includes(a) && finance()) {
        if (!(await canLeave())) return;
        conversionDesk.reset();
        model.page = 'unit-conversions';
        const key = a === 'unit-conversions' ? 'unit' : 'category';
        pushPage('/unit-conversions?' + key + '=' + encodeURIComponent(v));
        draw();
        window.scrollTo(0, 0);
        return;
      }
      if (/^(unit|category|conversion)-/.test(a) && finance()) {
        const destination = a.startsWith('conversion-') ? 'unit-conversions' :
          a.startsWith('category-') ? 'unit-categories' : 'units';
        const desk = masterDesks[destination];
        if (['unit-edit', 'category-edit'].includes(a) && model.page !== destination) {
          if (!(await canLeave())) return;
          desk.reset();
          model.page = destination;
        }
        model.loading = true;
        try {
          return await desk.action(b);
        } finally {
          model.loading = false;
        }
      }
      if ((a.startsWith('item-') || a.startsWith('group-')) && finance()) {
        if (a === 'group-edit' && model.page === 'items') {
          groupDesk.reset();
          model.page = 'item-groups';
        }
        model.loading = true;
        try {
          return await (a.startsWith('group-') ? groupDesk : itemDesk).action(b);
        } finally {
          model.loading = false;
        }
      }
      if (a === 'retry') return initial();
      if (!model.user && ['register', 'login', 'forgot-password'].includes(a)) return await selectLoginStep(a);

      if (!model.user && a === 'resend-code') return await resendCode(b);

      if (a === 'close-dialog') {
        b.closest('dialog')?.close();
        return;
      }
      if (owner() && model.page === 'subscription') {
        if (a === 'renewal-xlsx' || a === 'renewal-pdf') return exportRenewalLog(a);
        if (a === 'history-clear') {
          for (const field of root.querySelectorAll('.renewal-filters :is(input, select)')) field.value = '';
          document.getElementById('renewal-status').focus();
          return loadRenewalLog();
        }
        if (['history-prev', 'history-next', 'history-retry'].includes(a)) {
          const offset = a === 'history-prev' ? -1 : a === 'history-next' ? 1 : 0;
          return loadRenewalLog(model.renewalLog.number + offset, true);
        }
      }
      if (a === 'read-renewal' && owner()) return await readRenewal(v, b);

      if (a === 'user-settings') {
        if (model.page !== 'settings' || model.translationView) await navigate('settings');
        const account = root.querySelector('#account-email');
        account?.closest('.panel').scrollIntoView({ block: 'center' });
        account?.querySelector('[data-action=email]').focus({ preventScroll: true });
        return;
      }
      if (a === 'translations' && finance() && model.page === 'settings') return await openTranslations();

      if (model.translationView) {
        if (a === 'edit-translation') {
          const row = model.translationView.rows.find((item) => translationKey(item) === v);
          if (row && !row.locked) openDialog(a, v, row);
          return;
        }
        if (a === 'translation-page') {
          updateTranslationResults(model.translationView.index + Number(v));
          window.scrollTo(0, 0);
          document.querySelector('.translation-table')?.focus({ preventScroll: true });
          return;
        }
        if (a === 'clear-translations') {
          Object.assign(model.translationView, { query: '', kind: '', origin: '', index: 0 });
          draw();
          document.getElementById('translation-search').focus();
          return;
        }
        if (a === 'reload-translations' || a === 'back-settings' || (a === 'nav' && v === 'settings')) {
          model.loading = true;
          const view = model.translationView;
          try {
            if (a === 'reload-translations') await refresh();
            else {
              model.translationView = null;
              writeURL(currentURL(), true);
              await refresh();
              view.restore?.();
            }
          } catch (err) {
            if (model.user) {
              model.translationView = view;
              writeURL(currentURL());
            }
            throw err;
          } finally {
            model.loading = false;
          }
          return;
        }
      }
      if (a === 'nav' && v === 'professional') return await navigate('accounts', 'professional');
      if (a === 'nav') return await navigate(v);

      if (a === 'reopen') return openDialog(a, model.state.closedThrough, model.state.closedVersion);
      if (Object.hasOwn(dialogRenderers, a)) {
        openDialog(a, v);
        return;
      }
      if (a === 'sell-stock') return openDialog('event', 'sale');
      if (a === 'settle') {
        const i = model.state.invoices.find((x) => x.ref === v);
        if (i) {
          const t = i.side === 'ar' ? 'receive' : 'pay';
          const installmentNo=Number(b.closest('[data-ar-installment]')?.dataset.arInstallment);
          const part=i.paymentSchedule?.[installmentNo-1];
          if (installmentNo && !(part?.foreign ?? part)?.balance) return toast(tr('راجع القسط ورصيده المتبقي.'),true);
          openDialog('event', t, {
            invoice: i.ref,
            amount: invoiceAmount(part ?? i, model.state),
            ...(part && {installmentNo}),
            date: defaultDate(t) < i.date ? i.date : defaultDate(t),
          });
        }
        return;
      }
      if (a === 'report-tab') {
        model.reportTab = v;
        writeURL(reportURL(), true);
        draw();
        return;
      }
      if (a === 'export') {
        if (finance() || v === 'daily') exportData(v);
        return;
      }

      if (a === 'user-status') return await toggleUser(v, b);

      if (a === 'backup') return await backup(b);

      if (a === 'monthly-view' && finance()) return await viewMonthly(v);

      if ((a === 'monthly-reconstruct' || a === 'monthly-retry') && finance()) return await retryMonthly(a, v, b);

      if (a === 'close-period') return await closePeriod(b);

      if (a === 'logout') return await logout();

    } catch (err) {
      toast(err.message, true);
    } finally {
      finish?.();
    }
  }

  return { action };
}
