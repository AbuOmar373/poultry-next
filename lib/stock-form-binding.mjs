import {isDeepStrictEqual} from 'node:util';
import {fail} from './engine.mjs';
import {stockCustomFields} from './stock-custom-fields.mjs';
import {customDefinition,customTargets} from '../public/stock-custom-fields.js';
import {standardColumns} from '../public/stock-field-properties.js';
import {standardAccess,tradeTargets} from '../public/stock-field-access.js';
import {stockForms} from '../public/stock-form-catalog.js';

// Trade documents already validate their own fields with invoice and
// fulfilment source rows. Other stock documents use the same schema here.
const forbidden=()=>fail('ليست لديك صلاحية لهذه العملية');
const invalid=()=>fail('راجع تعريف الحقول المخصصة.');
const empty=value=>value==null || value==='';
const matches=(value,expected)=>isDeepStrictEqual(value,expected) || empty(value) && empty(expected);

function columnRules(target,schema,role,items) {
  const configured=items?schema.itemStandard:schema.standard;
  if (!configured?.length) return [];
  const columns=standardColumns(target,items);
  return configured.flatMap(field=>{
    const spec=columns[field.fieldname];
    if (!spec?.key) return [];
    const access=standardAccess(field,role);
    return [{...spec,field,access}];
  });
}

// Preserve hidden values on patch and full-form saves. The normalized
// result is also checked below, so aliases and derived changes cannot
// bypass a protected field by omitting its input.
function prepare(values,previous,rules,draft) {
  if (!rules.length || values==null || typeof values!=='object' || Array.isArray(values)) return values;
  const input={...values};
  for (const {key,field,access,limit,allowHide} of rules) {
    if (!limit && !allowHide) continue;
    const initial=previous?.[key] ?? field.default ?? '';
    if (access!=='write' || field.hidden || field.read_only) {
      if (Object.hasOwn(input,key) && (access==='none' && !empty(input[key]) || !matches(input[key],initial))) forbidden();
      if (!empty(initial)) input[key]=initial;
    } else if (field.default && empty(input[key])) input[key]=field.default;
    if (!draft && !field.hidden && field.reqd && !String(input[key] ?? '').trim()) {
      if (access!=='write') forbidden();
      fail('أدخل {label}',{label:field.label || field.fieldname});
    }
  }
  return input;
}

function verify(record,previous,rules) {
  for (const {key,access,field} of rules) {
    if (access==='write' && !field.read_only && !field.hidden) continue;
    const expected=previous?.[key] ?? field.default;
    if (!matches(record?.[key],expected)) forbidden();
  }
}

export function bindStockForm(data,body) {
  const {kind,code,values}=body ?? {};
  if (!Object.hasOwn(customTargets,kind) || tradeTargets.includes(kind) || !values || typeof values!=='object' ||
      Array.isArray(values) || typeof code!=='string') return;
  const id=code.trim();
  const old=data.professional.find(r=>r.kind===kind && r.code===id);
  if ((old?.version ?? 0)!==body.version) return;
  const {customFields,customFieldVersion,...input}=values;
  const target=kind==='stock-voucher' && ['adjust','open_stock'].includes(input.purpose ?? old?.purpose)?'stock-reconciliation':kind;
  const schema=customDefinition(data,target);
  const supplied=customFields!==undefined || customFieldVersion!==undefined;
  if (!schema.version && !supplied && !old?.customFieldTarget) return;
  const previous=old?.customFieldTarget && old.customFieldTarget!==target?undefined:old;
  // Lifecycle commands never take custom input. Only the explicit
  // transitions of the corresponding module may bypass data entry.
  const productionActions=['transfer','receive','return','return-products','return-rejected','stop','resume','close',
    'reserve','release','reverse','cancel'];
  const transitions={
    'stock-request':['allocate','reserve','release','pick','fulfill','unlink','stop','resume','cancel','close'],
    'stock-voucher':['cancel','receive'],'stock-shipment':['cancel','deliver','dispatch','update'],
    'stock-trip':['cancel','deliver','deliverstop','dispatch'],
    'stock-work-order':productionActions,'stock-subcontract-order':productionActions,
    'stock-routing':['schedule'],
    'stock-job-card':['start','pause','complete','abort','undo','cancel'],
  };
  const transition=old && (transitions[kind]?.includes(input.action) ||
    input.action==='cancel' && ['stock-landed-cost','stock-quality','stock-bundle','stock-packing','stock-closing',
      'stock-standard-cost','stock-bom','stock-supplier-quote'].includes(kind) ||
    ['stock-price','stock-product'].includes(kind) && input.disabled && Object.keys(input).length===1);
  if (transition) {
    if (supplied) invalid();
    return;
  }
  if (customFieldVersion!=null && customFieldVersion!==schema.version)
    fail('تغيّرت الحقول المخصصة. أعد فتح النموذج لمراجعتها.');
  const draft=input.action==='draft';
  const header=columnRules(target,schema,data.stockRole,false);
  const item=columnRules(target,schema,data.stockRole,true);
  const list=stockForms[target]?.itemField;
  const before=list && Array.isArray(previous?.[list])?previous[list]:[];
  const normalized=prepare(input,previous,header,draft);
  if (list && Array.isArray(normalized[list]) && item.length)
    normalized[list]=normalized[list].map((row,i)=>prepare(row,before[i],item,draft));
  return {
    body:{...body,values:normalized},
    apply(record) {
      if (record.kind!==kind || record.code!==id) return;
      if (kind==='stock-warehouse' && !record.isGroup && input.name!==input.originalName)
        protectLocationName(data,['warehouse_name']);
      verify(record,previous,header);
      const lines=list && Array.isArray(record[list])?record[list]:target==='stock-packing'?[record]:[];
      if (previous && item.some(r=>r.access!=='write')) {
        if (lines.length!==before.length) forbidden();
        // Do not reassign a protected quantity or description to another item.
        for (const [i,line] of lines.entries())
          if (line?.item!==before[i]?.item || line?.orderLine!==before[i]?.orderLine) forbidden();
      }
      if (item.length) lines.forEach((line,index)=>verify(line,before[index],item));
      const prior=previous && list && list!=='lines'?{...previous,lines:before}:previous;
      const snapshot=stockCustomFields(data,target,{lines,customFields,customFieldVersion},{previous:prior,draft});
      // Some legacy commands update by spreading a previous record.
      // Never keep the old snapshot alongside a different schema.
      for (const key of ['customFieldVersion','customFieldTarget','customFields','customFieldMeta']) delete record[key];
      Object.assign(record,snapshot);
    },
  };
}

// Item and UOM masters are also edited outside the stock workspace. These
// editors persist the actual description, not the stock classification row.
export function protectStockMaster(data,target,record,previous,raw) {
  const schema=customDefinition(data,target);
  const live=schema.standard ?? [];
  const prior=previous?.customFieldMeta?.filter(f=>f.fieldtype==='Standard' && !f.item) ?? [];
  if (!live.length && !prior.length) return;
  const rules=columnRules(target,schema,data.stockRole,false);
  const history=columnRules(target,{standard:prior},data.stockRole,false);
  for (const {key,access} of [...rules,...history]) {
    if (access==='write') continue;
    if (key==='description' && !Object.hasOwn(raw,key)) {
      if (previous?.description!=null) record.description=previous.description;
    } else if (!matches(record[key],previous?.[key])) forbidden();
  }
  const fields=live.map(f=>({...f,fieldtype:'Standard',accountant_access:standardAccess(f,'accountant')}));
  // Do not publish a formerly private description through a routine
  // accountant edit after the current schema is relaxed.
  for (const spec of prior) if (data.stockRole!=='owner' && standardAccess(spec,'accountant')==='none') {
    const index=fields.findIndex(f=>f.fieldname===spec.fieldname);
    if (index===-1) fields.push(spec);
    else fields[index]=spec;
  }
  if (fields.length) Object.assign(record,{customFieldMeta:fields,customFieldTarget:target,customFieldVersion:schema.version});
}

// Physical warehouse names live in the location directory. Its translation
// and quick-create endpoints must respect the same field restriction.
export function protectLocationName(data,fields) {
  const schema=customDefinition(data,'stock-warehouse');
  if (schema.standard?.some(f=>fields.includes(f.fieldname) && standardAccess(f,data.stockRole)!=='write'))
    forbidden();
}
