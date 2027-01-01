import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { date, stockFixture } from './fixtures/stock-api.mjs';
import { runShippingSchedules } from '../lib/stock-tracking-jobs.mjs';
import { runMigrations } from '../lib/database.mjs';

const from={name:'Farm',street1:'1 Main St',city:'Riyadh',country:'SA',phone:'+966551111111'};
const option={provider:'easypost',environment:'test',from};
const tenant='stock-refresh';
const connection={...option,mode:'live',tenant,apiKey:'EZTK-test-stock-jobs',autoTracking:true};
const selected={id:'rate_123',carrier:'UPS',service:'Ground',amount:'10.99',currency:'USD'};
const shipment=(id,fields={})=>({...option,shipmentId:id,status:'booked',tracking:'ABC',trackingStatus:'pre_transit',
  selected,priorCarrier:'EasyPost',priorTracking:'',...fields});
const answer=(id,status='in_transit')=>({id,mode:'test',tracking_code:'ABC',tracker:{status},
  selected_rate:{...selected,shipment_id:id,rate:selected.amount}});
const minute=60_000;
const at=(minutes=0)=>new Date(Date.now()+minutes*minute);
const run=minutes=>runShippingSchedules(undefined,at(minutes));

async function fixture(t) {
  for (const name of ['FARM_SHIPPING_CONNECTIONS','FARM_SHIPPING_KEY']) {
    const old=process.env[name];
    t.after(()=>{
      if (old===undefined) delete process.env[name];
      else process.env[name]=old;
    });
  }
  process.env.FARM_SHIPPING_KEY=randomBytes(32).toString('base64');
  process.env.FARM_SHIPPING_CONNECTIONS=JSON.stringify([connection]);
  const transact=await isolate(t);
  await runMigrations();
  const requests=[];
  let respond;
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    requests.push({url,init});
    return respond(url.split('/').at(-1));
  });
  const farm=await stockFixture(tenant);
  const key=(code,id=tenant,kind='professional')=>({tenant_id:id,mode:'live',kind,code:'stock-shipment:'+code});
  const put=(code,external,id=tenant,fields={})=>transact(db=>db.manager.getRepository('masters').insert({
    ...key(code,id),payload:JSON.stringify({kind:'stock-shipment',date,code,version:1,refs:[],external,...fields}),
  }));
  const get=(code,id=tenant,kind)=>transact(async db=>{
    const found=await db.manager.getRepository('masters').findOneBy(key(code,id,kind));
    return found && JSON.parse(found.payload);
  },false);
  return {...farm,requests,reply:fn=>{respond=fn;},transact,put,get,key};
}

test('تعزل جدولة التتبع المزارع وتمنع التكرار وتوقف التحديث بعد التسليم',async t=>{
  const {requests,reply,put,get,state}=await fixture(t);
  await stockFixture('stock-other');
  process.env.FARM_SHIPPING_CONNECTIONS=JSON.stringify([connection,
    {...connection,tenant:'stock-other',apiKey:'EZTK-test-other-farm',autoTracking:false}]);
  await put('OUT',shipment('shp_abc'));
  await put('OUT',shipment('shp_other'),'stock-other');
  await put('ENV',shipment('shp_prod',{environment:'production'}));
  await put('QUOTE',shipment('shp_quote',{status:'quoted'}));
  await put('VOID',shipment('shp_void'),tenant,{cancelled:true});
  await put('REFUND',shipment('shp_refund',{status:'refunded'}));
  reply(id=>Response.json(answer(id)));
  await Promise.all([run(),run()]);
  assert.equal(requests.length,1);
  assert.equal(requests[0].url,'https://api.easypost.com/v2/shipments/shp_abc');
  assert.equal(requests[0].init.method,'GET');
  assert.equal((await get('OUT')).external.trackingStatus,'in_transit');
  assert.equal((await get('OUT','stock-other')).version,1);
  await run(14);
  assert.equal(requests.length,1);
  await run(16);
  assert.equal(requests.length,2);
  assert.equal((await get('OUT')).version,2);
  const dashboard=async()=> (await state()).stockRecords.find(r=>r.code==='OUT');
  const row=await dashboard();
  assert.deepEqual(Object.keys(row.trackingSchedule).sort(),['failed','lastAttempt','lastSuccess','nextCheckAt']);
  assert.equal(Date.parse(row.trackingSchedule.nextCheckAt)-Date.parse(row.trackingSchedule.lastSuccess),15*minute);
  reply(id=>Response.json(answer(id,'delivered')));
  await run(32);
  await run(50);
  assert.equal(requests.length,3);
  assert.equal((await get('OUT')).external.trackingStatus,'delivered');
  assert.equal((await dashboard()).trackingSchedule.nextCheckAt,undefined);
});

test('يعاد التحقق من الإذن بعد الطلب ولا يطغى رد الناقل على تعديل يدوي',async t=>{
  const {requests,reply,put,get,api,transact,key}=await fixture(t);
  const save=(version,autoTracking)=>api('inventory/carrier-settings',
    {...option,version,autoTracking,apiKey:connection.apiKey,action:'save'},201);
  await save(0,true);
  await put('OUT',shipment('shp_abc'));
  reply(async id=>{
    await save(1,false); // A separate writer must be able to run during the GET.
    return Response.json(answer(id));
  });
  await run();
  await run(16);
  assert.equal(requests.length,1);
  assert.equal((await get('OUT')).version,1);
  await save(2,true);
  reply(id=>Response.json(answer(id)));
  await run(32);
  assert.equal((await get('OUT')).version,2);
  reply(async id=>{
    const row=await get('OUT');
    row.external.trackingStatus='out_for_delivery';
    row.version++;
    await transact(db=>db.manager.getRepository('masters').update(key('OUT'),{payload:JSON.stringify(row)}));
    return Response.json(answer(id,'delivered'));
  });
  await run(48);
  assert.equal((await get('OUT')).external.trackingStatus,'out_for_delivery');
});

test('تؤجّل الأخطاء مع استمرار معالجة بقية الشحنات وتستأنف بعد انتهاء القفل',async t=>{
  const {requests,reply,put,get,transact,key,state}=await fixture(t);
  await put('A',shipment('shp_fail'));
  await put('B',shipment('shp_ok'));
  await put('C',shipment('shp_crash'));
  await transact(db=>db.manager.getRepository('masters').insert({...key('C',tenant,'shippingSchedule'),
    payload:JSON.stringify({shipmentId:'shp_crash',lease:'expired-worker',leaseUntil:at(2).toISOString()})}));
  reply(id=>id==='shp_fail'?new Response('private response',{status:429}):Response.json(answer(id,'delivered')));
  await run();
  assert.equal(requests.length,2);
  assert.equal((await get('B')).external.trackingStatus,'delivered');
  const failure=await get('A',tenant,'shippingSchedule');
  assert.equal(failure.failed,true);
  assert.equal(JSON.stringify(failure).includes('private response'),false);
  assert.equal((await get('A')).version,1);
  await run(3);
  assert.equal(requests.length,3);
  assert.equal((await get('C')).external.trackingStatus,'delivered');
  await run(6);
  await run(14);
  assert.equal(requests.length,4);
  reply(id=>Response.json(answer(id)));
  await run(17);
  assert.equal(requests.length,5);
  assert.equal((await get('A',tenant,'shippingSchedule')).failed,false);
  assert.equal((await get('A')).version,2);
  // A re-booked document must not inherit its prior EasyPost ID's cooldown.
  const row=await get('A');
  row.external=shipment('shp_new');
  row.version++;
  await transact(db=>db.manager.getRepository('masters').update(key('A'),{payload:JSON.stringify(row)}));
  assert.equal((await state()).stockRecords.find(r=>r.code==='A').trackingSchedule,undefined);
  await run(18);
  assert.equal(requests.at(-1).url,'https://api.easypost.com/v2/shipments/shp_new');
});

test('تستعيد المزامنة الحجز والاسترداد المعلّقين ومواعيد استلام الطرود بطلبات قراءة فقط',async t=>{
  const {requests,reply,put,get}=await fixture(t);
  const requestedAt=at(-5).toISOString();
  await put('A',shipment('shp_buy',{status:'buying',requestedAt:at().toISOString()}));
  await put('B',shipment('shp_refund',{status:'refunding',requestedAt}));
  await put('C',shipment('order_123',{parcels:[
    shipment('shp_1',{pickup:{status:'buying',pickupId:'pickup_1',shipmentId:'shp_1',requestedAt}}),
    shipment('shp_2',{pickup:{status:'scheduled',pickupId:'pickup_2',shipmentId:'shp_2'}}),
  ]}));
  reply(id=>{
    if (id==='shp_refund') return Response.json({...answer(id),refund_status:'refunded'});
    if (id==='order_123') return Response.json({id,mode:'test',shipments:[answer('shp_2','pre_transit'),answer('shp_1')]});
    if (id.startsWith('pickup_')) return Response.json({id,mode:'test',
      ...(id==='pickup_1'?{status:'scheduled',confirmation:'CNF123'}:{status:'canceled'})});
    return Response.json(answer(id));
  });
  await run();
  assert.deepEqual(requests.map(r=>r.url.split('/').at(-1)),['shp_refund','pickup_1','order_123','pickup_2']);
  assert.equal((await get('A')).version,1);
  assert.equal((await get('B')).external.status,'refunded');
  const order=(await get('C')).external;
  assert.equal(order.trackingStatus,'partial');
  assert.deepEqual(order.parcels.map(p=>p.pickup.status),['completed','canceled']);
  await run(2);
  assert.equal((await get('A')).external.status,'booked');
  assert.equal(requests.every(r=>r.init.method==='GET' && r.init.body===undefined),true);
});

test('يستمر فحص موعد طرد أثناء استرداد طرد آخر ويتوقف مع تعطيل المزرعة أو إيقاف الخادم',async t=>{
  const {requests,reply,put,get,transact}=await fixture(t);
  await put('OUT',shipment('order_456',{status:'refunding',requestedAt:at(-5).toISOString(),parcels:[
    shipment('shp_3',{status:'refunding',refundStatus:'submitted'}),
    shipment('shp_4',{pickup:{status:'scheduled',confirmation:'ABC',pickupId:'pickup_4',shipmentId:'shp_4'}}),
  ]}));
  reply(id=>id==='order_456'?Response.json({id,mode:'test',shipments:[
    {...answer('shp_3','pre_transit'),refund_status:'submitted'},answer('shp_4','pre_transit'),
  ]}):Response.json({id,mode:'test',status:'scheduled',confirmation:'ABC'}));
  await run();
  const version=(await get('OUT')).version;
  await run(16);
  assert.deepEqual(requests.map(r=>r.url.split('/').at(-1)),['order_456','pickup_4','order_456','pickup_4']);
  assert.equal((await get('OUT')).version,version);
  await runShippingSchedules(undefined,at(32),AbortSignal.abort());
  await transact(db=>db.manager.getRepository('tenant_subscriptions').update({tenant_id:tenant},{active:0}));
  await run(33);
  assert.equal(requests.length,4);
});

test('توزّع مراجعة مواعيد الطلب الكبير على دفعات من دون إعادة طلب التتبع لكل دفعة',async t=>{
  const {requests,reply,put}=await fixture(t);
  const parcels=Array.from({length:5},(_,i)=>shipment('shp_'+i,{
    pickup:{status:'scheduled',confirmation:'ABC',pickupId:'pickup_'+i,shipmentId:'shp_'+i},
  }));
  await put('OUT',shipment('order_789',{parcels}));
  reply(id=>id==='order_789'?Response.json({id,mode:'test',
    shipments:parcels.map(p=>answer(p.shipmentId,'pre_transit')),
  }):Response.json({id,mode:'test',status:'scheduled',confirmation:'ABC'}));
  await run();
  const ids=()=>requests.map(r=>r.url.split('/').at(-1));
  assert.deepEqual(ids(),['order_789','pickup_0','pickup_1','pickup_2']);
  await run(2);
  await run(14);
  assert.deepEqual(ids(),['order_789','pickup_0','pickup_1','pickup_2','pickup_3','pickup_4']);
  await run(16);
  assert.equal(ids().filter(id=>id==='order_789').length,2);
});
