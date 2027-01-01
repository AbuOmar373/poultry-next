// The quick-entry and multi-line editors use the same header defaults.
// An explicit warehouse or cost center always wins over a later suggestion.
const company=state=>state.professional?.find(row=>row.kind==='company');
const branch=(row,code)=>row?.branches?.find(b=>!b.disabled && b.code===(code || row.defaultBranch));

export function invoiceBranchField({state,tr,sf}) {
  const row=company(state);
  const choices=row?.branches?.filter(b=>!b.disabled).map(b=>[b.code,b.name+' · '+b.code]);
  if(!choices?.length) return;
  const selected=branch(row);
  return {...sf('branch',tr('الفرع'),choices,selected?.code || '',false),
    emptyLabel:selected?tr('تلقائي')+' · '+selected.name:tr('بدون')};
}

export function branchCenter(state,code) {
  const selected=branch(company(state),code);
  return selected?.center || state.professional?.find(r=>r.kind==='dimension' && r.code==='center' && !r.disabled)?.defaultRef || '';
}

export function branchWarehouse(state,code,item) {
  const row=company(state);
  const selected=branch(row,code);
  return selected?.warehouse || item?.defaultLocation || row?.defaultWarehouse ||
    (state.locations.some(l=>l.code==='MAIN')?'MAIN':state.locations.length===1?state.locations[0].code:'');
}

export function suggestBranchCenter(state,fields) {
  const center=fields.center;
  if(!center || center.dataset.manualCenter) return;
  const value=branchCenter(state,fields.branch.value);
  center.value=[...center.options].some(o=>o.value===value)?value:'';
}

export function suggestWarehouse(state,code,field,item) {
  if(!field || field.disabled || field.dataset.manualLocation) return;
  field.value=branchWarehouse(state,code,item);
}
