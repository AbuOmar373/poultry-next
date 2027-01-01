import { code, fail, scale } from './engine.mjs';
import { checkCarrierShipment } from './stock-shipping.mjs';

const unavailable = () => fail('راجع إعدادات ربط شركة الشحن وبيئة التشغيل لهذه المزرعة.');
const invalid = () => fail('راجع عنوان الشحن المحلي وقياسات الطرد.');
const refused = () => fail('راجع عرض الشحن وحالة الحجز قبل المتابعة.');
const providerError = () => fail('تعذّر تأكيد استجابة شركة الشحن. حدّث حالة الشحنة قبل إعادة المحاولة.');
const changed = () => fail('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.');
const safeText = (s,max=120) => typeof s==='string' && s.trim() && s.length<=max && !/[\p{Cc}\p{Cf}]/u.test(s);
const requestTimeoutMs=15000;
const quoteLifetimeMs=30*60*1000;

function address(row) {
  const result={};
  for (const key of ['name','street1','city','state','zip','country','phone']) {
    if (!safeText(row?.[key],key==='phone'?32:120)) invalid();
    result[key]=row[key].trim();
  }
  result.country=result.country.toUpperCase();
  if (!/^[A-Z]{2}$/.test(result.country) || !/^[+() 0-9.-]{5,32}$/.test(result.phone)) invalid();
  return result;
}

function configured(tenant,mode) {
  if (!tenant || mode!=='live') return;
  try {
    const settings=JSON.parse(process.env.FARM_SHIPPING_CONNECTIONS || '[]');
    if (!Array.isArray(settings)) return;
    const entries=settings.filter(c=>c?.mode==='live' && c.provider==='easypost');
    const matches=entries.filter(c=>c.tenant===tenant);
    if (matches.length!==1) return;
    const [c]=matches;
    const {provider,environment,apiKey}=c;
    const prefix=environment==='test'?'EZTK':environment==='production'?'EZAK':null;
    if (!prefix || !safeText(apiKey,512) || !apiKey.startsWith(prefix) || apiKey.length<16 ||
        /[\s:]/.test(apiKey) || entries.some(r=>r!==c && r.apiKey===apiKey)) return;
    return {provider,environment,apiKey,from:address(c.from)};
  } catch {
    return;
  }
}

// Safe state contains a sender preview but no credentials or account token.
export function shippingConnection(tenant,mode) {
  const config=configured(tenant,mode);
  if (!config) return;
  const {provider,environment,from}=config;
  return {provider,environment,from};
}

const currencyCodes=new Set(Intl.supportedValuesOf('currency'));
const id=(value,prefix)=>typeof value==='string' && value.startsWith(prefix+'_') && /^[a-zA-Z0-9_-]{5,128}$/.test(value);
function rate(row,shipmentId,environment) {
  if (!id(row?.id,'rate') || row.shipment_id!==shipmentId || (row.mode && row.mode!==environment) ||
      !safeText(row.carrier) || !safeText(row.service) || !currencyCodes.has(row.currency) ||
      typeof row.rate!=='string' || !/^\d{1,10}(?:\.\d{1,6})?$/.test(row.rate)) providerError();
  return {id:row.id,carrier:row.carrier,service:row.service,amount:row.rate,currency:row.currency,
    ...(Number.isSafeInteger(row.delivery_days) && row.delivery_days>=0 && {days:row.delivery_days})};
}
function url(value,tracking=false) {
  if (!safeText(value,4096)) return;
  try {
    const link=new URL(value);
    if (link.protocol!=='https:' || link.username || link.password || link.port) return;
    if (tracking ? link.hostname==='track.easypost.com' :
        ['easypost-files.s3.us-west-2.amazonaws.com','easypost-files.s3.amazonaws.com'].includes(link.hostname)
        && link.pathname.startsWith('/files/postage_label/')) return link.href;
  } catch { /* Untrusted links must never reach the client. */ }
}
function parcel(raw) {
  return Object.fromEntries(['length','width','height','weight'].map(key=>{
    const number=scale(raw?.[key],3,'الكمية',false,100000000);
    return [key,number/1000];
  }));
}

function quoteRequest({from,address:to,parcel:p}) {
  // EasyPost dimensions use inches to one decimal place, weight uses oz.
  // Round up so a converted dimension never under-declares a package.
  const inches=cm=>Math.ceil(Math.round(cm*1000)/254)/10;
  return {shipment:{from_address:from,to_address:to,parcel:{
    length:inches(p.length),width:inches(p.width),height:inches(p.height),
    weight:Math.ceil(p.weight*1000000/28.349523125)/1000,
  }}};
}

async function request(config,action,external) {
  const quote=action==='quote', sync=action==='sync';
  const path=quote?'':'/'+external.shipmentId+(sync?'':'/'+action);
  const body=quote?quoteRequest(external):action==='buy'?{rate:{id:external.selected.id}}:undefined;
  // Fixed origin, no redirects, and a size limit on the decoded response.
  // Never pass remote error bodies, headers or request details to the user.
  try {
    const response=await globalThis.fetch('https://api.easypost.com/v2/shipments'+path,{
      method:sync?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(requestTimeoutMs),
      headers:{Authorization:'Basic '+Buffer.from(config.apiKey+':').toString('base64'),'Content-Type':'application/json'},
      ...(body && {body:JSON.stringify(body)}),
    });
    if (!response.ok) {
      await response.body?.cancel();
      // A definitive client rejection can release the booking lock. Timeouts,
      // rate limits, conflicts and server errors require reconciliation.
      if ([400,401,403,422].includes(response.status)) return {rejected:true};
      providerError();
    }
    let size=0;
    const chunks=[];
    for await (const chunk of response.body) {
      if ((size+=chunk.byteLength)>2*1024*1024) providerError();
      chunks.push(chunk);
    }
    const raw=Buffer.concat(chunks).toString('utf8');
    const output=JSON.parse(raw);
    if (JSON.stringify(output).includes(config.apiKey)) providerError();
    if (!id(output?.id,'shp') || output.mode!==config.environment || (!quote && output.id!==external.shipmentId)) providerError();
    return {output};
  } catch {
    providerError();
  }
}

function quoteResponse(external,output) {
  if (output.selected_rate || output.tracking_code || !Array.isArray(output.rates) || output.rates.length>500) providerError();
  if (!output.rates.length) fail('لم تقدّم شركات الشحن أسعارًا لهذا المسار والطرد.');
  const rates=output.rates.map(r=>rate(r,output.id,external.environment));
  if (new Set(rates.map(r=>r.id)).size!==rates.length) providerError();
  return {...external,status:'quoted',shipmentId:output.id,rates,quotedAt:new Date().toISOString()};
}

function bookingResponse(external,output,sync) {
  // Reconcile a lost reply only against the stored shipment URL. A GET
  // can resolve a committed purchase immediately. For a negative result,
  // wait past the request window and require explicit, consistent fields.
  const settled=sync && Date.now()-Date.parse(external.requestedAt)>4*requestTimeoutMs;
  if (settled && external.status==='buying' && output.selected_rate===null && output.tracking_code===null &&
      output.postage_label===null && output.refund_status===null) {
    const {selected,requestedAt,...prior}=external;
    return {...quoteResponse(prior,output),quotedAt:prior.quotedAt};
  }
  const selected=rate(output.selected_rate,output.id,output.mode);
  const tracking=output.tracking_code, tracker=output.tracker;
  if (selected.id!==external.selected.id || selected.currency!==external.selected.currency ||
      selected.carrier!==external.selected.carrier || selected.service!==external.selected.service ||
      !safeText(tracking,160) || (external.tracking && external.tracking!==tracking) ||
      (tracker?.tracking_code && tracker.tracking_code!==tracking) ||
      (tracker?.shipment_id && tracker.shipment_id!==output.id)) providerError();
  const refundStatus=output.refund_status || '';
  if (!['','submitted','refunded','rejected'].includes(refundStatus)) providerError();
  const status=refundStatus==='refunded'?'refunded':refundStatus==='submitted' ||
    (!refundStatus && external.status==='refunding' && !(settled && output.refund_status===null))?'refunding':'booked';
  const trackingStatus=tracker?.status || output.status;
  return {...external,selected,tracking,status,refundStatus,
    labelUrl:status==='booked'?url(output.postage_label?.label_url):undefined,
    trackingUrl:url(tracker?.public_url,true),
    trackingStatus:safeText(trackingStatus,48)?trackingStatus:'unknown'};
}

function prepare(config,row,body) {
  const {provider,environment,from}=config;
  const {action}=body;
  const ext=row.external;
  if (action==='quote') {
    if (ext && !['quoted','refunded'].includes(ext.status)) refused();
    const to=address(body.address);
    if (from.country!==to.country) invalid();
    return {provider,environment,from,address:to,parcel:parcel(body.parcel),priorCarrier:row.carrier,priorTracking:row.tracking};
  }
  if (ext?.provider!==provider || ext.environment!==environment || !id(ext.shipmentId,'shp')) unavailable();
  if (action==='buy' && body.confirm===true && ext.status==='quoted') {
    const selected=ext.rates.find(r=>r.id===body.rateId);
    const age=Date.now()-Date.parse(ext.quotedAt);
    if (!selected || JSON.stringify(ext.from)!==JSON.stringify(from) ||
        !Number.isFinite(age) || age<0 || age>quoteLifetimeMs) refused();
    return {...ext,status:'buying',selected,requestedAt:new Date().toISOString()};
  }
  if (action==='refund' && body.confirm===true && ext.status==='booked') {
    if (['in_transit','out_for_delivery','delivered','available_for_pickup','return_to_sender'].includes(ext.trackingStatus)) refused();
    return {...ext,status:'refunding',labelUrl:undefined,requestedAt:new Date().toISOString()};
  }
  if (action==='sync' && ['buying','booked','refunding'].includes(ext.status)) return ext;
  refused();
}

export function stockCarrierStore({tenant,load,ledger,write}) {
  const find=(data,key)=>data.professional.find(r=>r.kind==='stock-shipment' && r.code===key);

  // Reserve only irreversible operations. A second click cannot buy a second
  // label, and a lost response leaves the original provider ID for GET sync.
  async function begin(mode,body,actor) {
    const config=configured(tenant,mode);
    if (!config || body.provider!==config.provider || body.environment!==config.environment) unavailable();
    const data=await load(mode);
    const row=find(data,code(body.code));
    if (!row || row.version!==body.version) return null;
    const {action}=body;
    checkCarrierShipment(data,row,()=>ledger(data),action);
    const external=prepare(config,row,body);
    const reserve=action==='buy' || action==='refund';
    const base=reserve?await write(mode,row,external,actor,external.status):row;
    // The Nest transaction boundary runs this job only after commit, then
    // checks the session and role again in a fresh tenant transaction.
    return async resume=>{
      const {output,rejected}=await request(config,action,external);
      if (rejected) {
        if (reserve) await resume((store,u)=>store.carriers.finish(mode,base,row.external,u.username,'rejected'));
        providerError();
      }
      const next=action==='quote'?quoteResponse(external,output):bookingResponse(external,output,action==='sync');
      return resume((store,u)=>store.carriers.finish(mode,base,next,u.username,action));
    };
  }
  async function finish(mode,base,external,actor,action) {
    const data=await load(mode);
    const row=find(data,base.code);
    if (!row || row.version!==base.version) changed();
    checkCarrierShipment(data,row,()=>ledger(data),action==='buy'?'sync':action);
    return write(mode,row,external,actor,action);
  }
  return {begin,finish};
}
