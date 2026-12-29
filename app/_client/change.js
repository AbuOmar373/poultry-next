import { accountingInput, invoiceAmount, settlementInput } from '../accounts/_components/index.js';
import {ledgerQuickFilter} from '../accounts/_client/general-ledger.js';
import {trialAction} from '../accounts/_client/trial-balance.js';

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
        if (el.matches('[data-payment-all],[data-payment-pick],select[data-payment-filter]')) return ui.accounts.payments.filter(el);
        if (el.matches('[data-journal-all],[data-journal-pick],select[data-journal-filter]')) return ui.accounts.journals.filter(el);
        if (el.id==='coa-sort' || el.id==='coa-disabled') return ui.accounts.chart.filter(el);
        if (el.hasAttribute('data-acc-jump')) return openAccounting(ui.routing.accountingTarget(el.value));
        if (el.dataset.accFilter) {
          const [path, query] = model.accountingPath.split('?');
          const params = new URLSearchParams(query);
          if (path==='/accounts/bank-reconciliation' && el.dataset.accFilter==='account') {
            for (const key of ['account','fxAccount','bfRow','bfBatch','bfVoucher','brBook']) params.delete(key);
            if (el.value.startsWith('fx:')) params.set('fxAccount',el.value.slice(3));
            else params.set('account',el.value);
            return openAccounting(path+'?'+params,false);
          }
          if (path==='/accounts/trial-balance') return await trialAction(ui,openAccounting,'acc-tb-quick',el);
          if (path==='/accounts/general-ledger') {
            ledgerQuickFilter(params,el.dataset.accFilter,el.value);
            return openAccounting(path+'?'+params,false);
          }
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
        if (model.loading || !(await canLeave())) {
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
        const pathBefore=model.accountingPath;
        const statementPath=pathBefore?.split('?')[0];
        if (model.page==='accounts' && /^\/accounts\/(receivables|payables)(-summary)?$/.test(statementPath)) {
          const params=new URLSearchParams(pathBefore.split('?')[1]);
          params.delete('arDate');
          params.delete('apDate');
          model.accountingPath=statementPath+'?'+params;
        }
        if (model.page==='accounts' && ['/accounts/balance-sheet','/accounts/profit-and-loss','/accounts/cash-flow'].includes(statementPath)) {
          const params=new URLSearchParams(pathBefore.split('?')[1]);
          for (const key of ['from','plFrom','plTo','plStart','plEnd']) params.delete(key);
          model.accountingPath=statementPath+'?'+params;
        }
        if (model.page==='accounts' && ['/accounts/receivables','/accounts/payables'].includes(statementPath) &&
            new URLSearchParams(pathBefore.split('?')[1]).has('glTo')) {
          model.accountingPath=ui.routing.accountingTarget(statementPath.split('/')[2]);
        }
        if (model.page==='accounts' && pathBefore?.split('?')[0]==='/accounts/trial-balance') {
          const params=new URLSearchParams(pathBefore.split('?')[1]);
          for (const key of ['from','tbFrom','tbTo','tbYear']) params.delete(key);
          model.accountingPath='/accounts/trial-balance?'+params;
        }
        if (model.page==='accounts' && ['/accounts/bank-feed','/accounts/bank-reconciliation','/accounts/bank-clearance-summary'].includes(statementPath)) {
          const params=new URLSearchParams(pathBefore.split('?')[1]);
          for (const key of ['bfFrom','bfTo','bfRow','bfBatch','brFrom','brTo','brBasis']) params.delete(key);
          model.accountingPath=statementPath+'?'+params;
        }
        if (model.page==='accounts' && ['/accounts/general-ledger','/accounts/customers','/accounts/suppliers'].includes(statementPath)) {
          const params=new URLSearchParams(pathBefore.split('?')[1]);
          params.delete('glFrom');
          params.delete('glTo');
          params.delete('glRateDate');
          params.delete('glBasis');
          model.accountingPath=statementPath+'?'+params;
        }
        model.month = el.id === 'year' ? el.value + model.month.slice(4) : el.value;
        if (model.month < model.state.start.slice(0, 7)) model.month = model.state.start.slice(0, 7);
        if (model.mode === 'live' && model.month > today().slice(0, 7)) model.month = today().slice(0, 7);
        try {
          await refresh();
        } catch (err) {
          model.month = before;
          model.accountingPath=pathBefore;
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
