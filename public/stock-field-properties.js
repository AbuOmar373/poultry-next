import {customName,customTargets,importCustomizations,propertySetters,definitionLimit,tableDepth} from './stock-custom-fields.js';
import {fieldGrants,narrowerGrant,permissionLevel,standardAccess,tradePrivateColumn,tradeTargets} from './stock-field-access.js';
import {stockForms,stockChildName} from './stock-form-catalog.js';

// Standard fields retain their original business rules. Only optional
// free-text fields can be hidden, locked or supplied with a default.
function tradeColumns(target,item) {
  const isOrder=target.endsWith('-order'),purchase=target.includes('purchase');
  const invoice=target==='purchase' || target==='sale';
  const delivery=purchase?'schedule_date':'delivery_date';
  if (item) return {
    item_code:{key:'item'},warehouse:{key:'location'},qty:{key:'qty'},rate:{key:'price'},description:{key:'description',limit:500},
    ...(isOrder && {[delivery]:{key:'dueDate'}}),
    ...(invoice && {uom:{key:'uom'},discount_percentage:{key:'discountRate'}}),
  };
  return {
    name:{key:invoice?'ref':'code'},[purchase?'supplier':'customer']:{key:'party'},
    [isOrder?'transaction_date':'posting_date']:{key:'date'},
    ...(isOrder && {[delivery]:{key:'dueDate'}}),
    ...(invoice && {due_date:{key:'dueDate'}}),
    ...(target==='purchase' && {bill_no:{key:'supplierBill',limit:80},bill_date:{key:'billDate'}}),
    remarks:{key:'note',limit:500},
  };
}

// The six existing trading screens have a smaller set of actual controls
// than ERPNext. Keep their local keys (notably invoice ref and order code).
export function standardColumns(target,item=false) {
  const code=item?stockForms[target]?.itemCode:target;
  const catalog=stockForms[code]?.columns;
  if (!catalog) return {};
  const trade=tradeTargets.includes(target);
  const fields=trade?tradeColumns(target,item):{...catalog};
  if (!item && ['stock-request','stock-reconciliation'].includes(target))
    fields.remarks={key:'note',label:'Remarks',fieldtype:'Small Text',allowHide:true};
  return Object.fromEntries(Object.entries(fields).map(([key,column])=>{
    const allowHide=trade?tradePrivateColumn(target,key,item):!!column.allowHide;
    const editable=allowHide && (column.key==='note' ||
      ['stock-customs-tariff-number','stock-item-manufacturer','stock-quality-inspection-parameter',
        'stock-warehouse-type','stock-brand'].includes(code));
    return [key,{...catalog[key],...column,allowHide,...(editable && {limit:column.limit ?? (code==='stock-warehouse-type'?160:500)})}];
  }));
}
export const standardFlags=['reqd','hidden','read_only','print_hide'];
export const standardProperties=['label','description','default','permlevel','accountant_access',...standardFlags];
export const itemDoctype=target=>stockChildName(target);
export const itemLimit=20;
export const tableLimit=30;
export const columnLimit=12;

// An optional description extends the printed SKU without changing the
// master item name or any of the source references used in the ledger.
export function effectiveItemFields(schema) {
  const description=schema.itemStandard?.find(f=>f.fieldname==='description');
  const fields=schema.items ?? [];
  if (!description || description.hidden || schema.code && !tradeTargets.includes(schema.code)) return fields;
  return [{...description,label:description.label || 'Description',fieldtype:'Small Text',limit:500},...fields];
}

export function readStandard(target,rows,item=false) {
  const columns=standardColumns(target,item);
  if (!Array.isArray(rows) || rows.length>Object.keys(columns).length) return;
  const result=new Map();
  for (const row of rows) {
    if (!row || typeof row.fieldname!=='string' || !Object.hasOwn(columns,row.fieldname) || result.has(row.fieldname)) return;
    const {limit,allowHide}=columns[row.fieldname];
    const field={fieldname:row.fieldname};
    for (const key of standardProperties) {
      const value=row[key];
      if (value==null || value==='') continue;
      if (key==='permlevel') {
        const level=permissionLevel(value);
        if (level===null) return;
        field[key]=level;
      } else if (key==='accountant_access') {
        if (!fieldGrants.includes(value)) return;
        field[key]=value;
      } else if (standardFlags.includes(key)) {
        if (![false,true,0,1,'0','1'].includes(value)) return;
        if (Number(value) && !limit) return;
        if (Number(value)) field[key]=1;
      } else {
        if (typeof value!=='string' || (key==='default' && !limit)) return;
        const size=key==='description'?300:key==='label'?100:limit;
        if (value.trim().length>size || (key==='label' && !value.trim())) return;
        if (value.trim()) field[key]=value.trim();
      }
    }
    if (field.reqd && (field.hidden || (field.read_only && !field.default))) return;
    if (!allowHide && standardAccess(field,'accountant')==='none') return;
    result.set(field.fieldname,field);
  }
  return [...result.values()];
}

function patchStandard(target,rows,setters,item,access) {
  if (!Array.isArray(rows)) return;
  const patch=rows.map(f=>({...f}));
  const updated=new Set();
  for (const setter of setters) {
    const {field_name,property,value}=setter;
    const key=field_name+':'+property;
    if (setter.doctype_or_field!=='DocField' || !standardProperties.includes(property) || updated.has(key)) return;
    updated.add(key);
    let field=patch.find(f=>f.fieldname===field_name);
    if (!field) patch.push(field={fieldname:field_name});
    field[property]=value;
  }
  if (access) for (const field of patch) {
    const level=permissionLevel(field.permlevel);
    if (level===null) return;
    const ceiling=narrowerGrant(access.levels.get(0),access.levels.get(level));
    field.accountant_access=narrowerGrant(field.accountant_access || 'write',ceiling);
  }
  return readStandard(target,patch,item);
}

// An imported document permission can narrow a field's own grant. Child
// tables use the parent DocType's grants unless listed separately.
function importedGrants(rows,header) {
  const grants=new Map();
  if (rows===undefined || rows===null) return grants;
  if (!Array.isArray(rows) || rows.length>1024) return;
  for (const row of rows) {
    const level=permissionLevel(row?.permlevel);
    const parent=row?.parent || header;
    if (!row || level===null || typeof row.role!=='string' || !row.role.trim() ||
        typeof parent!=='string' || parent.length>100 ||
        ['read','write','if_owner','mask'].some(k=>![undefined,null,'',false,true,0,1,'0','1'].includes(row[k]))) return;
    if (!grants.has(parent)) grants.set(parent,{levels:new Map(),unmasked:new Set()});
    const {levels,unmasked}=grants.get(parent);
    if (!['Accounts User','Accountant','accountant','All'].includes(row.role) ||
        Number(row.if_owner) || !Number(row.read)) continue;
    if (Number(row.mask)) unmasked.add(level);
    if (levels.get(level)!=='write') levels.set(level,Number(row.write)?'write':'read');
  }
  return grants;
}

// Bayyad accepts inline columns and Frappe-style Custom Field bundles.
// Resolve child DocTypes only from this explicit payload or the current
// tenant's definition. Never follow arbitrary external DocType references.
export function importForm(target,raw,current={}) {
  if (!raw || typeof raw!=='object' || !Object.hasOwn(customTargets,target)) return;
  const header=customTargets[target],child=itemDoctype(target);
  const bundle=!Array.isArray(raw) && !raw.fieldname && raw.doctype!=='Property Setter';
  let fields,items,standard,itemStandard,setters;
  if (bundle) {
    if (raw.doctype && ![header,child].includes(raw.doctype) || raw.links?.length) return;
    fields=raw.custom_fields ?? raw.fields;
    if (raw.doctype===child) {
      items=fields;
      fields=undefined;
    } else items=raw.items;
    standard=raw.standard;
    itemStandard=raw.itemStandard;
    setters=raw.property_setters;
    if (!raw.custom_perms?.length && [fields,items,standard,itemStandard,setters].every(a=>a===undefined)) return;
  } else {
    const list=Array.isArray(raw)?raw:[raw];
    setters=list.filter(f=>f?.doctype==='Property Setter');
    fields=list.filter(f=>f?.doctype!=='Property Setter');
  }
  if ([fields,items,standard,itemStandard,setters].some(a=>a!==undefined && !Array.isArray(a))) return;
  const external=new Map();
  if (fields?.some(f=>f?.dt && f.dt!==header)) {
    const main=[];
    for (const field of fields) {
      const dt=field?.dt;
      if (!dt || dt===header) main.push(field);
      else {
        if (typeof dt!=='string' || dt.length>100) return;
        if (!external.has(dt)) external.set(dt,[]);
        external.get(dt).push(field);
      }
    }
    if (external.has(child)) {
      if (items) return;
      items=external.get(child);
      external.delete(child);
    }
    fields=main.length?main:undefined;
  }
  setters ??=[];
  if (setters.length>definitionLimit*16 || setters.some(s=>!s || typeof s.doc_type!=='string' ||
      typeof s.field_name!=='string' || typeof s.property!=='string' ||
      (s.field_path!=null && typeof s.field_path!=='string'))) return;

  const applied=new Set(),usedTypes=new Set();
  const grants=importedGrants(raw.custom_perms,raw.doctype===child?child:header);
  if (!grants) return;
  const grantTargets=new Set([header,child]);
  let remaining=definitionLimit;
  function resolve(dt,rows,path,depth) {
    if (!Array.isArray(rows) || (remaining-=rows.length)<0 || (depth && rows.length>columnLimit)) return;
    const patches=setters.filter(s=>s.doc_type===dt && customName.test(s.field_name) &&
      (s.field_path==null || s.field_path===path));
    const result=importCustomizations(target,{fields:rows,property_setters:patches},[],dt);
    if (!result) return;
    for (const patch of patches) applied.add(patch);
    grantTargets.add(dt);
    const access=grants.get(dt) ?? grants.get(header);
    for (const f of result) {
      const level=permissionLevel(f.permlevel);
      if (level===null || f.accountant_access!=null && f.accountant_access!=='' && !fieldGrants.includes(f.accountant_access)) return;
      if (access) {
        const ceiling=narrowerGrant(access.levels.get(0),access.levels.get(level));
        f.accountant_access=narrowerGrant(f.accountant_access || 'write',ceiling);
      }
      if (f.mask && f.mask!=='0' && !access?.unmasked.has(level)) f.accountant_access='none';
      if (f.fieldtype!=='Table') {
        if (f.fields!=null) return;
        continue;
      }
      if (depth>=tableDepth || f.options!=null && typeof f.options!=='string') return;
      const name=f.options?.trim() || f.fieldname;
      if (name.length>100 || name===header || name===child) return;
      if (external.has(name)) {
        if (f.fields!=null) return;
        usedTypes.add(name);
      }
      const nested=resolve(name,f.fields ?? external.get(name),path+'.'+f.fieldname,depth+1);
      if (!nested?.length) return;
      f.fields=nested;
    }
    return result;
  }

  const result={};
  for (const isItem of [false,true]) {
    const dt=isItem?child:header;
    const fkey=isItem?'items':'fields',skey=isItem?'itemStandard':'standard';
    let definitions=isItem?items:fields;
    if (definitions===undefined || setters.length && !definitions.length) definitions=current[fkey] ?? [];
    if (isItem && (definitions.length>itemLimit || !child && definitions.length)) return;
    result[fkey]=resolve(dt,definitions,fkey,0);
    const base=setters.filter(s=>s.doc_type===dt && !s.field_path && !customName.test(s.field_name));
    result[skey]=patchStandard(target,(isItem?itemStandard:standard) ?? current[skey] ?? [],base,isItem,
      grants.get(dt) ?? grants.get(header));
    if (!result[fkey] || !result[skey]) return;
    for (const patch of base) applied.add(patch);
  }
  if (applied.size!==setters.length || usedTypes.size!==external.size) return;
  for (const name of grants.keys()) if (!grantTargets.has(name)) return;
  return result;
}

export function formSetters(target,schema) {
  function nested(fields,dt,path,depth) {
    const here=propertySetters(target,fields,dt);
    if (depth) for (const setter of here) setter.field_path=path;
    if (depth<tableDepth) for (const field of fields) {
      if (field.fieldtype!=='Table') continue;
      here.push(...nested(field.fields ?? [],field.options?.trim() || field.fieldname,path+'.'+field.fieldname,depth+1));
    }
    return here;
  }
  return [false,true].flatMap(isItem=>{
    const dt=isItem?itemDoctype(target):customTargets[target];
    const standard=(isItem?schema.itemStandard:schema.standard) ?? [];
    const fields=(isItem?schema.items:schema.fields) ?? [];
    return nested([...fields,...standard],dt,isItem?'items':'fields',0);
  });
}

export function customItemSource(source,index) {
  const values=source?.customFields?.items?.[index];
  const fields=source?.customFieldMeta?.find(f=>f.fieldname==='items')?.fields;
  return values && fields?{customFields:values,customFieldMeta:fields,customFieldScope:'items',
    customFieldTarget:source.customFieldTarget ?? source.kind ?? source.type}:undefined;
}
export function standardSnapshot(record,fieldname,item=false) {
  return record?.customFieldMeta?.find(f=>f.fieldtype==='Standard' && f.fieldname===fieldname && !!f.item===item);
}
export const standardLabel=(record,name,fallback,item=false)=>standardSnapshot(record,name,item)?.label || fallback;
