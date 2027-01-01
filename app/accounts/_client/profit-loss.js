import {ledgerSelections} from '../../../public/ledger-filters.js';

const statementPage=model=>{
  const page=model.accountingPath.split('?')[0];
  if (['/accounts/profit-and-loss','/accounts/balance-sheet','/accounts/cash-flow'].includes(page)) return page;
};
const flag=(form,key)=>form.querySelector('input[name=plFlags][value="'+key+'"]');

function visible(control,on) {
  control.disabled=!on;
  control.closest('label').hidden=!on;
}

export function profitInput(el) {
  const form=el.form;
  if (form?.id!=='acc-profit-filters') return;
  const fields=form.elements;
  if (el.name==='plBasis') {
    const range=el.value==='range';
    for (const key of ['plFrom','plTo']) visible(fields[key],range);
    for (const key of ['plStart','plEnd']) visible(fields[key],!range);
  }
  if (el.name==='plStart' || el.name==='plEnd') {
    fields.plFrom.value=fields.plStart.selectedOptions[0].dataset.first;
    fields.plTo.value=fields.plEnd.selectedOptions[0].dataset.last;
  }
  if (flag(form,'balances') && ['plView','plGroup','plTemplate'].includes(el.name)) {
    const direct=fields.plView.value==='direct';
    const custom=!direct && !!fields.plTemplate.value;
    visible(fields.plTemplate,!direct);
    visible(fields.plFreq,!direct);
    visible(fields.plGroup,!custom && !direct);
    visible(fields.plCurrency,!custom);
    visible(flag(form,'details'),custom);
    visible(flag(form,'accumulate'),!custom && !direct);
    visible(flag(form,'balances'),!direct && (custom || !fields.plGroup.value));
  } else if (el.name==='plTemplate') {
    const custom=!!el.value;
    visible(fields.plGroup,!custom);
    visible(fields.plCurrency,!custom);
    visible(flag(form,'zeros'),!custom);
    visible(flag(form,'details'),custom);
    if (custom && fields.plView.value==='margin') fields.plView.value='report';
    const margin=fields.plView.querySelector('[value=margin]');
    if (margin) margin.disabled=custom;
  }
  const books=['noDefault','allBooks','onlyBook'];
  if (el.name==='plFlags' && el.checked && books.includes(el.value)) {
    for (const key of books) if (key!==el.value) flag(form,key).checked=false;
    if (el.value==='allBooks') fields.book.value='';
  }
  if (el.name==='book' && el.value) flag(form,'allBooks').checked=false;
}

function initial(model) {
  const params=new URLSearchParams(model.accountingPath.split('?')[1]);
  for (const key of [...params.keys()]) if (!['desk','section'].includes(key)) params.delete(key);
  return params;
}

export function profitAction(ui,open,action,button) {
  const page=statementPage(ui.model);
  if (!page) return;
  if (action==='acc-pl-series') {
    const chart=button.closest('.pl-chart');
    const index=button.dataset.value;
    const pressed=button.getAttribute('aria-pressed')==='true';
    button.setAttribute('aria-pressed',String(!pressed));
    for (const item of chart.querySelectorAll('[data-series="'+index+'"]'))
      item.classList.toggle('pl-hidden',pressed);
    return;
  }
  if (action==='acc-pl-reset') return open(page+'?'+initial(ui.model),false);
  if (action==='acc-pl-zeros') {
    const form=button.closest('.pl-report').querySelector('form');
    flag(form,'zeros').checked=true;
    form.requestSubmit();
  }
}

export async function submitProfit(ui,open,form) {
  const {model,i18n:{tr}}=ui;
  const page=statementPage(model);
  if (!page) return;
  const warn=text=>{form.querySelector('[role=alert]').textContent=text;};
  const params=initial(model);
  const data=new FormData(form);
  const range=data.get('plBasis')==='range';
  const {plStart,plEnd}=form.elements;
  const first=range?data.get('plFrom'):plStart.selectedOptions[0]?.dataset.first;
  const last=range?data.get('plTo'):plEnd.selectedOptions[0]?.dataset.last;
  if (!first || !last || first>last) return warn(tr('اختر فترة صحيحة ضمن تواريخ الدفتر.'));
  for (const key of ['plFrom','plTo','plStart','plEnd','plFreq','plView','plGroup','plCurrency','plTemplate','book'])
    if (data.get(key)) params.set(key,data.get(key));
  const balance=page==='/accounts/balance-sheet';
  const flags=data.getAll('plFlags').filter(key=>key!=='noDefault' && !(balance && key==='accumulate'));
  if (balance && !data.getAll('plFlags').includes('accumulate')) flags.push('movements');
  if (form.elements.book && !data.getAll('plFlags').some(key=>['noDefault','onlyBook','allBooks'].includes(key)))
    flags.push('noDefault');
  if (flags.includes('onlyBook') && !params.has('book')) return warn(tr('اختر دفترًا ماليًا أولًا.'));
  if (flags.length) params.set('plFlags',flags.join(','));
  const selections={};
  for (const list of form.querySelectorAll('[data-tb-multi]')) {
    const ids=Array.from(list.querySelectorAll('input:checked'),el=>el.value);
    if (ids.length) selections[list.dataset.tbMulti]=ids;
  }
  if (Object.keys(selections).length) {
    const json=JSON.stringify(selections);
    if (!Object.keys(ledgerSelections(json)).length) return warn(tr('قلّل عدد الاختيارات ثم أعد المحاولة.'));
    params.set('plMulti',json);
  }
  const end=last.slice(0,7);
  // Keep an in-progress fiscal year through the workspace month, but load a
  // later year when the entire selection would otherwise sit beyond it.
  if (end>model.month && (range || first.slice(0,7)>model.month)) {
    const before=model.month;
    model.month=end;
    try {await ui.workspace.refresh();}
    catch (error) {model.month=before;throw error;}
  }
  return open(page+'?'+params,false);
}

// Repeat identification columns on each printed sheet. Skip interactive
// action columns and preserve the visibility of filtered rows.
export function printProfit(root,prepare) {
  const table=root.querySelector('table.pl-table,table.ar-table');
  if (!table) return;
  const wrap=table.parentElement;
  wrap.querySelectorAll('.pl-sheet').forEach(part=>part.remove());
  const count=table.rows[0].cells.length-(table.querySelector('th.ar-tools')?1:0);
  const fixed=table.matches('.ar-table') && !table.closest('.ar-summary')?2:1;
  const width=8-fixed;
  if (!prepare || count<=8) return;
  for (let start=fixed;start<count;start+=width) {
    const part=table.cloneNode(false);
    part.classList.add('pl-sheet');
    for (const group of table.children) {
      const section=group.cloneNode(false);
      for (const row of group.rows) {
        const copy=row.cloneNode(false);
        for (let i=0;i<fixed;i++) copy.append(row.cells[i].cloneNode(true));
        for (let i=start;i<Math.min(count,start+width);i++) copy.append(row.cells[i].cloneNode(true));
        section.append(copy);
      }
      part.append(section);
    }
    wrap.append(part);
  }
}
