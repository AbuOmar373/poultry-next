import {ageingSide,ageingRanges,receivableSelections} from '../../../public/receivable-filters.js';
import {ledgerDate} from '../../../public/ledger-filters.js';
import {matchesSearch} from '../../../public/search-text.js';
import {numericMatch,trialInput} from './trial-balance.js';
import {payableSelection} from './payable-drafts.js';

function search(report,reset=false) {
  const filters=[];
  for (const input of report.querySelectorAll('[data-ar-search]')) {
    if (reset) input.value='';
    if (input.value.trim()) filters.push([input.closest('th').cellIndex,input.value.trim()]);
  }
  let count=0;
  for (const row of report.querySelectorAll('tbody tr')) {
    const data=row.hasAttribute('data-ar-index');
    row.hidden=filters.length>0 && (!data || !filters.every(([index,term])=>{
      const cell=row.cells[index];
      return cell.hasAttribute('data-value')?numericMatch(term,Number(cell.dataset.value)):matchesSearch(term,cell.textContent);
    }));
    if (data && !row.hidden) count++;
  }
  const status=report.querySelector('.tb-matches');
  status.hidden=!filters.length;
  status.querySelector('bdi').textContent=count;
  if (report.classList.contains('ap-report')) payableSelection(report);
}

export function receivableInput(el) {
  if (el.matches('[data-ap-select],[data-ap-all]')) return payableSelection(el.closest('.ap-report'),el);
  if (el.hasAttribute('data-ar-search')) return search(el.closest('.ar-report'));
  if (el.name==='arType') {
    for (const list of el.form.querySelectorAll('[data-ar-multi=party],[data-ar-multi=customerGroup],[data-ar-multi=supplierGroup]')) {
      for (const box of list.querySelectorAll('input:checked')) box.checked=false;
      const find=list.querySelector('[data-tb-find]');
      find.value='';
      trialInput(find);
      if (list.dataset.arMulti==='customerGroup') list.hidden=!!el.value && el.value!=='customer';
      if (list.dataset.arMulti==='supplierGroup') list.hidden=el.value!=='supplier';
    }
  }
  if (el.name==='account') {
    for (const box of el.form.querySelectorAll('[name=arFlags][value=advances],[name=arFlags][value=employees]')) {
      if (el.value) box.checked=false;
      box.disabled=!!el.value;
    }
  }
  if (el.closest('[data-tb-multi]')) trialInput(el);
  if (el.name==='arType' || el.closest('[data-ar-multi=party]')) {
    const type=el.form.elements.arType.value;
    for (const label of el.form.querySelectorAll('[data-ar-kinds]'))
      if (type && !label.dataset.arKinds.split(' ').includes(type)) label.hidden=true;
  }
}

export function receivableMatches(root) {
  const report=root.querySelector('.ar-report');
  if (!report?.querySelector('.tb-matches:not([hidden])')) return;
  return new Set([...report.querySelectorAll('tr[data-ar-index]:not([hidden])')].map(row=>+row.dataset.arIndex));
}

function initial(model) {
  const [page,query]=model.accountingPath.split('?');
  const params=new URLSearchParams(query);
  for (const key of [...params.keys()]) if (!['desk','section'].includes(key)) params.delete(key);
  return {page,params};
}

export function receivableAction(ui,open,action,button) {
  const report=button.closest('.ar-report');
  if (!report) return;
  if (action==='acc-ar-clear') return search(report,true);
  const {page,params}=initial(ui.model);
  if (action==='acc-ar-reset') return open(page+'?'+params,false);
}

export async function submitReceivables(ui,open,form) {
  const {model,i18n:{tr}}=ui;
  const {page,params}=initial(model);
  const side=ageingSide(page.split('/')[2]);
  const warn=text=>{form.querySelector('[role=alert]').textContent=text;};
  const data=new FormData(form);
  const ranges=ageingRanges(data.get('arRanges')?.trim() || model.state.accountingSettings?.ageingRange);
  if (!ranges) return warn(tr('أدخل حدودًا متزايدة للأعمار وافصل بينها بفواصل.'));
  const date=data.get('arDate');
  if (!ledgerDate(date) || date<model.state.start || model.mode==='live' && date>ui.format.today())
    return warn(tr('اختر فترة صحيحة ضمن تواريخ الدفتر.'));
  for (const key of ['status','book','account'])
    if (data.get(key)) params.set(key,data.get(key));
  for (const key of ['Date','Type','Basis','On'])
    if (data.get('ar'+key)) params.set(side+key,data.get('ar'+key));
  params.set(side+'Ranges',ranges.join(','));
  const flags=data.getAll('arFlags');
  if (flags.length) params.set(side+'Flags',flags.join(','));
  const multi={};
  for (const list of form.querySelectorAll('[data-ar-multi]')) {
    const ids=Array.from(list.querySelectorAll('input:checked'),box=>box.value);
    if (ids.length) multi[list.dataset.arMulti]=ids;
  }
  if (Object.keys(multi).length) {
    const json=JSON.stringify(multi);
    if (!Object.keys(receivableSelections(json)).length) return warn(tr('قلّل عدد الاختيارات ثم أعد المحاولة.'));
    params.set(side+'Multi',json);
  }
  // Inspect later posted receipts only when requested. Keep the user's
  // historical cut-off in the URL even when the workspace snapshot changes.
  let end=date.slice(0,7);
  if (flags.includes('future') && model.state.lastPostingMonth>end) end=model.state.lastPostingMonth;
  if (end>model.month) {
    const previous=model.month;
    model.month=end;
    try {await ui.workspace.refresh();}
    catch (error) {model.month=previous;throw error;}
  }
  return open(page+'?'+params,false);
}
