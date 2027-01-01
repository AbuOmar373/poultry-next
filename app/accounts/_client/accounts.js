import { needsBudgetVariance } from '../../../public/variance-range.js';
import { varianceAction, varianceURL } from '../_components/reports/budget-variance.js';
import { createSales } from './sales.js';
import {ledgerAction,ledgerMatches} from './general-ledger.js';
import {trialAction,trialMatches} from './trial-balance.js';
import {profitAction,submitProfit} from './profit-loss.js';
import {receivableAction,receivableMatches,submitReceivables} from './receivables.js';
import {submitCustomers} from './customers.js';
import {createPayableDrafts,payableAction} from './payable-drafts.js';
import {ageingViews} from '../../../public/receivable-filters.js';
import { createPayments } from './payments.js';
import { createJournals } from './journals.js';
import { createChart } from './chart.js';
import { accountingPageContext } from '../_components/workspace.js';
import { accountingPage, accountingURL, invoicePrint, extensionFor, openStatement, accountingDialog } from '../_components/index.js';
import { isProfessional } from '../_components/professional-menu.js';
import { farmRoute } from '../../../public/farm-routes.js';
import { clearancePath } from '../../../public/bank-filters.js';
import { submitBankFilters,bankSelected } from './bank-feed.js';
import {defaultBank} from '../_components/banking/reconciliation.js';
import { saveAccountingForm } from '../_api/accounting.js';
import { dashboardWidgets } from '../_components/reports/dashboard.js';
import { editLayout, saveLayout } from '../_components/reports/dashboard-layout.js';

export function createAccounts(ui) {
  const { model } = ui;
  const { tr } = ui.i18n;
  const { E, I, M, F, monthName, today } = ui.format;
  const {
    btn, eventBtn, pill, panel, header, table, metrics, list, empty, refText, periodRows,
    csv, currentStatus, stockUnits, download, toast,
  } = ui.widgets;
  const { withPeriod, writeURL, currentURL } = ui.routing;
  const { field, dialog, formHTML, tf, nf, sf, df, defaultDate, newRef, noteField } = ui.fields;
  const { api } = ui.http;
  const { owner, finance } = ui.permissions;
  const { draw } = ui.shell;
  const { refresh } = ui.workspace;

  const sales = createSales(ui,accountingContext,openAccounting);
  const payments = createPayments(ui,accountingContext,openAccounting);
  const journals = createJournals(ui,accountingContext,openAccounting);
  const chart = createChart(ui,accountingContext);
  function accountingContext() {
    const opened = model.state;
    return { sales: sales.current(), payments: payments.current(), journals: journals.current(), coa: chart.current(),
      state: model.state, month: model.month, tr, E, I, M, F, TYPE: model.TYPE, btn, eventBtn, pill, panel, header, table, metrics, list,
      ledgerDetails:true, trialDetails:true, profitDetails:true, balanceDetails:true, cashDetails:true, toast,
      empty, refText, periodRows, csv, monthName, today, currentStatus, withPeriod, closeReport: ui.monthly.closeReport, stockUnits,
      field, dialog, formHTML, tf, nf, sf, df, defaultDate, newRef, noteField, download, api, isOwner:owner(),
      isCurrent:()=>model.state === opened && model.page==='accounts' && finance(),
      redraw: draw, tenant: model.user.tenant, sessionKey: model.user, openAccounting };
  }
  function accounts() {
    return accountingPage(accountingContext(), model.accountingPath);
  }
  function openAccounting(path, scroll = true) {
    const route = farmRoute(path);
    if (route?.page !== 'accounts') return;
    sales.resetSelection();
    payments.resetSelection();
    journals.resetSelection();
    const previous=model.accountingPath;
    model.accountingPath = route.url;
    if (needsBudgetVariance(model.state,route.url) ||
        (clearancePath(route.url) && !model.state.bankClearance && model.state.lastPostingMonth>model.month) ||
        route.url.split('?')[0]==='/accounts/bank-reconciliation' &&
        previous.split('?')[0]!=='/accounts/bank-reconciliation' &&
        (model.state.bankFeed?.from || model.month+'-01')>model.state.start) {
      return refresh().then(()=>{
        if (model.accountingPath===route.url) {
          writeURL(currentURL(),true);
          if (scroll) window.scrollTo(0,0);
        }
      },err=>{
        if (model.accountingPath===route.url) model.accountingPath=previous;
        toast(err.message,true);
      });
    }
    writeURL(currentURL(), true);
    draw();
    if (scroll) window.scrollTo(0, 0);
  }
  function showInvoice(ref) {
    const d = document.getElementById('dialog');
    d.reopen = () => showInvoice(ref);
    const taxDocument = model.state.taxDocuments?.rows.find(row => row.ref === ref && row.status !== 'rejected');
    const preview = taxDocument ? btn(tr('الفوترة الإلكترونية السعودية'), 'acc-tax-view', taxDocument.uuid) : '';
    dialog(tr('طباعة الفاتورة'), ref, invoicePrint(accountingContext(), ref) +
      '<div class="form-foot">' + preview + btn(tr('طباعة'), 'acc-print', '', 'primary') + '</div>');
  }
  async function accountAction(a, b, v) {
    if (a.startsWith('acc-bv-')) return varianceAction(accountingPageContext(accountingContext(),model.accountingPath),a,b,v);
    if (a.startsWith('acc-ap-')) return payableAction(ui,a,b);
    if (a.startsWith('acc-ar-')) return receivableAction(ui,openAccounting,a,b);
    if (a.startsWith('acc-pl-')) return profitAction(ui,openAccounting,a,b);
    if (a.startsWith('acc-tb-')) return trialAction(ui,openAccounting,a,b);
    if (a.startsWith('acc-gl-')) return ledgerAction(ui,openAccounting,a,b);
    if (a==='acc-journal' && v!=='template' && journals.current()) return journals.action('acc-journals-new',b,v);
    if (a.startsWith('acc-journals-')) return journals.action(a,b,v);
    if (a.startsWith('acc-payments-')) return payments.action(a,b,v);
    if (a.startsWith('acc-sales-')) return sales.action(a,b,v);
    if (a.startsWith('acc-coa-')) return chart.action(a,b,v);
    if (a==='acc-account' && !v && b.closest('.acc-coa')) {
      const code = chart.current().selected;
      const row = model.state.chartOfAccounts.find(r=>r.code===code);
      if (row?.isGroup && !row.disabled) v = 'parent:'+code;
      else if (code && !row) v = code;
    }
    if (a.startsWith('acc-dash-') && model.accountingPath.split('?')[0]==='/accounts/dashboard') {
      if (a==='acc-dash-edit') {
        const d = document.getElementById('dialog');
        d.reopen = () => editLayout(accountingContext(),dashboardWidgets(tr),v);
        return d.reopen();
      }
      const menu = b.closest('[data-dash-menu]');
      if (menu) menu.open = false;
      if (a==='acc-dash-export') return accountingPage(accountingContext(),model.accountingPath,v);
      if (a==='acc-dash-refresh') {
        await refresh();
        toast(tr('تم تحديث لوحة القيادة'));
        return;
      }
      if (a==='acc-dash-reset') {
        const params = new URLSearchParams(model.accountingPath.split('?')[1]);
        for (const suffix of ['Interval','Range','Start','End']) params.delete(v+suffix);
        if (v==='bank') params.delete('account');
        return openAccounting('/accounts/dashboard?'+params,false);
      }
    }
    if (a==='acc-cc-expand' || a==='acc-cc-fold') {
      for (const group of ui.root.querySelectorAll('.cc-branch')) group.open=a==='acc-cc-expand';
      return;
    }
    const extension = extensionFor(a);
    if (extension?.open) {
      const d = document.getElementById('dialog');
      const picked=a.startsWith('acc-feed-') || a.startsWith('acc-ba-') || a.startsWith('acc-br-')?bankSelected(ui.root):null;
      d.reopen = () => {
        const ctx=accountingContext();
        if (a.startsWith('acc-ac-') || a.startsWith('acc-ad-') || a.startsWith('acc-cc-') || a.startsWith('acc-fy-') || a.startsWith('acc-bdoc-') || a.startsWith('acc-cca-') || a==='acc-pbudget-allocation' ||
            a.startsWith('acc-md-') || a.startsWith('acc-mdtarget-') || a==='acc-pbudget-distribution')
          return extension.open(accountingPageContext(ctx,model.accountingPath),a,v);
        if (picked || a.startsWith('acc-bcommit-') || a.startsWith('acc-wh-') || a.startsWith('acc-trule-') || a.startsWith('acc-itpl-') || a.startsWith('acc-ptpl-') || a.startsWith('acc-ptax-')) {
          const [path,query]=model.accountingPath.split('?');
          Object.assign(ctx,{bankSelection:picked,view:path.split('/')[2],params:new URLSearchParams(query)});
          if (ctx.view==='bank-reconciliation') defaultBank(ctx);
        }
        return extension.open(ctx,a,v);
      };
      return await d.reopen();
    }
    if (a === 'acc-link') {
      b.closest('dialog:not(.mobile-drawer)')?.close();
      return openAccounting(b.pathname + b.search);
    }
    if (a === 'acc-export') {
      const ctx=accountingContext();
      if (['/accounts/customers','/accounts/suppliers'].includes(model.accountingPath.split('?')[0]) || ageingViews.includes(model.accountingPath.split('?')[0].split('/')[2]))
        ctx.arMatches=receivableMatches(ui.root);
      if (['/accounts/trial-balance','/accounts/profit-and-loss','/accounts/balance-sheet','/accounts/cash-flow'].includes(model.accountingPath.split('?')[0]))
        ctx.trialMatches=trialMatches(ui.root);
      if (model.accountingPath.split('?')[0]==='/accounts/general-ledger') ctx.ledgerMatches=ledgerMatches(document);
      return accountingPage(ctx, model.accountingPath, true);
    }
    if (a === 'acc-print') return window.print();
    if (a === 'acc-invoice') return showInvoice(v);
    if (a === 'acc-statement') {
      const d = document.getElementById('dialog');
      d.reopen = () => openStatement(accountingContext(), v);
      return d.reopen();
    }
    return accountingDialog(accountingContext, a, a === 'acc-remove' ? b : v);
  }
  async function submitAccounting(f, raw, save, saved) {
    if (f.id==='acc-ba-filters' || f.id==='acc-ba-day') {
      const params=new URLSearchParams(model.accountingPath.split('?')[1]);
      if (f.id==='acc-ba-day') params.set('day',raw.day);
      else for (const key of ['baTerm','baOwner','baBank','baStatus','baOrder'])
        raw[key]?params.set(key,raw[key]):params.delete(key);
      return openAccounting('/accounts/bank-accounts?'+params,false);
    }
    if (f.id==='acc-cc-filters') return openAccounting(accountingURL('cost-centers',new URLSearchParams(new FormData(f)),true),false);
    if (f.id==='acc-ad-filters' || f.id==='acc-ac-filters') {
      const params=new URLSearchParams(new FormData(f));
      params.set('section',f.id==='acc-ac-filters'?'account-category':'accounting-dimension');
      return openAccounting(accountingURL('settings',params,true),false);
    }
    if (f.id==='acc-fy-filters') {
      const params=new URLSearchParams(new FormData(f));
      params.set('section','fiscal-year');
      return openAccounting(accountingURL('settings',params,true),false);
    }
    if (f.id==='acc-bv-filters') return openAccounting(varianceURL(f),false);
    if (f.id==='acc-md-filters' || f.id==='acc-cca-filters') {
      const params=new URLSearchParams(new FormData(f));
      params.set('section',f.id==='acc-md-filters'?'monthly-distribution':'cost-center-allocation');
      return openAccounting(accountingURL('budget',params,true),false);
    }
    if (f.id==='acc-bdoc-filters')
      return openAccounting(accountingURL('budgets',new URLSearchParams(new FormData(f)),true),false);
    if (['acc-stax-filters','acc-ptpl-filters','acc-itpl-filters','acc-trule-filters','acc-wh-filters'].includes(f.id)) {
      const params=new URLSearchParams(new FormData(f));
      params.set('section',f.id==='acc-wh-filters'?'tax-withholding-category':f.id==='acc-trule-filters'?'tax-rule':f.id==='acc-itpl-filters'?'item-tax-template':f.id==='acc-ptpl-filters'?'purchase-tax-template':'sales-tax-template');
      return openAccounting(accountingURL('tax-templates',params,true),false);
    }
    if (f.id==='acc-cp-filters') {
      const params = new URLSearchParams(new FormData(f));
      return openAccounting(accountingURL('cheque-templates',params,isProfessional(model.accountingPath)),false);
    }
    if (f.id==='acc-cheque-filters') {
      const params=new URLSearchParams();
      for (const [key,value] of new FormData(f)) if (value.trim()) params.set(key,value.trim());
      if (params.get('account')?.startsWith('fx:')) {
        params.set('fxAccount',params.get('account').slice(3));
        params.delete('account');
      }
      const route=accountingURL('cheque-register',params,isProfessional(model.accountingPath));
      if (new URLSearchParams(farmRoute(route).url.split('?')[1]).has('chInvalid'))
        return toast(tr('راجع فترة سجل الشيكات والفلاتر المحددة.'),true);
      return openAccounting(route,false);
    }
    if (['acc-bf-filters','acc-br-filters','acc-bc-filters'].includes(f.id)) return submitBankFilters(ui,openAccounting,f,raw);
    if (f.id==='acc-ap-create') return createPayableDrafts(ui,f,save);
    if (f.id==='acc-ar-filters') return submitReceivables(ui,openAccounting,f);
    if (f.id==='acc-cs-filters') return submitCustomers(ui,openAccounting,f);
    if (f.id==='acc-profit-filters') return submitProfit(ui,openAccounting,f);
    if (f.id==='acc-journals-settings') return journals.saveSettings(f,raw);
    if (f.id==='acc-payments-settings') return payments.saveSettings(f,raw);
    if (f.id==='acc-sales-settings') return sales.saveSettings(f,raw);
    if (f.id==='acc-dash-layout') {
      const id = saveLayout(accountingContext(),dashboardWidgets(tr),f.dataset.board,raw);
      const params = new URLSearchParams(model.accountingPath.split('?')[1]);
      if (id) params.set('board',id);
      else params.delete('board');
      f.closest('dialog').close();
      openAccounting('/accounts/dashboard?'+params);
      return;
    }
    const draft = f.dataset.savingDraft==='yes';
    f.partyPicker?.prepare(raw);
    const { path, result } = await saveAccountingForm(save, f, raw, model.month);

    sales.saved(f,draft);
    payments.saved(f);
    journals.saved(f);
    if (f.id==='acc-account' || f.id.startsWith('acc-coa-') || f.id==='acc-fx-account') chart.saved(f,result);
    f.closest('dialog').close();
    const postingMonth = (raw.date || f.dataset.postingDate)?.slice(0,7);
    if (!draft && postingMonth > model.month) model.month = postingMonth;
    if (f.id==='acc-feed-statement') {
      const days=Array.from(f.querySelectorAll('[data-statement-row]'),line=>raw['date'+line.dataset.statementRow]).sort();
      const account=raw.account.startsWith('fx:')?{fxAccount:raw.account.slice(3)}:{account:raw.account};
      if (days[0]?.slice(0,7)<model.month) Object.assign(account,{bfFrom:days[0],bfTo:days.at(-1)});
      if (f.dataset.reconcile) Object.assign(account,{bfFrom:days[0],bfTo:days.at(-1),bfView:'match'});
      model.accountingPath=accountingURL(f.dataset.reconcile?'bank-reconciliation':'bank-feed',account,isProfessional(model.accountingPath));
    }
    const center=f.id==='acc-setup-cost_center' || f.id.startsWith('acc-cc-');
    if (center) {
      const selected=result.mergedInto || result.ref;
      const list=new URLSearchParams(model.accountingPath.split('?')[1]).get('ccView')==='list';
      const disabled=f.id==='acc-cc-toggle'?!f.center.disabled:f.center?.disabled;
      const filters={...(list && {ccView:'list'}),...(disabled && {ccAll:'1'}),
        ...(selected && f.id!=='acc-cc-delete' && {ccRef:selected})};
      model.accountingPath=accountingURL('cost-centers',filters,true);
    }
    const category=f.id==='acc-pconfig-account-category' || f.id.startsWith('acc-ac-');
    if (category) {
      const selected=result.mergedInto || (!result.deleted && result.code);
      model.accountingPath=accountingURL('settings',{section:'account-category',...(selected && {acCode:selected})},true);
    }
    const dimension=f.id==='acc-pconfig-custom-dimension' || f.id.startsWith('acc-ad-');
    if (dimension) model.accountingPath=accountingURL('settings',{section:'accounting-dimension',
      ...(!result.deleted && {adCode:result.code})},true);
    const fiscal=f.id==='acc-pconfig-fiscal-year' || f.id.startsWith('acc-fy-');
    if (fiscal) {
      const fyCode=f.id==='acc-pconfig-fiscal-year'?result.code:'';
      model.accountingPath=accountingURL('settings',{section:'fiscal-year',...(fyCode && {fyCode})},true);
    }
    const monthly=f.id.startsWith('acc-md-') || f.id.startsWith('acc-mdtarget-') || f.id==='acc-pbudget-distribution';
    if (monthly) model.accountingPath=accountingURL('budget',{section:'monthly-distribution'},true);
    const allocation=f.id.startsWith('acc-cca-') || f.id==='acc-pbudget-allocation';
    if (allocation) model.accountingPath=accountingURL('budget',{section:'cost-center-allocation'},true);
    if (f.id.startsWith('acc-bdoc-')) model.accountingPath=accountingURL('budgets',{},true);
    if (path==='accounting/bank-account' && (result.deleted || f.id==='acc-ba-save' || f.id==='acc-ba-import')) {
      const filters=f.id==='acc-ba-save'?{baRef:result.ref}:{};
      model.accountingPath=accountingURL('bank-accounts',filters,isProfessional(model.accountingPath));
    }
    await refresh();
    if (category || dimension || center || fiscal || monthly || allocation || path==='accounting/bank-account' || f.id.startsWith('acc-bdoc-')) openAccounting(model.accountingPath);
    if (category && result.imported!==undefined)
      saved(tr('تم الاستيراد')+' · '+result.imported+' — '+tr('تم تخطي المكرر')+' · '+result.skipped);
    else if (draft) saved(tr('حُفظت المسودة دون ترحيل.'));
    else if (path==='accounting/purchase-draft' && result.paymentRef)
      saved(tr('تم الحفظ بنجاح')+' · '+tr('دفع')+' '+result.paymentRef);
    else if (path==='accounting/sales-draft' && result.paymentRef)
      saved(tr('تم الحفظ بنجاح')+' · '+tr('قبض')+' '+result.paymentRef);
    else if (f.id === 'acc-feed-statement') {
      openAccounting(model.accountingPath);
      saved(tr('الحركات الجديدة')+' · '+result.count);
    } else if (path === 'accounting/tax-send' && !['reported','cleared'].includes(result.status))
      toast(result.status==='rejected' ? tr('مرفوض') : result.status==='review' ?
        tr('مستند مكرر لدى الهيئة. راجع حالة الإرسال.') : tr('الاستلام غير مؤكد'),true);
    else if (path === 'accounting/tax-send') saved(result.status==='cleared' ? tr('معتمد') : tr('تم الإبلاغ'));
    else if (path === 'accounting/tax-sign') saved(tr('موقّع بانتظار الإرسال'));
    else if (path === 'accounting/rate-sync') saved(tr('أسعار الصرف') + ' · ' + result.count +
      (result.missing.length ? ' · '+tr('غير متاح')+' '+result.missing.join('، ') : ''));
    else if (path === 'accounting/bank-auto' || (path === 'accounting/bank-sync' && result.matched != null))
      saved(tr('الحركات المطابقة')+' · '+result.matched+
        (result.partial !== undefined ? ' · '+tr('مطابقة جزئية')+' · '+result.partial : '')+
        ' · '+tr('قيد المطابقة')+' · '+result.remaining);
    else if (path === 'accounting/bank-sync') saved(tr('الحركات') + ' · ' + result.count);
    else saved(tr('تم الحفظ بنجاح'));
  }

  return { accountingContext, chart, sales, payments, journals, render: accounts, accountAction, openAccounting, submitAccounting };
}
