import { saveMaster } from '../_api/masters.js';
import { buttonProgress, draftButtons } from '../_components/button-progress.js';

export function createForms(ui) {
  const { model, root } = ui;
  const { itemDesk, conversionDesk, categoryDesk, unitDesk, groupDesk, linkedMasters } = ui.masters;
  const { api } = ui.http;
  const { toast } = ui.widgets;
  const { tr } = ui.i18n;
  const { submitLogin, submitRecovery, submitReset, showAccountChoice } = ui.login;
  const { submitExpiredRenewal, submitRenewal } = ui.subscription;
  const { finance } = ui.permissions;
  const { submitAccounting } = ui.accounts;
  const { submitEvent } = ui.events;
  const { translationIds, updateTranslationResults } = ui.translations;
  const { refresh, loadView } = ui.workspace;
  const { useAccount } = ui.session;
  const { watchLanguage } = ui.localeSync;
  const { expiredOffer } = ui.plans;
  const { draw } = ui.shell;

  async function submit(e) {
    const f = e.target;
    if (!(f instanceof HTMLFormElement) || !f.id) return;
    e.preventDefault();
    if (model.loading || f.dataset.stale === 'yes') return;
    if (f.id === 'item-form' && !itemDesk.validate(f)) return;
    model.loading = true;
    const error = f.querySelector('.form-error');
    // Draft actions use requestSubmit() without a native submitter.
    const active = f.dataset.savingDraft === 'yes'
      ? f.querySelector(draftButtons)
      : e.submitter ?? f.querySelector('button[type=submit]');
    const saving = !(f.id.startsWith('stock-') && f.id.endsWith('-filters')) && !['login-form', 'forgot-password-form', 'renewal-form', 'expired-renewal-form', 'acc-profit-filters','acc-ar-filters','acc-cs-filters','acc-bf-filters','acc-br-filters','acc-ba-filters','acc-ba-day','acc-cheque-filters','acc-cp-filters','acc-bc-filters','acc-stax-filters','acc-ptpl-filters','acc-itpl-filters','acc-trule-filters','acc-wh-filters','acc-bdoc-filters','acc-cca-filters','acc-md-filters','acc-fy-filters','acc-ad-filters','acc-ac-filters','acc-cc-filters','acc-bv-filters'].includes(f.id);
    const translates = f.matches(
      '#event-form, #master-form, #linked-master-form, #linked-asset-form, #input-text-form, ' +
      '#user-form, #settings-form, [data-kind=item], [id^="acc-lines-"], #acc-journal, #acc-payments-entry',
    );
    const finish = buttonProgress(active, saving ? tr('جارٍ الحفظ…') : null, ui.signal,
      translates ? tr('قد تستغرق الترجمة بضع ثوانٍ.') : undefined);
    if (error) error.textContent = '';
    const raw = Object.fromEntries(new FormData(f));
    const login = document.getElementById('login-form');
    if (login) login.inert = true;
    let translationStatus, budgetWarning;
    const save = async (path, body) => {
      const result = await api(path, { method: 'POST', body });
      translationStatus = result.translationStatus;
      budgetWarning ||= result.budgetWarning;
      return result;
    };
    function saved(message) {
      if (budgetWarning) {
        toast([message,budgetWarning,translationStatus==='partial' && tr('تم الحفظ، لكن بعض الترجمات لم تكتمل. يمكنك إدخالها يدويًا.')].filter(Boolean).join(' · '),'warning');
      } else if (translationStatus === 'partial') {
        toast(tr('تم الحفظ، لكن بعض الترجمات لم تكتمل. يمكنك إدخالها يدويًا.'), true);
      } else if (translationStatus === 'complete') {
        toast(message + ' · ' + tr('تم تحديث الترجمات الآلية'));
      } else if (message) toast(message);
    }
    try {
      if (f.id === 'login-form') return await submitLogin(f, save, saved);
      if (f.id === 'expired-renewal-form') return await submitExpiredRenewal(login, f, save, saved);
      if (f.id === 'forgot-password-form') return await submitRecovery(raw);
      if (f.id === 'reset-password-form') return await submitReset(raw, save);
      if (f.id === 'renewal-form') return await submitRenewal(f, save, saved);
      if (f.id.startsWith('stock-') && model.page === 'stock' && ui.permissions.wh()) return await ui.stock.submit(f,raw,e.submitter);
      if (f.id.startsWith('acc-') && finance() && model.page === 'accounts') return await submitAccounting(f, raw, save, saved);
      if (f.id === 'event-form' || f.id === 'linked-asset-form') return await submitEvent(f, raw, save, saved);
      if (f.id === 'translation-form') {
        const [kind, key, field] = JSON.parse(f.dataset.record);
        const values = Object.fromEntries(
          translationIds
            .filter((code) => raw[code].trim() !== f.elements.namedItem(code).defaultValue.trim())
            .map((code) => [code, raw[code].trim()]),
        );
        if (!Object.keys(values).length) throw new Error(tr('عدّل النص قبل الحفظ.'));
        await ui.preferences.saveTranslation(save, { kind, key, field, values, version: f.dataset.version });
      } else if (f.id === 'input-text-form') {
        const { kind, key } = f.dataset;
        const fields = Object.fromEntries(
          Object.entries(raw).filter(
            ([name, value]) => value.trim() !== f.elements.namedItem(name).defaultValue.trim(),
          ),
        );
        if (!Object.keys(fields).length) throw new Error(tr('عدّل النص قبل الحفظ.'));
        const result = await ui.records.updateText(save, kind, key, fields);
        const overlay = f.closest('.record-overlay');
        if (overlay) {
          overlay.close();
          // Editing a house over an unsaved asset must not replace its
          // allocation inputs. A normal refresh follows when it closes.
          const asset = root.querySelector('#linked-asset-form');
          if (asset && kind === 'barn') {
            const barn = model.state.barns.find((row) => row.code === key);
            barn.name = result.fields.name;
            for (const opt of asset.elements.barn.options)
              if (opt.value === key) opt.text = key + ' · ' + barn.name;
          } else await refresh(true);
          saved(tr('تم الحفظ بنجاح'));
          return;
        }
      } else if (f.id === 'conversion-form' || f.id === 'conversion-quick') {
        await conversionDesk.submit(save, f);

      } else if (['category-form', 'category-quick', 'category-rename-form', 'category-inline-form'].includes(f.id)) {
        if (f.id === 'category-form' && f.dataset.original) return;
        await categoryDesk.submit(save, f, raw);

        if (f.id === 'category-inline-form') return;
      } else if (['unit-form', 'unit-quick', 'unit-inline-form'].includes(f.id)) {
        await unitDesk.submit(save, f);

        if (f.id === 'unit-inline-form') return;
      } else if (['group-form', 'group-quick', 'group-inline-form', 'group-parent-form'].includes(f.id)) {
        await groupDesk.submit(save, f);

        if (f.id === 'group-inline-form' || f.id === 'group-parent-form') return;
      } else if (f.id === 'linked-master-form') {
        f.inert = true;
        const kind = f.dataset.kind;
        const result = kind === 'item' ? await itemDesk.saveLinked(save, f) : await saveMaster(save, kind, raw);
        linkedMasters.saved(f, result);
        return;
      } else if (f.dataset.kind === 'item') {
        await itemDesk.submit(save, f);

      } else if (f.id === 'master-form') {
        await saveMaster(save, f.dataset.kind, raw);
      } else if (f.id === 'edit-document-form') {
        await ui.audit.submitDocument(f, raw, save);
      } else if (f.id === 'void-form') {
        const result = await ui.records.voidRecord(raw);
        budgetWarning = result.budgetWarning;
      } else if (f.id === 'settings-form') {
        await ui.preferences.updateFarm(save, raw);
        f.reset();
        if (raw.start.slice(0, 7) > model.month) model.month = raw.start.slice(0, 7);
      } else if (f.id === 'reopen-form') {
        await ui.periods.reopen(raw, f.dataset);

      } else if (f.id === 'user-form') {
        await ui.preferences.addUser(save, raw);

      } else if (f.id === 'email-form') {
        const result = await ui.preferences.changeEmail(save, raw);
        model.user.email = result.email;
        f.reset();
      } else if (f.id === 'password-form') {
        const r = await ui.preferences.changePassword(raw);
        await useAccount(r.user);
        watchLanguage();
      } else return;
      document.getElementById('dialog')?.close();
      await refresh();
      saved(tr('تم الحفظ بنجاح'));
    } catch (err) {
      if (f.id === 'login-form' && err.chooseAccount) {
        showAccountChoice(f);
        requestAnimationFrame(() => f.elements.accountType?.focus());
        return;
      }
      if (f.id === 'login-form' && err.expiredSubscription) return expiredOffer(f, err.expiredSubscription);
      if (f.id === 'expired-renewal-form' && err.status && err.status < 500) {
        expiredOffer(login);
        login.elements.password.value = '';
        login.querySelector('.form-error').textContent = err.message;
        return;
      }
      if (err.status === 409 && f.id === 'renewal-form') {
        document.getElementById('dialog')?.close();
        try {
          model.state.subscription = await ui.subscriptions.current();
          draw();
        } catch (reloadError) {
          return toast(reloadError.message, true);
        }
        return toast(err.message, true);
      }
      if (err.status === 409 && ['item-form', 'group-form', 'unit-form', 'category-rename-form', 'conversion-form'].includes(f.id)) {
        // Keep the conflicting draft visible. Going back to the list and
        // reopening the item or group now loads the latest version.
        try {
          const view = await loadView(model.language);
          model.state.items = view.data.items;
          model.state.itemGroups = view.data.itemGroups;
          model.state.units = view.data.units;
          model.state.unitCategories = view.data.unitCategories;
          model.state.unitConversions = view.data.unitConversions;
          model.state.inventory = view.data.inventory;
        } catch (refreshError) {
          toast(refreshError.message, true);
        }
      }
      if (err.status === 409 && f.id === 'translation-form' && model.translationView) {
        // Leave the draft available for copying. Reopening after a conflict
        // should always start from the latest saved text and version.
        try {
          const latest = await ui.preferences.translations();
          model.translationView.rows = latest.rows;
          updateTranslationResults(model.translationView.index);
        } catch (reloadError) {
          toast(reloadError.message, true);
        }
      }
      if (err.status === 409 && f.id === 'edit-document-form') {
        try {
          await refresh(true);
        } catch (refreshError) {
          toast(refreshError.message, true);
        }
      }
      if (error && error.isConnected) {
        error.textContent = err.message;
        if (f.dataset.kind === 'item' || /^(group|unit|category|conversion)-/.test(f.id)) error.scrollIntoView({ block: 'center' });
      }
      else toast(err.message, true);
    } finally {
      model.loading = false;
      if (login) login.inert = false;
      if (f.dataset.kind === 'item' || /^(group|unit|category|conversion|linked)-/.test(f.id)) f.inert = false;
      finish?.();
    }
  }

  return { submit };
}
