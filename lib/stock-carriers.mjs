import { code, fail, scale } from './engine.mjs';
import { checkCarrierShipment } from './stock-shipping.mjs';
import { shippingCountries, requiresRegion } from '../public/shipping-countries.js';
import { customsDeclaration,easyPostCustoms } from './stock-customs.mjs';
import { pickupActive,pickupBusy,reconcilePickup } from './stock-pickups.mjs';
import { partyAddress } from '../public/stock-party-address.js';

const unavailable = () => fail('راجع إعدادات ربط شركة الشحن وبيئة التشغيل لهذه المزرعة.');
const invalid = () => fail('راجع عنوان الشحن وقياسات الطرود.');
const refused = () => fail('راجع عرض الشحن وحالة الحجز قبل المتابعة.');
const providerError = () => fail('تعذّر تأكيد استجابة شركة الشحن. حدّث حالة الشحنة قبل إعادة المحاولة.');
const changed = () => fail('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.');
const safeText = (s,max=120) => typeof s==='string' && s.trim() && s.length<=max && !/[\p{Cc}\p{Cf}]/u.test(s);
const requestTimeoutMs=15000;
const quoteLifetimeMs=30*60*1000;

export function address(row) {
  const result={};
  for (const key of ['name','street1','street2','city','state','zip','country','phone','email']) {
    if (['street2','state','zip','email'].includes(key) && (row?.[key]==null || row[key]==='')) continue;
    if (!safeText(row?.[key],key==='phone'?32:key==='email'?254:120)) invalid();
    result[key]=row[key].trim();
  }
  result.country=result.country.toUpperCase();
  if (!shippingCountries.has(result.country) || !/^[+() 0-9.-]{5,32}$/.test(result.phone) ||
      result.phone.replace(/\D/g,'').length<5 ||
      requiresRegion(result.country) && (!result.state || !result.zip) ||
      result.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(result.email)) invalid();
  return result;
}

export function configured(tenant,mode) {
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
    const from=address(c.from);
    if (Object.values(from).some(value=>value.includes(apiKey))) return;
    return {provider,environment,apiKey,from,...(c.autoTracking===true && {autoTracking:true})};
  } catch {
    return;
  }
}

// Safe state contains a sender preview but no credentials or account token.
export function shippingConnection(tenant,mode) {
  const config=configured(tenant,mode);
  if (!config) return;
  const {provider,environment,from}=config;
  return {provider,environment,from,...(config.autoTracking===true && {autoTracking:true})};
}

const currencyCodes=new Set(Intl.supportedValuesOf('currency'));
const id=(value,prefix)=>typeof value==='string' && value.startsWith(prefix+'_') && /^[a-zA-Z0-9_-]{5,128}$/.test(value);
function rate(row,shipmentIds,environment) {
  if (!id(row?.id,'rate') || !shipmentIds.includes(row.shipment_id) || (row.mode && row.mode!==environment) ||
      !safeText(row.carrier) || !safeText(row.service) || !currencyCodes.has(row.currency) ||
      typeof row.rate!=='string' || !/^\d{1,10}(?:\.\d{1,6})?$/.test(row.rate)) providerError();
  return {id:row.id,carrier:row.carrier,service:row.service,amount:row.rate,currency:row.currency,
    ...(Number.isSafeInteger(row.delivery_days) && row.delivery_days>=0 && {days:row.delivery_days})};
}
function url(value,kind='label') {
  if (!safeText(value,4096)) return;
  try {
    const link=new URL(value);
    if (link.protocol!=='https:' || link.username || link.password || link.port) return;
    if (kind==='tracking' ? link.hostname==='track.easypost.com' :
        ['easypost-files.s3.us-west-2.amazonaws.com','easypost-files.s3.amazonaws.com'].includes(link.hostname)
        && link.pathname.startsWith(kind==='form'?'/files/':'/files/postage_label/')) return link.href;
  } catch { /* Untrusted links must never reach the client. */ }
}
function parcel(raw,international) {
  const dimensions=Object.fromEntries(['length','width','height','weight'].map(key=>{
    const number=scale(raw?.[key],3,'الكمية',false,100000000);
    return [key,number/1000];
  }));
  if (international) dimensions.customs=customsDeclaration(raw.customs,dimensions);
  else if (raw.customs!==undefined) invalid();
  return dimensions;
}

function packageRequest(p) {
  // EasyPost dimensions use inches to one decimal place, weight uses oz.
  // Round up so a converted dimension never under-declares a package.
  const inches=cm=>Math.ceil(Math.round(cm*1000)/254)/10;
  return {parcel:{
    length:inches(p.length),width:inches(p.width),height:inches(p.height),
    weight:Math.ceil(p.weight*1000000/28.349523125)/1000,
  },...(p.customs && {customs_info:easyPostCustoms(p.customs)})};
}

function quoteRequest({from,address:to,parcel,parcels}) {
  const destinations={from_address:from,to_address:to};
  if (parcels) return {order:{...destinations,shipments:parcels.map(packageRequest)}};
  return {shipment:{...destinations,...packageRequest(parcel)}};
}

async function request(config,action,external) {
  const quote=action==='quote', sync=action==='sync';
  const multi=external.parcels && action!=='refund';
  const target=action==='refund' && external.refundTarget || external.shipmentId;
  const path=(multi?'orders':'shipments')+(quote?'':'/'+target+(sync?'':'/'+action));
  const body=quote?quoteRequest(external):action!=='buy'?undefined:multi?
    {carrier:external.selected.carrier,service:external.selected.service}:{rate:{id:external.selected.id}};
  // Fixed origin, no redirects, and a size limit on the decoded response.
  // Never pass remote error bodies, headers or request details to the user.
  try {
    const response=await globalThis.fetch('https://api.easypost.com/v2/'+path,{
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
      if ((size+=chunk.byteLength)>(multi?16:2)*1024*1024) providerError();
      chunks.push(chunk);
    }
    const raw=Buffer.concat(chunks).toString('utf8');
    const output=JSON.parse(raw);
    if (JSON.stringify(output).includes(config.apiKey)) providerError();
    if (!id(output?.id,multi?'order':'shp') || output.mode!==config.environment || (!quote && output.id!==target)) providerError();
    return {output};
  } catch {
    providerError();
  }
}

// EasyPost's Order owns the quote. Tracking, labels and refunds belong to
// its child shipments. Later replies need not preserve their initial order.
function shipments(external,output) {
  if (!external.parcels) return [output];
  const parts=output.shipments;
  if (!Array.isArray(parts) || parts.length!==external.parcels.length ||
      parts.some(p=>!id(p?.id,'shp') || p.mode!==external.environment)) providerError();
  const index=new Map(parts.map(p=>[p.id,p]));
  if (index.size!==parts.length) providerError();
  if (!external.shipmentId) return parts;
  return external.parcels.map(p=>index.get(p.shipmentId) || providerError());
}

function quoteResponse(external,output) {
  const parts=shipments(external,output);
  if (parts.some(p=>p.selected_rate || p.tracking_code || p.postage_label || p.refund_status) ||
      !Array.isArray(output.rates) || output.rates.length>500) providerError();
  if (!output.rates.length) fail('لم تقدّم شركات الشحن أسعارًا لهذا المسار والطرد.');
  const ids=parts.map(p=>p.id);
  const rates=output.rates.map(r=>rate(r,[output.id,...ids],external.environment));
  if (new Set(rates.map(r=>r.id)).size!==rates.length) providerError();
  const result={...external,status:'quoted',shipmentId:output.id,rates,quotedAt:new Date().toISOString()};
  if (external.parcels) {
    // Order purchases take only a carrier and service, never a rate ID.
    // Fail closed when that pair cannot uniquely identify the chosen price.
    if (new Set(rates.map(r=>JSON.stringify([r.carrier,r.service]))).size!==rates.length) providerError();
    result.parcels=external.parcels.map((p,i)=>({...p,shipmentId:ids[i]}));
  }
  return result;
}

const trackingStates=new Set(['unknown','pre_transit','in_transit','out_for_delivery','delivered',
  'available_for_pickup','return_to_sender','failure','cancelled','error']);
function timestamp(value) {
  if (!safeText(value,40) || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value)) return;
  const ms=Date.parse(value);
  if (Number.isFinite(ms)) return new Date(ms).toISOString();
}
function scan(detail) {
  const at=timestamp(detail?.datetime);
  if (!at || !trackingStates.has(detail.status)) return [];
  const location=detail.tracking_location;
  const place=[location?.city,location?.state,location?.country].filter(v=>safeText(v,80)).join(' · ');
  return [{at,status:detail.status,place,message:safeText(detail.message,256)?detail.message:''}];
}

// Keep a bounded, display-only projection. Order responses can lag individual
// parcels. Ignore older scans and never roll back a confirmed delivery.
function trackingSnapshot(prior,output,environment) {
  const tracker=output.tracker;
  if ((tracker?.id && (!id(tracker.id,'trk') || prior.trackerId && tracker.id!==prior.trackerId)) ||
      (tracker?.mode && tracker.mode!==environment)) providerError();
  const updated=timestamp(tracker?.updated_at);
  const state=tracker?.status || output.status;
  if (updated && prior.trackerUpdatedAt && updated<prior.trackerUpdatedAt ||
      prior.trackingStatus==='delivered' && state!=='delivered') return {};
  const status=trackingStates.has(state) && state!=='unknown'?state:prior.trackingStatus || 'unknown';
  const eta=timestamp(tracker?.est_delivery_date);
  const scans=Array.isArray(tracker?.tracking_details)?tracker.tracking_details.flatMap(scan)
    .sort((a,b)=>b.at.localeCompare(a.at)).slice(0,20):[];
  return {trackingStatus:status,
    ...(tracker?.id && {trackerId:tracker.id}),
    ...(updated && {trackerUpdatedAt:updated}),
    ...(scans.length && {trackingDetails:scans}),
    ...(safeText(tracker?.signed_by) && {signedBy:tracker.signed_by}),
    ...(eta && {estimatedDelivery:eta}),
    ...(tracker && Object.hasOwn(tracker,'public_url') && {trackingUrl:url(tracker.public_url,'tracking')})};
}

function labelResponse(external,prior,output,settled) {
  const selected=rate(output.selected_rate,[output.id],external.environment);
  const tracking=output.tracking_code, tracker=output.tracker;
  if ((!external.parcels && selected.id!==external.selected.id) || selected.currency!==external.selected.currency ||
      selected.carrier!==external.selected.carrier || selected.service!==external.selected.service ||
      !safeText(tracking,160) || (prior.tracking && prior.tracking!==tracking) ||
      (tracker?.tracking_code && tracker.tracking_code!==tracking) ||
      (tracker?.shipment_id && tracker.shipment_id!==output.id)) providerError();
  const refundStatus=output.refund_status || '';
  if (!['','submitted','refunded','rejected'].includes(refundStatus)) providerError();
  // An eventual-consistency delay must never restore an already refunded label.
  if (prior.status==='refunded') return prior;
  const status=refundStatus==='refunded'?'refunded':refundStatus==='submitted' ||
    (!refundStatus && prior.status==='refunding' && !(settled && output.refund_status===null))?'refunding':'booked';
  const forms=status==='booked' && Array.isArray(output.forms)?output.forms.slice(0,10).flatMap(form=>{
    const href=url(form?.form_url,'form');
    return href && safeText(form.form_type,64)?[{type:form.form_type,url:href}]:[];
  }):[];
  return reconcilePickup({...prior,selected,tracking,status,refundStatus,forms,
    labelUrl:status==='booked'?url(output.postage_label?.label_url):undefined,
    ...trackingSnapshot(prior,output,external.environment)});
}

function aggregate(external,parcels) {
  const remaining=parcels.filter(p=>p.status!=='refunded');
  const status=!remaining.length?'refunded':remaining.some(p=>p.status==='refunding')?'refunding':'booked';
  const trackingStatus=remaining.every(p=>p.trackingStatus===remaining[0].trackingStatus)?
    remaining[0]?.trackingStatus:'partial';
  const {refundTarget,...rest}=external;
  return {...rest,parcels,status,tracking:remaining[0]?.tracking,trackingStatus};
}

function bookingResponse(external,output,action) {
  // A lost purchase reply can only safely be retried after the provider
  // confirms all labels are absent, beyond the original request window.
  const settled=action==='sync' && Date.now()-Date.parse(external.requestedAt)>4*requestTimeoutMs;
  if (external.parcels && action==='refund') {
    return aggregate(external,external.parcels.map(p=>p.shipmentId===external.refundTarget?
      labelResponse(external,p,output,false):p));
  }
  const parts=shipments(external,output);
  if (settled && external.status==='buying' && parts.every(p=>p.selected_rate===null && p.tracking_code===null &&
      p.postage_label===null && p.refund_status===null)) {
    const {selected,requestedAt,...prior}=external;
    return {...quoteResponse(prior,output),quotedAt:prior.quotedAt};
  }
  if (!external.parcels) return labelResponse(external,external,output,settled);
  return aggregate(external,external.parcels.map((p,i)=>labelResponse(external,p,parts[i],settled)));
}

function prepare(config,row,body) {
  const {provider,environment}=config;
  const from=row.pickupParty?address(partyAddress(row.pickupParty)):config.from;
  const {action}=body;
  const ext=row.external;
  if (action==='quote') {
    if (ext && !['quoted','refunded'].includes(ext.status)) refused();
    const recipient=partyAddress(row.deliveryParty);
    const to=address(body.address ?? recipient);
    if (recipient && JSON.stringify(address(recipient))!==JSON.stringify(to))
      fail('عنوان الشحن لا يطابق بيانات الطرف المحفوظة في الشحنة.');
    if (row.destinationCountry && to.country!==row.destinationCountry)
      fail('دولة عنوان المستلم لا تطابق دولة وجهة الشحنة.');
    if (body.parcels!==undefined && body.parcel!==undefined) invalid();
    const raw=body.parcels===undefined?[body.parcel]:body.parcels;
    if (!Array.isArray(raw) || !raw.length || raw.length>100) invalid();
    const parcels=raw.map(p=>parcel(p,from.country!==to.country));
    if (row.shipmentType && parcels.some(p=>p.customs &&
        (p.customs.contentsType==='documents')!==(row.shipmentType==='documents')))
      fail('نوع البيان الجمركي لا يطابق نوع الشحنة.');
    if (new Set(parcels.map(p=>p.customs?.currency)).size!==1) invalid();
    return {provider,environment,from,address:to,connectionVersion:config.version ?? 0,
      ...(parcels.length===1?{parcel:parcels[0]}:{parcels}),priorCarrier:row.carrier,priorTracking:row.tracking};
  }
  if (ext?.provider!==provider || ext.environment!==environment || !id(ext.shipmentId,ext.parcels?'order':'shp')) unavailable();
  if (action==='buy' && body.confirm===true && ext.status==='quoted') {
    const selected=ext.rates.find(r=>r.id===body.rateId);
    const age=Date.now()-Date.parse(ext.quotedAt);
    if (!selected || JSON.stringify(ext.from)!==JSON.stringify(from) ||
        (ext.connectionVersion ?? 0)!==(config.version ?? 0) ||
        !Number.isFinite(age) || age<0 || age>quoteLifetimeMs) refused();
    return {...ext,status:'buying',selected,requestedAt:new Date().toISOString()};
  }
  if (pickupBusy(ext)) refused();
  if (action==='refund' && body.confirm===true && ext.status==='booked') {
    const target=ext.parcels?ext.parcels.find(p=>p.shipmentId===body.shipmentId):ext;
    if (target?.status!=='booked' || pickupActive(target) || !id(target.shipmentId,'shp') ||
        (body.shipmentId!==undefined && body.shipmentId!==target.shipmentId) ||
        ['in_transit','out_for_delivery','delivered','available_for_pickup','return_to_sender'].includes(target.trackingStatus)) refused();
    const pending={...ext,status:'refunding',labelUrl:undefined,forms:[],requestedAt:new Date().toISOString()};
    if (ext.parcels) {
      pending.refundTarget=target.shipmentId;
      pending.parcels=ext.parcels.map(p=>p===target?{...p,status:'refunding',labelUrl:undefined,forms:[]}:p);
    }
    return pending;
  }
  if (action==='sync' && ['buying','booked','refunding'].includes(ext.status)) return ext;
  refused();
}

export function stockCarrierStore({tenant,load,ledger,write,connection=mode=>configured(tenant,mode)}) {
  const find=(data,key)=>data.professional.find(r=>r.kind==='stock-shipment' && r.code===key);

  // Reserve only irreversible operations. A second click cannot buy a second
  // label, and a lost response leaves the original provider ID for GET sync.
  async function begin(mode,body,actor) {
    const config=await connection(mode);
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
      const next=action==='quote'?quoteResponse(external,output):bookingResponse(external,output,action);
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
