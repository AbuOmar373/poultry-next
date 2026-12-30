import { taxCategoryKey } from '../../../../public/sales-tax-templates.js';
import { categoryForParty } from '../../../../public/withholding-categories.js';

export function withholdingFields({state,field,sf,E,tr},type,source) {
  if (!['sale','purchase'].includes(type)) return '';
  const rows=(state.professional ?? []).filter(r=>r.kind==='tax-withholding-category' && !r.deleted && !r.disabled);
  const selected=source?.withholdingCategory;
  if (!rows.length && !selected) return '';
  const groups=[...new Set(rows.flatMap(row=>row.rates.map(rate=>rate.group)).filter(Boolean))];
  const options=rows.map(row=>[row.code,row.name+' · '+row.code]);
  if (selected && !rows.some(row=>row.code===selected)) options.push([selected,selected+' · '+tr('غير متاح')]);
  if (source?.withholdingGroup && !groups.includes(source.withholdingGroup)) groups.push(source.withholdingGroup);
  return '<details class="invoice-rule-fields" data-invoice-wh'+(selected?' open':'')+'><summary>'+
    E(tr('فئة الاستقطاع الضريبي'))+' <small></small></summary><div class="form-grid">'+
    field(sf('withholdingCategory',tr('فئة الاستقطاع الضريبي'),options,selected || '',false))+
    field({...sf('withholdingGroup',tr('مجموعة الاستقطاع الضريبي'),groups.map(g=>[g,g]),source?.withholdingGroup || '',false),
      emptyLabel:tr('بدون مجموعة')})+'</div></details>';
}

export function bindWithholding(form,state) {
  const panel=form.querySelector('[data-invoice-wh]');
  if (!panel) return;
  const {party,withholdingCategory:category,withholdingGroup:group}=form.elements;
  const side=form.dataset.type==='purchase'?'supplier':'customer';
  const refresh=target=>{
    if (target===party) {
      const match=categoryForParty(state,side,party.value);
      category.value=match?.category.code || '';
      group.value=match?.category.rates.find(r=>taxCategoryKey(r.group)===taxCategoryKey(match.group))?.group || '';
      if (match) panel.open=true;
    }
    const current=state.professional.find(r=>r.kind==='tax-withholding-category' && r.code===category.value);
    const groups=new Set(current?.rates.map(r=>r.group || ''));
    group.disabled=!category.value;
    for (const option of group.options) option.hidden=!!option.value && !groups.has(option.value);
    if (target===category && !groups.has(group.value)) group.value=groups.size===1?[...groups][0]:'';
    panel.querySelector('small').textContent=category.value?' · '+category.selectedOptions[0].textContent:'';
  };
  refresh();
  form.addEventListener('input',({target})=>{if (target===category || target===party) refresh(target);});
  form.addEventListener('draft-restored',()=>refresh());
  form.addEventListener('invalid',({target})=>{if (panel.contains(target)) panel.open=true;},true);
}
