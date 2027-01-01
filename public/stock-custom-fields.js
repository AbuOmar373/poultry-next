import {customAccess} from './stock-field-access.js';

// Share the supported subset of Frappe Custom Field between the editor,
// posted documents and API. Expressions are data, never executable code.
import {stockForms} from './stock-form-catalog.js';
const primaryChildren=new Set(Object.values(stockForms).map(form=>form.itemCode));
export const customTargets=Object.fromEntries(Object.entries(stockForms)
  .filter(([code])=>!primaryChildren.has(code)).map(([code,form])=>[code,form.name]));
export const customTypes=['Data','Small Text','Text','Select','Check','Date','Time','Int','Float','Currency','Percent','Attach','Attach Image','Table'];
export const attachmentField=field=>['Attach','Attach Image'].includes(field.fieldtype);
export const customName=/^custom_[a-z][a-z0-9_]{0,55}$/;
export const customFlags=['reqd','read_only','print_hide','no_copy','hidden'];
export const customConditions=['depends_on','mandatory_depends_on','read_only_depends_on'];
export const fieldLimit=40;
// Per-table limits apply at each level. Aggregate limits are shared by the
// header and all commercial item rows, including copied/defaulted values.
export const tableDepth=4;
export const definitionLimit=160;
export const documentRows=300;
export const documentCells=4096;
export const customByteLimit=384*1024;

// Resolve a Frappe customization export to the same editable rows as a
// locally created form. Property Setters may address custom fields only.
const propertyTypes={
  label:'Data',description:'Small Text',default:'Text',options:'Text',permlevel:'Int',accountant_access:'Select',
  ...Object.fromEntries(customFlags.map(key=>[key,'Check'])),
  ...Object.fromEntries(customConditions.map(key=>[key,'Code'])),
};
export function importCustomizations(target,raw,current=[],dt=customTargets[target]) {
  if (!raw || typeof raw!=='object' || !Object.hasOwn(customTargets,target)) return;
  let fields,setters;
  if (Array.isArray(raw)) {
    setters=raw.filter(r=>r?.doctype==='Property Setter');
    fields=raw.filter(r=>r?.doctype!=='Property Setter');
  } else if (raw.doctype==='Property Setter') setters=[raw];
  else if (raw.fieldname) fields=[raw];
  else {
    if ((raw.doctype && raw.doctype!==dt) || raw.custom_perms?.length || raw.links?.length) return;
    fields=raw.custom_fields ?? raw.fields;
    setters=raw.property_setters;
  }
  if (setters!==undefined && (!Array.isArray(setters) || setters.length>fieldLimit*Object.keys(propertyTypes).length)) return;
  if (setters?.length && (!fields || Array.isArray(fields) && !fields.length)) fields=current;
  if (!Array.isArray(fields) || fields.length>fieldLimit || fields.some(f=>!f ||
      !customTypes.includes(f.fieldtype) || typeof f.fieldname!=='string' || !customName.test(f.fieldname) ||
      f.fieldname==='custom_fields' || (f.dt && f.dt!==dt))) return;
  const rows=fields.map(f=>({...f}));
  const byName=new Map(rows.map(f=>[f.fieldname,f]));
  if (byName.size!==rows.length) return;
  const applied=new Set();
  for (const setter of setters ?? []) {
    if (!setter || setter.doc_type!==dt || setter.doctype_or_field!=='DocField' ||
        !byName.has(setter.field_name) || !Object.hasOwn(propertyTypes,setter.property)) return;
    const {field_name,property,value}=setter,key=field_name+':'+property;
    if (applied.has(key) || (value!=null && !['boolean','number','string'].includes(typeof value))) return;
    if (customFlags.includes(property) && ![0,1,'0','1',true,false].includes(value)) return;
    applied.add(key);
    byName.get(field_name)[property]=value ?? '';
  }
  return rows;
}
export function propertySetters(target,fields,dt=customTargets[target]) {
  return fields.flatMap(field=>Object.entries(propertyTypes)
    .filter(([key])=>field[key]!=null && field[key]!=='')
    .map(([property,property_type])=>({
      doctype:'Property Setter',doctype_or_field:'DocField',doc_type:dt,
      field_name:field.fieldname,property,property_type,value:String(field[property]),
    })));
}

export function customDefinition(state,target) {
  return (state.stockRecords ?? state.professional ?? []).find(row=>
    row.kind==='stock-custom-fields' && row.code===target) ?? {code:target,version:0,fields:[]};
}
export function customCondition(condition) {
  if (customName.test(condition)) return {key:condition};
  // Deliberately disallow method calls, interpolation and arbitrary attributes.
  const match=/^eval:\s*(doc|parent)\.(custom_[a-z][a-z0-9_]{0,55})(\.length)?(?:\s*(==|!=|>=|<=|>|<)\s*(?:"([^"]*)"|'([^']*)'|(-?\d+(?:\.\d+)?)))?$/.exec(condition);
  if (match) return {parent:match[1]==='parent',key:match[2],count:!!match[3],op:match[4],
    arg:match[5] ?? match[6] ?? (match[7]===undefined?undefined:Number(match[7]))};
}
function matches(condition,values,container) {
  if (!condition) return false;
  const {key,op,arg,parent}=customCondition(condition);
  const field=(parent?container:values)?.[key];
  const value=Array.isArray(field)?field.length:field;
  if (!op) return Boolean(value);
  if (op==='==' || op==='!=') return (String(value ?? '')===String(arg))===(op==='==');
  if (value==='' || value==null || !Number.isFinite(Number(value))) return false;
  const number=Number(value);
  return op==='>'?number>arg:op==='>='?number>=arg:op==='<'?number<arg:number<=arg;
}
export function customStatus(field,values,parent) {
  return {
    visible:!field.hidden && (!field.depends_on || matches(field.depends_on,values,parent)),
    required:!!field.reqd || matches(field.mandatory_depends_on,values,parent),
    locked:!!field.read_only || matches(field.read_only_depends_on,values,parent),
  };
}

function activeField(state,source,field) {
  const target=source?.customFieldTarget ?? source?.kind ?? source?.type;
  if (!state || !target) return;
  const schema=customDefinition(state,target);
  if (source.customFieldScope==='items' && field.fieldname==='description') {
    const description=schema.itemStandard?.find(f=>f.fieldname==='description');
    return description && !description.hidden?description:null;
  }
  return matchingField(source.customFieldScope==='items'?schema.items:schema.fields,field);
}
function matchingField(fields,field) {
  return fields?.find(f=>f.fieldname===field.fieldname && f.fieldtype===field.fieldtype) ?? null;
}
// An owner can see all source values, but automatic copying should never
// publish an owner-only value through a less restricted destination.
function canCopy(meta,active,access) {
  if (!meta || meta.no_copy || active?.no_copy) return false;
  return access==='none' || customAccess(meta,'accountant')!=='none' &&
    (active===undefined || customAccess(active,'accountant')!=='none');
}

// Apply the source snapshot AND destination flags at every depth. Project
// before comparing multiple sources so a private column cannot decide which
// shared values are transferred.
function projectedRows(field,meta,input,copy,active,depth=1,parent='write') {
  const access=customAccess(field,'accountant',parent);
  if (depth>tableDepth || !meta || !Array.isArray(meta.fields) || !Array.isArray(input) ||
      copy && (field.no_copy || !canCopy(meta,active,access))) return [];
  const columns=field.fields.flatMap(column=>{
    const source=matchingField(meta.fields,column);
    const current=active===undefined?undefined:matchingField(active?.fields,column);
    if (!source || column.hidden || copy && (column.no_copy ||
        !canCopy(source,current,customAccess(column,'accountant',access)))) return [];
    return [{column,source,current}];
  });
  return input.map(row=>{
    const result={};
    for (const {column,source,current} of columns) {
      const key=column.fieldname;
      if (!Object.hasOwn(row,key)) continue;
      result[key]=column.fieldtype==='Table'?projectedRows(column,source,row[key],copy,current,depth+1,access):row[key];
    }
    return result;
  });
}
export function customInitial(field,previous,sources=[],state) {
  const key=field.fieldname;
  if (field.fieldtype==='Table') {
    const rows=(source,copy)=>{
      const metadata=source?.customFieldMeta?.find(f=>f.fieldname===key && f.fieldtype==='Table');
      return projectedRows(field,metadata,source?.customFields?.[key],copy,copy?activeField(state,source,field):undefined);
    };
    if (previous?.customFields?.[key]!=null) return rows(previous,false);
    if (field.no_copy || !sources.length) return [];
    const initial=rows(sources[0],true);
    if (sources.length===1) return initial;
    const signature=JSON.stringify(initial);
    return sources.slice(1).every(s=>JSON.stringify(rows(s,true))===signature)?initial:[];
  }
  if (previous?.customFields?.[key]!=null &&
      (!attachmentField(field) || matchingField(previous.customFieldMeta,field))) return previous.customFields[key];
  if (!field.no_copy && sources.length) {
    // A combined invoice must not pick one source arbitrarily.
    const access=customAccess(field,'accountant');
    const copied=sources.map(row=>canCopy(matchingField(row?.customFieldMeta,field),activeField(state,row,field),access)
      ?row.customFields?.[key]:undefined);
    if (copied[0]!=null && copied.every(value=>value===copied[0])) return copied[0];
  }
  return field.default ?? (field.fieldtype==='Check'?0:'');
}
