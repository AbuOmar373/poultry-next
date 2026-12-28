import {ledgerSelections} from '../../../public/ledger-filters.js';
import {matchesSearch} from '../../../public/search-text.js';

const page='/accounts/general-ledger';
const group=(el,key)=>el.closest('.gl-report').querySelector('[data-gl="'+key+'"]');
// Column searches only narrow the displayed lines. Never recompute a running
// balance from a partial set or include unfiltered totals in a search export.
function searchLines(report,clear=false) {
  const filters=[];
  for (const input of report.querySelectorAll('[data-column-search]')) {
    if (clear) input.value='';
    const term=input.value.trim();
    if (term) filters.push([input.closest('th').cellIndex,term]);
  }
  let count=0;
  for (const row of report.querySelector('tbody').rows) {
    const movement=!!row.cells[0].textContent;
    row.hidden=!!filters.length && (!movement ||
      !filters.every(([index,term])=>matchesSearch(term,row.cells[index].textContent)));
    if (movement && !row.hidden) count++;
  }
  const status=report.querySelector('.gl-matches');
  status.hidden=!filters.length;
  status.querySelector('bdi').textContent=count;
}

export function ledgerMatches(root) {
  const status=root.querySelector('.gl-matches:not([hidden])');
  if (!status) return;
  const rows=status.closest('.gl-report').querySelector('tbody').rows;
  return new Set(Array.from(rows).filter(row=>!row.hidden).map(row=>row.sectionRowIndex));
}

function showParties(section,type) {
  const query=section.querySelector('[data-gl-find]').value;
  for (const item of section.querySelectorAll('.gl-checklist label')) {
    const belongs=!type || !item.dataset.glTypes || item.dataset.glTypes.split(' ').includes(type);
    item.hidden=!belongs || !matchesSearch(query,item.textContent);
  }
}

export function ledgerInput(el) {
  if (el.hasAttribute('data-column-search')) return searchLines(el.closest('.gl-report'));
  const section=el.closest('[data-gl-multi]');
  if (section) {
    showParties(section,group(el,'partyType').value);
    const count=section.querySelectorAll('input:checked').length;
    section.querySelector('[data-gl-count]').textContent=count || '';
  }
  if (el.dataset.gl==='partyType') {
    const parties=el.closest('.gl-report').querySelector('[data-gl-multi="party"]');
    if (parties) {
      for (const item of parties.querySelectorAll('input:checked')) item.checked=false;
      parties.querySelector('[data-gl-count]').textContent='';
      showParties(parties,el.value);
    }
  }
  if (el.dataset.gl==='voucher' && el.value) group(el,'groupBy').value='consolidated';
  const report=el.closest('.gl-filters');
  if (el.dataset.gl==='fxAccount' || el.dataset.glFlag==='company') {
    const wallet=group(el,'fxAccount');
    const company=report.querySelector('[data-gl-flag="company"]');
    const code=wallet?.value && !company.checked ? wallet.selectedOptions[0].dataset.currency : report.dataset.glBase;
    group(el,'glCurrency').value=code;
  }
  if (el.dataset.glFlag==='noOpening') {
    const show=el.closest('.gl-report').querySelector('[data-gl-flag="showOpening"]');
    show.disabled=el.checked;
    if (el.checked) show.checked=false;
  }
}

export function ledgerQuickFilter(params,key,value) {
  params.delete('glBasis');
  if (key==='from') params.delete('glFrom');
  if (key==='category') params.delete('account');
  if ((key==='account' || key==='category') && params.has('fxAccount')) {
    params.delete('fxAccount');
    params.delete('glCurrency');
  }
  const extra=ledgerSelections(params.get('glMulti'));
  delete extra[key==='category'?'account':key];
  if (Object.keys(extra).length) params.set('glMulti',JSON.stringify(extra));
  else params.delete('glMulti');
  if (value) params.set(key,value);
  else params.delete(key);
}

export async function ledgerAction(ui,open,action,button) {
  const {model}=ui;
  if (model.accountingPath.split('?')[0]!==page) return;
  const params=new URLSearchParams(model.accountingPath.split('?')[1]);
  if (action==='acc-gl-reset') {
    for (const key of [...params.keys()]) if (!['desk','section'].includes(key)) params.delete(key);
    return open(page+'?'+params,false);
  }
  const report=button.closest('.gl-report');
  if (action==='acc-gl-clear-search') return searchLines(report,true);
  const warn=msg=>{report.querySelector('[role=alert]').textContent=msg;};
  const {tr}=ui.i18n;
  const prior=params.get('voucher');
  params.delete('glBasis');
  const last=params.get('glTo');
  for (const input of report.querySelectorAll('[data-gl]')) {
    if (!input.reportValidity()) return;
    const key=input.dataset.gl;
    const value=input.value.trim();
    if (value) params.set(key,value);
    else params.delete(key);
  }
  if (params.get('glFrom')>params.get('glTo')) return warn(tr('اختر فترة صحيحة ضمن تواريخ الدفتر.'));
  if (params.get('voucher')!==prior) params.delete('day');
  if (params.get('glTo')!==last) params.delete('glRateDate');
  if (params.has('fxAccount')) {
    params.set('account','FX1');
    params.delete('category');
  }
  params.set('from',params.get('glFrom').slice(0,7));
  params.delete('party');
  params.delete('glPartyKey');
  params.delete('glMulti');
  const extra={};
  for (const section of report.querySelectorAll('[data-gl-multi]')) {
    if (params.has('fxAccount') && section.dataset.glMulti==='account') continue;
    const values=[...section.querySelectorAll('input:checked')].map(el=>el.value);
    if (values.length) extra[section.dataset.glMulti]=values;
  }
  if (Object.keys(extra).length) {
    const json=JSON.stringify(extra);
    if (!Object.keys(ledgerSelections(json)).length) return warn(tr('قلّل عدد الاختيارات ثم أعد المحاولة.'));
    params.set('glMulti',json);
  }
  const flags=[...report.querySelectorAll('[data-gl-flag]')]
    .filter(el=>!el.disabled && el.checked!==el.hasAttribute('data-invert')).map(el=>el.dataset.glFlag);
  if (!flags.includes('defaultBook') && report.querySelector('[data-acc-filter="book"]')) flags.push('allBooks');
  if (params.get('glFlags')?.split(',').includes('trialBasis')) flags.push('trialBasis');
  if (flags.length) params.set('glFlags',flags.join(','));
  else params.delete('glFlags');
  const to=params.get('glTo').slice(0,7);
  if (to>model.month) {
    // The workspace supplies history only through its selected month.
    const old=model.month;
    model.month=to;
    model.loading=true;
    try { await ui.workspace.refresh(); }
    catch (err) { model.month=old; throw err; }
    finally { model.loading=false; }
  }
  return open(page+'?'+params,false);
}
