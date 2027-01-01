import {date,fail,txt} from './engine.mjs';
import {attachmentField,customCondition,customConditions,customDefinition,customFlags,customInitial,customName,
  customStatus,customTargets,customTypes,fieldLimit,tableDepth,documentRows,documentCells,customByteLimit} from '../public/stock-custom-fields.js';
import {customAccess,hasProtectedFields,permissionLevel,projectCustomFields,protectedStandard,standardAccess,
  tradeTargets} from '../public/stock-field-access.js';
import {columnLimit,customItemSource,effectiveItemFields,importForm,itemDoctype,itemLimit,standardColumns,tableLimit} from '../public/stock-field-properties.js';
import {attachmentValue} from './stock-attachments.mjs';

const invalid=()=>fail('راجع تعريف الحقول المخصصة.');
const forbidden=()=>fail('ليست لديك صلاحية لهذه العملية');
const tooLarge=()=>fail('تجاوزت الحقول المخصصة حد الصفوف أو الخلايا أو حجم البيانات للمستند.');
export function stockStandardValues(data,target,values,{previous,draft=false,generated=false}={}) {
  const schema=customDefinition(data,target),role=data.stockRole ?? 'owner';
  if (protectedStandard(schema,role)) forbidden();
  const {standard}=schema;
  if (!standard?.length) return values;
  const result={...values};
  const trusted=previous?.customFields && previous.customFields===values.customFields;
  for (const field of standard) {
    const key=field.fieldname==='bill_no'?'supplierBill':field.fieldname==='remarks'?'note':null;
    if (!key) continue;
    const initial=previous?.[key] ?? field.default ?? '';
    const supplied=result[key];
    const access=standardAccess(field,role);
    if (access!=='write') {
      if (supplied && (!trusted && access==='none' || supplied!==initial)) forbidden();
      if (initial) result[key]=initial;
      else delete result[key];
    } else if (field.hidden || field.read_only) {
      if (supplied && supplied!==initial) fail('راجع {label}',{label:field.label || field.fieldname});
      if (initial) result[key]=initial;
    } else if ((supplied==null || supplied==='') && field.default) result[key]=field.default;
    if (!generated && !draft && !field.hidden && field.reqd && !String(result[key] ?? '').trim()) {
      if (access!=='write') forbidden();
      fail('أدخل {label}',{label:field.label || field.fieldname});
    }
  }
  return result;
}

// The journal's independent edit command must enforce the same standard
// field restrictions as the original invoice form, including older grants.
export function stockEditableFields(data,event,paths) {
  if (!paths.length) return paths;
  const marker=event.postedStockNote;
  const linked=marker?data.professional.find(r=>r.kind===marker.kind && r.code===marker.code):
    ['transfer','waste','consume','adjust','open_stock','stock_receipt','stock_issue'].includes(event.type) &&
    data.professional.find(r=>r.kind==='stock-voucher' &&
      r.lines?.some(l=>l.ref===event.ref || l.receipt===event.ref));
  const voucher=linked?.kind==='stock-voucher' && ['adjust','open_stock'].includes(linked.purpose)?'stock-reconciliation':linked?.kind;
  const target=event.customFieldTarget ?? linked?.customFieldTarget ?? marker?.kind ?? voucher ?? event.type;
  if (!Object.hasOwn(customTargets,target)) return paths;
  const schema=customDefinition(data,target);
  const role=data.stockRole ?? 'owner';
  if (protectedStandard(schema,role)) return [];
  const snapshot=(event.customFieldMeta ?? linked?.customFieldMeta)?.filter(f=>f.fieldtype==='Standard') ?? [];
  const specs=[...(schema.standard ?? []),...(schema.itemStandard ?? []).map(f=>({...f,item:true})),...snapshot];
  const blocked=new Set();
  for (const field of specs) {
    if (!field.read_only && !field.hidden && standardAccess(field,role)==='write') continue;
    const key=standardColumns(target,!!field.item)[field.fieldname]?.key;
    if (key) blocked.add(key);
  }
  return paths.filter(path=>!blocked.has(path.split('.').at(-1)));
}
export function protectStandardTexts(data,key,fields) {
  const event=data.events.find(e=>e.ref===key);
  if (event && stockEditableFields(data,event,fields).length!==fields.length) forbidden();
}
const invalidValue=field=>fail('راجع {label}',{label:field.label});
function flag(value) {
  if ([undefined,null,'',false,0,'0'].includes(value)) return 0;
  if ([true,1,'1'].includes(value)) return 1;
  invalid();
}
function normalized(field,raw) {
  const {fieldtype:type,label}=field;
  if (type==='Check') return flag(raw);
  if (raw==null || raw==='') return '';
  if (['Int','Float','Currency','Percent'].includes(type)) {
    if (!['string','number'].includes(typeof raw) || !/^-?\d{1,12}(?:\.\d{1,6})?$/.test(String(raw))) invalidValue(field);
    const n=Number(raw);
    if ((type==='Int' && !Number.isInteger(n)) || (type==='Percent' && (n<0 || n>100))) invalidValue(field);
    return n;
  }
  const value=txt(raw,label,field.limit ?? (['Text','Small Text'].includes(type)?2000:140),true);
  if (!value) return '';
  if (type==='Date') return date(value,label);
  if (type==='Time' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) invalidValue(field);
  if (type==='Select' && !field.options.split('\n').includes(value)) invalidValue(field);
  if (type==='Data' && /[\n\r]/.test(value)) invalidValue(field);
  return value;
}
export function stockCustomDefinition({code,values},context,previous) {
  if (context.role!=='owner') forbidden();
  const schema=importForm(code,values,previous);
  if (!schema) invalid();
  const {standard,itemStandard}=schema;
  const fields=definitions(customTargets[code],schema.fields,fieldLimit);
  const items=definitions(itemDoctype(code),schema.items,itemLimit,0,new Map(fields.map(f=>[f.fieldname,{
    fieldtype:f.fieldtype,access:customAccess(f,'accountant'),
  }])));
  return {fields,...(items.length && {items}),...(standard.length && {standard}),...(itemStandard.length && {itemStandard})};
}
function definitions(dt,fields,limit,depth=0,parent=new Map(),parentAccess='write') {
  if (!Array.isArray(fields) || fields.length>limit) invalid();
  const names=new Map();
  return fields.map(raw=>{
    if (!raw || typeof raw!=='object' || (raw.dt && raw.dt!==dt) ||
        !customTypes.includes(raw.fieldtype) || typeof raw.fieldname!=='string' ||
        !customName.test(raw.fieldname) || raw.fieldname==='custom_fields' || names.has(raw.fieldname)) invalid();
    const field={dt,fieldname:raw.fieldname,fieldtype:raw.fieldtype,permlevel:permissionLevel(raw.permlevel),
      ...(raw.accountant_access && {accountant_access:raw.accountant_access}),
      label:txt(raw.label,'اسم الحقل',100),description:txt(raw.description,'وصف الحقل',300,true)};
    for (const name of customFlags) field[name]=flag(raw[name]);
    const access=customAccess(field,'accountant',parentAccess);
    if (attachmentField(field) && raw.default!=null && raw.default!=='') invalidValue(field);
    if (field.fieldtype==='Select') {
      const options=txt(raw.options,field.label,3000).split('\n').map(v=>v.trim()).filter(Boolean);
      if (!options.length || options.length>100 || options.some(o=>o.length>140) ||
          new Set(options).size!==options.length) invalidValue(field);
      field.options=options.join('\n');
    }
    for (const name of customConditions) {
      const expression=txt(raw[name],field.label,250,true);
      if (!expression) continue;
      const condition=customCondition(expression);
      const source=condition?.parent?parent:names;
      if (!condition || !source.has(condition.key) || (condition.count && source.get(condition.key).fieldtype!=='Table') ||
          (['>','<','>=','<='].includes(condition.op) && typeof condition.arg!=='number'))
        fail('شرط {label} غير صالح. استخدم اسم حقل سابقًا أو مقارنة بسيطة.',{label:field.label});
      if (access!=='none' && source.get(condition.key).access==='none')
        fail('لا يمكن ربط شرط {label} بحقل لا يستطيع المحاسب قراءته.',{label:field.label});
      field[name]=expression;
    }
    if (field.fieldtype==='Table') {
      if (depth>=tableDepth || !raw.fields?.length || raw.default) invalidValue(field);
      field.options=txt(raw.options || raw.fieldname,field.label,100);
      field.fields=definitions(field.options,raw.fields,columnLimit,depth+1,names,access);
      if (!field.fields.some(f=>!f.hidden)) invalidValue(field);
    } else field.default=normalized(field,raw.default);
    if ((field.reqd || field.mandatory_depends_on) && (field.read_only || field.read_only_depends_on) &&
        (field.fieldtype==='Table' || field.default==='' || (field.fieldtype==='Check' && !field.default))) invalidValue(field);
    names.set(field.fieldname,{fieldtype:field.fieldtype,access:customAccess(field,'accountant',parentAccess)});
    return field;
  });
}

function metadata(field,parent='write') {
  const {fieldname,label,fieldtype,print_hide,no_copy}=field;
  const access=customAccess(field,'accountant',parent);
  return {fieldname,label,fieldtype,print_hide,no_copy,permlevel:field.permlevel ?? 0,accountant_access:access,
    ...(field.fields && {fields:field.fields.filter(f=>!f.hidden).map(f=>metadata(f,access))})};
}
function validateKeys(input,fields,allowItems=false) {
  if (!input || typeof input!=='object' || Array.isArray(input) ||
      Object.keys(input).some(key=>!(allowItems && key==='items') && !fields.some(f=>f.fieldname===key))) invalid();
}
function collect(fields,input,options) {
  const {previous,sources,partial,parent,budget,path,parentGrant,trusted}=options;
  const {role,data,target}=budget;
  budget.cells+=fields.length;
  if (budget.cells>documentCells) tooLarge();
  const customFields={},customFieldMeta=[];
  for (const field of fields) {
    const {fieldname:key,fieldtype,label}=field;
    const fieldPath=path+'.'+key;
    const grant=customAccess(field,role,parentGrant);
    const supplied=Object.hasOwn(input,key);
    if (supplied && !trusted && grant!=='write') forbidden();
    const protectedRows=fieldtype==='Table' && hasProtectedFields(field.fields,role);
    const original=previous?.customFields?.[key];
    const {visible,locked,required}=customStatus(field,customFields,parent);
    if (!visible) {
      // Toggling another column must not silently clear a protected value.
      if (original!=null && (grant!=='write' || protectedRows)) forbidden();
      continue;
    }
    const inherited=locked || !supplied;
    const raw=inherited?customInitial(field,previous,sources,data):input[key];
    let value;
    if (fieldtype==='Table') {
      if (!Array.isArray(raw) || raw.length>tableLimit) invalidValue(field);
      if (protectedRows && original?.length && raw.length!==original.length) forbidden();
      budget.rows+=raw.length;
      if (budget.rows>documentRows) tooLarge();
      const previousMeta=previous?.customFieldMeta?.find(f=>f.fieldname===key)?.fields;
      // The browser omits read-only columns even when it posts the other
      // columns of a copied table. Resolve these from the server's sources.
      const copied=!inherited && !original && sources?.length?customInitial(field,undefined,sources,data):[];
      value=raw.map((record,index)=>{
        validateKeys(record,field.fields);
        const old=previous?.customFields?.[key]?.[index];
        return collect(field.fields,record,{partial,budget,parent:customFields,path:fieldPath,
          parentGrant:grant,trusted:trusted || inherited,
          sources:copied[index]?[{customFields:copied[index],customFieldMeta:field.fields}]:[],
          previous:old && {customFields:old,customFieldMeta:previousMeta}}).customFields;
      });
    } else if (attachmentField(field)) {
      value=attachmentValue(data,field,raw,{target,path:fieldPath,trusted:trusted || inherited});
    } else value=normalized(field,raw);
    if (required && !partial && (value==='' || (fieldtype==='Check' && !value) || (fieldtype==='Table' && !value.length))) {
      if (grant!=='write') forbidden();
      fail('أدخل {label}',{label});
    }
    customFields[key]=value;
    if (!parent) customFieldMeta.push(metadata(field));
  }
  return {customFields,customFieldMeta};
}

// Keep item metadata aligned with the selected source line. Repeated SKUs,
// partial documents and consolidated invoices must never be joined by SKU.
function itemRows(target,values,sources) {
  const limit=tradeTargets.includes(target)?50:target==='stock-request'?100:200;
  const groups=values.action==='bill' && Array.isArray(values.additional)?[values,...values.additional]:[values];
  if (groups.length>50) invalid();
  const rows=[];
  for (const [i,group] of groups.entries()) {
    const lines=group?.lines ?? [group];
    if (!Array.isArray(lines) || rows.length+lines.length>limit) invalid();
    for (const line of lines) {
      const index=values.action==='bill'?line?.index:line?.orderLine;
      const source=Number.isSafeInteger(index)?customItemSource(sources[i],index):undefined;
      rows.push({line,source});
    }
  }
  return rows;
}

export function stockCustomFields(data,target,values,{previous,sources=[],draft=false,generated=false}={}) {
  const schema=customDefinition(data,target);
  const {fields,standard=[],itemStandard=[],version}=schema,items=effectiveItemFields(schema);
  const role=data.stockRole ?? 'owner';
  if (values.customFieldVersion!=null && values.customFieldVersion!==version)
    fail('تغيّرت الحقول المخصصة. أعد فتح النموذج لمراجعتها.');
  // A stale draft cannot publish an earlier private value or silently
  // discard a removed field by re-saving it under a less restrictive grant.
  if (role!=='owner' && previous?.customFieldVersion!=null && previous.customFieldVersion!==version &&
      (hasProtectedFields(previous.customFieldMeta,role) || hasProtectedFields(fields,role) || hasProtectedFields(items,role)))
    forbidden();
  const input=values.customFields===undefined?{}:values.customFields;
  validateKeys(input,fields,!!items.length);
  if (!fields.length && !items.length && !standard.length && !itemStandard.length) return {};
  const partial=generated || draft,budget={cells:0,rows:0,data,target,role};
  // Bulk submission reuses the server's exact stored draft object. A
  // deserialized client payload can never acquire this identity.
  const trusted=input===previous?.customFields;
  if (role!=='owner') sources=sources.map(source=>projectCustomFields(source,
    customDefinition(data,source?.customFieldTarget ?? source?.kind ?? source?.type),role));
  const {customFields,customFieldMeta}=collect(fields,input,{previous,sources,partial,budget,path:'fields',trusted});
  if (items.length) {
    const lines=itemRows(target,values,sources);
    const fixed=previous?.customFields?.items?.length && hasProtectedFields(items,role);
    if (fixed && lines.length!==previous.customFields.items.length) forbidden();
    if (input.items!==undefined && (!Array.isArray(input.items) || input.items.length!==lines.length)) invalid();
    customFields.items=lines.map(({line,source},i)=>{
      const row=input.items===undefined?{}:input.items[i];
      validateKeys(row,items);
      const old=previous?.lines?.[i];
      const same=old?.item===line?.item && old?.orderLine===line?.orderLine;
      if (fixed && !same) forbidden();
      const previousItem=same?customItemSource(previous,i):undefined;
      return collect(items,row,{previous:previousItem,sources:source?[source]:[],partial,parent:customFields,
        path:'items',budget,trusted}).customFields;
    });
    customFieldMeta.push({fieldname:'items',fieldtype:'Table',fields:items.filter(f=>!f.hidden).map(f=>metadata(f))});
  }
  for (const [index,definitions] of [standard,itemStandard].entries()) {
    for (const field of definitions) {
      const {fieldname,label,print_hide,hidden,read_only,permlevel}=field;
      customFieldMeta.push({fieldname,fieldtype:'Standard',item:!!index,...(label && {label}),
        permlevel:permlevel ?? 0,accountant_access:standardAccess(field,'accountant'),
        print_hide:!!print_hide,hidden:!!hidden,...(read_only && {read_only:1})});
    }
  }
  if (Buffer.byteLength(JSON.stringify(customFields))>customByteLimit) tooLarge();
  return {customFields,customFieldMeta,customFieldVersion:version,customFieldTarget:target};
}
