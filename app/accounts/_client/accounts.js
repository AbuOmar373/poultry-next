import { accountingPage, invoicePrint, extensionFor, openStatement, accountingDialog } from '../_components/index.js';
import { farmRoute } from '../../../public/farm-routes.js';
import { saveAccountingForm } from '../_api/accounting.js';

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

  function accountingContext() {
    const opened = model.state;
    return { state: model.state, month: model.month, tr, E, I, M, F, TYPE: model.TYPE, btn, eventBtn, pill, panel, header, table, metrics, list,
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
    const extension = extensionFor(a);
    if (extension?.open) {
      const d = document.getElementById('dialog');
      d.reopen = () => extension.open(accountingContext(), a, v);
      return await d.reopen();
    }
    if (a === 'acc-link') return openAccounting(b.pathname + b.search);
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
    f.partyPicker?.prepare(raw);
    const { path, result } = await saveAccountingForm(save, f, raw, model.month);

    f.closest('dialog').close();
    if (raw.date && raw.date.slice(0, 7) > model.month) model.month = raw.date.slice(0, 7);
    await refresh();
    if (path === 'accounting/tax-send' && !['reported','cleared'].includes(result.status))
      toast(result.status==='rejected' ? tr('مرفوض') : result.status==='review' ?
        tr('مستند مكرر لدى الهيئة. راجع حالة الإرسال.') : tr('الاستلام غير مؤكد'),true);
    else if (path === 'accounting/tax-send') saved(result.status==='cleared' ? tr('معتمد') : tr('تم الإبلاغ'));
    else if (path === 'accounting/tax-sign') saved(tr('موقّع بانتظار الإرسال'));
    else if (path === 'accounting/rate-sync') saved(tr('أسعار الصرف') + ' · ' + result.count +
      (result.missing.length ? ' · '+tr('غير متاح')+' '+result.missing.join('، ') : ''));
    else if (path === 'accounting/bank-auto' || (path === 'accounting/bank-sync' && result.matched != null))
      saved(tr('الحركات المطابقة')+' · '+result.matched+' · '+tr('قيد المطابقة')+' · '+result.remaining);
    else if (path === 'accounting/bank-sync') saved(tr('الحركات') + ' · ' + result.count);
    else saved(tr('تم الحفظ بنجاح'));
  }

  return { accountingContext, render: accounts, accountAction, openAccounting, submitAccounting };
}
