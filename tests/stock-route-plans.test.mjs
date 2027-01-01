import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { date,stockFixture } from './fixtures/stock-api.mjs';

const origin={lat:24.7,lng:46.7};
const route={origin,departureDate:date,departureTime:'23:56',stopDelay:4,speed:40,returnHome:false,optimize:true,
  stops:['FAR','NEAR','MID'].map((shipment,i)=>({shipment,lat:[24.93,24.71,24.82][i],lng:46.7}))};
const sender={type:'supplier',name:'Original Sender',phone:'0555555555',country:'SA',street1:'One',city:'City'};
const table={code:'Ok',distances:[[0,3000,1000,2000],[3000,0,2200,1100],[1000,2200,0,1000],[2000,1000,1100,0]],
  durations:[[0,180,60,120],[180,0,132,66],[60,132,0,60],[120,60,66,0]]};

test('مسارات التوصيل المحلية ومعاينة شبكة الطرق وربط النتيجة بالمستخدم وإصدار الرحلة',async t=>{
  await isolate(t);
  const name='FARM_ROUTING_OSRM_URL',previous=process.env[name];
  t.after(()=>{ if (previous===undefined) delete process.env[name]; else process.env[name]=previous; });
  delete process.env[name];
  const {api,command,state,staff}=await stockFixture('route-plan');
  await staff('accountant');
  await staff('warehouse');
  const settings=(values,status)=>command('stock-delivery-settings','settings',0,values,status);
  for (const fields of [{originLat:40},{originLng:20},{speed:500},{originLat:91,originLng:-2}]) await settings(fields,400);
  await settings({originLat:origin.lat,originLng:origin.lng,speed:40,stopDelay:4});
  for (const {shipment} of route.stops) {
    await command('stock-shipment',shipment,0,{action:'submit',date,carrier:'Internal',standalone:true,
      pickupParty:sender,deliveryParty:{...sender,type:'customer',name:shipment,email:'client@example.test'},
      shipmentType:'documents',parcels:[{length:20,width:15,height:2,weight:1,count:1}]});
  }
  const trip=(version,values,status)=>command('stock-trip','TRIP',version,{date,...values},status);
  const refs=route.stops.map(s=>s.shipment);
  const setup={action:'submit',driver:'Driver',vehicle:'ABC',refs};
  await trip(0,{...setup,driverPhone:'bad'},400);
  await trip(0,{...setup,driverEmail:'bad'},400);
  await trip(0,setup);
  const call=(changes={},status=201,as)=>api('inventory/route',
    {code:'TRIP',version:1,action:'preview',source:'local',route,...changes},status,as);
  const read=async()=> (await state()).stockRecords.find(r=>r.kind==='stock-trip');
  await call({},403,'warehouse');
  await call({route:{...route,stops:route.stops.slice(1)}},400);
  await call({source:'road'},400);
  const plan=await call();
  assert.equal(plan.source,'local');
  assert(plan.distance<plan.originalDistance);
  assert.equal((await read()).route,undefined);
  const requests=[];
  let reply=table;
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    requests.push({url:String(url),redirect:init.redirect});
    return Response.json(reply);
  });
  const remote=(changes,status=201,as)=>call({source:'road',...changes},status,as);
  process.env[name]='https://router.example.test/internal';
  assert.equal((await state()).roadRouting,true);
  assert.equal((await state('warehouse')).roadRouting,undefined);
  reply={...table,durations:[[0]]};
  await remote({},400);
  reply=table;
  const preview=await remote();
  assert.equal(preview.source,'road');
  assert.equal(preview.distance,3000);
  assert.equal(preview.duration,900);
  assert.deepEqual(preview.stops.map(s=>s.shipment),['NEAR','MID','FAR']);
  assert.equal(preview.stops[1].estimatedArrival,'2025-01-11T00:02:00+03:00');
  assert.equal(requests[1].redirect,'error');
  assert.equal(requests[1].url,'https://router.example.test/internal/table/v1/driving/'+
    '46.700000,24.700000;46.700000,24.930000;46.700000,24.710000;46.700000,24.820000?annotations=distance,duration');
  const save={action:'save',previewId:preview.previewId};
  assert(!JSON.stringify(await state()).includes(preview.previewId));
  await remote(save,400,'accountant');
  await remote({...save,previewId:'stale'},400);
  await remote({...save,route:{...route,departureTime:'10:25'}},400);
  const late=Date.now()+16*60*1000;
  const clock=t.mock.method(Date,'now',()=>late);
  await remote(save,400);
  clock.mock.restore();
  const saved=await remote({...save,distance:42});
  assert.equal(requests.length,2);
  assert.equal(saved.route.distance,3000);
  assert.equal(saved.route.previewId,undefined);
  assert.deepEqual(saved.refs,['NEAR','MID','FAR']);
  await remote(save,409);
  const changed=await call({action:'save',version:2,route:{...route,optimize:false}},201,'accountant');
  assert.deepEqual(changed.refs,refs);
  const dispatched=await trip(3,{action:'dispatch',date:'2025-01-11'});
  assert.equal(dispatched.route.departureDate,'2025-01-11');
  // The local leg to FAR takes over half an hour and crosses midnight.
  assert(dispatched.route.stops[0].estimatedArrival.startsWith('2025-01-12T'));
  await call({action:'save',version:4},400);
  assert.deepEqual((await read()).refs,refs);
});
