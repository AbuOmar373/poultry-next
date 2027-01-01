import {randomUUID} from 'node:crypto';
import {In,Like} from 'typeorm';
import {projectCustomFields} from '../public/stock-field-access.js';
import {fail} from './engine.mjs';
import {customDefinition,customTargets} from '../public/stock-custom-fields.js';
import {effectiveItemFields} from '../public/stock-field-properties.js';

const idPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const isId=id=>typeof id==='string' && idPattern.test(id);
const attachment=field=>field?.fieldtype==='Attach' || field?.fieldtype==='Attach Image';
const unavailable=()=>fail('المرفق غير متاح.');
const lifetime=24*60*60*1000;
const staged=meta=>!meta.committed && Date.now()-Date.parse(meta.createdAt)<lifetime;
const publicMeta=({id,name,size,type})=>({id,name,size,type});

export function attachmentValue(data,field,raw,{target,path,trusted=false}={}) {
  if (raw==null || raw==='') return '';
  const meta=isId(raw) && data.stockAttachments?.find(file=>file.id===raw);
  if (!meta || !attachment(field) || field.fieldtype==='Attach Image' && !meta.type.startsWith('image/')) unavailable();
  if (trusted) return raw;
  if (!data.stockActor || !['owner','accountant'].includes(data.stockRole)) unavailable();
  if (staged(meta) && meta.actor===data.stockActor && meta.target===target && meta.field===path) return raw;
  if (!visibleIds(data,data.stockRole).has(raw)) unavailable();
  return raw;
}

// Walk only validated custom-field snapshots. An arbitrary document note,
// identifier, or workflow payload containing a UUID grants no file access.
function attachedIds(meta,values,ids) {
  if (!Array.isArray(meta) || !values) return;
  for (const field of meta) {
    const value=values[field.fieldname];
    if (attachment(field) && isId(value)) ids.add(value);
    if (field.fieldtype==='Table' && Array.isArray(value)) {
      for (const row of value) attachedIds(field.fields,row,ids);
    }
  }
}

function visibleIds(data,role) {
  const ids=new Set();
  function add(row,target=row.type ?? row.kind) {
    if (!row.customFieldMeta?.length) return;
    const document=role?projectCustomFields(row,customDefinition(data,row.customFieldTarget || target),role):row;
    attachedIds(document?.customFieldMeta,document?.customFields,ids);
  }
  for (const key of ['events','invoices','salesDrafts','purchaseDrafts','cancelledSales','cancelledPurchases']) {
    for (const row of data[key] ?? []) {
      add(row,row.type ?? (row.side==='ap' || key==='purchaseDrafts' || key==='cancelledPurchases'?'purchase':'sale'));
    }
  }
  for (const row of data.stockRecords ?? data.professional ?? []) {
    if (Object.hasOwn(customTargets,row.kind)) {
      add(row,row.kind);
      for (const invoice of row.invoices ?? row.directInvoices ?? [])
        add(invoice,row.kind.includes('purchase')?'purchase':'sale');
    } else if (row.kind==='stock-approval') {
      for (const effect of row.effects ?? []) {
        const invoice=['bill','cancel-bill'].includes(effect.action);
        add(effect,invoice?(effect.kind.includes('purchase')?'purchase':'sale'):effect.kind);
      }
    }
  }
  return ids;
}

// Consumers pass a state whose documents have already been projected by role.
// Never include a stage just because the viewer happened to upload it.
export function visibleAttachments(data) {
  if (!data.stockAttachments?.length) return [];
  const ids=visibleIds(data);
  return data.stockAttachments.filter(meta=>ids.has(meta.id)).map(publicMeta);
}

function editableField(data,target,path) {
  if (typeof target!=='string' || !Object.hasOwn(customTargets,target) || typeof path!=='string' || path.length>500) return;
  const [scope,...keys]=path.split('.');
  const definition=customDefinition(data,target);
  let fields=scope==='fields'?definition.fields:scope==='items'?effectiveItemFields(definition):[];
  for (const [index,key] of keys.entries()) {
    const field=fields?.find(f=>f.fieldname===key);
    if (!field || field.read_only || field.hidden || field.role_read_only) return;
    if (index===keys.length-1) return attachment(field)?field:undefined;
    if (field.fieldtype!=='Table') return;
    fields=field.fields;
  }
}

const maxBytes=512*1024;
const invalid=()=>fail('أرفق ملف PDF أو صورة PNG أو JPEG صالحة بحجم لا يتجاوز 512 كيلوبايت.');
const dimensions=(w,h)=>w>0 && h>0 && w<=12000 && h<=12000 && w*h<=20000000;

function png(bytes) {
  if (bytes.length<57 || bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a' ||
      bytes.readUInt32BE(8)!==13 || bytes.toString('latin1',12,16)!=='IHDR' ||
      !dimensions(bytes.readUInt32BE(16),bytes.readUInt32BE(20))) return false;
  let data=false;
  for (let i=33;i+12<=bytes.length;) {
    const length=bytes.readUInt32BE(i),kind=bytes.toString('latin1',i+4,i+8);
    i+=length+12;
    if (kind==='IDAT' && length>0) data=true;
    if (kind==='IEND') return data && !length && i===bytes.length;
  }
  return false;
}
function jpeg(bytes) {
  if (bytes.length<12 || bytes.readUInt16BE(0)!==0xffd8 || bytes.readUInt16BE(bytes.length-2)!==0xffd9) return false;
  let frame=false;
  for (let i=2;i+4<=bytes.length;) {
    if (bytes[i++]!==255) return false;
    while (bytes[i]===255) i++;
    const kind=bytes[i++];
    if (i+2>bytes.length) return false;
    const length=bytes.readUInt16BE(i);
    if (length<2 || i+length>bytes.length) return false;
    if ([0xc0,0xc1,0xc2].includes(kind)) {
      if (length<8 || !dimensions(bytes.readUInt16BE(i+5),bytes.readUInt16BE(i+3))) return false;
      frame=true;
    }
    if (kind===0xda) return frame && length>=6 && i+length<bytes.length-2;
    i+=length;
  }
  return false;
}

export function attachmentFile(input,imageOnly=false) {
  const {name,data}=input ?? {};
  if (typeof name!=='string' || name!==name.trim() || name.length>128 || !name ||
      /[\\/\p{Cc}\p{Cf}\p{Cs}]/u.test(name) || typeof data!=='string' || !data ||
      data.length>4*Math.ceil(maxBytes/3)) invalid();
  const bytes=Buffer.from(data,'base64');
  if (bytes.length>maxBytes || bytes.toString('base64')!==data) invalid();
  let type;
  if (/\.png$/i.test(name) && png(bytes)) type='image/png';
  else if (/\.jpe?g$/i.test(name) && jpeg(bytes)) type='image/jpeg';
  else if (!imageOnly && /\.pdf$/i.test(name) && /^%PDF-\d\.\d/.test(bytes.toString('latin1',0,8)) &&
      /%%EOF\s*$/.test(bytes.toString('latin1',Math.max(0,bytes.length-1024)))) type='application/pdf';
  else invalid();
  return {name,type,size:bytes.length};
}

// File bytes are separate masters so ordinary reads, projections, audit and
// translation never have to materialize base64. Writes run under the same
// tenant lock as document validation, including approval simulation.
export function stockAttachmentStore({db,scope,audit,load,project}) {
  const masters=db.manager.getRepository('masters');
  const key=(mode,code)=>({...scope(mode),kind:'stockAttachment',code});
  const list=async mode=>(await masters.find({where:{...scope(mode),kind:'stockAttachment'},
    select:{payload:true},order:{code:'ASC'}})).map(row=>JSON.parse(row.payload));
  const remove=async(mode,id)=>masters.delete({...scope(mode),code:id,kind:In(['stockAttachment','stockFile'])});
  async function commit(mode) {
    if (!await masters.existsBy({...scope(mode),kind:'stockAttachment',payload:Like('{"committed":false,%')})) return;
    const raw=await load(mode,true);
    const ids=visibleIds(raw);
    for (const meta of raw.stockAttachments ?? []) {
      if (meta.committed) continue;
      if (ids.has(meta.id))
        await masters.update(key(mode,meta.id),{payload:JSON.stringify({...meta,committed:true})});
      else if (!staged(meta)) await remove(mode,meta.id);
    }
  }
  async function upload(mode,body,actor) {
    if (!actor || !body || typeof body!=='object' || Array.isArray(body)) unavailable();
    const raw=await load(mode,true);
    const files=raw.stockAttachments ?? [];
    if (body.action==='discard') {
      const meta=files.find(m=>m.id===body.id);
      if (!meta || meta.actor!==actor || meta.committed || visibleIds(raw).has(meta.id)) unavailable();
      await remove(mode,meta.id);
      return {id:meta.id,discarded:true};
    }
    const {target,field,name,data}=body;
    if (body.action && body.action!=='upload') invalid();
    const definition=editableField(await project(raw),target,field);
    if (!definition) unavailable();
    const details=attachmentFile({name,data},definition.fieldtype==='Attach Image');
    const pending=files.filter(staged);
    if (pending.length>=256 || pending.filter(m=>m.actor===actor).length>=48)
      fail('بلغت حد المرفقات المؤقتة. احفظ مستنداتك أو أزل الملفات غير المستخدمة.');
    const id=randomUUID();
    const meta={committed:false,id,...details,target,field,actor,createdAt:new Date().toISOString()};
    await masters.insert([{...key(mode,id),payload:JSON.stringify(meta)},
      {...scope(mode),kind:'stockFile',code:id,payload:JSON.stringify({data})}]);
    await audit(mode,'stockAttachment',actor,[target,field,id].join(' · '));
    return publicMeta(meta);
  }
  async function download(mode,id,actor) {
    if (!actor || !isId(id)) unavailable();
    const raw=await load(mode,true);
    const meta=raw.stockAttachments?.find(m=>m.id===id);
    if (!meta) unavailable();
    const projected=await project(raw);
    if (!visibleIds(projected).has(id) && !(staged(meta) && meta.actor===actor &&
        editableField(projected,meta.target,meta.field))) unavailable();
    const file=await masters.findOneBy({...scope(mode),kind:'stockFile',code:id});
    if (!file) unavailable();
    return {...publicMeta(meta),data:JSON.parse(file.payload).data};
  }
  return {list,commit,upload,download};
}
