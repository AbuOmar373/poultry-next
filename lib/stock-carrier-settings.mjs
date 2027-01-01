import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {Like,Not} from 'typeorm';
import {dataDir,lockTenant} from './database.mjs';
import {fail} from './engine.mjs';
import {address,configured} from './stock-carriers.mjs';
import {pickupBusy,pickupActive} from './stock-pickups.mjs';

const provider='easypost';
const kind='carrierSettings';
const invalid=()=>fail('راجع إعدادات ربط شركة الشحن وبيئة التشغيل لهذه المزرعة.');
const conflict=()=>fail('عالج الحجوزات وطلبات الاسترداد المفتوحة قبل تغيير اتصال الشحن.');
const denied=()=>fail('ليست لديك صلاحية لهذه العملية');
const fingerprint=key=>createHash('sha256').update(provider+'\0'+key).digest('hex');

// As with the SMTP and bank-account settings, keep the key outside both
// databases. A multi-server installation must provision one shared key.
function encryptionKey(create) {
  let encoded=process.env.FARM_SHIPPING_KEY?.trim();
  if (!encoded) {
    const file=path.join(dataDir(),'shipping.key');
    try {
      encoded=readFileSync(file,'utf8').trim();
    } catch (error) {
      if (!create || error.code!=='ENOENT') throw error;
      mkdirSync(dataDir(),{recursive:true,mode:0o700});
      try {
        writeFileSync(file,randomBytes(32).toString('base64')+'\n',{flag:'wx',mode:0o600});
      } catch (err) {
        if (err.code!=='EEXIST') throw err;
      }
      encoded=readFileSync(file,'utf8').trim();
    }
  }
  const key=Buffer.from(encoded,'base64');
  if (key.length!==32 || key.toString('base64')!==encoded) throw Error('Invalid shipping key');
  return key;
}

function identity(tenant,mode,{environment,version,enabled,autoTracking}) {
  // Retain the original authenticated metadata for older saved credentials.
  const fields=[provider,1,tenant,mode,environment,version,enabled];
  if (autoTracking!==undefined) fields.push(autoTracking);
  return Buffer.from(JSON.stringify(fields));
}

function seal(tenant,mode,row,{apiKey,from}) {
  try {
    const iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',encryptionKey(true),iv);
    cipher.setAAD(identity(tenant,mode,row));
    const data=Buffer.concat([cipher.update(JSON.stringify({apiKey,from}),'utf8'),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64');
  } catch {
    fail('تعذّر تشفير مفتاح شركة الشحن. راجع مفتاح التشفير وصلاحيات مجلد البيانات.');
  }
}

function open(tenant,mode,row,code) {
  const raw=Buffer.from(row.sealed,'base64');
  const decipher=createDecipheriv('aes-256-gcm',encryptionKey(false),raw.subarray(0,12));
  decipher.setAAD(identity(tenant,mode,row));
  decipher.setAuthTag(raw.subarray(12,28));
  const data=JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)),decipher.final()]).toString('utf8'));
  if (fingerprint(data.apiKey)!==code) invalid();
  return data;
}

function keyFor(body,previous) {
  const {environment}=body;
  const apiKey=body.apiKey || (environment===previous.environment && previous.apiKey);
  const prefix=environment==='test'?'EZTK':environment==='production'?'EZAK':null;
  if (!prefix || typeof apiKey!=='string' || !apiKey.startsWith(prefix) ||
      apiKey.length<16 || apiKey.length>512 || /[\p{Cc}\p{Cf}\s:]/u.test(apiKey)) invalid();
  return apiKey;
}

function summaries(current) {
  const {environment,version,enabled,from,source,locked}=current;
  const details={provider,environment,from,...(current.autoTracking===true && {autoTracking:true})};
  const settings={...details,version,enabled,source,hasKey:!!current.apiKey,...(locked && {locked:true})};
  return {shippingSettings:settings,shippingConnection:enabled ? details : undefined};
}

async function verify(apiKey) {
  // Authenticate in either mode without creating a shipment or sending
  // addresses. Never retain or expose the provider's transaction history.
  try {
    const response=await globalThis.fetch('https://api.easypost.com/v2/shipments?page_size=1',{
      method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:'Basic '+Buffer.from(apiKey+':').toString('base64')},
    });
    await response.body?.cancel();
    if (response.status===200) return;
  } catch { /* report a stable local error for network failures */ }
  fail('تعذّر التحقق من اتصال شركة الشحن. راجع المفتاح وبيئة التشغيل.');
}

export function carrierSettingsStore({db,tenant,sessionRole,masters,datasetKey,audit,editedScopes}) {
  const scope=mode=>({...datasetKey(mode),kind});
  const log=(mode,actor,action,version)=>audit(mode,'master',actor,
    ['stock-carrier-settings:EasyPost',action,version].join(' · '));

  // Only the fingerprint is needed to reject cross-tenant reuse. Serialize
  // concurrent assignments of the same key on PostgreSQL too.
  async function distinct(mode,apiKey,lock=false) {
    const code=fingerprint(apiKey);
    if (lock) await lockTenant(db,'@shipping:'+code);
    let entries;
    try { entries=JSON.parse(process.env.FARM_SHIPPING_CONNECTIONS || '[]'); }
    catch { entries=[]; }
    if (Array.isArray(entries) && entries.some(r=>r?.mode===mode && r.provider===provider &&
      r.tenant!==tenant && r.apiKey===apiKey)) invalid();
    if (await masters.existsBy({kind,mode,code,tenant_id:Not(tenant)})) invalid();
    return code;
  }

  async function read(mode) {
    const stored=await masters.findOneBy(scope(mode));
    if (!stored) {
      const env=configured(tenant,mode);
      if (!env) return {source:'none',version:0,environment:'test',enabled:false};
      try {
        await distinct(mode,env.apiKey);
        return {...env,source:'environment',version:0,enabled:true};
      } catch {
        return {source:'environment',version:0,environment:env.environment,enabled:false,locked:true};
      }
    }
    // An encrypted row always takes precedence, even if decryption failed
    // or the farm disabled it. Never silently fall back to another key.
    const row=JSON.parse(stored.payload);
    const state={source:'farm',version:row.version,environment:row.environment,enabled:row.enabled,autoTracking:row.autoTracking};
    try {
      const fields=open(tenant,mode,row,stored.code);
      await distinct(mode,fields.apiKey);
      return {...state,provider,...fields};
    } catch {
      return {...state,enabled:false,locked:true};
    }
  }

  async function connection(mode) {
    const settings=await read(mode);
    if (settings.enabled) return settings;
  }

  async function automatic(mode) {
    if (mode!=='live') return;
    const config=await connection(mode);
    if (config?.autoTracking===true) return {environment:config.environment,version:config.version};
  }

  async function status(mode) {
    if (!['owner','accountant'].includes(sessionRole)) denied();
    const result=summaries(await read(mode));
    if (sessionRole!=='owner') delete result.shippingSettings;
    return result;
  }

  async function verified(mode,version,actor) {
    if (sessionRole!=='owner') denied();
    if ((await read(mode)).version!==version) fail('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.');
    await log(mode,actor,'test',version);
    return {verified:true};
  }

  async function update(mode,body,actor) {
    if (sessionRole!=='owner') denied();
    if (mode!=='live' || body?.provider!==provider || !Number.isSafeInteger(body.version) ||
        !['save','disable','test'].includes(body.action)) invalid();
    const previous=await read(mode);
    if (previous.version!==body.version) return null;
    const disable=body.action==='disable';
    if (disable && !previous.enabled) invalid();
    if (body.autoTracking!==undefined && typeof body.autoTracking!=='boolean') invalid();
    const autoTracking=(disable?previous.autoTracking:body.autoTracking ?? previous.autoTracking)===true;
    const environment=disable ? previous.environment : body.environment;
    const apiKey=disable ? previous.apiKey : keyFor(body,previous);
    const from=disable ? previous.from : address(body.from);
    if (Object.values(from).some(value=>value.includes(apiKey))) invalid();
    const code=await distinct(mode,apiKey,true);
    if (body.action==='test') {
      return async resume=>{
        await verify(apiKey);
        return resume((store,u)=>store.carrierSettings.verified(mode,body.version,u.username));
      };
    }
    if (!disable && environment==='production' && body.confirm!==true)
      fail('أكّد تفعيل الحجز الفعلي لدى شركة الشحن.');
    if (disable || environment!==previous.environment || apiKey!==previous.apiKey) {
      const shipments=await masters.find({
        where:{...datasetKey(mode),kind:'professional',code:Like('stock-shipment:%')},select:{payload:true},
      });
      for (const record of shipments) {
        const {external:ext}=JSON.parse(record.payload);
        if (!ext) continue;
        if ((pickupBusy(ext) || ['buying','refunding'].includes(ext.status)) &&
            (previous.apiKey || disable || environment!==ext.environment)) conflict();
        if ((ext.parcels ?? [ext]).some(pickupActive) &&
            (disable || environment!==ext.environment)) conflict();
        if (ext.status==='booked' && ext.trackingStatus!=='delivered' &&
            (disable || environment!==ext.environment)) conflict();
      }
    }
    const row={version:previous.version+1,environment,enabled:!disable,autoTracking};
    const sealed=seal(tenant,mode,row,{apiKey,from});
    // Both writes are inside the farm transaction under the tenant lock.
    await masters.delete(scope(mode));
    await masters.insert({...scope(mode),code,payload:JSON.stringify({...row,sealed})});
    await log(mode,actor,body.action,row.version);
    editedScopes.add(mode);
    return summaries({...row,source:'farm',apiKey,from}).shippingSettings;
  }
  return {status,connection,automatic,update,verified};
}
