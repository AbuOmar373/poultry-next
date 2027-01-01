// The authenticated farm role is the upper bound. A level without an
// explicit grant is owner-only, as in Frappe's high-permlevel fields.
export const fieldGrants=['none','read','write'];
export function permissionLevel(raw) {
  if (raw===undefined || raw===null || raw==='') return 0;
  if (!['number','string'].includes(typeof raw) || !/^[0-9]{1,10}$/.test(String(raw)) || Number(raw)>2147483647) return null;
  return Number(raw);
}
export function narrowerGrant(a,b) {
  return fieldGrants[Math.min(fieldGrants.indexOf(a),fieldGrants.indexOf(b))] ?? 'none';
}
export const tradeTargets=['stock-sales-order','stock-delivery-note','sale',
  'stock-purchase-order','stock-purchase-receipt','purchase'];
export function tradePrivateColumn(target,fieldname,item=false) {
  return item?fieldname==='description':fieldname==='remarks' || target==='purchase' && fieldname==='bill_no';
}

// Standard fields retain their existing document permissions unless a
// restriction was explicitly configured. An accountant grant does not add
// access to other farm roles or bypass the route's own permission checks.
export function standardAccess(field,role) {
  if (!field || role==='owner') return 'write';
  if (field.role_hidden || field.hidden) return 'none';
  const level=permissionLevel(field.permlevel);
  const grant=field.accountant_access || (level===0?'write':'none');
  if (level===null || !fieldGrants.includes(grant)) return 'none';
  if (role!=='accountant' && (level!==0 || grant!=='write')) return 'none';
  return field.role_read_only || field.read_only?narrowerGrant(grant,'read'):grant;
}
export function protectedStandard(definition,role) {
  if (!definition || !tradeTargets.includes(definition.code) || role==='owner') return false;
  return ['standard','itemStandard'].some((key,index)=>definition[key]?.some(f=>
    !tradePrivateColumn(definition.code,f.fieldname,!!index) && standardAccess(f,role)!=='write'));
}
function visibleStandard(field,role) {
  const access=standardAccess(field,role);
  if (access==='none') return {fieldname:field.fieldname,role_hidden:1,hidden:1,role_read_only:1,print_hide:1};
  return access==='read'?{...field,role_read_only:1}:field;
}
export function customAccess(field,role,parent='write') {
  if (!field) return 'none';
  if (role==='owner') return 'write';
  if (role!=='accountant' || field.hidden) return 'none';
  const level=permissionLevel(field.permlevel);
  const grant=field.accountant_access || (level===0?'write':'none');
  if (level===null || field.fieldtype==='Table' && field.fields?.every(f=>customAccess(f,role)==='none')) return 'none';
  return narrowerGrant(parent,field.role_read_only?narrowerGrant(grant,'read'):grant);
}
export function hasProtectedFields(fields,role) {
  return (fields ?? []).some(field=>customAccess(field,role)!=='write' ||
    field.fieldtype==='Table' && hasProtectedFields(field.fields,role));
}
function visibleDefinitions(fields,role,parent) {
  return (fields ?? []).flatMap(field=>{
    const access=customAccess(field,role,parent);
    if (access==='none') return [];
    const item={...field};
    if (access==='read') item.role_read_only=1;
    if (field.fieldtype==='Table') {
      item.fields=visibleDefinitions(field.fields,role,access);
      if (!item.fields.length) return [];
      if (hasProtectedFields(field.fields,role)) item.role_fixed_rows=1;
    }
    return [item];
  });
}
export function projectFieldDefinition(definition,role) {
  if (!definition || role==='owner') return definition;
  const {kind,code,version,standard,itemStandard}=definition;
  const result={kind,code,version,fields:visibleDefinitions(definition.fields,role)};
  if (role==='accountant') {
    if (standard) result.standard=standard.map(f=>visibleStandard(f,role));
    if (itemStandard) result.itemStandard=itemStandard.map(f=>visibleStandard(f,role));
    if (protectedStandard(definition,role)) result.role_document_read_only=1;
    if (definition.items) result.items=visibleDefinitions(definition.items,role);
    if (hasProtectedFields(definition.items,role) ||
        itemStandard?.some(f=>f.fieldname==='description' && standardAccess(f,role)!=='write')) result.role_fixed_items=1;
  }
  return result;
}

function currentFields(definition) {
  if (!definition) return [];
  const items=[...(definition.items ?? [])];
  const description=definition.itemStandard?.find(f=>f.fieldname==='description' && !f.hidden);
  if (description) items.push({...description,fieldtype:'Small Text'});
  return [...(definition.fields ?? []),{fieldname:'items',fieldtype:'Table',fields:items}];
}

// A recent grant must not publish a previously private snapshot. Similarly,
// revoking a grant hides prior documents before any of them is edited.
function safeMetadata(snapshot,current,role,parent='write',definition) {
  const active=new Map(current.map(f=>[f.fieldname,f]));
  return snapshot.flatMap(field=>{
    if (field.fieldtype==='Standard') {
      if (role!=='accountant') return [];
      const spec=definition?.[field.item?'itemStandard':'standard']?.find(f=>f.fieldname===field.fieldname);
      const access=narrowerGrant(standardAccess(spec,role),standardAccess(field,role));
      if (access==='none') return [{...visibleStandard({...field,role_hidden:1},role),fieldtype:'Standard',item:field.item}];
      return [{...field,...(access==='read' && {role_read_only:1})}];
    }
    const match=active.get(field.fieldname);
    if (!match || field.fieldtype!==match.fieldtype) return [];
    const access=customAccess(field,role,customAccess(match,role,parent));
    if (access==='none') return [];
    const meta={...field,...(access==='read' && {role_read_only:1})};
    if (field.fieldtype==='Table') {
      meta.fields=safeMetadata(field.fields ?? [],match.fields ?? [],role,access);
      if (!meta.fields.length) return [];
    }
    return [meta];
  });
}
function safeValues(input,metadata) {
  const result={};
  for (const field of metadata) {
    const key=field.fieldname;
    if (field.fieldtype==='Standard' || !Object.hasOwn(input,key)) continue;
    const value=input[key];
    if (field.fieldtype==='Table') {
      if (Array.isArray(value)) result[key]=value.map(row=>safeValues(row,field.fields));
    } else if (typeof value==='string' || typeof value==='number' || typeof value==='boolean') result[key]=value;
  }
  return result;
}
export function projectCustomFields(record,definition,role) {
  if (!record || role==='owner') return record;
  const {customFields,customFieldMeta,customSignature,customFieldTarget,customFieldVersion,...other}=record;
  if (role!=='accountant' || !customFields || !Array.isArray(customFieldMeta) || !definition ||
      customFieldTarget && customFieldTarget!==definition.code) return other;
  const metadata=safeMetadata(customFieldMeta,currentFields(definition),role,'write',definition);
  if (!metadata.length) return other;
  return {...other,...(customFieldTarget && {customFieldTarget}),customFieldVersion,customFieldMeta:metadata,
    customFields:safeValues(customFields,metadata)};
}
