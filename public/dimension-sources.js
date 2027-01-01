import { validDimensionValue } from './accounting-dimensions.js';

// Only tenant-owned directories with stable identifiers are suitable links.
// In particular, party labels on vouchers are not identifiers for parties.
export const dimensionSources = Object.freeze([
  'Custom', 'Branch', 'Warehouse', 'Barn', 'Item Group', 'Item', 'UOM', 'Cost Item', 'Brand', 'Manufacturer',
]);

export function dimensionFieldname(name) {
  if (typeof name!=='string') return '';
  return name.normalize('NFKC').trim().toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu,'_').slice(0,50).replace(/^_+|_+$/gu,'');
}

export function offsetAccount(row) {
  return !!row?.manual && !row.isGroup && !row.disabled && !row.frozen && !row.cash &&
    ['asset','liability'].includes(row.group);
}

function directory(state, type) {
  switch (type) {
    case 'Branch': return state.professional?.find(r=>r.kind==='company')?.branches;
    case 'Warehouse': return state.locations;
    case 'Barn': return state.barns;
    case 'Item Group': return state.itemGroups;
    case 'Item': return state.items;
    case 'UOM': return state.units;
    case 'Cost Item': return state.costItems;
    case 'Manufacturer':
    case 'Brand': return (state.stockRecords ?? state.professional ?? []).filter(row=>row.kind==='stock-'+type.toLowerCase());
    default: return [];
  }
}

export function sourceOptions(state, type) {
  return (directory(state,type) ?? [])
    .filter(row=>validDimensionValue(row.code) && !row.deleted && !(type==='Warehouse' && row.isGroup))
    .map(row=>({code:row.code,name:row.name || row.code,
      disabled:!!row.disabled || row.active===false || row.enabled===false}));
}

// The snapshot in a saved definition supplies historical labels only. New
// selections come from today's directory and never trust a posted option list.
export function linkedOptions(data, type, saved=[]) {
  const options = sourceOptions(data,type);
  const seen = new Set(options.map(row=>row.code));
  for (const row of saved)
    if (!seen.has(row.code)) options.push({code:row.code,name:row.name,disabled:true});
  return options;
}

export function resolveDimensionSources(data) {
  return (data.professional ?? []).map(row=>{
    if (row.kind!=='custom-dimension' || !row.documentType || row.documentType==='Custom') return row;
    return {...row,options:linkedOptions(data,row.documentType,row.options)};
  });
}
