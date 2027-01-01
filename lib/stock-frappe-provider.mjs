import {fail} from './engine.mjs';
import {stockCustomDefinition} from './stock-custom-fields.mjs';
import {customConditions,customFlags,customName,customTargets,customTypes,definitionLimit,tableDepth}
  from '../public/stock-custom-fields.js';
import {standardColumns,standardProperties} from '../public/stock-field-properties.js';
import {fieldGrants,narrowerGrant,permissionLevel} from '../public/stock-field-access.js';
import {stockChildName,stockForms} from '../public/stock-form-catalog.js';

const local='http://127.0.0.1:8080';
const canonical=value=>{
  try {
    if (typeof value!=='string' || value.length>255) return '';
    const url=new URL(value);
    if (value!==url.origin && value!==url.origin+'/') return '';
    return url.protocol==='https:' || url.origin===local ? url.origin : '';
  } catch { return ''; }
};

// A farm administrator cannot add destinations to the deployment's allowlist.
// Recheck on every sync, including jobs scheduled before a site was removed.
export function frappeOrigin(url) {
  const allowed=(process.env.FARM_FRAPPE_ORIGINS ?? local).split(',').map(s=>canonical(s.trim()));
  const origin=canonical(url);
  return origin && allowed.includes(origin)?origin:'';
}
export function frappeCredentials(apiKey,apiSecret) {
  return [apiKey,apiSecret].every(value=>typeof value==='string' && /^[!-~]{8,128}$/.test(value) && !value.includes(':'));
}

const pageSize=100,batchSize=16;
const props=['label','description','options','default','permlevel','mask',...customFlags,...customConditions];
const fieldKeys=['dt','fieldname','fieldtype','idx','insert_after','is_virtual',...props];
const setterKeys=['doc_type','doctype_or_field','field_name','property','value'];
const permissionKeys=['parent','role','permlevel','read','write','if_owner','mask'];
const record=value=>value && typeof value==='object' && !Array.isArray(value);
const validName=value=>typeof value==='string' && !!value.trim() && value.length<=160 && !/[\p{Cc}\p{Cf}]/u.test(value);
const validType=name=>validName(name) && /^[\p{L}\p{N}][\p{L}\p{N} ._()-]{0,99}$/u.test(name);
function invalid(){ throw new Error('Invalid Frappe response'); }
class Unsupported extends Error {}
function skip(reason='unsupported') { throw new Unsupported(reason); }

function reader(origin,apiKey,apiSecret,counts,signal,targetCount) {
  const timeout=AbortSignal.timeout(45000);
  const deadline=signal?AbortSignal.any([signal,timeout]):timeout;
  // Keep small polls bounded and allow one parent metadata lookup per
  // target plus extra list pages when selecting the full catalogue.
  let budget=64+2*(targetCount-1),remaining=12*1024*1024;
  const markers=[apiKey,apiSecret].flatMap(secret=>[secret,JSON.stringify(secret).slice(1,-1)]);
  const sensitive=value=>markers.some(marker=>value.includes(marker));
  async function get(type,query,optional=false) {
    if (--budget<0 || deadline.aborted) invalid();
    const url=origin+'/api/resource/'+encodeURIComponent(type)+query;
    const response=await globalThis.fetch(url,{
      method:'GET',redirect:'error',cache:'no-store',credentials:'omit',
      headers:{Authorization:'token '+apiKey+':'+apiSecret,Accept:'application/json'},
      signal:AbortSignal.any([deadline,AbortSignal.timeout(12000)]),
    });
    if (response.status!==200 || !response.body || response.redirected) {
      await response.body?.cancel();
      if (optional && [403,404].includes(response.status)) return null;
      invalid();
    }
    let bytes=0;
    const chunks=[];
    for await (const part of response.body) {
      bytes+=part.byteLength;
      remaining-=part.byteLength;
      if (bytes>4*1024*1024 || remaining<0 || deadline.aborted) invalid();
      chunks.push(part);
    }
    const payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
    // Reject reflected credentials, including JSON-escaped values. No upstream
    // error, raw response or token may reach application records or diagnostics.
    if (!record(payload) || payload.exc || payload.exception || payload.data==null ||
        sensitive(JSON.stringify(payload.data))) invalid();
    return payload.data;
  }
  async function pages(type,keys,names,optional) {
    const rows=[],ids=new Set();
    for (;;) {
      const query=new URLSearchParams({
        fields:JSON.stringify(['name','is_app_disabled',...keys]),
        filters:JSON.stringify([[keys[0],'in',names]]),
        limit_start:String(rows.length),limit_page_length:String(pageSize),order_by:'name asc',
      });
      const page=await get(type,'?'+query,optional);
      if (page===null) return null;
      if (!Array.isArray(page) || page.length>pageSize) invalid();
      for (const row of page) {
        if (!record(row) || !validName(row.name) || ids.has(row.name) || !names.includes(row[keys[0]])) invalid();
        ids.add(row.name);
        rows.push(row);
      }
      if (page.length<pageSize) return rows.filter(row=>!flag(row.is_app_disabled));
    }
  }
  async function list(type,keys,names,optional=false) {
    const rows=[],unique=[...new Set(names)];
    for (let i=0;i<unique.length;i+=batchSize) {
      const part=await pages(type,keys,unique.slice(i,i+batchSize),optional);
      if (!part) return null;
      rows.push(...part);
    }
    return rows;
  }
  async function definitions(names) {
    const fields=await list('Custom Field',fieldKeys,names);
    const setters=await list('Property Setter',setterKeys,names);
    counts.fields+=fields.length;
    counts.setters+=setters.length;
    return {fields,setters};
  }
  const tables=new Map();
  async function table(name) {
    if (!validType(name)) skip('table');
    if (!tables.has(name)) {
      const doc=await get('DocType','/'+encodeURIComponent(name),true);
      if (!doc || doc.name!==name || Number(doc.istable)!==1 || !Array.isArray(doc.fields)) skip('table');
      const {fields,setters}=await definitions([name]);
      tables.set(name,{fields:[...doc.fields,...fields],setters});
      counts.tables++;
    }
    return tables.get(name);
  }
  const grants=new Map();
  async function permissions(dt,custom) {
    if (!custom) skip('permissions');
    const overrides=custom.filter(row=>row.parent===dt);
    if (overrides.length) return overrides;
    // DocPerm is the permissions child table of DocType. It is not a
    // standalone REST list and must be read through its parent document.
    if (!grants.has(dt)) grants.set(dt,await get('DocType','/'+encodeURIComponent(dt),true));
    const doc=grants.get(dt);
    if (!doc || doc.name!==dt || !Array.isArray(doc.permissions)) skip('permissions');
    return doc.permissions;
  }
  return {definitions,table,permissions,sensitive,
    customPermissions:names=>list('Custom DocPerm',permissionKeys,names,true)};
}

function level(value) {
  const parsed=permissionLevel(value);
  if (parsed===null) skip('permissions');
  return parsed;
}
function flag(value) {
  if ([undefined,null,'',0,'0',false].includes(value)) return false;
  if ([1,'1',true].includes(value)) return true;
  skip('permissions');
}
function accessFor(rows,role) {
  const grants=new Map(),unmasked=new Set();
  for (const row of rows) {
    if (!record(row) || !validName(row.role)) skip('permissions');
    if (![role,'All'].includes(row.role) || flag(row.if_owner) || !flag(row.read)) continue;
    const key=level(row.permlevel);
    grants.set(key,Math.max(grants.get(key) || 0,flag(row.write)?2:1));
    // Frappe get_masked_fields checks the role's mask privilege to decide
    // which fields can be seen unmasked at each level.
    if (flag(row.mask)) unmasked.add(key);
  }
  // Child and item rows inherit the document's access ceiling. An ERPNext
  // owner-only grant has no equivalent for the entire local accountant role.
  return field=>flag(field.mask) && !unmasked.has(field.permlevel)?'none':fieldGrants[
    Math.min(grants.get(0) || 0,grants.get(field.permlevel) || 0)];
}

const layout=new Set(['Section Break','Tab Break','Column Break','Fold','Heading']);
const plainName=name=>typeof name==='string' && /^[a-z][a-z0-9_]*$/.test(name);
function fieldsFor(source,dt,depth,standard,columns) {
  const raw=source.fields.filter(f=>depth || f.dt===dt);
  const fields=new Map(),seen=new Set();
  for (const row of raw) {
    if (!record(row)) skip();
    if (layout.has(row.fieldtype)) continue;
    const {fieldname,fieldtype}=row;
    if (!plainName(fieldname) || fields.has(fieldname) || !customTypes.includes(fieldtype) || flag(row.is_virtual)) skip();
    const name=depth && !customName.test(fieldname)?'custom_'+fieldname:fieldname;
    if (!customName.test(name)) skip();
    const field={dt,fieldname:name,fieldtype};
    for (const prop of props) if (row[prop]!=null) field[prop]=row[prop];
    fields.set(fieldname,{field,idx:Number(row.idx) || 0,after:row.insert_after});
  }
  for (const setter of source.setters) {
    if (setter.doc_type!==dt || setter.doctype_or_field!=='DocField') continue;
    const {field_name:name,property,value}=setter;
    const target=fields.get(name);
    if (!target) {
      if (customName.test(name) && !raw.some(r=>r.fieldname===name)) skip();
      if (columns && Object.hasOwn(columns,name) &&
          (standardProperties.includes(property) || ['permlevel','accountant_access','mask'].includes(property)))
        standard.push(setter);
      continue;
    }
    if (property==='fieldtype') skip();
    if (!props.includes(property)) continue;
    const key=name+':'+property;
    if (seen.has(key) || value!=null && !['boolean','number','string'].includes(typeof value)) skip();
    seen.add(key);
    target.field[property]=value ?? '';
  }
  // Preserve the form order even when REST pages are sorted by record name.
  const ordered=[],visiting=new Set(),done=new Set();
  function append([key,row]) {
    if (done.has(key)) return;
    if (visiting.has(key)) skip();
    visiting.add(key);
    if (fields.has(row.after)) append([row.after,fields.get(row.after)]);
    ordered.push(row.field);
    done.add(key);
  }
  if (fields.size>definitionLimit) skip();
  for (const pair of [...fields].sort((a,b)=>a[1].idx-b[1].idx)) append(pair);
  // Regular child DocFields often lack the local custom_ prefix. Remap
  // only field references, never literal values or arbitrary expressions.
  // The shared schema parser still validates each complete expression.
  if (depth) for (const field of ordered) for (const prop of customConditions) {
    const value=field[prop];
    if (typeof value!=='string') continue;
    if (fields.has(value)) field[prop]=fields.get(value).field.fieldname;
    else field[prop]=value.replace(/^(eval:\s*doc\.)([a-z][a-z0-9_]*)/,
      (match,prefix,key)=>fields.has(key)?prefix+fields.get(key).field.fieldname:match);
  }
  return ordered;
}

function permissionParents(code) {
  const form=stockForms[code];
  return form.child?form.parents.map(key=>stockForms[key].name):[form.name];
}
async function effectiveAccess(code,remote,custom,role) {
  const parents=permissionParents(code);
  // A few legacy child DocTypes have no owning table in this version of
  // ERPNext. Keep definitions readable to the owner alone. This path is
  // never used when an actual parent refused a permissions lookup.
  if (!parents.length) return ()=>'none';
  const grants=[];
  for (const dt of parents) grants.push(accessFor(await remote.permissions(dt,custom),role));
  // A shared child can appear in several parent forms. Its standalone
  // definition must never disclose fields restricted by one of them.
  return field=>grants.reduce((grant,check)=>narrowerGrant(grant,check(field)),'write');
}

// A Property Setter can change a standard field's permission level without
// changing its label. Derive the grant after that change. Never trust a
// remote accountant_access setter to override the selected role's ceiling.
function standardSetters(code,dt,rows,access) {
  const patches=new Map(),result=[];
  const columns=stockForms[code].columns;
  for (const setter of rows) {
    const {field_name:key,property,value}=setter;
    if (!patches.has(key)) patches.set(key,new Map());
    const patch=patches.get(key);
    if (patch.has(property)) skip();
    patch.set(property,value);
    if (!['permlevel','accountant_access','mask'].includes(property)) result.push(setter);
  }
  for (const [key,patch] of patches) {
    const column=columns[key];
    const permlevel=level(patch.has('permlevel')?patch.get('permlevel'):column?.permlevel);
    const mask=patch.has('mask')?patch.get('mask'):column?.mask;
    const grant=access({permlevel,mask});
    const requested=patch.get('accountant_access') || 'write';
    if (!fieldGrants.includes(requested)) skip('permissions');
    const allowed=narrowerGrant(grant,requested);
    const base={doc_type:dt,doctype_or_field:'DocField',field_name:key};
    if (permlevel || patch.has('permlevel')) result.push({...base,property:'permlevel',value:String(permlevel)});
    if (permlevel || allowed!=='write') result.push({...base,property:'accountant_access',value:allowed});
  }
  return result;
}

async function form(code,source,remote,custom,role) {
  const header=customTargets[code],item=stockChildName(code);
  const property_setters=[];
  let access,remaining=definitionLimit;
  async function resolve(dt,rows,depth,parents) {
    const columns=depth?null:standardColumns(code,dt===item);
    const standard=[];
    const fields=fieldsFor(rows,dt,depth,standard,columns);
    if ((remaining-=fields.length)<0) skip();
    if ((fields.length || standard.length) && !access) access=await effectiveAccess(code,remote,custom,role);
    if (standard.length) property_setters.push(...standardSetters(dt===item?stockForms[code].itemCode:code,dt,standard,access));
    for (const field of fields) {
      field.permlevel=level(field.permlevel);
      field.accountant_access=access(field);
      delete field.mask;
      if (field.fieldtype!=='Table') continue;
      const name=field.options;
      if (depth>=tableDepth || parents.includes(name)) skip('table');
      field.fields=await resolve(name,await remote.table(name),depth+1,[...parents,name]);
      if (!field.fields.length) skip('table');
    }
    return fields;
  }
  const fields=await resolve(header,source,0,[header,item]);
  const items=item?await resolve(item,source,0,[header,item]):[];
  try {
    return stockCustomDefinition({code,values:{fields,items,property_setters}},{role:'owner'});
  } catch { skip(); }
}

export async function fetchFrappeCustomizations({url,apiKey,apiSecret,signal,accountantRole='Accounts User',
  targets=Object.keys(customTargets)}={}) {
  try {
    const origin=frappeOrigin(url);
    if (!origin || !frappeCredentials(apiKey,apiSecret) || !validName(accountantRole) ||
        !Array.isArray(targets) || !targets.length || new Set(targets).size!==targets.length ||
        targets.some(code=>typeof code!=='string' || !Object.hasOwn(customTargets,code))) invalid();
    const counts={fields:0,setters:0,tables:0},forms={},skipped=[];
    const remote=reader(origin,apiKey,apiSecret,counts,signal,targets.length);
    if (remote.sensitive(origin) || remote.sensitive(accountantRole)) invalid();
    const names=targets.flatMap(code=>[customTargets[code],stockChildName(code)]).filter(Boolean);
    const source=await remote.definitions(names);
    const modified=new Set([...source.fields.map(row=>row.dt),...source.setters.map(row=>row.doc_type)]);
    const parents=targets.filter(code=>modified.has(customTargets[code]) || modified.has(stockChildName(code)))
      .flatMap(permissionParents);
    const custom=await remote.customPermissions(parents);
    for (const code of targets) {
      try {
        forms[code]=await form(code,source,remote,custom,accountantRole);
      } catch (error) {
        if (!(error instanceof Unsupported)) throw error;
        skipped.push({code,reason:error.message});
      }
    }
    if (signal?.aborted || remote.sensitive(JSON.stringify(forms))) invalid();
    return {forms,skipped,counts};
  } catch {
    fail('تعذرت قراءة تخصيصات Frappe. راجع عنوان الخادم ومفتاح الاتصال وصلاحيات القراءة.');
  }
}
