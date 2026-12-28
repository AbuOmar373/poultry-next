import {matchesSearch,normalizeSearch} from '../../../public/search-text.js';
import {ledgerSelections} from '../../../public/ledger-filters.js';

const page='/accounts/trial-balance';
const field=(report,key)=>report.querySelector('[data-tb="'+key+'"]');
const option=(report,key)=>report.querySelector('[data-tb-flag="'+key+'"]');

export function numericMatch(query,amount) {
  const value=normalizeSearch(query).replace(/[,\s]/g,'');
  if (!value) return true;
  const range=/^(-?\d+(?:\.\d+)?):(-?\d+(?:\.\d+)?)$/.exec(value);
  if (range) return amount>=+range[1] && amount<=+range[2];
  const comparison=/^(>=|<=|!=|=|>|<)?(-?\d+(?:\.\d+)?)$/.exec(value);
  if (!comparison) return false;
  const n=+comparison[2];
  switch (comparison[1]) {
    case '>': return amount>n;
    case '<': return amount<n;
    case '>=': return amount>=n;
    case '<=': return amount<=n;
    case '!=': return amount!==n;
    default: return amount===n;
  }
}

function updateTree(report) {
  const query=report.querySelector('[data-tb-search]').value.trim();
  const filters=Array.from(report.querySelectorAll('[data-tb-column]')).filter(el=>el.value.trim());
  const filtering=!!(query || filters.length);
  const table=report.querySelector('table');
  const scale=10**Number(table.dataset.precision);
  const hidden=new Set();
  let count=0;
  for (const row of table.querySelectorAll('[data-tb-code]')) {
    const toggle=row.querySelector('[aria-expanded]');
    if (toggle) toggle.disabled=filtering;
    if (filtering) {
      const matches=matchesSearch(query,row.cells[0].textContent,row.dataset.tbCode) &&
        filters.every(el=>{
          const cell=row.cells[el.dataset.tbColumn].dataset;
          return numericMatch(el.value,cell.value!==undefined ? Number(cell.value) : Number(cell.amount)/scale);
        });
      if (matches) count++;
      row.hidden=!matches;
    } else {
      row.hidden=hidden.has(row.dataset.parent);
      if (row.hidden || toggle?.getAttribute('aria-expanded')==='false') hidden.add(row.dataset.tbCode);
    }
  }
  report.classList.toggle('tb-searching',filtering);
  for (const key of ['expand','collapse']) {
    const button=report.querySelector('[data-action="acc-tb-'+key+'"]');
    if (button) button.disabled=filtering;
  }
  const result=report.querySelector('.tb-matches');
  result.hidden=!filtering;
  result.querySelector('bdi').textContent=count;
  for (const row of table.querySelectorAll('tr.total,tr[data-summary]')) row.hidden=filtering;
}

export function trialMatches(root) {
  const table=root.querySelector('.tb-report.tb-searching table');
  if (table) return new Set(Array.from(table.querySelectorAll('tr[data-tb-code]:not([hidden])'),r=>r.dataset.tbCode));
}

export function trialInput(el) {
  const report=el.closest('.tb-report');
  if (el.closest('thead')) return updateTree(report);
  if (el.dataset.tb==='tbYear') {
    const {first,last}=el.selectedOptions[0].dataset;
    field(report,'tbFrom').value=first;
    field(report,'tbTo').value=last;
  }
  const multi=el.closest('[data-tb-multi]');
  if (multi) {
    const query=multi.querySelector('[data-tb-find]').value;
    for (const item of multi.querySelectorAll('.gl-checklist label'))
      item.hidden=!matchesSearch(query,item.textContent);
    multi.querySelector('[data-tb-count]').textContent=multi.querySelectorAll('input:checked').length || '';
  }
  if (['noDefault','allBooks','onlyBook'].includes(el.dataset.tbFlag) && el.checked) {
    for (const key of ['noDefault','allBooks','onlyBook']) if (key!==el.dataset.tbFlag) option(report,key).checked=false;
  }
}

function applyFields(report,params,tr) {
  const warn=message=>{report.querySelector('[role=alert]').textContent=message;return false;};
  for (const input of report.querySelectorAll('[data-tb]')) {
    if (!input.reportValidity()) return false;
    params.set(input.dataset.tb,input.value);
  }
  const start=params.get('tbFrom'), end=params.get('tbTo');
  const year=field(report,'tbYear').selectedOptions[0]?.dataset;
  if (!year || start<year.first || end>year.last || start>end)
    return warn(tr('اختر فترة ضمن السنة المالية وتواريخ الدفتر.'));
  params.set('from',start.slice(0,7));
  for (const input of report.querySelectorAll('[data-acc-filter]')) {
    const key=input.dataset.accFilter;
    if (key==='from') continue;
    if (input.value) params.set(key,input.value);
    else params.delete(key);
  }
  const extra={};
  for (const section of report.querySelectorAll('[data-tb-multi]')) {
    const selected=Array.from(section.querySelectorAll('input:checked'),item=>item.value);
    if (selected.length) extra[section.dataset.tbMulti]=selected;
  }
  params.delete('tbMulti');
  if (Object.keys(extra).length) {
    const json=JSON.stringify(extra);
    if (!Object.keys(ledgerSelections(json)).length) return warn(tr('قلّل عدد الاختيارات ثم أعد المحاولة.'));
    params.set('tbMulti',json);
  }
  const flags=Array.from(report.querySelectorAll('[data-tb-flag]')).filter(input=>
    input.checked!==input.hasAttribute('data-invert')).map(input=>input.dataset.tbFlag);
  if (flags.includes('onlyBook') && !params.has('book')) return warn(tr('اختر دفترًا ماليًا أولًا.'));
  if (flags.includes('allBooks')) params.delete('book');
  if (flags.length) params.set('tbFlags',flags.join(','));
  else params.delete('tbFlags');
  return true;
}

export async function trialAction(ui,open,action,button) {
  const {model}=ui;
  const profitTree=button.closest('.pl-report') && ['acc-tb-clear','acc-tb-toggle','acc-tb-expand','acc-tb-collapse'].includes(action);
  if (!profitTree && model.accountingPath.split('?')[0]!==page) return;
  const report=button.closest('.tb-report');
  const params=new URLSearchParams(model.accountingPath.split('?')[1]);
  if (action==='acc-tb-reset') {
    for (const key of [...params.keys()]) if (!['desk','section'].includes(key)) params.delete(key);
  } else if (action==='acc-tb-apply' || action==='acc-tb-quick' || action==='acc-tb-zeros') {
    if (action==='acc-tb-zeros') option(report,'zeros').checked=true;
    if (button.dataset.accFilter==='from') {
      const year=field(report,'tbYear').selectedOptions[0];
      const first=button.value+'-01';
      field(report,'tbFrom').value=first<year.dataset.first ? year.dataset.first : first;
    }
    if (button.dataset.accFilter==='book') {
      option(report,'onlyBook').checked=!!button.value;
      option(report,'noDefault').checked=!button.value;
      option(report,'allBooks').checked=false;
    }
    if (!applyFields(report,params,ui.i18n.tr)) return;
    const end=params.get('tbTo').slice(0,7);
    if (end>model.month) {
      const before=model.month;
      model.month=end;
      model.loading=true;
      try {await ui.workspace.refresh();}
      catch (err) {model.month=before;throw err;}
      finally {model.loading=false;}
    }
  } else {
    if (action==='acc-tb-clear') for (const input of report.querySelectorAll('thead input')) input.value='';
    if (action==='acc-tb-toggle') button.setAttribute('aria-expanded',String(button.getAttribute('aria-expanded')!=='true'));
    if (action==='acc-tb-expand' || action==='acc-tb-collapse')
      for (const toggle of report.querySelectorAll('tbody [aria-expanded]'))
        toggle.setAttribute('aria-expanded',String(action==='acc-tb-expand'));
    return updateTree(report);
  }
  return open(page+'?'+params,false);
}
