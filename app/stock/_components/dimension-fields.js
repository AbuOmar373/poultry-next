// Keep the same pair of selectors for voucher lines and allocations on
// existing movements. A blank destination inherits that line's source.
const active=ui=>(ui.model.state.stockRecords ?? []).filter(r=>r.kind==='stock-inventory-dimension' && !r.disabled);

export function dimensionFields(ui,line,index,transfer,optional=false) {
  const axes=active(ui);
  if (!axes.length) return '';
  const {fields:{sf,field},i18n:{tr},format:{E}}=ui;
  const option=(axis,i,target)=>{
    const choices=axis.options.map(o=>[o.code,o.name+' · '+o.code]);
    const key=target?'toInventoryDimensions':'inventoryDimensions';
    const side=index==='production'?(target?tr('الصنف الناتج'):tr('المكوّنات')):target?tr('الوجهة'):'';
    const label=side?side+' · '+axis.name:axis.name;
    const selected=Object.hasOwn(line[key] ?? {},axis.code)?line[key][axis.code]:'';
    const def=sf(key+'_'+index+'_'+i,label,choices,selected,!optional && !target && axis.mandatory);
    if (target) def.emptyLabel=tr('مثل المصدر');
    return `<div data-dimension-side="${key}" data-dimension-axis="${E(axis.code)}">${field(def)}</div>`;
  };
  return `<fieldset class="inventory-dimension-choices"><legend>${E(tr('أبعاد المخزون'))}</legend>
    ${axes.map((a,i)=>option(a,i,false)+(transfer?option(a,i,true):'')).join('')}</fieldset>`;
}

export function productionDimensionFields(ui,order={}) {
  return dimensionFields(ui,order ?? {},'production',true);
}

export function showDimensionFields(row,transfer,hidden) {
  const panel=row.querySelector('.inventory-dimension-choices');
  if (!panel) return;
  panel.hidden=hidden;
  for (const control of panel.querySelectorAll('[data-dimension-side]')) {
    const hide=hidden || control.dataset.dimensionSide==='toInventoryDimensions' && !transfer;
    control.hidden=control.querySelector('select').disabled=hide;
  }
}

export function readDimensions(row) {
  const result={};
  for (const key of ['inventoryDimensions','toInventoryDimensions']) {
    const entries=[];
    for (const control of row.querySelectorAll('[data-dimension-side="'+key+'"]')) {
      const input=control.querySelector('select');
      if (!input.disabled && input.value) entries.push([control.dataset.dimensionAxis,input.value]);
    }
    if (entries.length) result[key]=Object.fromEntries(entries);
  }
  return result;
}

export function dimensionText(ui,line) {
  const names=new Map(active(ui).map(a=>[a.code,a]));
  return Object.keys({...line.inventoryDimensions,...line.toInventoryDimensions}).map(code=>{
    const source=line.inventoryDimensions?.[code];
    const axis=names.get(code);
    const label=tag=>axis?.options.find(o=>o.code===tag)?.name || tag || ui.i18n.tr('بدون');
    const target=line.toInventoryDimensions?.[code];
    return (axis?.name || code)+' · '+label(source)+(target && target!==source?' → '+label(target):'');
  }).join(' / ');
}
