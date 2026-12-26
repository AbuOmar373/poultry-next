import { accountingInput, invoiceAmount, settlementInput } from '../accounts/_components/index.js';

export function createChanges(ui) {
  const { model } = ui;
  const { masterDesks } = ui.masters;
  const { switchLanguage } = ui.localeSync;
  const { finance } = ui.permissions;
  const { openAccounting, accountingContext } = ui.accounts;
  const { loadRenewalLog } = ui.history;
  const { updateTranslationResults } = ui.translations;
  const { changeUserLanguage } = ui.settings;
  const { canLeave, initialMonth, farmPreference } = ui.routing;
  const { refresh } = ui.workspace;
  const { draw } = ui.shell;
  const { today } = ui.format;
  const { dailyPreview } = ui.daily;
  const { toast } = ui.widgets;

  async function change(e) {
    const el = e.target;
    try {
      if (el.closest('.item-table')) return masterDesks[model.page]?.selectRows?.(el);
      if (el.closest('.plan-picker')) {
        el.form.querySelector('.form-error').textContent = '';
        for (const option of el.form.querySelectorAll('input[name=plan]')) option.setCustomValidity('');
        if (!model.loading) el.form.querySelector('button[type=submit]').disabled = false;
        return;
      }
      if (el.id === 'language') return switchLanguage(el);
      if (model.page === 'accounts' && finance() && !model.loading) {
        if (el.matches('[data-sales-all],[data-sales-pick],select[data-sales-filter]')) return ui.accounts.sales.filter(el);
        if (el.id==='coa-sort' || el.id==='coa-disabled') return ui.accounts.chart.filter(el);
        if (el.hasAttribute('data-acc-jump')) return openAccounting(ui.routing.accountingTarget(el.value));
        if (el.dataset.accFilter) {
          const [path, query] = model.accountingPath.split('?');
          const params = new URLSearchParams(query);
          if (el.dataset.accFilter === 'category') params.delete('account');
          params.set(el.dataset.accFilter, el.value);
          return openAccounting(path + '?' + params, false);
        }
        if (el.form?.id.startsWith('acc-')) accountingInput(el, accountingContext());
      }
      if (el.closest('.renewal-filters')) return loadRenewalLog();
      if (model.translationView && (el.id === 'translation-kind' || el.id === 'translation-origin')) {
        model.translationView[el.id === 'translation-kind' ? 'kind' : 'origin'] = el.value;
        updateTranslationResults();
        return;
      }
      if (el.dataset.userLanguage) return await changeUserLanguage(el);
      el.setCustomValidity?.('');
      if (el.id === 'mode') {
        if (!canLeave() || model.loading) {
          el.value = model.mode;
          return;
        }
        for (const desk of Object.values(masterDesks)) desk.reset();
        model.translationView = null;
        const oldMode = model.mode,
          oldMonth = model.month;
        model.mode = el.value;
        model.month = initialMonth();
        model.flockFilter = '';
        model.ledgerAccount = '';
        model.reportTab = 'cost';
        model.page = 'dashboard';
        try {
          await refresh();
          farmPreference('farmMode', model.mode);
        } catch (err) {
          model.mode = oldMode;
          model.month = oldMonth;
          draw();
          throw err;
        }
        return;
      }
      if (el.id === 'month' || el.id === 'year') {
        if (model.loading && model.page === 'items') {
          el.value = el.id === 'month' ? model.month : model.month.slice(0, 4);
          return;
        }
        const before = model.month;
        model.month = el.id === 'year' ? el.value + model.month.slice(4) : el.value;
        if (model.month < model.state.start.slice(0, 7)) model.month = model.state.start.slice(0, 7);
        if (model.mode === 'live' && model.month > today().slice(0, 7)) model.month = today().slice(0, 7);
        try {
          await refresh();
        } catch (err) {
          model.month = before;
          draw();
          throw err;
        }
        return;
      }
      if (el.id === 'flockFilter') {
        model.flockFilter = el.value;
        draw();
        return;
      }
      if (el.id === 'ledgerAccount') {
        model.ledgerAccount = el.value;
        draw();
        return;
      }
      if (el.closest('#event-form')?.dataset.type === 'daily') dailyPreview();
      if (el.closest('#event-form') && el.name === 'invoice') {
        const i = model.state.invoices?.find((x) => x.ref === el.value);
        const { amount, date } = el.form.elements;
        if (i) {
          amount.value = amount.dataset.suggested = invoiceAmount(i, model.state);
          if (date.value < i.date) date.value = i.date;
        } else {
          if (amount.value === amount.dataset.suggested) amount.value = '';
          delete amount.dataset.suggested;
        }
        settlementInput(el.form, accountingContext(), el.name);
      }
    } catch (err) {
      toast(err.message, true);
    }
  }

  return { change };
}
