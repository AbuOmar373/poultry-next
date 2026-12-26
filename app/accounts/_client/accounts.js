import { createSales } from './sales.js';
import { createChart } from './chart.js';
import { accountingPage, accountingURL, invoicePrint, extensionFor, openStatement, accountingDialog } from '../_components/index.js';
import { isProfessional } from '../_components/professional-menu.js';
import { farmRoute } from '../../../public/farm-routes.js';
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
  const chart = createChart(ui,accountingContext);
  function accountingContext() {
    const opened = model.state;
    return { sales: sales.current(), coa: chart.current(), state: model.state, month: model.month, tr, E, I, M, F, TYPE: model.TYPE, btn, eventBtn, pill, panel, header, table, metrics, list,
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
    model.accountingPath = route.url;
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
    const extension = extensionFor(a);
    if (extension?.open) {
      const d = document.getElementById('dialog');
      d.reopen = () => extension.open(accountingContext(), a, v);
      return await d.reopen();
    }
    if (a === 'acc-link') {
      b.closest('dialog')?.close();
      return openAccounting(b.pathname + b.search);
    }
    if (a === 'acc-export') return accountingPage(accountingContext(), model.accountingPath, true);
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
    if (f.id==='acc-account' || f.id.startsWith('acc-coa-') || f.id==='acc-fx-account') chart.saved(f,result);
    f.closest('dialog').close();
    if (!draft && raw.date && raw.date.slice(0, 7) > model.month) model.month = raw.date.slice(0, 7);
    await refresh();
    if (draft) saved(tr('حُفظت المسودة دون ترحيل.'));
    else if (path==='accounting/purchase-draft' && result.paymentRef)
      saved(tr('تم الحفظ بنجاح')+' · '+tr('دفع')+' '+result.paymentRef);
    else if (path==='accounting/sales-draft' && result.paymentRef)
      saved(tr('تم الحفظ بنجاح')+' · '+tr('قبض')+' '+result.paymentRef);
    else if (f.id === 'acc-feed-statement') {
      const account = raw.account.startsWith('fx:') ? {fxAccount:raw.account.slice(3)} : {account:raw.account};
      openAccounting(accountingURL('bank-feed',account,isProfessional(model.accountingPath)));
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

  return { accountingContext, chart, sales, render: accounts, accountAction, openAccounting, submitAccounting };
}
