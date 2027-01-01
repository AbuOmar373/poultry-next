import { randomUUID } from 'node:crypto';
import { transact } from './database.mjs';
import { queueShippingChange } from './language-events.mjs';
import { pickupAccessible, pickupBusy } from './stock-pickups.mjs';

const mode='live', kind='shippingSchedule', actor='@shipping';
const minute=60_000;
const iso=ms=>new Date(ms).toISOString();
const pieces=ext=>ext.parcels ?? [ext];
const pending=part=>['buying','canceling'].includes(part.pickup?.status);
const terminal=row=>row.cancelled || !['buying','booked','refunding'].includes(row.external.status) ||
  row.external.status==='booked' && row.external.trackingStatus==='delivered';

// Schedules are internal. The dashboard receives only timing and health,
// never a lease token or a provider's error response.
export async function shippingStatus(db,tenant,records) {
  const shipments=new Map(records.filter(r=>r.kind==='stock-shipment' && r.external)
    .map(r=>[r.kind+':'+r.code,r]));
  if (!shipments.size) return;
  const schedules=await db.manager.getRepository('masters').findBy({tenant_id:tenant,mode,kind});
  for (const {code,payload} of schedules) {
    const row=shipments.get(code);
    if (!row) continue;
    const {shipmentId,lastAttempt,lastSuccess,failed,nextCheckAt}=JSON.parse(payload);
    if (shipmentId!==row.external.shipmentId) continue;
    row.trackingSchedule={lastAttempt,lastSuccess,failed,...(!terminal(row) && {nextCheckAt})};
  }
}

// Discovery is only a prefilter. The authenticated connection (including the
// encrypted override) and subscription are checked again in each transaction.
async function farms(connection) {
  const enabled=new Set();
  try {
    const entries=JSON.parse(process.env.FARM_SHIPPING_CONNECTIONS || '[]');
    if (Array.isArray(entries)) for (const row of entries)
      if (row?.provider==='easypost' && row.mode===mode && row.autoTracking===true && typeof row.tenant==='string')
        enabled.add(row.tenant);
  } catch { /* ignore malformed environment settings */ }
  const settings=await transact(db=>db.manager.getRepository('masters').findBy({mode,kind:'carrierSettings'}),
    false,undefined,connection);
  for (const {tenant_id,payload} of settings) {
    enabled.delete(tenant_id);
    try {
      const row=JSON.parse(payload);
      if (row.enabled && row.autoTracking===true) enabled.add(tenant_id);
    } catch { /* a damaged override must not fall back to environment credentials */ }
  }
  return [...enabled].sort();
}

function save(db,key,state) {
  return db.manager.getRepository('masters').upsert({...key,payload:JSON.stringify(state)},
    ['tenant_id','mode','kind','code']);
}

// Only read the next eligible record. In particular a farm with a long
// history of delivered packages must not load that history into the worker.
async function claim(store,db,tenant,now) {
  const config=await store.carrierSettings.automatic(mode);
  if (!config) return;
  // Paths are constants below. All farm-specific values use bound parameters.
  const field=(table,path)=>db.pg?`(${table}.payload::jsonb #>> '{${path.replaceAll('.',',')}}')`:
    `json_extract(${table}.payload,'$.${path}')`;
  const ext=path=>field('s','external.'+path);
  const due=field('q','nextCheckAt');
  // A refunded document can be quoted and booked again with the same code.
  // Do not inherit the former label's lease, retry delay or diagnostic state.
  const match=await db.prepare(`SELECT s.code, s.payload, q.payload AS schedule FROM masters s
    LEFT JOIN masters q ON q.tenant_id=s.tenant_id AND q.mode=s.mode AND q.kind=? AND q.code=s.code
      AND ${field('q','shipmentId')}=${ext('shipmentId')}
    WHERE s.tenant_id=? AND s.mode=? AND s.kind='professional' AND s.code LIKE 'stock-shipment:%'
      AND COALESCE(CAST(${field('s','cancelled')} AS TEXT),'') NOT IN ('1','true')
      AND ${ext('provider')}='easypost' AND ${ext('environment')}=?
      AND (${ext('status')} IN ('buying','refunding') OR
        (${ext('status')}='booked' AND COALESCE(${ext('trackingStatus')},'')<>'delivered'))
      AND COALESCE(${due},'')<=? AND COALESCE(${field('q','leaseUntil')},'')<=?
    ORDER BY COALESCE(${due},''), s.code LIMIT 1`)
    .get(kind,tenant,mode,config.environment,iso(now),iso(now));
  if (!match) return;
  const row=JSON.parse(match.payload);
  const previous=match.schedule?JSON.parse(match.schedule):{shipmentId:row.external.shipmentId};
  const key={tenant_id:tenant,mode,kind,code:match.code};
  const extRow=row.external;
  const busy=pieces(extRow).find(pending)?.pickup;
  // A buy/refund/cancel request has a 15s timeout. Leave the interactive
  // request time to commit before trying to recover a lost response via GET.
  if (now-Date.parse(busy?.requestedAt)<minute ||
      extRow.status!=='booked' && now-Date.parse(extRow.requestedAt)<minute) {
    await save(db,key,{...previous,nextCheckAt:iso(now+minute)});
    return {deferred:true};
  }
  const state={...previous,lastAttempt:iso(now),lease:randomUUID(),leaseUntil:iso(now+2*minute)};
  await save(db,key,state);
  return {key,config,row,state};
}

// The lease survives the gap between the two farm transactions. It protects
// against duplicate polling by another server and expires after a crash.
async function refresh(access,claim,clock,stopped) {
  const {key,config,state}=claim;
  let {row}=claim;
  const locked=work=>access(async (store,db,afterCommit)=>{
    const saved=await db.manager.getRepository('masters').findOneBy(key);
    if (!saved || JSON.parse(saved.payload).lease!==state.lease || state.leaseUntil<=iso(clock())) return;
    return work(store,db,afterCommit);
  });
  const authorized=work=>locked(async store=>{
    const current=await store.carrierSettings.automatic(mode);
    if (current?.environment!==config.environment || current.version!==config.version) return;
    return work(store);
  });
  let failed=false, interrupted=false;
  async function sync(shipmentId) {
    if (stopped()) { interrupted=true; return; }
    try {
      const body={code:row.code,version:row.version,provider:'easypost',environment:config.environment,
        action:'sync',shipmentId};
      const job=await authorized(store=>(shipmentId?store.pickups:store.carriers).begin(mode,body,actor));
      if (!job || stopped()) { interrupted=true; return; }
      // Never hold the farm's write lock during a carrier request.
      const result=await job(apply=>authorized(store=>apply(store,{username:actor})));
      if (!result) { interrupted=true; return; }
      row=result;
      return true;
    } catch {
      // A bad response must not stop the remaining farms or expose credentials.
      failed=true;
    }
  }

  const busy=pieces(row.external).find(pending);
  if (busy) await sync(busy.shipmentId);
  // An order with many scheduled pickups may need several short sweeps.
  // Keep the label's 15-minute cadence independent of those extra GETs.
  const continuation=state.cursor && state.trackingDue>iso(clock());
  const tracked=!interrupted && !pickupBusy(row.external) && (!continuation || busy) && await sync();

  // Tracking may already have completed a pickup. Rotate through long orders
  // so even an unresponsive pickup cannot starve the other parcels.
  const scheduled=pickupAccessible(row.external) && !pickupBusy(row.external)?
    pieces(row.external).filter(p=>p.pickup?.status==='scheduled' && p.shipmentId!==busy?.shipmentId):[];
  const first=scheduled.findIndex(p=>p.shipmentId===state.cursor);
  const start=first<0?0:first;
  let index=start;
  for (const part of scheduled.slice(start,start+3)) {
    if (interrupted) break;
    await sync(part.shipmentId);
    if (!interrupted) index++;
  }
  const cursor=scheduled[index]?.shipmentId;
  await locked(async (_,db,afterCommit)=>{
    const now=clock();
    const failures=failed?Math.min((state.failures || 0)+1,5):0;
    const trackingDue=tracked?iso(now+15*minute):state.trackingDue;
    const retry=failed?Math.min(60,5*2**(failures-1)):1;
    const nextCheckAt=interrupted || failed || cursor?iso(now+retry*minute):trackingDue;
    await save(db,key,{shipmentId:state.shipmentId,lastAttempt:state.lastAttempt,
      lastSuccess:failed || interrupted?state.lastSuccess:iso(now),
      failed,failures,cursor,trackingDue:cursor?trackingDue:undefined,nextCheckAt});
    // Publish once after both the parcels and their next check are visible.
    await queueShippingChange(db,key.tenant_id,afterCommit);
  });
}

let lastFarm;
export async function runShippingSchedules(connection,now=new Date(),signal) {
  if (signal?.aborted) return;
  const started=Date.now();
  const clock=()=>now.getTime()+(Date.now()-started);
  const stopped=()=>signal?.aborted || Date.now()-started>=40_000;
  const tenants=await farms(connection);
  if (!tenants.length) return;
  const {withShipping}=await import('./store.mjs');
  // Round-robin farms, with one in-flight shipment per farm in this process.
  const offset=tenants.indexOf(lastFarm)+1;
  const queue=tenants.slice(offset).concat(tenants.slice(0,offset));
  let budget=24;
  const worker=async ()=>{
    while (queue.length && budget>0 && !stopped()) {
      const tenant=queue.shift();
      lastFarm=tenant;
      const access=work=>withShipping(tenant,work,connection);
      budget--;
      try {
        const next=await access((store,db)=>claim(store,db,tenant,clock()));
        if (!next) { budget++; continue; }
        if (!next.deferred) await refresh(access,next,clock,stopped);
        queue.push(tenant);
      } catch {
        console.error('تعذّر تشغيل مهمة تتبّع الشحنات للمزرعة.');
      }
    }
  };
  await Promise.all([worker(),worker(),worker()]);
}
