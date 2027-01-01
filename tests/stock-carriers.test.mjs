import assert from 'node:assert/strict';
import test from 'node:test';
import { shippingConnection } from '../lib/stock-carriers.mjs';
import { isolate } from './fixtures/isolate.mjs';
import { date, feed, stockFixture } from './fixtures/stock-api.mjs';

const tenant='stock-carriers';
const from={name:'Farm',street1:'1 First Rd',city:'Los Angeles',state:'CA',zip:'90001',country:'US',phone:'+12135550100'};
const address={...from,name:'Recipient',street1:'2 Second Rd'};
const parcel={weight:'1',length:'25.4',width:'12.7',height:'15.24'};
const options={provider:'easypost',environment:'test'};
const connection={tenant,mode:'live',...options,from,apiKey:'EZTK1234567890none'};
const shipment={id:'shp_abc',mode:'test'};
const rate={id:'rate_123',carrier:'UPS',service:'Ground',shipment_id:shipment.id,rate:'10.99',currency:'USD',delivery_days:2};
const rates=[rate,{...rate,id:'rate_456',carrier:'FedEx'}];
const label='https://easypost-files.s3.us-west-2.amazonaws.com/files/postage_label/abc.png';
const tracking='https://track.easypost.com/abc';
const booked={...shipment,tracking_code:'ABC123',selected_rate:rate,postage_label:{label_url:label},
  tracker:{tracking_code:'ABC123',status:'pre_transit',public_url:tracking}};
const quote={action:'quote',address,parcel};
const buy={action:'buy',confirm:true,rateId:rate.id};
const refund={action:'refund',confirm:true};
const sync={action:'sync'};
const ship={action:'submit',date,carrier:'EasyPost',externalBooking:true,destination:'Los Angeles',refs:['PK']};
const trip={action:'submit',date,driver:'السائق',vehicle:'123',refs:['OUT']};
const cancel={action:'cancel',date,reason:'تصحيح'};

function configure(t) {
  const old=process.env.FARM_SHIPPING_CONNECTIONS;
  t.after(()=>{
    if (old===undefined) delete process.env.FARM_SHIPPING_CONNECTIONS;
    else process.env.FARM_SHIPPING_CONNECTIONS=old;
  });
  return (...connections)=>{process.env.FARM_SHIPPING_CONNECTIONS=JSON.stringify(connections);};
}

test('تقتصر بيانات ربط الشحن على المزرعة والبيئة المقصودتين وتستبعد المفاتيح الملتبسة',t=>{
  const use=configure(t);
  use(connection);
  assert.deepEqual(shippingConnection(tenant,'live'),{...options,from});
  assert.equal(shippingConnection('other','live'),undefined);
  assert.equal(shippingConnection(tenant,'demo'),undefined);
  for (const row of [{...connection,tenant:'other'},{...connection,apiKey:'EZTK1234567890other'}]) {
    use(connection,row);
    assert.equal(shippingConnection(tenant,'live'),undefined);
  }
  use({...connection,environment:'production'});
  assert.equal(shippingConnection(tenant,'live'),undefined);
  use({...connection,from:{...from,phone:'invalid'}});
  assert.equal(shippingConnection(tenant,'live'),undefined);
  process.env.FARM_SHIPPING_CONNECTIONS='broken';
  assert.equal(shippingConnection(tenant,'live'),undefined);
});

test('عرض أسعار النقل وشراء الملصق ومزامنة التتبع وطلب الاسترداد عبر EasyPost',async t=>{
  await isolate(t);
  const use=configure(t);
  use(connection);
  const sent=[];
  let reply;
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    sent.push({url,init});
    return typeof reply==='function'?reply():Response.json(reply);
  });
  const {api,post,state,command,staff}=await stockFixture(tenant);
  await staff('warehouse');
  const call=(version,fields,status=201,role)=>api('inventory/carrier',{...options,code:'OUT',version,...fields},status,role);
  const retrieve=async()=> (await state()).stockRecords.find(r=>r.kind==='stock-shipment');
  const send=async(version,fields,data,status)=>{
    reply=data;
    return call(version,fields,status);
  };
  await post({type:'purchase',ref:'PO',party:'المورد',...feed,qty:9,price:10});
  await post({type:'sale',product:'item',ref:'SO',party:'العميل',...feed,qty:2,price:20});
  await command('stock-packing','PK',0,{ref:'SO',qty:2,packages:1});
  await command('stock-delivery-settings','settings',0,{requireTracking:true});
  await command('stock-shipment','OUT',0,{...ship,externalBooking:false},400);
  await command('stock-shipment','OUT',0,{...ship,carrier:'unknown'},400);
  const before=await state();
  assert.deepEqual(before.shippingConnection,{...options,from});
  assert.equal((await state('warehouse')).shippingConnection,undefined);
  assert.equal(JSON.stringify(before).includes(connection.apiKey),false);
  use();
  await command('stock-shipment','OUT',0,ship,400);
  use(connection);
  await command('stock-shipment','OUT',0,{...ship,destinationCountry:'US'});
  assert.equal((await retrieve()).destinationCountry,'US');
  await command('stock-trip','ROUTE',0,trip,400);
  use();
  await call(1,quote,400);
  use(connection);
  await call(1,quote,403,'warehouse');
  await call(0,quote,409);
  for (const fields of [{environment:'production'},{provider:'unknown'},{address:{...address,country:'CA'}},
    {address:{...address,zip:''}},{parcel:{...parcel,length:0}},{action:'buy'},{action:'sync'}])
    await call(1,{...quote,...fields},400);
  assert.equal(sent.length,0);
  await send(1,quote,{...shipment,rates:[]},400);
  await send(1,quote,{...shipment,mode:'production',rates},400);
  await send(1,quote,{...shipment,rates:[rate,rate]},400);
  await send(1,quote,{...shipment,rates:[{...rate,shipment_id:'shp_other'}]},400);
  await send(1,quote,{...shipment,rates:[{...rate,rate:'9e20'}]},400);
  assert.equal((await retrieve()).version,1);

  const prices=await send(1,quote,{...shipment,rates,internal:'secret-ignored'});
  assert.equal(prices.external.status,'quoted');
  assert.equal(prices.external.rates.length,2);
  assert.equal(prices.external.rates[0].amount,'10.99');
  assert.equal(prices.external.internal,undefined);
  const {url,init}=sent.at(-1);
  assert.equal(url,'https://api.easypost.com/v2/shipments');
  assert.equal(init.method,'POST');
  assert.equal(init.headers.Authorization,'Basic '+Buffer.from(connection.apiKey+':').toString('base64'));
  assert.equal(init.redirect,'error');
  assert.deepEqual(JSON.parse(init.body).shipment,{from_address:from,to_address:address,
    parcel:{length:10,width:5,height:6,weight:35.274}});
  const attempts=sent.length;
  for (const fields of [{rateId:'rate_missing'},{confirm:0},{environment:'production'}])
    await call(2,{...buy,...fields},400);
  use({...connection,from:{...from,street1:'3 Third Rd'}});
  await call(2,buy,400);
  use(connection);
  assert.equal(sent.length,attempts);

  const declined=await send(2,buy,()=>Response.json({error:connection.apiKey},{status:422}),400);
  assert(!JSON.stringify(declined).includes(connection.apiKey));
  const reopened=await retrieve();
  assert.equal(reopened.external.status,'quoted');
  await call(2,buy,409);

  // The first DB transaction must commit before contacting a provider.
  // An overlapping second purchase and local cancellation both fail.
  let finish,entered;
  const inFlight=new Promise(resolve=>{entered=resolve;});
  const buying=send(reopened.version,buy,()=>new Promise(resolve=>{finish=resolve;entered();}));
  await inFlight;
  const pending=await retrieve();
  assert.equal(pending.external.status,'buying');
  await call(reopened.version,buy,409);
  await call(pending.version,buy,400);
  await command('stock-shipment','OUT',pending.version,cancel,400);
  await command('stock-trip','ROUTE',0,trip,400);
  finish(Response.json(booked));
  const result=await buying;
  assert.equal(sent.at(-1).url,url+'/shp_abc/buy');
  assert.deepEqual(JSON.parse(sent.at(-1).init.body),{rate:{id:rate.id}});
  assert.equal(result.external.status,'booked');
  assert.equal(result.external.labelUrl,label);
  assert.equal(result.external.trackingUrl,tracking);
  assert.equal(result.carrier,rate.carrier);
  assert.equal(result.tracking,'ABC123');
  await call(result.version,buy,400);
  await call(result.version,quote,400);
  await call(result.version,{...refund,confirm:false},400);
  await command('stock-shipment','OUT',result.version,cancel,400);
  await send(result.version,sync,{...booked,id:'shp_other'},400);
  const updated=await send(result.version,sync,{...booked,postage_label:{label_url:'https://example.test/label'},
    tracker:{...booked.tracker,public_url:'https://track.easypost.com@other.test/abc'}});
  assert.equal(sent.at(-1).init.method,'GET');
  assert.equal(sent.at(-1).url,url+'/shp_abc');
  assert(!updated.external.trackingUrl && !updated.external.labelUrl);

  const submitted=await send(updated.version,refund,{...booked,refund_status:'submitted'});
  assert.equal(sent.at(-1).url,url+'/shp_abc/refund');
  assert.equal(submitted.external.status,'refunding');
  await call(submitted.version,refund,400);
  await command('stock-shipment','OUT',submitted.version,cancel,400);
  const done=await send(submitted.version,sync,{...booked,refund_status:'refunded'});
  assert.equal(done.external.status,'refunded');
  assert.equal(done.tracking,'');
  assert.equal(done.external.labelUrl,undefined);
  assert.deepEqual((await state()).journal,before.journal);
  assert.equal(JSON.stringify(await state()).includes(connection.apiKey),false);
  assert(!(await state('warehouse')).stockRecords.some(r=>r.kind==='stock-shipment'));

  const fresh=await send(done.version,quote,{...shipment,rates});
  await send(fresh.version,buy,()=>{throw new Error('socket closed');},400);
  const unresolved=await retrieve();
  assert.equal(unresolved.external.status,'buying');
  await call(unresolved.version,buy,400);
  const noLabel={...shipment,rates,selected_rate:null,tracking_code:null,postage_label:null,refund_status:null};
  await send(unresolved.version,sync,noLabel,400);
  const clock=t.mock.method(Date,'now',()=>Date.parse(unresolved.external.requestedAt)+61000);
  const released=await send(unresolved.version,sync,noLabel);
  assert.equal(released.external.status,'quoted');
  assert.equal(released.external.quotedAt,unresolved.external.quotedAt);
  clock.mock.mockImplementation(()=>Date.parse(released.external.quotedAt)+31*60*1000);
  await call(released.version,buy,400);
  clock.mock.restore();
  await send(released.version,buy,()=>{throw new Error('socket closed');},400);
  const paid=await send((await retrieve()).version,sync,booked);
  const tracker={id:'trk_first',status:'in_transit',updated_at:'2026-12-06T05:00:00Z',
    est_delivery_date:'2026-12-07T11:00:00+03:00',tracking_details:[
      {datetime:'bad',status:'in_transit'},...Array.from({length:24},(_,i)=>({
        datetime:new Date(Date.parse('2026-12-06T03:00:00Z')+i*60000).toISOString(),
        status:'in_transit',message:'Checkpoint '+i,extra:'private',
        tracking_location:{city:'Chicago',state:'IL',country:'US',street:'undisclosed'},
      })),
    ]};
  const scanned=await send(paid.version,sync,{...booked,tracker});
  assert.equal(scanned.external.estimatedDelivery,'2026-12-07T08:00:00.000Z');
  assert.equal(scanned.external.trackingDetails.length,20);
  assert.deepEqual(scanned.external.trackingDetails[0],{at:'2026-12-06T03:23:00.000Z',
    message:'Checkpoint 23',place:'Chicago · IL · US',status:'in_transit'});
  await send(scanned.version,sync,{...booked,tracker:{...tracker,id:'trk_wrong'}},400);
  const delayed=await send(scanned.version,sync,{...booked,tracker:{...tracker,status:'pre_transit',updated_at:'2026-12-05T19:00:00Z'}});
  assert.equal(delayed.external.trackingStatus,'in_transit');
  const delivered=await send(delayed.version,sync,{...booked,tracker:{status:'delivered',signed_by:'Customer'}});
  assert.equal(delivered.external.signedBy,'Customer');
  const stale=await send(delivered.version,sync,booked);
  assert.equal(stale.external.trackingStatus,'delivered');
  await call(stale.version,refund,400);
  await command('stock-shipment','OUT',stale.version,cancel,400);
});
