import {createCipheriv,createDecipheriv,createHash,randomBytes,randomUUID} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {In} from 'typeorm';
import {dataDir,transact} from './database.mjs';
import {fail,FarmError} from './engine.mjs';
import {customTargets} from '../public/stock-custom-fields.js';
import {tradeTargets} from '../public/stock-field-access.js';
import {frappeOrigin,frappeCredentials,fetchFrappeCustomizations} from './stock-frappe-provider.mjs';

const scopeKind='frappeSync',targetKind='stock-custom-fields',mode='live';
const targets=Object.keys(customTargets);
// Start existing farms on the original commercial selection. An owner can
// select the complete Stock catalogue or a subset without changing this default.
const initialTargets=tradeTargets;
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const iso=ms=>new Date(ms).toISOString();
const invalid=()=>fail('راجع إعدادات مزامنة Frappe وعنوان الموقع والنماذج المختارة.');
const denied=()=>fail('ليست لديك صلاحية لهذه العملية');
export class FrappeConflict extends FarmError {}
const stale=()=>{throw new FrappeConflict('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.');};
const cannotOpen=()=>fail('تعذّر فتح مفتاح مزامنة Frappe. راجع مفتاح التشفير أو أعد إدخال بيانات الربط.');
const changed=()=>{throw new FrappeConflict('تغيّرت التخصيصات منذ المعاينة. اعرض الفروق من جديد قبل التأكيد.');};
const defaults=()=>({version:0,enabled:false,targets:initialTargets,intervalMinutes:15,accountantRole:'Accounts User'});
const storageKey=code=>targetKind+':'+code;

function encryptionKey(create) {
  let text=process.env.FARM_FRAPPE_KEY?.trim();
  if (!text) {
    const file=path.join(dataDir(),'frappe.key');
    try { text=readFileSync(file,'utf8').trim(); }
    catch (err) {
      if (!create || err.code!=='ENOENT') throw err;
      mkdirSync(dataDir(),{recursive:true,mode:0o700});
      try { writeFileSync(file,randomBytes(32).toString('base64')+'\n',{mode:0o600,flag:'wx'}); }
      catch (error) { if (error.code!=='EEXIST') throw error; }
      text=readFileSync(file,'utf8').trim();
    }
  }
  const key=Buffer.from(text,'base64');
  if (key.length!==32 || key.toString('base64')!==text) cannotOpen();
  return key;
}
function aad(tenant,{url,accountantRole,targets,intervalMinutes}) {
  return Buffer.from(JSON.stringify([scopeKind,tenant,mode,url,accountantRole,targets,intervalMinutes]));
}
function seal(tenant,row,credentials) {
  try {
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey(true),iv);
    cipher.setAAD(aad(tenant,row));
    const data=Buffer.concat([cipher.update(JSON.stringify(credentials),'utf8'),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64');
  } catch { cannotOpen(); }
}
function open(tenant,row) {
  try {
    const raw=Buffer.from(row.sealed,'base64');
    const decipher=createDecipheriv('aes-256-gcm',encryptionKey(false),raw.subarray(0,12));
    decipher.setAAD(aad(tenant,row));
    decipher.setAuthTag(raw.subarray(12,28));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)),decipher.final()]).toString());
  } catch { cannotOpen(); }
}
function publicStatus(row) {
  const {version,enabled,targets,url,accountantRole,intervalMinutes,lastAttempt,lastSuccess,nextRun,report,failed}=row;
  return {version,enabled,targets,url,accountantRole,intervalMinutes,lastAttempt,lastSuccess,nextRun,
    report,failed,hasCredentials:!!row.sealed};
}
function settings(tenant,body,row) {
  const {targets:codes,intervalMinutes}=body;
  const url=frappeOrigin(body.url);
  if (body.accountantRole!=null && typeof body.accountantRole!=='string') invalid();
  const role=body.accountantRole?.trim() || 'Accounts User';
  if (!url || !Array.isArray(codes) || !codes.length || codes.length>targets.length ||
      new Set(codes).size!==codes.length || !codes.every(c=>targets.includes(c)) ||
      ![5,15,30,60,360,1440].includes(intervalMinutes) ||
      role.length>100 || /[\p{Cc}\p{Cf}]/u.test(role)) invalid();
  // Reuse only the complete credential pair at the exact same origin.
  const credentials=!body.apiKey && !body.apiSecret && url===row.url && row.sealed
    ? open(tenant,row) : {apiKey:body.apiKey,apiSecret:body.apiSecret};
  if (!frappeCredentials(credentials.apiKey,credentials.apiSecret) ||
      [credentials.apiKey,credentials.apiSecret].some(secret=>url.includes(secret) || role.includes(secret))) invalid();
  return {config:{targets:targets.filter(t=>codes.includes(t)),url,accountantRole:role,intervalMinutes},credentials};
}
function parts(doc) {
  const {fields=[],items=[],standard=[],itemStandard=[]}=doc ?? {};
  return {fields,items,standard,itemStandard};
}
function fieldIndex(schema) {
  const index=new Map();
  function walk(fields,parent) {
    for (const {fields:children,...field} of fields) {
      const key=parent+'.'+field.fieldname;
      index.set(key,{type:field.fieldtype,hash:digest(field)});
      if (children) walk(children,key);
    }
  }
  for (const [scope,fields] of Object.entries(parts(schema))) walk(fields,scope);
  return index;
}

function diff(local,incoming) {
  const before=fieldIndex(local),after=fieldIndex(incoming);
  const added=[],modified=[],removed=[];
  for (const [name,field] of after) {
    const prior=before.get(name);
    if (!prior) added.push(name);
    else if (prior.hash!==field.hash) modified.push(name);
  }
  for (const [name,field] of before)
    if (!after.has(name) || after.get(name).type!==field.type) removed.push(name);
  return {added,modified,removed};
}


export function stockFrappeSync({tenant,sessionRole,masters,datasetKey,audit,editedScopes}) {
  const key={...datasetKey(mode),kind:scopeKind,code:'frappe'};
  const read=async()=>{
    const stored=await masters.findOneBy(key);
    return stored?JSON.parse(stored.payload):defaults();
  };
  const save=(id,payload)=>masters.upsert({...id,payload:JSON.stringify(payload)},['tenant_id','mode','kind','code']);
  const status=async()=>publicStatus(await read());
  const log=(actor,detail)=>audit(mode,'master',actor,'stock-frappe-sync · '+detail);
  async function compare(row,remote,config,credentials) {
    const localRows=await masters.findBy({...datasetKey(mode),kind:'professional',code:In(config.targets.map(storageKey))});
    const local=new Map(localRows.map(entry=>JSON.parse(entry.payload)).map(doc=>[doc.code,doc]));
    const changes=[],baseline={},write=[];
    for (const code of config.targets) {
      const current=local.get(code),version=current?.version ?? 0;
      const incoming=remote.forms[code],prior=row.baseline?.[code];
      if (!incoming) {
        changes.push({code,version,state:'skipped',reason:remote.skipped.find(s=>s.code===code)?.reason});
        if (prior) baseline[code]=prior;
        continue;
      }
      const hash=digest(parts(incoming)),existing=digest(parts(current));
      const changeset=diff(current,incoming);
      const state=hash===existing?'same':changeset.removed.length?'removed':
        current && prior?.hash!==existing?'conflict':'update';
      changes.push({code,version,state,...changeset});
      if (state!=='same') write.push({code,version,state,incoming});
      baseline[code]={hash};
    }
    const token=digest([tenant,row.version,config,credentials,changes,baseline]);
    return {changes,write,baseline,token};
  }
  async function apply(job,remote,now) {
    const row=await read();
    const {action,version,lease,config,credentials,actor}=job;
    if (lease && (row.lease!==lease || !row.enabled || row.version!==version)) return;
    if (version!==row.version) stale();
    if (!lease && sessionRole!=='owner') denied();
    const next=action==='connect' || action==='preview';
    const plan=await compare(row,remote,config,credentials);
    const {changes,token,baseline}=plan;
    const requiresReplace=changes.some(c=>['conflict','removed'].includes(c.state));
    const report={counts:remote.counts,changes};
    if (action==='preview') return {...report,token,requiresReplace};
    if (next && (job.token!==token || requiresReplace && !job.replace)) changed();
    if (next && !Object.keys(remote.forms).length) invalid();
    let updates=0;
    for (const {code,version:current,state,incoming} of plan.write) {
      if (!next && state!=='update') {
        // Keep the last applied baseline. A skipped or conflicted target
        // cannot quietly become safe to replace on the following poll.
        if (row.baseline?.[code]) baseline[code]=row.baseline[code];
        else delete baseline[code];
        continue;
      }
      const doc={...incoming,kind:targetKind,code,version:current+1};
      await save({...datasetKey(mode),kind:'professional',code:storageKey(code)},doc);
      await log(actor,storageKey(code)+' · '+doc.version);
      changes.find(c=>c.code===code).state='applied';
      updates++;
    }
    const failed=!Object.keys(remote.forms).length;
    // A no-op background check must not invalidate an open settings dialog.
    const updated={...config,version:lease && !updates?version:version+1,enabled:true,baseline,failed,
      lastAttempt:iso(now),lastSuccess:failed?row.lastSuccess:iso(now),nextRun:iso(now+config.intervalMinutes*60000),
      report:{...report,updates},sealed:next?seal(tenant,config,credentials):row.sealed};
    await save(key,updated);
    if (!lease || updates || failed!==!!row.failed) {
      await log(actor,action+' · '+updates);
      editedScopes.add(mode);
    }
    return publicStatus(updated);
  }

  async function request(scope,body,actor) {
    if (scope!==mode || sessionRole!=='owner') denied();
    const row=await read();
    const {version,action}=body;
    if (row.version!==version) return null;
    if (action==='disable' || action==='disconnect') {
      const next=action==='disconnect'?defaults():{...row,lease:undefined,leaseUntil:undefined,nextRun:undefined};
      if (!row.sealed) invalid();
      Object.assign(next,{enabled:false,version:version+1});
      await save(key,next);
      await log(actor,action);
      editedScopes.add(mode);
      return publicStatus(next);
    }
    if (!['sync','preview','connect'].includes(action)) invalid();
    if (action==='sync' && !row.enabled) invalid();
    const connection=settings(tenant,action==='sync'?row:body,row);
    const job={version,action,actor,...connection,token:body.token,replace:body.replace===true};
    // Never hold an application transaction open while reading ERPNext.
    return async resume=>{
      const remote=await fetchFrappeCustomizations({...connection.config,...connection.credentials});
      return resume((store,user)=>{
        if (user.role!=='owner' || user.tenant!==tenant || user.username!==actor) denied();
        return store.frappeSync.apply(job,remote,Date.now());
      });
    };
  }
  async function claim(now) {
    const row=await read();
    if (!row.enabled || row.nextRun>iso(now) || row.leaseUntil>iso(now)) return;
    const lease=randomUUID(),version=row.version;
    const job={version,action:'sync',actor:'@frappe',lease};
    await save(key,{...row,lease,leaseUntil:iso(now+120000),lastAttempt:iso(now)});
    try { return {...job,...settings(tenant,row,row)}; }
    catch { return job; }
  }
  async function failure(job,now,cancelled=false) {
    const row=await read();
    if (row.lease!==job.lease || row.version!==job.version) return;
    if (cancelled) return save(key,{...row,lease:undefined,leaseUntil:undefined});
    if (!row.failed) {
      await log('@frappe','failed');
      editedScopes.add(mode);
    }
    await save(key,{...row,failed:true,lease:undefined,leaseUntil:undefined,nextRun:iso(now+row.intervalMinutes*60000)});
  }
  return {request,status,claim,apply,failure};
}

// Claims and commits run under the same tenant lock as the interactive
// editor. A newer connection or a disconnected farm invalidates the lease.
export async function runFrappeSchedules(connection,now=new Date(),signal) {
  const {withStockJob}=await import('./store.mjs');
  const rows=await transact(db=>db.manager.getRepository('masters').findBy({mode,kind:scopeKind}),false,undefined,connection);
  const start=Date.now(),time=()=>now.getTime()+Date.now()-start;
  for (const {tenant_id:tenant,payload} of rows) {
    if (signal?.aborted) break;
    const locked=work=>withStockJob(tenant,store=>work(store.frappeSync),connection);
    let job;
    try {
      const row=JSON.parse(payload);
      if (!row.enabled || row.nextRun>iso(time())) continue;
      job=await locked(sync=>sync.claim(time()));
      if (!job) continue;
      if (!job.credentials) { await locked(sync=>sync.failure(job,time())); continue; }
      const remote=await fetchFrappeCustomizations({...job.config,...job.credentials,signal});
      if (signal?.aborted) {
        await locked(sync=>sync.failure(job,time(),true));
        break;
      }
      await locked(sync=>sync.apply(job,remote,time()));
    } catch {
      if (job) await locked(sync=>sync.failure(job,time(),signal?.aborted)).catch(()=>{});
    }
  }
}
