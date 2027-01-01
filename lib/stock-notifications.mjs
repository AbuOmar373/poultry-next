import { createHash, randomUUID } from 'node:crypto';
import { In, Like } from 'typeorm';
import { code, fail, today } from './engine.mjs';
import { normalizeEmail } from './account-email.mjs';
import { savedSmtp } from './smtp-settings.mjs';
import { sendShipmentEmail } from './recovery-mail.mjs';
import { transact } from './database.mjs';
import { queueShippingChange, publishChange } from './language-events.mjs';

const mode='live', historyKind='shippingNotice', queueKind='shippingMailQueue';
const iso=()=>new Date().toISOString();
const digest=values=>createHash('sha256').update(JSON.stringify(values)).digest('hex');
const invalid=()=>fail('راجع الشحنة والمستلمين وأكّد إرسال الإشعارات المحددة.');
const unavailable=()=>fail('البريد الإلكتروني غير مهيّأ للإرسال. راجع إعدادات البريد مع مدير النظام.');
const invalidTemplate=()=>fail('راجع عنوان إشعار الشحن ونصه وأسماء الحقول المستخدمة.');
const fields=new Set(['farm','customer','contact','shipment','trip','status','driver','phone','vehicle',
  'arrival','destination','tracking','trackingUrl','receiver','items']);

function template(value,subject=false) {
  if (typeof value!=='string') invalidTemplate();
  const text=value.trim().replace(/\r\n/g,'\n');
  if (text.length>(subject?160:2400) || (subject && /[\r\n]/u.test(value)) ||
      /[\u0000-\u0009\u000b-\u001f\u007f]/u.test(text) ||
      /[{}]/u.test(text.replace(/\{([A-Za-z]+)\}/g,(_,name)=>fields.has(name)?'':'{}'))) invalidTemplate();
  return text;
}

export function notificationSettings(values,previous={}) {
  const enabled=values.autoNotify===undefined ? previous?.autoNotify ?? false : values.autoNotify;
  const attach=values.attachDeliveryNote===undefined ? previous?.attachDeliveryNote ?? false : values.attachDeliveryNote;
  if (typeof enabled!=='boolean' || typeof attach!=='boolean') invalidTemplate();
  const subject=template(values.noticeSubject===undefined ? previous?.noticeSubject ?? '' : values.noticeSubject,true);
  const body=template(values.noticeBody===undefined ? previous?.noticeBody ?? '' : values.noticeBody);
  return {...(enabled && {autoNotify:true}),...(attach && {attachDeliveryNote:true}),
    ...(subject && {noticeSubject:subject}),...(body && {noticeBody:body})};
}

const labels={
  ready:'جاهزة للشحن',planned:'مجدولة للتسليم',dispatch:'خرجت للتسليم',delivered:'تم التسليم',
  booked:'حُجزت لدى الناقل',pre_transit:'جاهزة للشحن',in_transit:'في الطريق',out_for_delivery:'خرجت للتسليم',
  cancelled:'ألغى الناقل التتبّع',error:'خطأ في التتبّع',
  available_for_pickup:'جاهزة للاستلام',return_to_sender:'إرجاع إلى المرسل',failure:'تعذّر التسليم',
  partial:'تغيّرت حالة بعض الطرود',refunded:'أُلغي حجز الشحن',
};
const eventOf=(shipment,trip,receipt)=>{
  if (receipt) return 'delivered';
  if (trip) return trip.departed?'dispatch':'planned';
  const x=shipment.external;
  if (x?.status==='refunded') return 'refunded';
  if (x?.status==='booked') return Object.hasOwn(labels,x.trackingStatus)?x.trackingStatus:'booked';
  if (!x && !shipment.externalBooking) return 'ready';
};
const validEmail=value=>{
  try { return normalizeEmail(value); } catch { return ''; }
};

function build(data,shipment,trip,settings) {
  const party=shipment.deliveryParty ?? shipment.external?.address;
  const email=validEmail(party?.email || shipment.notificationEmail);
  const receipt=trip?.receipts?.find(r=>r.shipment===shipment.code) ?? (trip?.delivered?trip:undefined);
  const event=eventOf(shipment,trip,receipt);
  const ext=shipment.external;
  const parts=(ext?.parcels ?? [ext]).filter(part=>part && part.status!=='refunded');
  const tracking=parts.map(p=>p.tracking).filter(Boolean).join('، ') || shipment.tracking;
  const eta=trip?.route?.stops?.find(stop=>stop.shipment===shipment.code)?.estimatedArrival;
  // A carrier's shipment estimate is only complete if every pending parcel
  // has an ETA. Carrier timestamps are stored in UTC, unlike trip wall time.
  const pending=parts.filter(p=>p.trackingStatus!=='delivered');
  const expected=pending.length && pending.every(p=>p.estimatedDelivery &&
    ['pre_transit','in_transit','out_for_delivery'].includes(p.trackingStatus))
    ? pending.map(p=>p.estimatedDelivery).sort().at(-1) : undefined;
  const arrival=eta && !receipt?eta.slice(0,16).replace('T',' ')+' بتوقيت الرياض':
    expected?expected.slice(0,16).replace('T',' ')+' UTC':'';
  const refs=shipment.refs ?? [];
  const items=refs.map(ref=>data.packing?.get(ref)).filter(Boolean);
  const attach=event==='dispatch' && settings.attachDeliveryNote && refs.length>0;
  const values={farm:data.name,customer:party?.name,contact:party?.contact || party?.name,
    items:items.map(i=>i.item+' × '+i.qty).join('، '),
    shipment:shipment.code,trip:trip?.code,status:labels[event],driver:trip?.driver,phone:trip?.driverPhone,
    vehicle:trip?.vehicle,arrival,destination:shipment.destination,tracking,
    trackingUrl:parts.map(p=>p.trackingUrl).filter(Boolean).join(' '),receiver:receipt?.receivedBy};
  const render=text=>text.replace(/\{([A-Za-z]+)\}/g,(_,key)=>String(values[key] || '—').replace(/[\r\n]/g,' '));
  const subject=render(settings.noticeSubject || '{farm} · الشحنة {shipment} · {status}').slice(0,300);
  const text=render(settings.noticeBody || [
    values.contact?'مرحبًا {contact}،':'مرحبًا،','حالة شحنتكم {shipment} من {farm} · {status}',
    shipment.destination && 'الوجهة · {destination}',arrival && 'الوصول المتوقع · {arrival}',
    trip?.departed && !receipt && (values.phone?'السائق · {driver} · {phone}':'السائق · {driver}'),
    tracking && 'رقم التتبع · {tracking}',
    values.trackingUrl && '{trackingUrl}',receipt && 'استلمها · {receiver}',
  ].filter(Boolean).join('\n'));
  const note=attach?{farm:data.name,shipment:shipment.code,date:trip.departed,trip:trip.code,
    driver:trip.driver,vehicle:trip.vehicle,customer:values.customer,contact:values.contact,
    destination:shipment.destination,arrival,items}:undefined;
  const blocked=shipment.cancelled || trip?.cancelled || !event || (data.packing && items.length!==refs.length)?'unavailable':
    ext?.environment==='test'?'test':!email?'missing':'';
  return {shipment:shipment.code,version:shipment.version,trip:trip?.code,event,email,subject,text,blocked,note,
    booking:ext?.shipmentId || ''};
}

function selectMessages(data,row,settings) {
  const records=data.professional;
  if (row.kind==='stock-trip') {
    const shipments=new Map(records.filter(r=>r.kind==='stock-shipment').map(r=>[r.code,r]));
    return row.refs.map(ref=>build(data,shipments.get(ref) ?? {code:ref,cancelled:true},row,settings));
  }
  const trip=records.find(r=>r.kind==='stock-trip' && !r.cancelled && r.refs.includes(row.code));
  return [build(data,row,trip,settings)];
}

const stale=entry=>entry.status==='sending' && Date.now()-Date.parse(entry.updatedAt)>300_000;
const stateOf=entry=>entry?(stale(entry)?'unknown':entry.status):'new';
const publicEntry=entry=>({shipment:entry.shipment,event:entry.event,email:entry.email,status:stateOf(entry),attached:entry.attached,
  updatedAt:entry.updatedAt,attempts:entry.attempts,failure:entry.failure});
const sendable=status=>['new','failed','skipped'].includes(status);
const key=(tenant,kind,code)=>({tenant_id:tenant,mode,kind,code});
const master=(tenant,kind,id,value)=>({...key(tenant,kind,id),payload:JSON.stringify(value)});
const upsert=(repo,row)=>repo.upsert(row,['tenant_id','mode','kind','code']);

export function stockNotificationStore({db,tenant,masters,audit,editedScopes}) {
  const getRecord=async (kind,code)=>{
    const record=await masters.findOneBy(key(tenant,'professional',kind+':'+code));
    return record && JSON.parse(record.payload);
  };
  // Read only this shipment's packing slips and display names. Never attach
  // an invoice, price, internal comment or a different stop's goods.
  async function packingItems(shipments) {
    const read=async (kind,ids)=>{
      const codes=[...new Set(ids)],rows=[];
      for (let i=0;i<codes.length;i+=400) {
        const batch=await masters.findBy(key(tenant,kind,In(codes.slice(i,i+400))));
        rows.push(...batch.map(r=>JSON.parse(r.payload)));
      }
      return rows;
    };
    const refs=shipments.flatMap(s=>s.refs ?? []);
    const slips=(await read('professional',refs.map(ref=>'stock-packing:'+ref))).filter(s=>!s.cancelled);
    const names=new Map((await read('item',slips.map(s=>s.item))).map(i=>[i.code,i.name]));
    return new Map(slips.map(s=>[s.code,{code:s.code,item:[s.item,names.get(s.item)].filter(Boolean).join(' · '),
      qty:String(s.qty/1000),packages:s.packages}]));
  }
  // Claims must not reload a farm's full ledger, stock balances and account
  // events once for every stop. Fetch only the documents used by this letter.
  async function context(row,settings,tripCode) {
    const farm=await db.manager.getRepository('datasets').findOneByOrFail({tenant_id:tenant,mode});
    const related=row.kind==='stock-trip'?In(row.refs.map(ref=>'stock-shipment:'+ref)):
      tripCode?'stock-trip:'+tripCode:Like('stock-trip:%');
    const records=await masters.findBy(key(tenant,'professional',related));
    const professional=records.map(r=>JSON.parse(r.payload));
    if (settings) professional.push(settings);
    const packing=settings?.attachDeliveryNote || settings?.noticeSubject?.includes('{items}') ||
      settings?.noticeBody?.includes('{items}')?await packingItems(row.kind==='stock-trip'?
        professional.filter(r=>r.kind==='stock-shipment'):[row]):undefined;
    return {name:farm.name,professional,packing};
  }
  const settingsOf=data=>data.professional.find(r=>r.kind==='stock-delivery-settings') ?? {};
  const history=async ids=> {
    if (!ids.length) return new Map();
    const rows=await masters.findBy(key(tenant,historyKind,In(ids)));
    return new Map(rows.map(r=>[r.code,JSON.parse(r.payload)]));
  };
  const eventId=m=>digest([tenant,m.shipment,m.booking,m.trip,m.event,m.email]);
  const signature=m=>digest([eventId(m),m.subject,m.text,...(m.note?[m.note]:[])]);

  async function prepare(data,row) {
    const candidates=selectMessages(data,row,settingsOf(data));
    const previous=await history(candidates.map(eventId));
    return candidates.map(message=>{
      const id=eventId(message), prior=previous.get(id);
      const status=message.blocked || stateOf(prior);
      // Bind the reviewed text and recipient to the last attempt. This also
      // invalidates a stale retry when a preceding request has failed again.
      const token=sendable(status)?digest([signature(message),prior?.attempt]):undefined;
      return {id,message,prior,status,token};
    });
  }

  async function enqueue(items,actor,automatic,available) {
    const queuedAt=iso();
    for (const {id,message:m,prior} of items) {
      const attempt=randomUUID();
      const entry={shipment:m.shipment,trip:m.trip,email:m.email,event:m.event,attempt,automatic,
        attempts:(prior?.attempts ?? 0)+1,updatedAt:queuedAt,status:available?'queued':'failed',
        ...(m.note && {attached:true}),...(!available && {failure:'disabled'})};
      await upsert(masters,master(tenant,historyKind,id,entry));
      // Persist neither the message content nor SMTP credentials. Rebuild and
      // verify the exact reviewed message at claim time before sending it.
      if (available) await masters.insert(master(tenant,queueKind,queuedAt+'-'+attempt,
        {id,attempt,signature:signature(m)}));
      await audit(mode,'master',actor,['stock-shipment:'+m.shipment,available?'notifyqueued':'notifyfailed',m.version].join(' · '));
    }
    editedScopes.add(mode);
  }

  async function request(scope,body,actor) {
    if (scope!==mode || !['stock-shipment','stock-trip'].includes(body?.kind) ||
        !['preview','send','recipient'].includes(body.action) || !Number.isSafeInteger(body.version)) invalid();
    const row=await getRecord(body.kind,code(body.code));
    if (!row || row.version!==body.version) return null;
    if (row.cancelled) invalid();
    // Older packing-slip shipments have no address book. Let staff add a
    // missing recipient without rewriting carrier addresses or sending mail.
    if (body.action==='recipient') {
      if (row.kind!=='stock-shipment' || body.confirm!==true || row.notificationEmail ||
          row.deliveryParty?.email || row.external?.address?.email || row.external?.environment==='test' ||
          row.external && !['booked','refunded'].includes(row.external.status) ||
          (row.external?.parcels ?? [row.external]).some(p=>['buying','canceling'].includes(p?.pickup?.status))) invalid();
      const updated={...row,notificationEmail:normalizeEmail(body.email),version:row.version+1};
      const ref=row.kind+':'+row.code;
      await masters.update(key(tenant,'professional',ref),{payload:JSON.stringify(updated)});
      await audit(mode,'master',actor,[ref,'notifycontact',updated.version].join(' · '));
      editedScopes.add(mode);
      return {version:updated.version};
    }
    const data=await context(row,await getRecord('stock-delivery-settings','settings'));
    const items=await prepare(data,row);
    const available=!!await savedSmtp(db);
    if (body.action==='preview') return {available,items:items.map(({message,status,token})=>{
      const {shipment,version,event,email,subject,text,note}=message;
      return {shipment,version,event,email,subject,text,status,token,note};
    })};
    const selected=body.recipients;
    if (body.confirm!==true || !Array.isArray(selected) || !selected.length || selected.length>items.length ||
        selected.some(s=>typeof s!=='string' || !s) || new Set(selected).size!==selected.length) invalid();
    const chosen=items.filter(r=>r.token && selected.includes(r.token));
    if (chosen.length!==selected.length) return null;
    if (!available) unavailable();
    await enqueue(chosen,actor,false,true);
    return {queued:chosen.length};
  }

  async function record(scope,row,action,actor,previous) {
    if (scope!==mode || row.cancelled) return;
    const trip=row.kind==='stock-trip';
    if (trip ? !['dispatch','deliver','deliverstop'].includes(action) :
        row.kind!=='stock-shipment' || row.external?.environment!=='production' ||
        !['buy','sync','refund'].includes(action)) return;
    if (!trip && previous && previous.external?.shipmentId===row.external.shipmentId &&
        eventOf(previous)===eventOf(row)) return;
    const settings=await getRecord('stock-delivery-settings','settings');
    if (!settings?.autoNotify) return;
    const data=await context(row,settings);
    const items=(await prepare(data,row)).filter(item=>item.status==='new' &&
      (action!=='deliverstop' || row.receipts?.at(-1)?.shipment===item.message.shipment) &&
      (!trip || item.message.event===(action==='dispatch'?'dispatch':'delivered')));
    if (items.length) await enqueue(items,actor,true,!!await savedSmtp(db));
  }

  async function status(scope,records) {
    if (scope!==mode || !records?.some(r=>['stock-shipment','stock-trip'].includes(r.kind))) return;
    const rows=await masters.findBy({tenant_id:tenant,mode,kind:historyKind});
    const relevant=new Map();
    for (const row of rows) {
      const entry=JSON.parse(row.payload);
      for (const target of ['stock-shipment:'+entry.shipment,...(entry.trip?['stock-trip:'+entry.trip]:[])]) {
        if (!relevant.has(target)) relevant.set(target,[]);
        relevant.get(target).push(publicEntry(entry));
      }
    }
    for (const row of records) {
      const entries=relevant.get(row.kind+':'+row.code);
      if (entries) row.notices=entries.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
    }
  }

  async function claim(queueCode,afterCommit) {
    const queued=await masters.findOneBy(key(tenant,queueKind,queueCode));
    if (!queued) return;
    const {id,attempt,signature:reviewed}=JSON.parse(queued.payload);
    const entry=(await history([id])).get(id);
    await masters.delete(key(tenant,queueKind,queueCode));
    if (!entry || entry.attempt!==attempt || entry.status!=='queued') return;
    const row=await getRecord('stock-shipment',entry.shipment);
    const settings=await getRecord('stock-delivery-settings','settings') ?? {};
    const message=row && selectMessages(await context(row,settings,entry.trip),row,settings)[0];
    const current=message && !message.blocked && signature(message)===reviewed &&
      (!entry.automatic || settings.autoNotify===true);
    const smtp=current && await savedSmtp(db);
    const status=!current?'skipped':!smtp?'failed':'sending';
    const updated={...entry,status,updatedAt:iso(),...(status==='failed' && {failure:'disabled'})};
    await upsert(masters,master(tenant,historyKind,id,updated));
    if (!smtp) {
      await audit(mode,'master','@shipping',['stock-shipment:'+entry.shipment,status==='skipped'?'notifyskipped':'notifyfailed',row?.version ?? 0].join(' · '));
      await queueShippingChange(db,tenant,afterCommit);
      return;
    }
    return {id,entry:updated,smtp,message};
  }
  return {request,record,status,claim};
}

async function finish(connection,tenant,{id,entry,message},failure) {
  const afterCommit=new Set();
  await transact(async db=>{
    const masters=db.manager.getRepository('masters');
    const prior=await masters.findOneBy(key(tenant,historyKind,id));
    if (!prior || JSON.parse(prior.payload).attempt!==entry.attempt) return;
    const status=failure==='unknown'?'unknown':failure?'failed':'sent';
    const time=iso();
    await upsert(masters,master(tenant,historyKind,id,{...entry,status,updatedAt:time,...(failure && {failure})}));
    const action=status==='sent'?'notifysent':status==='failed'?'notifyfailed':'notifyunknown';
    await db.manager.getRepository('audit').insert({tenant_id:tenant,mode,time,actor:'@shipping',action:'master',
      detail:['stock-shipment:'+message.shipment,action,message.version].join(' · ')});
    await queueShippingChange(db,tenant,afterCommit);
  },true,tenant,connection);
  for (const event of afterCommit) publishChange(event);
}

// A committed claim removes its queue item before connecting. A lost SMTP
// response is therefore never replayed by another worker or after a restart.
export async function runShippingNotifications(connection,signal) {
  if (signal?.aborted) return;
  // Prefilter before LIMIT so a suspended farm cannot starve the queue.
  // The tenant transaction below rechecks authorization before claiming.
  const day=today();
  const queue=await transact(db=>db.prepare(`SELECT q.tenant_id, q.code FROM masters q
    JOIN tenant_subscriptions s ON s.tenant_id=q.tenant_id
    WHERE q.kind=? AND q.mode=? AND s.active=1 AND s.cancelled=0
      AND s.starts_on<=? AND (s.ends_on='' OR s.ends_on>=?)
    ORDER BY q.code LIMIT 100`).all(queueKind,mode,day,day),false,undefined,connection);
  if (!queue.length) return;
  const {withShipping}=await import('./store.mjs');
  const started=Date.now();
  async function worker() {
    while (!signal?.aborted && queue.length && Date.now()-started<20000) {
      const {code,tenant_id:tenant}=queue.shift();
      try {
        const job=await withShipping(tenant,(store,db,afterCommit)=>store.notifications.claim(code,afterCommit),connection);
        if (job) await finish(connection,tenant,job,await sendShipmentEmail(job.smtp,job.message));
      } catch {
        console.error('تعذّر إتمام مهمة إشعارات الشحن.');
      }
    }
  }
  await Promise.all([worker(),worker(),worker()]);
}
