import { accountingPageContext } from '../_components/workspace.js';

// Show a fresh selection per farm / month. Only display preferences live in the browser.
export function createRegister(ui,context,openAccounting,{
  prefix,scope,desk,path,preferences,columnsFor,register,results,emptyActions,clearParams,resetAfter,open,
}) {
  const {root,model} = ui;
  const {tr} = ui.i18n;
  const {toast} = ui.widgets;
  const page = ()=>accountingPageContext(context(),model.accountingPath);
  let s,identity,session,month;
  function current() {
    if (model.page!=='accounts' || model.accountingPath.split('?')[0]!==path) return;
    const key = 'bayyad.'+prefix+'.'+JSON.stringify([model.user.tenant,model.user.username,model.mode]);
    if (!s || session!==model.user || identity!==key || month!==model.month) {
      s = preferences();
      session = model.user;
      identity = key;
      month = model.month;
      try {
        const prefs = JSON.parse(localStorage.getItem(key));
        const columns = Object.keys(columnsFor(tr)).filter(k=>prefs?.columns?.includes(k));
        if (columns.includes('ref') && columns.includes('party')) s.columns = columns;
        if (Array.isArray(prefs?.stars)) s.stars = prefs.stars.filter(r=>typeof r==='string');
        if ([20,100,500,2500].includes(prefs?.size)) s.size = s.limit = prefs.size;
      } catch { /* Preferences are optional. */ }
    }
    return s;
  }
  function remember() {
    const {columns,stars,size} = s;
    try { localStorage.setItem(identity,JSON.stringify({columns,stars,size})); }
    catch { toast(tr('تعذّر حفظ إعدادات القائمة في المتصفح.'),true); }
  }
  function resetSelection() {
    if (!s) return;
    s.selection.clear();
    s.limit = s.size;
  }
  function redrawResults() {
    const target = root.querySelector('.'+desk+' .si-results');
    if (!target) return;
    const scroll = target.querySelector('.si-wrap')?.scrollLeft;
    const ctx = page();
    const report = register(ctx);
    target.innerHTML = results(ctx,report);
    const all = target.querySelector('[data-'+scope+'-all]');
    if (all) all.indeterminate = !!report.selected.length && !all.checked;
    const wrap = target.querySelector('.si-wrap');
    if (wrap && scroll) wrap.scrollLeft = scroll;
  }
  function filter(el) {
    if (!current()) return;
    const key = el.dataset[scope+'Filter'];
    if (el.hasAttribute('data-'+scope+'-all')) {
      s.selection.clear();
      if (el.checked) for (const row of register(page()).visible) s.selection.add(row.ref);
    } else if (el.dataset[scope+'Pick']) {
      if (el.checked) s.selection.add(el.dataset[scope+'Pick']);
      else s.selection.delete(el.dataset[scope+'Pick']);
    } else {
      if (key==='size') {
        s.size = Number(el.value);
        remember();
      } else if (key && Object.hasOwn(s,key) && typeof s[key]==='string') s[key] = el.value;
      else return;
      resetSelection();
    }
    redrawResults();
  }
  function clear() {
    const {columns,size,stars,view} = s;
    Object.assign(s,preferences(),{columns,size,limit:size,stars,view});
  }
  function location(changes) {
    const params = new URLSearchParams(model.accountingPath.split('?')[1]);
    for (const [k,v] of Object.entries(changes)) {
      if (v) params.set(k,v);
      else params.delete(k);
    }
    return path+(params.size?'?'+params:'');
  }
  async function action(a,b,ref) {
    if (!current()) return;
    const name = a.slice(('acc-'+prefix+'-').length);
    const menu = b.closest('details');
    if (menu) menu.open = false;
    if (name==='clear') {
      clear();
      return openAccounting(location(clearParams(page())),false);
    }
    if (name==='filter') return openAccounting(location({status:ref}),false);
    if (name==='type') {
      s.voucherType = ref;
      s.advanced = true;
      resetSelection();
      return ui.shell.draw();
    }
    if (name==='all') return openAccounting(location({side:'',status:''}),false);
    if (name==='side' || name==='status') return openAccounting(location({[name]:ref}),false);
    if (name==='refresh') {
      resetSelection();
      await ui.workspace.refresh();
      return;
    }
    if (name==='view') {
      if ([s.view,ref].includes('movements')) resetSelection();
      s.view=ref;
      return ui.shell.draw();
    }
    if (name==='more') { s.advanced=!s.advanced; return ui.shell.draw(); }
    if (name==='stars') { s.onlyStarred=!s.onlyStarred; resetSelection(); return ui.shell.draw(); }
    if (name==='none') s.selection.clear();
    else if (name==='star') {
      s.stars = s.stars.includes(ref) ? s.stars.filter(r=>r!==ref) : [...s.stars,ref];
      if (s.onlyStarred) s.selection.delete(ref);
      remember();
    } else if (name==='load') s.limit += s.size;
    else if (name==='direction') { s.desc=!s.desc; resetSelection(); }
    else if (name==='sort') { s.desc=s.sort===ref?!s.desc:false; s.sort=ref; resetSelection(); }
    else {
      const ctx = page();
      const blank = emptyActions.includes(name);
      const report = blank ? null : register(ctx);
      // A dimension filter may narrow totals to individual lines. Document
      // actions and print always refer to the entire selected vouchers.
      const selected = new Set(report?.selected.map(r=>r.ref));
      const rows = blank ? [] : report.all.filter(r=>ref ? r.ref===ref : selected.has(r.ref));
      if (!blank && !rows.length) return;
      if (name==='refs') {
        await navigator.clipboard.writeText(rows.map(r=>r.sourceRef ?? r.ref).join('\n'));
        return toast(tr('تم نسخ المراجع'));
      }
      const d = document.getElementById('dialog');
      // Keep the selected revisions for optimistic concurrency on submit.
      d.reopen = ()=>open(page(),name,rows,ref);
      return d.reopen();
    }
    redrawResults();
  }
  function saveSettings(form,raw) {
    s.columns = Object.keys(columnsFor(tr)).filter(k=>['party','ref'].includes(k) || raw[k]==='on');
    remember();
    form.closest('dialog').close();
    s.view = 'list';
    ui.shell.draw();
  }
  function saved(form) {
    if (!current()) return;
    resetSelection();
    if (resetAfter(form)) {
      clear();
      if (s.view==='movements') s.view='list';
      model.accountingPath = location(clearParams(page()));
    }
  }
  return {current,action,filter,resetSelection,saveSettings,saved};
}
