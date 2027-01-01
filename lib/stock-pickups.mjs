import { code, fail } from './engine.mjs';
import { checkCarrierShipment } from './stock-shipping.mjs';

const invalid=()=>fail('راجع حالة الشحنة والطرد وموعد الاستلام لدى الناقل.');
const invalidTime=()=>fail('راجع تاريخ الاستلام ووقت البداية والنهاية والمنطقة الزمنية.');
const unavailable=()=>fail('راجع إعدادات ربط شركة الشحن وبيئة التشغيل لهذه المزرعة.');
const remoteError=()=>fail('تعذّر تأكيد استجابة الناقل. حدّث حالة موعد الاستلام قبل إعادة المحاولة.');
const changed=()=>fail('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.');
const safe=(v,max=120)=>typeof v==='string' && v.trim() && v.length<=max && !/[\p{Cc}\p{Cf}]/u.test(v);
const id=(v,prefix)=>typeof v==='string' && v.startsWith(prefix+'_') && v.length<=128 &&
  /^[A-Za-z0-9_-]+$/.test(v) && v.length>prefix.length+1;
const currencies=new Set(Intl.supportedValuesOf('currency'));
const requestTimeout=15000;
const quoteLifetime=30*60*1000;
const now=()=>new Date(Date.now()).toISOString();
const pending=p=>['buying','canceling'].includes(p?.pickup?.status);

export const pickupBusy=ext=>(ext?.parcels ?? [ext]).some(pending);
export const pickupActive=piece=>pending(piece) || piece?.pickup?.status==='scheduled';

// A sibling label's refund can take several days. Keep existing appointments
// manageable once that POST has committed or its request window has passed.
export function pickupAccessible(ext) {
  if (ext?.status==='booked') return true;
  if (ext?.status!=='refunding' || !ext.parcels?.length) return false;
  return Date.now()-Date.parse(ext.requestedAt)>=4*requestTimeout ||
    ext.parcels.every(p=>p.status!=='refunding' || p.refundStatus==='submitted');
}

// Tracking supplies the completion signal: EasyPost's pickup endpoint itself
// only has unknown, scheduled and canceled states.
export function reconcilePickup(piece) {
  if (piece?.pickup?.status!=='scheduled' ||
      !['in_transit','out_for_delivery','available_for_pickup','delivered','return_to_sender'].includes(piece.trackingStatus))
    return piece;
  return {...piece,pickup:{...piece.pickup,status:'completed',updatedAt:now()}};
}

// Resolve wall time at the pickup address. Checking offsets on both sides of
// the requested date rejects skipped and ambiguous local times at DST changes.
function appointment({pickupDate,pickupFrom,pickupTo,timeZone}) {
  const clock=v=>typeof v==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
  if (typeof pickupDate!=='string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(pickupDate) ||
      !clock(pickupFrom) || !clock(pickupTo) || pickupFrom>=pickupTo ||
      !safe(timeZone,80) || !/^[A-Za-z][A-Za-z0-9/_+-]*$/.test(timeZone)) invalidTime();
  let formatter;
  try {
    formatter=new Intl.DateTimeFormat('en-US',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',
      hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  } catch { invalidTime(); }
  function wall(ms) {
    const p=Object.fromEntries(formatter.formatToParts(ms).map(({type,value})=>[type,value]));
    return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute);
  }
  function instant(local) {
    const str=pickupDate+'T'+local+':00.000Z';
    const naive=Date.parse(str);
    if (!Number.isFinite(naive) || new Date(naive).toISOString()!==str) invalidTime();
    const offsets=new Set([naive-86400000,naive,naive+86400000].map(t=>wall(t)-t));
    const matches=[...offsets].map(d=>naive-d).filter(t=>wall(t)===naive);
    if (matches.length!==1) invalidTime();
    return matches[0];
  }
  const from=instant(pickupFrom),to=instant(pickupTo);
  if (from<=Date.now() || from>=to) invalidTime();
  return {pickupDate,pickupFrom,pickupTo,timeZone,from:new Date(from).toISOString(),to:new Date(to).toISOString()};
}

function prepare(config,ext,part,body) {
  const {action}=body;
  const previous=part.pickup;
  if (action==='sync') {
    if (!pickupActive(part) || !id(previous.pickupId,'pickup')) invalid();
    return previous;
  }
  if (action==='cancel') {
    if (body.confirm!==true || previous?.status!=='scheduled' || !id(previous.pickupId,'pickup')) invalid();
    return {...previous,status:'canceling',requestedAt:now()};
  }
  if (!['pre_transit','unknown',undefined].includes(part.trackingStatus) || pickupActive(part)) invalid();
  if (action==='quote') {
    if (previous && !['quoted','canceled'].includes(previous.status)) invalid();
    if (body.instructions!==undefined && body.instructions!=='' && !safe(body.instructions,255) ||
        body.isAccountAddress!==undefined && typeof body.isAccountAddress!=='boolean') invalid();
    const instructions=body.instructions?.trim() ?? '';
    if (instructions.includes(config.apiKey)) invalid();
    return {...appointment(body),instructions,isAccountAddress:body.isAccountAddress ?? false,
      connectionVersion:config.version ?? 0,shipmentId:part.shipmentId};
  }
  if (action!=='buy' || previous?.status!=='quoted' || body.confirm!==true ||
      !id(previous.pickupId,'pickup') || previous.shipmentId!==part.shipmentId) invalid();
  const selected=previous.rates.find(r=>r.id===body.rateId);
  if (!selected || selected.carrier.toLowerCase()!==ext.selected.carrier.toLowerCase()) invalid();
  const age=Date.now()-Date.parse(previous.quotedAt);
  if (previous.connectionVersion!==(config.version ?? 0) || !Number.isFinite(age) || age<0 ||
      age>=quoteLifetime || Date.parse(previous.from)<=Date.now())
    fail('لم يعد عرض الاستلام ساريًا. اطلب عرضًا جديدًا.');
  return {...previous,selected,status:'buying',requestedAt:now()};
}

function update(ext,part,pickup) {
  if (pickup===part.pickup) return ext;
  const target={...part,pickup:{...pickup,updatedAt:now()}};
  if (!ext.parcels) return target;
  return {...ext,parcels:ext.parcels.map(p=>p===part?target:p)};
}

async function request(config,ext,pickup,action) {
  const quote=action==='quote', sync=action==='sync';
  const path=quote?'':'/'+pickup.pickupId+(sync?'':'/'+action);
  const body=quote?{pickup:{shipment:pickup.shipmentId,address:ext.from,
    min_datetime:pickup.from,max_datetime:pickup.to,is_account_address:pickup.isAccountAddress,
    instructions:pickup.instructions}}:action==='buy'?
    {carrier:pickup.selected.carrier,service:pickup.selected.service}:undefined;
  try {
    const response=await globalThis.fetch('https://api.easypost.com/v2/pickups'+path,{
      method:sync?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(requestTimeout),
      headers:{Authorization:'Basic '+Buffer.from(config.apiKey+':').toString('base64'),'Content-Type':'application/json'},
      ...(body && {body:JSON.stringify(body)}),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if ([400,401,403,422].includes(response.status)) return {rejected:true};
      remoteError();
    }
    let size=0;
    const chunks=[];
    for await (const chunk of response.body) {
      if ((size+=chunk.byteLength)>1024*1024) remoteError();
      chunks.push(chunk);
    }
    const output=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (JSON.stringify(output).includes(config.apiKey) || output?.mode!==config.environment ||
        !id(output?.id,'pickup') || (!quote && output.id!==pickup.pickupId) ||
        output.shipment_id!=null && output.shipment_id!==pickup.shipmentId ||
        output.shipment!=null && (output.shipment.id ?? output.shipment)!==pickup.shipmentId) remoteError();
    for (const [field,instant] of [['min_datetime',pickup.from],['max_datetime',pickup.to]]) {
      if (output[field]!=null && Date.parse(output[field])!==Date.parse(instant)) remoteError();
    }
    return {output};
  } catch { remoteError(); }
}

function pickupRates(ext,output) {
  if (!Array.isArray(output.pickup_rates) || output.pickup_rates.length>500) remoteError();
  // The buy endpoint accepts the carrier and service pair, not an arbitrary
  // amount. Only offer rates for the label carrier with an unambiguous pair.
  const rates=[],pairs=new Set(),ids=new Set();
  for (const r of output.pickup_rates) {
    if (!id(r?.id,'pickuprate') || ids.has(r.id) || r.pickup_id!==output.id ||
        (r.mode!=null && r.mode!==ext.environment) || !safe(r.carrier) || !safe(r.service) ||
        !currencies.has(r.currency) || typeof r.rate!=='string' || !/^\d{1,10}(?:\.\d{1,6})?$/.test(r.rate)) remoteError();
    ids.add(r.id);
    if (r.carrier.toLowerCase()!==ext.selected.carrier.toLowerCase()) continue;
    const pair=r.service.trim().toLowerCase();
    if (pairs.has(pair)) remoteError();
    pairs.add(pair);
    rates.push({id:r.id,carrier:r.carrier,service:r.service,amount:r.rate,currency:r.currency});
  }
  return rates;
}

function quoteResult(ext,pickup,output) {
  if (output.status!=='unknown' || output.confirmation!=null) remoteError();
  const rates=pickupRates(ext,output);
  if (!rates.length) fail('لم يقدّم ناقل الشحنة عروض استلام لهذا الموعد والعنوان.');
  return {...pickup,status:'quoted',pickupId:output.id,rates,quotedAt:now()};
}

function bookingResult(ext,pickup,output,action) {
  const {status,confirmation}=output;
  const settled=action==='sync' && Date.now()-Date.parse(pickup.requestedAt)>=4*requestTimeout;
  // A missing confirmation alone is not proof that the POST failed. Wait
  // for the full, unchanged unpurchased quote before permitting a retry.
  if (settled && pickup.status==='buying' && status==='unknown' && confirmation===null &&
      output.min_datetime && output.max_datetime) {
    const {selected,requestedAt,...prior}=pickup;
    const refreshed=quoteResult(ext,prior,output);
    const rates=new Map(refreshed.rates.map(r=>[r.id,r]));
    if (rates.size!==prior.rates.length ||
        prior.rates.some(r=>JSON.stringify(rates.get(r.id))!==JSON.stringify(r))) remoteError();
    return {...prior,status:'quoted'};
  }
  if (!['scheduled','canceled'].includes(status) ||
      (action==='cancel' && status!=='canceled') || (action==='buy' && status!=='scheduled')) remoteError();
  if (status==='scheduled' && !safe(confirmation,160)) remoteError();
  if (confirmation!=null && (!safe(confirmation,160) ||
      (pickup.confirmation && pickup.confirmation!==confirmation))) remoteError();
  if (status==='scheduled' && output.pickup_rates!==undefined) {
    const rate=pickupRates(ext,output).find(r=>r.id===pickup.selected?.id);
    if (!rate || rate.carrier!==pickup.selected.carrier || rate.service!==pickup.selected.service ||
        rate.amount!==pickup.selected.amount || rate.currency!==pickup.selected.currency) remoteError();
  }
  // A stale read while cancellation is in flight must not allow a second POST.
  if (status==='scheduled' && pickup.status==='canceling' && !settled) remoteError();
  if (status===pickup.status && confirmation===pickup.confirmation) return pickup;
  return {...pickup,status,...(confirmation && {confirmation})};
}

export function stockPickupStore({load,ledger,connection,write}) {
  const find=(data,key)=>data.professional.find(r=>r.kind==='stock-shipment' && r.code===key);
  async function begin(mode,body,actor) {
    const config=await connection(mode);
    if (mode!=='live' || !config || body?.provider!==config.provider || body.environment!==config.environment) unavailable();
    const data=await load(mode);
    const row=find(data,code(body.code));
    if (!row || row.version!==body.version) return null;
    const ext=row.external;
    const {action,shipmentId}=body;
    if (row.pickupType==='self' || !pickupAccessible(ext) || (ext.status==='refunding' && !['sync','cancel'].includes(action)) ||
        ext.provider!==config.provider || ext.environment!==config.environment ||
        !ext.from || !ext.selected?.carrier) invalid();
    const part=ext.parcels?ext.parcels.find(p=>p.shipmentId===shipmentId):ext;
    if (part?.status!=='booked' || !id(part.shipmentId,'shp') || !part.tracking ||
        (shipmentId!==undefined && shipmentId!==part.shipmentId) ||
        (pickupBusy(ext) && !(pending(part) && action==='sync'))) invalid();
    checkCarrierShipment(data,row,()=>ledger(data),action);
    const pickup=prepare(config,ext,part,body);
    if (action==='quote' && pickup.pickupDate<row.date) invalidTime();
    const reserve=action==='buy' || action==='cancel';
    const base=reserve?await write(mode,row,update(ext,part,pickup),actor,'pickup'+pickup.status):row;
    // The farm transaction commits this reservation before the network call.
    // A timeout or malformed response leaves the reservation for GET recovery.
    return async resume=>{
      const {output,rejected}=await request(config,ext,pickup,action);
      if (rejected) {
        if (reserve) await resume((store,u)=>store.pickups.finish(mode,base,ext,u.username,'pickuprejected'));
        remoteError();
      }
      const next=action==='quote'?quoteResult(ext,pickup,output):bookingResult(ext,pickup,output,action);
      return resume((store,u)=>store.pickups.finish(mode,base,update(ext,part,next),u.username,'pickup'+action));
    };
  }
  async function finish(mode,base,external,actor,action) {
    const data=await load(mode);
    const row=find(data,base.code);
    if (!row || row.version!==base.version) changed();
    checkCarrierShipment(data,row,()=>ledger(data),'sync');
    return write(mode,row,external,actor,action);
  }
  return {begin,finish};
}
