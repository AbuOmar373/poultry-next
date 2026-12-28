import { accountingPageContext } from '../_components/workspace.js';
import { salesPreferences, salesRegister } from '../_components/invoices/sales-register.js';
import { salesResults, salesColumns } from '../_components/invoices/sales-list.js';
import { salesDetail, deliveryDialog, printSelection } from '../_components/invoices/sales-details.js';
import { listSettings, salesBatchForm } from '../_components/invoices/sales-forms.js';

const purchasePath = '/accounts/purchase-invoices';
const registerPaths = new Set(['/accounts/sales-invoices',purchasePath]);

export function createSales(ui,context,openAccounting) {
  const {root,model} = ui;
  const {tr} = ui.i18n;
  const {toast} = ui.widgets;
  let session,mode,month,settings,identity,path;
  function current() {
    const address = model.page==='accounts' && model.accountingPath.split('?')[0];
    if (!registerPaths.has(address)) return;
    if (!settings || path!==address || session!==model.user || mode!==model.mode || month!==model.month) {
      path = address;
      settings = salesPreferences(path===purchasePath);
      session = model.user;
      mode = model.mode;
      month = model.month;
      identity = (settings.purchase?'bayyad.purchases.':'bayyad.sales.')+JSON.stringify([session.tenant,session.username,mode]);
      try {
        const prefs = JSON.parse(localStorage.getItem(identity));
        if (prefs) {
          const columns = Object.keys(salesColumns(tr,settings.purchase)).filter(k=>prefs.columns?.includes(k));
          if (columns.includes('party') && columns.includes('ref')) settings.columns = columns;
          if (Array.isArray(prefs.stars)) settings.stars = prefs.stars.filter(r=>typeof r==='string');
          if ([20,100,500,2500].includes(prefs.size)) settings.limit = settings.size = prefs.size;
        }
      } catch { /* Private browsing can disable local preferences. */ }
    }
    return settings;
  }
  function remember() {
    const {columns,stars,size} = settings;
    try { localStorage.setItem(identity,JSON.stringify({columns,stars,size})); }
    catch { toast(tr('تعذّر حفظ إعدادات القائمة في المتصفح.'),true); }
  }
  const page = ()=>accountingPageContext(context(),model.accountingPath);
  function update() {
    const target = root.querySelector('.si-results');
    if (!target) return;
    const scroll = target.querySelector('.si-wrap')?.scrollLeft;
    const ctx = page();
    const data = salesRegister(ctx);
    target.innerHTML = salesResults(ctx,data);
    const all = target.querySelector('[data-sales-all]');
    if (all) all.indeterminate = data.selected.length>0 && !all.checked;
    if (scroll && target.querySelector('.si-wrap')) target.querySelector('.si-wrap').scrollLeft = scroll;
  }
  function resetSelection() {
    if (!settings) return;
    settings.selection.clear();
    settings.limit = settings.size;
  }
  function filter(el) {
    const s = current();
    if (!s) return;
    const key = el.dataset.salesFilter;
    if (key==='size') {
      s.size = Number(el.value);
      s.limit = s.size;
      remember();
    } else if (key && Object.hasOwn(s,key) && typeof s[key]==='string') {
      s[key] = el.value;
    } else if (el.hasAttribute('data-sales-all')) {
      s.selection.clear();
      if (el.checked) for (const row of salesRegister(page()).visible) s.selection.add(row.ref);
      return update();
    } else if (el.dataset.salesPick) {
      if (el.checked) s.selection.add(el.dataset.salesPick);
      else s.selection.delete(el.dataset.salesPick);
      return update();
    } else return;
    resetSelection();
    update();
  }
  function navigate(filters={}) {
    const params = new URLSearchParams(model.accountingPath.split('?')[1]);
    for (const [key,value] of Object.entries(filters)) {
      if (value) params.set(key,value);
      else params.delete(key);
    }
    resetSelection();
    openAccounting(path+'?'+params,false);
  }
  async function action(a,b,ref) {
    const name = a.slice('acc-sales-'.length);
    const address = model.page==='accounts' && model.accountingPath.split('?')[0];
    if (address==='/accounts/receivables' || address==='/accounts/payables') {
      const purchase = address==='/accounts/payables';
      // Opening a linked note must not switch to the invoice register or
      // expose cancellation actions in a historical report.
      if (name!=='delivery-view' && name!==(purchase?'payable':'receivable')) return;
      // Preserve the revision the user opened when a live refresh restores
      // a partially edited dialog over a newer copy of the same invoice.
      const assignments = purchase ? model.state.purchaseOrganization : model.state.salesOrganization;
      const organization = assignments?.find(o=>o.ref===ref);
      const d = document.getElementById('dialog');
      d.reopen = ()=>{
        const ctx = {...page(),sales:{purchase}};
        if (name==='delivery-view') return deliveryDialog(ctx,name,ref);
        const invoice = ctx.state.events.find(e=>e.type===(purchase?'purchase':'sale') && e.ref===ref);
        if (!invoice) return;
        return salesBatchForm(ctx,name,[{...invoice,organization}]);
      };
      return d.reopen();
    }
    const s = current();
    if (!s) return;
    const menu = b.closest('details');
    if (menu) menu.open = false;
    if (name==='clear') {
      Object.assign(s,salesPreferences(s.purchase),{columns:s.columns,size:s.size,stars:s.stars,view:s.view});
      return navigate({status:'',period:'',party:''});
    }
    if (name==='refresh') {
      resetSelection();
      await ui.workspace.refresh();
      return;
    }
    if (name==='filter') return navigate({status:ref});
    if (name==='month') return navigate({period:'month',status:'posted'});
    if (name==='more') { s.advanced=!s.advanced; return ui.shell.draw(); }
    if (name==='stars') {
      s.onlyStarred = !s.onlyStarred;
      resetSelection();
      return ui.shell.draw();
    }
    if (name==='view') { s.view=ref; return ui.shell.draw(); }
    if (name==='star') {
      s.stars = s.stars.includes(ref) ? s.stars.filter(r=>r!==ref) : [...s.stars,ref];
      remember();
    } else if (name==='sort') {
      s.desc = s.sort===ref ? !s.desc : false;
      s.sort = ref;
      resetSelection();
    } else if (name==='direction') { s.desc = !s.desc; resetSelection(); }
    else if (name==='none') s.selection.clear();
    else if (name==='load') s.limit += s.size;
    else {
      const report = salesRegister(page());
      const rows = ref ? report.all.filter(r=>r.ref===ref) : report.selected;
      if (name==='copy') {
        await navigator.clipboard.writeText(rows.map(r=>r.ref).join('\n'));
        toast(tr('تم نسخ المراجع'));
        return;
      }
      const d = document.getElementById('dialog');
      d.reopen = ()=>{
        const ctx = page();
        if (name==='open') return salesDetail(ctx,rows[0]);
        if (name==='settings') return listSettings(ctx);
        if (name==='print') return printSelection(ctx,rows);
        if (['deliveries','delivery-view','delivery-cancel'].includes(name)) return deliveryDialog(ctx,name,ref);
        return salesBatchForm(ctx,name,rows);
      };
      return d.reopen();
    }
    update();
  }
  function saveSettings(form,raw) {
    const s = current();
    s.columns = Object.keys(salesColumns(tr,settings.purchase)).filter(key=>['ref','party'].includes(key) || raw[key]==='on');
    remember();
    form.closest('dialog').close();
    if (s.view!=='list') { s.view='list'; ui.shell.draw(); }
    else update();
  }
  function saved(form,draft) {
    const s = current();
    if (!s) return;
    resetSelection();
    if (['acc-lines-sale','acc-lines-purchase','acc-sales-cancel','acc-sales-submit'].includes(form.id)) {
      s.text = s.client = s.bill = s.supplierGroup = s.order = s.item = s.start = s.end = s.min = s.max = s.currency = s.dueStart = s.dueEnd = s.tag = s.assignee = '';
      s.onlyStarred = false;
      const params = new URLSearchParams(model.accountingPath.split('?')[1]);
      params.delete('party');
      params.delete('status');
      if (draft) params.delete('period');
      model.accountingPath = path+(params.size?'?'+params:'');
    }
  }
  return {current,filter,resetSelection,action,saveSettings,saved};
}
