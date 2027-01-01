import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { date,feed,stockFixture } from './fixtures/stock-api.mjs';

const from={name:'Farm',street1:'1 First Rd',city:'Los Angeles',state:'CA',zip:'90001',country:'US',phone:'+12135550100'};
const options={environment:'test',provider:'easypost'};
const apiKey='EZTK-test-only-pickup-key';
const address={...from,name:'Customer',street1:'2 Second Rd'};
const parcel={weight:1,length:20,width:15,height:10};
const shipments=['shp_first','shp_second'].map(id=>({id,mode:'test'}));
const rate={id:'rate_label',carrier:'UPS',service:'Ground',shipment_id:shipments[0].id,currency:'USD',rate:'19.00'};
const labels=shipments.map((s,i)=>({...s,tracking_code:'TRACK-'+i,selected_rate:{...rate,shipment_id:s.id},
  tracker:{shipment_id:s.id,status:'pre_transit',tracking_code:'TRACK-'+i},
  postage_label:{label_url:'https://easypost-files.s3.us-west-2.amazonaws.com/files/postage_label/'+i+'.png'}}));
const quote={action:'quote',pickupDate:'2099-01-01',pickupFrom:'10:15',pickupTo:'12:30',
  timeZone:'America/Los_Angeles',instructions:'Main gate',isAccountAddress:true};
const pickupRate={id:'pickuprate_standard',pickup_id:'pickup_one',mode:'test',carrier:'UPS',
  service:'Standard',currency:'USD',rate:'4.50'};
const offer={id:'pickup_one',mode:'test',status:'unknown',confirmation:null,
  min_datetime:'2099-01-01T18:15:00Z',max_datetime:'2099-01-01T20:30:00Z',
  pickup_rates:[pickupRate,{...pickupRate,id:'pickuprate_other',carrier:'FedEx'}]};
const scheduled={...offer,status:'scheduled',confirmation:'UPS-CONF-2048'};
const canceled={...scheduled,status:'canceled'};
const buy={action:'buy',confirm:true,rateId:pickupRate.id};
const cancel={action:'cancel',confirm:true};
const sync={action:'sync'};
const refund={action:'refund',confirm:true};
const url='https://api.easypost.com/v2/pickups';

async function setup(t,suffix,multi=false,pickupType) {
  const tenant='stock-pickup-'+suffix;
  const saved=process.env.FARM_SHIPPING_CONNECTIONS;
  t.after(()=>{
    if (saved===undefined) delete process.env.FARM_SHIPPING_CONNECTIONS;
    else process.env.FARM_SHIPPING_CONNECTIONS=saved;
  });
  process.env.FARM_SHIPPING_CONNECTIONS=JSON.stringify([{...options,tenant,mode:'live',apiKey,from}]);
  const requests=[];
  let response;
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    requests.push({url,method:init.method,body:init.body && JSON.parse(init.body),init});
    if (response===undefined) throw Error('Timeout');
    if (typeof response==='function') return response();
    return response instanceof Response?response:Response.json(response);
  });
  const {api,state,command,post,staff}=await stockFixture(tenant);
  const row=async()=> (await state()).stockRecords.find(r=>r.kind==='stock-shipment');
  async function send(path,fields,reply,status=201,role) {
    const {version}=await row();
    response=reply;
    return api('inventory/'+path,{...options,code:'OUT',version,...fields},status,role);
  }
  const carrier=(...args)=>send('carrier',...args);
  const pickup=(...args)=>send('pickup',...args);
  await post({type:'purchase',ref:'PO',party:'Supplier',...feed,qty:2,price:10});
  await post({type:'sale',ref:'SO',party:'Customer',...feed,product:'item',qty:2,price:20});
  await command('stock-packing','PK',0,{ref:'SO',qty:2,packages:multi?2:1});
  await command('stock-shipment','OUT',0,{action:'submit',date,carrier:'EasyPost',externalBooking:true,
    destination:'Los Angeles',refs:['PK'],pickupType});
  await pickup(quote,undefined,400);
  const order={id:'order_out',mode:'test',shipments};
  await carrier({action:'quote',address,...(multi?{parcels:[parcel,parcel]}:{parcel})},
    {...(multi?order:shipments[0]),rates:[rate]});
  await carrier({...buy,rateId:rate.id},multi?{...order,shipments:labels}:labels[0]);
  assert.equal(requests.length,2);
  requests.length=0;
  return {requests,row,carrier,pickup,staff};
}

test('حجز مواعيد الاستلام الفعلية لدى الناقل',async t=>{
  await isolate(t);
  await t.test('يتحقق من الصلاحيات والوقت المحلي وعرض الاستلام ويمنع الشراء المكرر',testBooking);
  await t.test('يستعيد نتيجة الشراء والإلغاء المفقودة دون إعادة الإرسال',testRecovery);
  await t.test('يحمي كل طرد مستقلًا ويستنتج إتمام الاستلام من التتبع',testOrder);
  await t.test('يبقي إلغاء موعد طرد متاحًا أثناء انتظار استرداد ملصق طرد آخر',testRefund);
  await t.test('التسليم الذاتي يمنع حجز استلام الطرد ويُبقي التتبع متاحًا',async t=>{
    const {requests,pickup,carrier}=await setup(t,'self',false,'self');
    await pickup(quote,undefined,400);
    assert.equal(requests.length,0);
    await carrier(sync,labels[0]);
    assert.equal(requests[0].method,'GET');
  });
});

async function testBooking(t) {
  const {requests,row,carrier,pickup,staff}=await setup(t,'booking');
  await staff('warehouse');
  await pickup(quote,undefined,403,'warehouse');
  await pickup({...quote,version:1},undefined,409);
  for (const invalid of [
    {environment:'production'},{provider:'other'},{shipmentId:'shp_other'},{pickupDate:'2000-01-01'},
    {pickupDate:'2099-02-29'},{pickupTo:'24:00'},{pickupTo:'10:15'},{pickupFrom:'10:99'},
    {timeZone:'Invalid/City'},{timeZone:''},{isAccountAddress:'false'},{instructions:'x'.repeat(256)},
    {pickupDate:'2099-03-08',pickupFrom:'02:30',timeZone:'America/New_York'},
    {pickupDate:'2099-11-01',pickupFrom:'01:30',timeZone:'America/New_York'},
    buy,cancel,sync,
  ]) await pickup({...quote,...invalid},undefined,400);
  assert.equal(requests.length,0);
  for (const broken of [
    {id:'pickup_../invalid'},{mode:'production'},{shipment_id:'shp_other'},{status:'scheduled'},
    {confirmation:'unexpected'},{max_datetime:'2099-01-01T22:30:00Z'},{pickup_rates:[]},
    {pickup_rates:[{...pickupRate,carrier:'FedEx'}]},
    {pickup_rates:[{...pickupRate,pickup_id:'pickup_other'}]},
    {pickup_rates:[{...pickupRate,rate:'-9.95'}]},
    {pickup_rates:[pickupRate,{...pickupRate,id:'pickuprate_copy'}]},
    {pickup_rates:[pickupRate,{...pickupRate,service:'Rush'}]},
    {messages:[apiKey]},
  ]) {
    const error=await pickup(quote,{...offer,...broken},400);
    assert(!JSON.stringify(error).includes(apiKey));
  }
  assert.equal((await row()).external.pickup,undefined);
  const quoted=await pickup({...quote,address,pickupId:'pickup_untrusted'},offer);
  const request=requests.at(-1);
  assert.equal(request.url,url);
  assert.equal(request.method,'POST');
  assert.equal(request.init.redirect,'error');
  assert.equal(request.init.headers.Authorization,'Basic '+Buffer.from(apiKey+':').toString('base64'));
  assert.deepEqual(request.body,{pickup:{shipment:shipments[0].id,address:from,
    min_datetime:'2099-01-01T18:15:00.000Z',max_datetime:'2099-01-01T20:30:00.000Z',
    is_account_address:true,instructions:'Main gate'}});
  const p=quoted.external.pickup;
  assert.equal(p.status,'quoted');
  assert.equal(p.timeZone,quote.timeZone);
  assert.deepEqual(p.rates,[{id:pickupRate.id,carrier:'UPS',service:'Standard',currency:'USD',amount:'4.50'}]);
  const before=requests.length;
  for (const invalid of [{confirm:false},{rateId:'pickuprate_other'},{rateId:rate.id}])
    await pickup({...buy,...invalid},undefined,400);
  const now=Date.now();
  const clock=t.mock.method(Date,'now',()=>now+31*60*1000);
  await pickup(buy,undefined,400);
  clock.mock.restore();
  assert.equal(requests.length,before);
  const started=Promise.withResolvers(),received=Promise.withResolvers();
  const pending=pickup({...buy,service:'Rush',amount:'0.00',pickupId:'pickup_other'},()=>{
    started.resolve();
    return received.promise;
  });
  await Promise.race([started.promise,pending]);
  try {
    await pickup({...buy,version:quoted.version},undefined,409);
    await pickup(buy,undefined,400);
  } finally {
    received.resolve(Response.json(scheduled));
  }
  const booking=await pending;
  assert.equal(requests.at(-1).url,url+'/pickup_one/buy');
  assert.deepEqual(requests.at(-1).body,{carrier:'UPS',service:'Standard'});
  assert.equal(booking.external.pickup.status,'scheduled');
  assert.equal(booking.external.pickup.confirmation,scheduled.confirmation);
  assert.deepEqual(booking.external.pickup.selected,p.rates[0]);
  assert.equal(booking.external.tracking,labels[0].tracking_code);
  assert(!JSON.stringify(booking).includes(apiKey));
  for (const invalid of [quote,buy,{...cancel,confirm:false}]) await pickup(invalid,undefined,400);
  await carrier(refund,undefined,400);
  assert.equal(requests.length,before+1);
  const check=await pickup(sync,scheduled);
  assert.equal(requests.at(-1).method,'GET');
  assert.equal(requests.at(-1).url,url+'/pickup_one');
  assert.deepEqual(check.external.pickup,booking.external.pickup);
  const result=await pickup(cancel,canceled);
  assert.equal(requests.at(-1).url,url+'/pickup_one/cancel');
  assert.equal(requests.at(-1).method,'POST');
  assert.equal(requests.at(-1).body,undefined);
  assert.equal(result.external.pickup.status,'canceled');
  assert.equal(result.external.status,'booked');
  await pickup({...quote,timeZone:'Asia/Riyadh',isAccountAddress:undefined},
    {...offer,min_datetime:'2099-01-01T07:15:00Z',max_datetime:'2099-01-01T09:30:00Z'});
  assert.equal(requests.at(-1).body.pickup.is_account_address,false);
  assert.equal(requests.at(-1).body.pickup.min_datetime,'2099-01-01T07:15:00.000Z');
}

async function testRecovery(t) {
  const {requests,row,carrier,pickup}=await setup(t,'recovery');
  const quoted=await pickup(quote,offer);
  const error=await pickup(buy,new Response(apiKey,{status:422}),400);
  assert(!JSON.stringify(error).includes(apiKey));
  assert.deepEqual((await row()).external.pickup,quoted.external.pickup);
  await pickup(buy,undefined,400);
  assert.equal((await row()).external.pickup.status,'buying');
  const before=requests.length;
  for (const action of [buy,cancel,quote]) await pickup(action,undefined,400);
  await carrier(sync,undefined,400);
  await carrier(refund,undefined,400);
  assert.equal(requests.length,before);
  await pickup(sync,offer,400);
  const later=Date.now()+61_000;
  const clock=t.mock.method(Date,'now',()=>later);
  for (const reply of [
    {...scheduled,id:'pickup_other'},{...scheduled,confirmation:null},{...scheduled,mode:'production'},
    {...scheduled,pickup_rates:[{...pickupRate,rate:'99.99'}]},{...scheduled,shipment_id:'shp_other'},
    {...offer,pickup_rates:undefined},{...offer,min_datetime:undefined},{...offer,confirmation:undefined},
    {...offer,pickup_rates:[{...pickupRate,rate:'4.51'}]},
  ]) await pickup(sync,reply,400);
  assert.equal((await row()).external.pickup.status,'buying');
  const unbought=await pickup(sync,offer);
  assert.equal(unbought.external.pickup.status,'quoted');
  assert.equal(unbought.external.pickup.selected,undefined);
  assert.equal(unbought.external.pickup.quotedAt,quoted.external.pickup.quotedAt);
  assert(requests.slice(before).every(r=>r.method==='GET' && r.url===url+'/pickup_one'));
  await pickup(buy,{...scheduled,confirmation:null},400);
  assert.equal((await row()).external.pickup.status,'buying');
  const booking=await pickup(sync,scheduled);
  assert.equal(booking.external.pickup.status,'scheduled');
  assert.equal(booking.external.pickup.confirmation,scheduled.confirmation);
  await pickup(cancel,new Response('',{status:503}),400);
  assert.equal((await row()).external.pickup.status,'canceling');
  await pickup(cancel,canceled,400);
  await pickup(sync,scheduled,400);
  assert.equal(requests.filter(r=>r.url.endsWith('/cancel')).length,1);
  const result=await pickup(sync,canceled);
  assert.equal(result.external.pickup.status,'canceled');
  clock.mock.restore();
}

async function testOrder(t) {
  const {requests,row,carrier,pickup}=await setup(t,'orders',true);
  const first={shipmentId:shipments[0].id},second={shipmentId:shipments[1].id};
  await pickup(quote,undefined,400);
  await pickup({...quote,shipmentId:'order_out'},undefined,400);
  assert.equal(requests.length,0);
  await pickup({...quote,...second},{...offer,shipment_id:second.shipmentId});
  assert.equal(requests[0].body.pickup.shipment,second.shipmentId);
  await pickup({...buy,...first},undefined,400);
  await pickup({...buy,...second},undefined,400);
  assert.equal((await row()).external.parcels[1].pickup.status,'buying');
  await pickup({...sync,...first},undefined,400);
  await pickup({...quote,...first},undefined,400);
  assert.equal(requests.length,2);
  const saved=await pickup({...sync,...second},scheduled);
  assert.equal(saved.external.pickup,undefined);
  assert.equal(saved.external.parcels[0].pickup,undefined);
  assert.equal(saved.external.parcels[1].pickup.status,'scheduled');
  await carrier({...refund,...second},undefined,400);
  assert.equal(requests.length,3);
  const refunding=await carrier({...refund,...first},{...labels[0],refund_status:'submitted'});
  assert.equal(refunding.external.status,'refunding');
  await pickup({...sync,...second},scheduled);
  const moving={...labels[1],tracker:{...labels[1].tracker,status:'in_transit'}};
  const tracked=await carrier(sync,{id:'order_out',mode:'test',shipments:[moving,{...labels[0],refund_status:'rejected'}]});
  assert.equal(tracked.external.parcels[1].pickup.status,'completed');
  assert.equal(tracked.external.parcels[1].pickup.confirmation,scheduled.confirmation);
  assert.equal(tracked.external.parcels[0].pickup,undefined);
  await pickup({...cancel,...second},undefined,400);
  await pickup({...quote,...second},undefined,400);
  const result=await pickup({...quote,...first},{...offer,id:'pickup_two',
    pickup_rates:[{...pickupRate,pickup_id:'pickup_two',rate:'0.00'}]});
  assert.equal(result.external.parcels[0].pickup.status,'quoted');
  assert.equal(result.external.parcels[0].pickup.rates[0].amount,'0.00');
  assert.equal(result.external.parcels[1].pickup.status,'completed');
}

async function testRefund(t) {
  const {requests,carrier,pickup}=await setup(t,'refund',true);
  const first={shipmentId:shipments[0].id},second={shipmentId:shipments[1].id};
  await pickup({...quote,...second},offer);
  await pickup({...buy,...second},scheduled);
  await carrier({...refund,...first},undefined,400);
  await pickup({...cancel,...second},undefined,400);
  await pickup({...sync,...second},undefined,400);
  assert.equal(requests.length,3);
  const later=Date.now()+61_000;
  const clock=t.mock.method(Date,'now',()=>later);
  const result=await pickup({...cancel,...second},canceled);
  assert.equal(result.external.status,'refunding');
  assert.equal(result.external.parcels[0].status,'refunding');
  assert.equal(result.external.parcels[1].pickup.status,'canceled');
  await pickup({...quote,...second},undefined,400);
  assert.equal(requests.length,4);
  clock.mock.restore();
}
