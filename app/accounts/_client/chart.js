import { accountingPageContext } from '../_components/workspace.js';
import { chartContent } from '../_components/ledger/chart-of-accounts.js';
import { treeOptions, showNode } from '../_components/ledger/chart-model.js';
import { openChartForm } from '../_components/ledger/chart-dialog.js';

const select = '[data-action=acc-coa-select]';
const toggle = '[data-action=acc-coa-toggle]';

// Keep navigation choices separate from the ledger and from other farms.
export function createChart(ui,context) {
  const {model,root} = ui;
  let session,mode,options;
  function current() {
    if (session!==model.user || mode!==model.mode || !options) {
      session = model.user;
      mode = model.mode;
      options = treeOptions();
    }
    return options;
  }
  function update(focus) {
    const panel = root.querySelector('.coa-content');
    if (!panel) return;
    panel.innerHTML = chartContent(accountingPageContext(context(),model.accountingPath));
    if (focus) [...panel.querySelectorAll(focus.selector)].find(b=>b.dataset.value===focus.code)?.focus({preventScroll:true});
  }
  function filter(el) {
    if (el.id==='coa-search') current().query = el.value;
    else if (el.id==='coa-disabled') current().disabled = el.checked;
    else if (el.id==='coa-sort') current().sort = el.value;
    else return;
    update();
  }
  async function action(name,b,code) {
    const ctx = context();
    const o = current();
    const item = name.slice('acc-coa-'.length);
    if (['edit','rename','move','convert','delete'].includes(item)) return openChartForm(ctx,name,code);
    const menu = b.closest('details');
    if (menu) menu.open = false;
    if (item==='refresh' || item==='rebuild') {
      if (item==='rebuild') options = treeOptions();
      await ui.workspace.refresh();
      ui.widgets.toast(ctx.tr('تم تحديث الشجرة المحاسبية'));
      return;
    }
    if (['list','board','report'].includes(item)) {
      o.display = item==='list' && o.display!=='tree' ? 'tree' : item;
      return ui.shell.draw();
    }
    if (item==='expand' || item==='collapse') {
      o.expanded.clear();
      o.query = '';
      const input = root.querySelector('#coa-search');
      if (input) input.value = '';
      if (item==='expand') for (const control of root.querySelectorAll(toggle)) o.expanded.add(control.dataset.value);
      else o.selected = '';
      return update();
    }
    if (item==='toggle') {
      if (o.expanded.has(code)) o.expanded.delete(code);
      else o.expanded.add(code);
      return update({code,selector:toggle});
    }
    if (item==='select') {
      const wasSelected = o.selected===code;
      o.selected = wasSelected ? '' : code;
      if (b.closest('.coa-row').querySelector(toggle)) {
        if (wasSelected) o.expanded.delete(code);
        else o.expanded.add(code);
      }
      update({code,selector:select});
    }
  }
  function keydown(e) {
    if (!e.target.matches(select) || e.altKey || e.ctrlKey || e.metaKey) return;
    const items = [...root.querySelectorAll('.coa-node:not([hidden]) '+select)];
    const i = items.indexOf(e.target);
    const other = {ArrowUp:i-1,ArrowDown:i+1,Home:0,End:items.length-1};
    if (Object.hasOwn(other,e.key)) {
      e.preventDefault();
      items[other[e.key]]?.focus();
    } else if (e.key==='ArrowRight' || e.key==='ArrowLeft') {
      const arrow = e.target.closest('.coa-row').querySelector(toggle);
      if (!arrow) return;
      e.preventDefault();
      const expand = e.key===(e.target.matches(':dir(rtl)') ? 'ArrowLeft' : 'ArrowRight');
      if ((arrow.getAttribute('aria-expanded')==='true')!==expand) {
        const code = e.target.dataset.value;
        if (expand) current().expanded.add(code);
        else current().expanded.delete(code);
        update({code,selector:select});
      } else if (expand) items[i+1]?.focus();
    }
  }
  function saved(form,result) {
    if (!root.querySelector('.acc-coa')) return;
    const o = current();
    if (result.removed) {
      o.selected = '';
      o.expanded.delete(result.code);
    } else if (form.id==='acc-fx-account' || form.dataset.wallet==='true') {
      showNode(o,model.state,'fx:'+result.ref);
    } else {
      const accounts = model.state.chartOfAccounts.filter(a=>a.code!==result.code);
      showNode(o,{chartOfAccounts:[...accounts,result]},result.code);
    }
  }
  return {current,filter,keydown,action,saved};
}
