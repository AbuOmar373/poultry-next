import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {existsSync,statSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {date,feed,stockFixture} from './fixtures/stock-api.mjs';

const provider='easypost';
const from={name:'Farm',street1:'1 Main St',street2:'Floor 2',city:'Riyadh',country:'SA',
  email:'shipping@example.test',phone:'+966551111111'};
const settings={action:'save',provider,version:0,environment:'test',from};
const apiKey='EZTKabc123-shipping-key';
const production={...settings,environment:'production',apiKey:'EZAKabc123-shipping-key'};
const path='inventory/carrier-settings';
const disable=version=>({action:'disable',provider,version});

async function fixture(t,tenant) {
  for (const key of ['FARM_SHIPPING_CONNECTIONS','FARM_SHIPPING_KEY']) {
    const prior=process.env[key];
    delete process.env[key];
    t.after(()=>{
      if (prior===undefined) delete process.env[key];
      else process.env[key]=prior;
    });
  }
  // The PostgreSQL suite uses disposable schemas, but its data directory
  // may still belong to the local app. Do not touch files there.
  if (process.env.FARM_TEST_POSTGRES)
    process.env.FARM_SHIPPING_KEY=randomBytes(32).toString('base64');
  const sent=[];
  let response=()=>Response.json({shipments:[{id:'private-shipment'}]});
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    sent.push({url,init});
    return response();
  });
  const farm=await stockFixture(tenant);
  return {...farm,sent,reply:cb=>{response=cb;}};
}

test('إدارة ربط شركات الشحن',async t=>{
  const transact=await isolate(t);
  await t.test('إعداد اتصال مستقل لكل مزرعة وحصر إدارة المفاتيح المشفّرة بالمالك',t=>privateSettings(t,transact));
  await t.test('تعطيل ربط الخادم والتعامل مع الحجز المفتوح عند تعديل الإعدادات',openShipment);
});

async function privateSettings(t,transact) {
  const tenant='shipping-settings';
  const {api,state,staff,sent,reply}=await fixture(t,tenant);
  await staff('accountant');
  await staff('warehouse');
  const save={...settings,apiKey};
  const verify={...save,action:'test'};
  const prior=await state();
  assert.equal(prior.shippingSettings.source,'none');
  for (const role of ['accountant','warehouse']) {
    await api(path,save,403,role);
    await api(path,verify,403,role);
    assert.equal((await state(role)).shippingSettings,undefined);
  }
  await api(path,settings,400);
  await api(path,production,400);
  await api(path,{...save,environment:'production',confirm:true},400);
  await api(path,{...save,from:{...from,email:'invalid'}},400);
  await api(path,{...save,from:{...from,name:apiKey}},400);
  assert.equal(sent.length,0);
  assert.deepEqual(await api(path,verify,201),{verified:true});
  assert.equal((await state()).shippingSettings.version,0);
  assert.equal(sent[0].url,'https://api.easypost.com/v2/shipments?page_size=1');
  assert.equal(sent[0].init.method,'GET');
  assert.equal(sent[0].init.redirect,'error');
  assert.equal(sent[0].init.body,undefined);
  assert.equal(sent[0].init.headers.Authorization,'Basic '+Buffer.from(apiKey+':').toString('base64'));
  reply(()=>Response.json({message:apiKey},{status:401}));
  assert(!JSON.stringify(await api(path,verify,400)).includes(apiKey));
  reply(()=>{throw Error(apiKey);});
  assert(!JSON.stringify(await api(path,verify,400)).includes(apiKey));
  const saved=await api(path,save,201);
  assert.equal(saved.version,1);
  assert.equal(saved.hasKey,true);
  assert.equal(saved.enabled,true);
  assert.equal(sent.length,3);
  await api(path,save,409);
  const current=await state();
  const preview={provider,environment:'test',from};
  assert.deepEqual(current.shippingConnection,preview);
  assert.deepEqual(current.shippingSettings,saved);
  assert.deepEqual((await state('accountant')).shippingConnection,preview);
  assert.equal((await state('warehouse')).shippingConnection,undefined);
  const {payload,audit}=await transact(async db=>{
    const {payload}=await db.manager.getRepository('masters').findOneByOrFail({tenant_id:tenant,kind:'carrierSettings'});
    const audit=await db.manager.getRepository('audit').findBy({tenant_id:tenant});
    return {payload,audit};
  },false);
  assert(audit.some(a=>a.detail==='stock-carrier-settings:EasyPost · save · 1'));
  assert(audit.some(a=>a.detail==='stock-carrier-settings:EasyPost · test · 0'));
  const backup=await api('backup');
  assert(!JSON.stringify({payload,audit,current,saved,backup}).includes(apiKey));
  assert(!JSON.stringify({current,backup}).includes(JSON.parse(payload).sealed));
  assert(!JSON.stringify(backup).includes(from.email));
  if (!process.env.FARM_TEST_POSTGRES) {
    const keyPath=join(process.env.FARM_DATA_DIR,'shipping.key');
    assert(existsSync(keyPath));
    assert.equal(statSync(keyPath).mode & 0o777,0o600);
  }
  const other=await stockFixture('shipping-other');
  await other.api(path,save,400);
  await other.api(path,{...save,apiKey:apiKey+'other'},201);
  await transact(async db=>{
    await db.manager.getRepository('masters').update({tenant_id:'shipping-other',kind:'carrierSettings'},{payload});
  },true,'shipping-other');
  assert.equal((await other.state()).shippingSettings.locked,true);
  assert.equal((await other.state()).shippingConnection,undefined);
  await api(path,disable(1),201);
  const inactive=await state();
  assert.equal(inactive.shippingConnection,undefined);
  assert.equal(inactive.shippingSettings.hasKey,true);
  assert.equal(inactive.shippingSettings.enabled,false);
  await api(path,{...settings,version:2,from:{...from,name:'Changed'}},201);
  assert.equal((await state()).shippingConnection.from.name,'Changed');
  process.env.FARM_SHIPPING_KEY=randomBytes(32).toString('base64');
  assert.equal((await state()).shippingSettings.locked,true);
  assert.equal((await state()).shippingConnection,undefined);
  await api(path,{...settings,version:3},400);
  const changed=await api(path,{...production,version:3,confirm:true},201);
  assert.equal(changed.environment,'production');
  assert.equal(changed.version,4);
}

async function openShipment(t) {
  const tenant='shipping-open';
  const {api,state,post,command,reply,sent}=await fixture(t,tenant);
  process.env.FARM_SHIPPING_CONNECTIONS=JSON.stringify([{tenant,mode:'live',provider,environment:'test',apiKey,from}]);
  assert.equal((await state()).shippingSettings.source,'environment');
  await api(path,disable(0),201);
  assert.equal((await state()).shippingConnection,undefined);
  await api(path,{...settings,version:1},201);
  assert.equal((await state()).shippingSettings.source,'farm');
  await post({type:'purchase',ref:'PO',party:'المورد',...feed,qty:5,price:10});
  await post({type:'sale',product:'item',ref:'SO',party:'العميل',...feed,qty:2,price:20});
  await command('stock-packing','PK',0,{ref:'SO',qty:2,packages:1});
  await command('stock-shipment','SHIP',0,{action:'submit',date,carrier:'EasyPost',externalBooking:true,
    destination:'Riyadh',refs:['PK']});
  const carrier=(version,values,status=201)=>api('inventory/carrier',{code:'SHIP',version,provider,
    environment:'test',...values},status);
  const quote={action:'quote',address:{...from,name:'Customer'},parcel:{length:10,width:10,height:10,weight:1}};
  const buy={action:'buy',confirm:true,rateId:'rate_abc'};
  const shipment={id:'shp_abc',mode:'test'};
  const rate={shipment_id:shipment.id,id:buy.rateId,rate:'10.00',currency:'SAR',carrier:'Carrier',service:'Delivery'};
  reply(()=>Response.json({...shipment,rates:[rate]}));
  const first=await carrier(1,quote);
  assert.equal(first.external.connectionVersion,2);
  assert.equal(sent[0].init.headers.Authorization,'Basic '+Buffer.from(apiKey+':').toString('base64'));
  await api(path,{...settings,version:2,apiKey:apiKey+'rotate'},201);
  await carrier(first.version,buy,400);
  assert.equal(sent.length,1);
  const second=await carrier(first.version,quote);
  const booked={...shipment,selected_rate:rate,tracking_code:'TR1',tracker:{status:'pre_transit'}};
  reply(()=>Response.json(booked));
  const result=await carrier(second.version,buy);
  await api(path,disable(3),400);
  await api(path,{...production,version:3,confirm:true},400);
  await api(path,{...settings,version:3,from:{...from,name:'Farm 2'}},201);
  reply(()=>Response.json({...booked,refund_status:'submitted'}));
  const requested=await carrier(result.version,{action:'refund',confirm:true});
  await api(path,disable(4),400);
  await api(path,{...settings,version:4,apiKey:apiKey+'another'},400);
  reply(()=>Response.json({...booked,refund_status:'refunded'}));
  await carrier(requested.version,{action:'sync'});
  await api(path,disable(4),201);
  assert.equal((await state()).shippingConnection,undefined);
}
