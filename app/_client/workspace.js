import { readTracking } from '../stock/_components/tracking.js';
import { loadFarmState } from '../dashboard/_api/state.js';
import { bankStart, clearancePath } from '../../public/bank-filters.js';
import { budgetVariancePath } from '../../public/variance-range.js';
import { extensionFor, accountingInput, settlementInput } from '../accounts/_components/index.js';

export function createWorkspace(ui) {
  const { model, root } = ui;
  const { api } = ui.http;
  const { owner, finance } = ui.permissions;
  const { toast, stockUnits } = ui.widgets;
  const { tr } = ui.i18n;

  async function loadView(lang, signal) {
    const options = { lang, signal };
    const path=model.page==='accounts' ? model.accountingPath : undefined;
    const data = await loadFarmState(api,model.month,options,bankStart(path),clearancePath(path) && finance(),
      finance() && budgetVariancePath(path));
    const accounts = model.page === 'settings' && owner() ? await ui.preferences.users(options) : [];
    const entries = model.page === 'audit' && finance() ? await ui.records.entries(options) : [];
    const translations = model.translationView && finance() ? (await ui.preferences.translations(options)).rows : null;
    return { data, accounts, entries, translations };
  }
  function viewChanged(view) {
    // A correction in another language often leaves this entire view intact.
    const differs = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
    return (
      differs(model.state, view.data) ||
      (model.page === 'settings' && owner() && differs(model.users, view.accounts)) ||
      (model.page === 'audit' && differs(model.audit, view.entries)) ||
      (model.translationView && differs(model.translationView.rows, view.translations))
    );
  }
  function showView(view) {
    const previous = model.state?.subscription;
    model.state = view.data;
    if (model.state.userName) model.user.name = model.state.userName;
    model.users = view.accounts;
    model.audit = view.entries;
    if (model.translationView && view.translations) model.translationView.rows = view.translations;
    if (model.flockFilter && !model.state.report.flocks.some((f) => f.flock === model.flockFilter)) model.flockFilter = '';
    ui.shell.draw();
    const sub = model.state.subscription;
    if (previous && sub?.decisionUnread && (!previous.decisionUnread || previous.renewal?.id !== sub.renewal.id)) {
      // The owner may be working far below the notice at the top of the page.
      toast(ui.subscription.renewalLabel(sub.renewal), sub.renewal.status === 'declined');
    }
  }
  async function refresh(keepDraft = false) {
    model.refreshing++;
    try {
      const view = await loadView(model.language);
      // Saving one record on the settings page must not discard an unfinished
      // farm name in another language, or a pending change to the start date.
      const restore = keepDraft || model.page === 'settings' || ui.routing.masterDirty() ? captureWorkspace() : null;
      showView(view);
      restore?.();
    } finally {
      model.refreshing--;
    }
  }
  // Capture at the last moment so typing during a fetch is included. Keep the
  // actual input nodes (including partially typed numbers) out of serialized HTML.
  function captureWorkspace() {
    const previousLanguage = model.language;
    const previousCurrency = model.state?.baseCurrency;
    const restoreItem = ui.masters.itemDesk.capture();
    const restoreGroup = ui.masters.groupDesk.capture();
    const restoreUnit = ui.masters.unitDesk.capture();
    const dirtyCategory = ui.masters.categoryDesk.dirty();
    const restoreConversion = ui.masters.conversionDesk.capture();
    const dialog = root.querySelector('dialog[open]:not(.mobile-drawer)');
    const currencyChanged = dialog?.querySelector('[data-currency-changed]');
    const calculator = dialog?.querySelector('#unit-calculator');
    const dialogScroll = dialog?.scrollTop;
    const editor = dialog?.querySelector('#translation-form');
    const editingAsset = dialog?.querySelector('#event-form[data-type="asset_edit"]');
    const editingDocument = dialog?.querySelector('#edit-document-form');
    const trackedForm=dialog?.querySelector('form:is(#event-form,#acc-return,#acc-lines-return)');
    const allocations=readTracking(trackedForm);
    const restoreUnits = stockUnits.capture(dialog?.querySelector('#event-form'));
    const lineEditor = dialog?.querySelector('form[id^="acc-lines-"], #acc-feed-allocate, #acc-feed-statement, #acc-feed-entry, #acc-feed-rule-save, #acc-ba-save');
    const stockDraft = dialog?.querySelector('form[id^="stock-"][data-version]');
    const professional = dialog?.querySelector('form:is([id^="acc-p"], [id^="acc-ad-"], [id^="acc-ac-"], [id^="acc-cc-"], #acc-costitem, #acc-banking-template, #acc-banking-publish)[data-version]');
    const restoreLines = lineEditor && extensionFor(lineEditor.id)?.capture?.(lineEditor);
    const previousPlan = dialog?.querySelector('#renewal-form input[name=plan]:checked');
    const active = document.activeElement;
    const selection =
      active?.selectionStart != null
        ? [active.selectionStart, active.selectionEnd, active.selectionDirection]
        : null;
    const controls = [
      ...root.querySelectorAll(':is(#settings-form, #item-form[data-dirty], #group-form[data-dirty], #unit-form[data-dirty], #category-form[data-dirty], dialog[open] form) :is(input,textarea,select)'),
    ].map((field) => ({
      field,
      formId: field.form.id,
      party: field.form.partyPicker?.input === field && field.form.partyPicker.selected(),
      focused: active === field,
    }));
    const query = root.querySelector('#search, #translation-search');
    const confirmed = root.querySelector('#closeConfirm')?.checked;
    const y = window.scrollY;
    return () => {
      const latest = editor && model.translationView?.rows.find((row) => ui.translations.translationKey(row) === editor.dataset.record);
      if (latest && !latest.locked) {
        ui.dialogs.openDialog('edit-translation', editor.dataset.record, latest);
        // Untouched fields show the new values. A draft still belongs to the
        // original version and must pass the server's concurrency check.
        if (
          editor.dataset.version !== latest.version &&
          controls.some(({ field, formId }) => formId === 'translation-form' && field.value !== field.defaultValue)
        ) {
          const next = document.getElementById('translation-form');
          next.dataset.version = editor.dataset.version;
          next.querySelector('.form-error').textContent = tr(
            'عدّل مستخدم آخر هذا النص. انسخ مسودتك ثم أعد فتح المحرّر لمراجعة التعديل.',
          );
        }
      } else if (!calculator) dialog?.reopen();
      if (stockDraft) ui.stock.restore(stockDraft);
      if (professional?.id === 'acc-pconfig-custom-dimension')
        document.getElementById(professional.id)?.dispatchEvent(new CustomEvent('dimension-draft', { detail:professional }));
      let focus = active?.id && !active.form ? document.getElementById(active.id) : null;
      const renewal = document.getElementById('renewal-form');
      if (renewal) {
        // Restore only the exact offer the owner reviewed. Never silently
        // switch a selection to a different price, duration or feature set.
        const choices = [...renewal.querySelectorAll('input[name=plan]')];
        const choice = choices.find(
          (input) => input.value === previousPlan?.value && input.dataset.version === previousPlan.dataset.version,
        );
        for (const input of choices) input.checked = input === choice;
        if (previousPlan === active && choice) focus = choice;
        if (!choice) {
          renewal.querySelector('.form-error').textContent = tr(
            'تغيّرت الباقات المتاحة. راجع التفاصيل واختر باقة من جديد.',
          );
          renewal.querySelector('button[type=submit]').disabled = true;
          focus = choices[0];
        }
      }
      const restoreParties = [];
      for (const { field, formId, focused, party } of controls) {
        if (formId === 'renewal-form' || (formId === 'item-form' && ['factor', 'altUnit'].includes(field.name))) continue;
        const nextForm = document.getElementById(formId);
        const next = field.type === 'checkbox' && formId === 'acc-pconfig-account-category'
          ? [...(nextForm?.elements ?? [])].find(el => el.name === field.name && el.value === field.value)
          : nextForm?.elements.namedItem(field.name);
        if (!next) continue;
        if (focused) focus = next;
        if (next.form.partyPicker?.input === next) {
          // Direction, plan and template must all be restored before looking up the translated name.
          restoreParties.push(() => next.form.partyPicker.restore(party, field.value));
        } else if (formId === 'input-text-form' || (formId === 'edit-document-form' && field.name === 'note') ||
            (formId === 'item-form' && next.form.dataset.original && ['name','unit'].includes(field.name)) ||
            (field.name === 'name' && (formId === 'settings-form' || formId === 'acc-costitem' && next.form.dataset.original ||
              next.form.dataset.type === 'asset_edit'))) {
          // The loaded value belongs to a different language. Keep drafts only
          // for the lifetime of this editor, including when a session switches remotely.
          const drafts = field.languageDrafts ?? new Map();
          if (field.value !== field.defaultValue) drafts.set(previousLanguage, field.value);
          else drafts.delete(previousLanguage);
          next.languageDrafts = drafts;
          if (drafts.has(model.language)) next.value = drafts.get(model.language);
        } else if (field.type === 'checkbox') {
          next.checked = field.checked;
        } else if (field.tagName === 'SELECT') {
          // The restored date can make a previously expired service selectable again.
          if (field.name === 'costItemId') next.form.dispatchEvent(new Event('draft-restored'));
          next.value = field.value;
        } else if (field.value !== field.defaultValue || field.validity.badInput || field.name === 'ref') {
          field.setCustomValidity('');
          next.replaceWith(field);
          if (focused) focus = field;
        }
      }
      for (const restore of restoreParties) restore();
      restoreItem();
      restoreGroup?.();
      restoreUnit?.();
      const category = document.getElementById('category-form');
      if (dirtyCategory && category) category.dataset.dirty = 'yes';
      restoreConversion?.();
      // Rebuild dependent choices only after the underlying draft is restored.
      if (calculator) {
        dialog.reopen();
        if (calculator.contains(active)) focus = document.getElementById(active.id);
      }
      if (query) {
        const input = document.getElementById(query.id);
        if (input) input.value = query.value;
      }
      if (focus) {
        focus.focus({ preventScroll: true });
        if (selection && focus.selectionStart != null) focus.setSelectionRange(...selection);
      }
      if (confirmed && root.querySelector('#closeConfirm')) root.querySelector('#closeConfirm').checked = true;
      if (dialog) {
        if (stockDraft) document.getElementById(stockDraft.id)?.dispatchEvent(new Event('draft-restored'));
        const documentForm = document.getElementById('edit-document-form');
        if (editingDocument && documentForm &&
            (editingDocument.dataset.stale || editingDocument.dataset.version !== documentForm.dataset.version)) {
          documentForm.dataset.stale = 'yes';
          documentForm.querySelector('button[type=submit]').disabled = true;
          documentForm.querySelector('.form-error').textContent = tr('تغيّر المستند. انسخ مسودتك ثم أعد فتح المستند لمراجعة التعديلات.');
        }
        const form = document.getElementById('event-form');
        if (editingAsset && form && editingAsset.dataset.previousRef !== form.dataset.previousRef) {
          // Never attach a draft to an unseen revision after a live update.
          form.dataset.previousRef = editingAsset.dataset.previousRef;
          form.querySelector('button[type=submit]').disabled = true;
          form.querySelector('.form-error').textContent = tr('تغيّرت بيانات الأصل. انسخ مسودتك ثم أعد فتح الأصل لمراجعة التعديل.');
        }
        ui.allocation.updateAssetForm(form);
        if (form?.dataset.type === 'expense') form.dispatchEvent(new Event('draft-restored'));
        const first = root.querySelector('dialog[open] form[id^="acc-"] [name]');
        if (first) accountingInput(first, ui.accounts.accountingContext());
        if (first?.form.id.startsWith('acc-collections-')) first.form.dispatchEvent(new Event('draft-restored'));
        if (first?.form.id.startsWith('acc-pbudget-')) first.form.dispatchEvent(new Event('draft-restored'));
        if (first?.form.id === 'acc-feed-auto') first.form.dispatchEvent(new Event('draft-restored'));
        if (first?.form.id === 'acc-payments-entry') first.form.dispatchEvent(new Event('draft-restored'));
        if (first?.form.id === 'acc-pconfig-fiscal-year' || first?.form.id === 'acc-pconfig-account-category') first.form.dispatchEvent(new Event('draft-restored'));
        if (first?.form.id === 'acc-costitem') first.form.dispatchEvent(new Event('draft-restored'));
        if (first?.form.dataset.journalEntry || first?.form.id==='acc-journals-quick') first.form.dispatchEvent(new Event('draft-restored'));
        const restored = professional && document.getElementById(professional.id);
        if (restored && (professional.dataset.stale ||
            ['version','versions','months','templates','centers'].some(key => professional.dataset[key] !== restored.dataset[key]))) {
          restored.dataset.stale = 'yes';
          restored.querySelector('button[type=submit]').disabled = true;
          restored.querySelector('.form-error').textContent = tr('تغيّرت إعدادات المحاسبة. حدّث الصفحة قبل التعديل.');
        }
        restoreUnits?.(form);
        restoreLines?.();
        if (trackedForm) document.getElementById(trackedForm.id)?.trackingEditor?.(allocations);
        settlementInput(form, ui.accounts.accountingContext());
        const draft = root.querySelector('dialog[open] form:is(#event-form, #edit-document-form, [id^="acc-"])');
        if (draft && (previousCurrency !== model.state?.baseCurrency || currencyChanged)) {
          draft.dataset.currencyChanged = draft.dataset.stale = 'yes';
          for (const button of draft.querySelectorAll('button[type=submit]')) button.disabled = true;
          const error = draft.querySelector('.form-error');
          if (error) error.textContent = tr('تغيّرت عملة الشركة. أعد فتح النموذج وراجع المبالغ قبل الحفظ.');
        }
        ui.daily.dailyPreview();
        document.getElementById('dialog').scrollTop = dialogScroll;
      }
      window.scrollTo(0, y);
    };
  }

  return { loadView, showView, captureWorkspace, viewChanged, refresh };
}
