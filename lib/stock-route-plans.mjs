import {randomUUID} from 'node:crypto';
import {code,fail} from './engine.mjs';
import {validateInvoiceDate} from './sales-bulk.mjs';
import {routeInput,planRoute} from '../public/delivery-route.js';

const invalid=()=>fail('راجع محطات الرحلة وإحداثياتها وموعد الانطلاق.');
const stale=()=>fail('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.');
const unavailable=()=>fail('تعذّر حساب مسافات الطرق. راجع خدمة الطرق أو اختر التقدير المحلي.');
const expired=()=>fail('تغيّرت بيانات المسار أو انتهت مهلة المعاينة. أعد حساب المسار.');
const kind='shippingRoutePreview';
const routeAge=15*60_000;

// Only the server operator can choose the OSRM service. Never accept a host,
// path or credentials from an inventory document or an HTTP request.
function router() {
  try {
    const url=new URL(process.env.FARM_ROUTING_OSRM_URL);
    if (url.username || url.password || url.search || url.hash) return;
    if (url.protocol!=='https:' && !(url.protocol==='http:' &&
        ['localhost','127.0.0.1','[::1]','osrm'].includes(url.hostname))) return;
    return url.href.replace(/\/+$/,'');
  } catch { return; }
}
export function roadRouting() { return !!router(); }

async function matrix(host,input) {
  // OSRM Table service takes longitude first and returns metres and seconds.
  const points=[input.origin,...input.stops].map(p=>p.lng.toFixed(6)+','+p.lat.toFixed(6));
  const url=host+'/table/v1/driving/'+points.join(';')+'?annotations=distance,duration';
  try {
    const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'}});
    if (!response.ok) {
      await response.body?.cancel();
      unavailable();
    }
    let size=0;
    const chunks=[];
    for await (const chunk of response.body) {
      if ((size+=chunk.length)>2*1024*1024) unavailable();
      chunks.push(chunk);
    }
    const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (data?.code!=='Ok' || !data.distances || !data.durations) unavailable();
    return {distances:data.distances,durations:data.durations};
  } catch { unavailable(); }
}

export function routePlanStore({masters,datasetKey,load,audit,editedScopes}) {
  const previewKey=(mode,trip)=>({...datasetKey(mode),kind,code:trip.code});
  const key=trip=>trip.kind+':'+trip.code;
  async function find(mode,body) {
    if (mode!=='live') invalid();
    const id=code(body?.code);
    const data=await load(mode);
    const row=data.professional.find(r=>r.kind==='stock-trip' && r.code===id);
    if (!row || row.version!==body.version) return null;
    if (row.departed || row.delivered || row.cancelled) invalid();
    validateInvoiceDate(data,row.date);
    return row;
  }
  async function request(mode,body,actor) {
    const row=await find(mode,body);
    if (!row) return null;
    const {action,source}=body;
    if (!['preview','save'].includes(action) || !['local','road'].includes(source)) invalid();
    let input,route;
    try { input=routeInput(body.route,row); } catch { invalid(); }
    if (source==='road') {
      const host=router();
      if (!host) unavailable();
      if (action==='preview') {
        // The provider never sees names, phone numbers or farm identifiers.
        // This request runs outside the farm lock after the first commit.
        return async resume=>{
          const table=await matrix(host,input);
          try { route=planRoute(input,row,table); } catch { unavailable(); }
          return resume((store,user)=>store.routePlans.remember(mode,row,input,route,user.username));
        };
      }
      const saved=await masters.findOneBy(previewKey(mode,row));
      if (!saved || typeof body.previewId!=='string') expired();
      const preview=JSON.parse(saved.payload);
      if (preview.id!==body.previewId || preview.actor!==actor || preview.version!==row.version ||
          Date.now()>=preview.expires || JSON.stringify(preview.input)!==JSON.stringify(input)) expired();
      route=preview.route;
    } else {
      try { route=planRoute(input,row); } catch { invalid(); }
      if (action==='preview') return route;
    }
    // Persist only a plan computed here or a verified server preview.
    const updated={...row,refs:route.stops.map(stop=>stop.shipment),stopDelay:route.stopDelay,
      route,version:row.version+1};
    await masters.update({...datasetKey(mode),kind:'professional',code:key(row)},{payload:JSON.stringify(updated)});
    await masters.delete(previewKey(mode,row));
    await audit(mode,'master',actor,[key(row),route.optimize?'optimize':'route',updated.version].join(' · '));
    editedScopes.add(mode);
    return updated;
  }
  async function remember(mode,base,input,route,actor) {
    const row=await find(mode,base);
    if (!row) stale();
    const id=randomUUID();
    const payload=JSON.stringify({id,version:row.version,actor,input,route,expires:Date.now()+routeAge});
    await masters.upsert({...previewKey(mode,row),payload},['tenant_id','mode','kind','code']);
    return {...route,previewId:id};
  }
  return {request,remember};
}
