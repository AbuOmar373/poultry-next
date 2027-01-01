import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { date,feed,stockFixture } from './fixtures/stock-api.mjs';

const tenant='stock-orders';
const from={name:'Farm',street1:'1 First St',city:'San Diego',state:'CA',zip:'92101',country:'US',phone:'+16195550100'};
const address={name:'Receiver',street1:'2 Second St',street2:'B',city:'Toronto',state:'ON',
  zip:'M5V 2T6',country:'CA',phone:'+14165550100',email:'receiver@example.test'};
const item={code:'F01',description:'Packed goods',qty:1,origin:'CA',tariff:'1234.56',value:'17.75',weight:'0.65'};
const customs={contentsType:'merchandise',currency:'CAD',signer:'Manager',certify:true,items:[item]};
const dimensions={weight:1,length:25.4,width:12.7,height:15.24};
const parcels=[{...dimensions,customs},{...dimensions,weight:1.5,customs:{...customs,items:[{...item,value:21,weight:1.2}]}}];
const quote={action:'quote',address,parcels};
const options={environment:'test',provider:'easypost'};
const connection={...options,tenant,mode:'live',from,apiKey:'EZTK-test-only-international'};
const parts=['shp_alpha','shp_beta'].map(id=>({id,mode:'test'}));
const rate={id:'rate_quote',carrier:'UPS',service:'Express',shipment_id:parts[0].id,rate:'27.99',currency:'USD',delivery_days:2};
const order={id:'order_out',mode:'test',shipments:parts,rates:[rate]};
const buy={action:'buy',rateId:rate.id,confirm:true};
const refund={action:'refund',confirm:true};
const sync={action:'sync'};
const files='https://easypost-files.s3.us-west-2.amazonaws.com/files/';
const paid=parts.map(({id,mode},i)=>({
  id,mode,tracking_code:'TRACK-'+i,selected_rate:{...rate,id:'rate_part_'+i,shipment_id:id,rate:i?'15.50':'12.49'},
  postage_label:{label_url:files+'postage_label/'+id+'.png'},
  tracker:{status:'pre_transit',shipment_id:id,tracking_code:'TRACK-'+i,public_url:'https://track.easypost.com/'+i},
  forms:[{form_type:'commercial_invoice',form_url:files+'forms/'+id+'.pdf'},
    {form_type:'claim',form_url:'https://example.test/unsafe'}],
}));
const paidOrder={...order,shipments:[paid[1],paid[0]]};

async function setup(t,suffix) {
  const id=tenant+'-'+suffix;
  const saved=process.env.FARM_SHIPPING_CONNECTIONS;
  t.after(()=>{
    if (saved===undefined) delete process.env.FARM_SHIPPING_CONNECTIONS;
    else process.env.FARM_SHIPPING_CONNECTIONS=saved;
  });
  process.env.FARM_SHIPPING_CONNECTIONS=JSON.stringify([{...connection,tenant:id}]);
  const requests=[];
  let reply;
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    requests.push({url,method:init.method,body:init.body && JSON.parse(init.body)});
    if (reply===undefined) throw Error('Unexpected request');
    return reply instanceof Response?reply:Response.json(reply);
  });
  const {api,state,command,post}=await stockFixture(id);
  await post({type:'purchase',ref:'PO',party:'Supplier',...feed,qty:2,price:10});
  await post({type:'sale',ref:'SO',party:'Receiver',...feed,product:'item',qty:2,price:20});
  await command('stock-packing','PK',0,{ref:'SO',qty:2,packages:2});
  await command('stock-shipment','OUT',0,{action:'submit',date,carrier:'EasyPost',externalBooking:true,
    destination:'Toronto',refs:['PK'],shipmentType:'goods'});
  const row=async()=> (await state()).stockRecords.find(r=>r.kind==='stock-shipment');
  const call=(version,values,data,status=201)=>{
    reply=data;
    return api('inventory/carrier',{code:'OUT',...options,version,...values},status);
  };
  return {requests,row,call,command,state};
}

test('الشحن الدولي والطرود المتعددة',async t=>{
  await isolate(t);
  await t.test('يطلب البيان الجمركي لكل طرد دولي، ويُرسل قيمة البضاعة بعملتها دون خلطها بسعر النقل',testQuotes);
  await t.test('يعتمد الشحن متعدد الطرود حسب معرّف كل ملصق ويحمي الاسترداد الجزئي من التكرار',testRefunds);
  await t.test('يتطلب رد الحجز الجزئي أو غير المتطابق مزامنة الطلب نفسه قبل السماح بمعاملة أخرى',testRecovery);
});

async function testQuotes(t) {
  const {requests,row,call}=await setup(t,'quotes');
  for (const fields of [
    {address:{...address,country:'XX'}},{address:{...address,state:''}},{address:{...address,email:'not valid'}},
    {address:from},{parcels:[]},{parcels:Array(101).fill(parcels[0])},{parcel:parcels[0]},
    {parcels:[parcels[0],dimensions]},{parcels:[{...parcels[0],weight:'0.1'}]},
    {parcels:[parcels[0],{...dimensions,customs:{...customs,currency:'USD'}}]},
    {parcels:[{...dimensions,customs:{...customs,certify:false}}]},
    {parcels:[{...dimensions,customs:{...customs,contentsType:'documents'}}]},
  ]) await call(1,{...quote,...fields},undefined,400);
  assert.equal(requests.length,0);
  const single=await call(1,{action:'quote',address,parcel:parcels[0]},{...parts[0],rates:[rate]});
  assert.equal(requests.at(-1).url,'https://api.easypost.com/v2/shipments');
  assert.equal(requests.at(-1).body.shipment.customs_info.customs_signer,'Manager');
  assert.equal(single.external.parcel.customs.currency,'CAD');
  assert.equal(single.external.rates[0].currency,'USD');
  const domestic=await call(single.version,{...quote,address:from,parcels:[dimensions,dimensions]},order);
  assert(!requests.at(-1).body.order.shipments.some(p=>p.customs_info));
  assert.equal(domestic.external.parcels.length,2);
  for (const broken of [
    {shipments:[parts[0]]},{shipments:[parts[1],parts[1]]},{shipments:[parts[0],{...parts[1],mode:'production'}]},
    {shipments:[paid[0],parts[1]]},{rates:[rate,{...rate,id:'rate_copy'}]},
    {rates:[{...rate,shipment_id:'shp_unrelated'}]},{id:'shp_not_order'},
  ]) await call(domestic.version,quote,{...order,...broken},400);
  assert.equal((await row()).version,domestic.version);
  const result=await call(domestic.version,quote,order);
  const {url,method,body}=requests.at(-1);
  assert.equal(url,'https://api.easypost.com/v2/orders');
  assert.equal(method,'POST');
  assert.equal(body.order.customs_info,undefined);
  assert.deepEqual(body.order.to_address,address);
  assert.deepEqual(body.order.from_address,from);
  assert.deepEqual(body.order.shipments.map(p=>p.parcel.weight),[35.274,52.911]);
  assert.deepEqual(body.order.shipments.map(p=>p.customs_info.customs_items[0]),[{
    description:item.description,code:'F01',quantity:1,weight:22.928,currency:'CAD',value:17.75,
    hs_tariff_number:'123456',origin_country:'CA',
  },{
    description:item.description,code:'F01',quantity:1,weight:42.328,currency:'CAD',value:21,
    hs_tariff_number:'123456',origin_country:'CA',
  }]);
  assert.equal(result.external.shipmentId,order.id);
  assert.deepEqual(result.external.parcels.map(p=>p.shipmentId),parts.map(p=>p.id));
}

async function testRefunds(t) {
  const {requests,call,row,command,state}=await setup(t,'refund');
  const before=await state();
  const quoted=await call(1,quote,order);
  const booked=await call(quoted.version,buy,paidOrder);
  assert.deepEqual(requests.at(-1),{url:'https://api.easypost.com/v2/orders/order_out/buy',method:'POST',
    body:{carrier:rate.carrier,service:rate.service}});
  assert.equal(booked.external.status,'booked');
  assert.equal(booked.external.selected.amount,'27.99');
  for (const [i,part] of booked.external.parcels.entries()) {
    assert.equal(part.tracking,'TRACK-'+i);
    assert.equal(part.shipmentId,parts[i].id);
    assert.equal(part.labelUrl,paid[i].postage_label.label_url);
    assert.deepEqual(part.forms,[{type:'commercial_invoice',url:paid[i].forms[0].form_url}]);
    assert.equal(part.customs.items[0].value,i?21:17.75);
  }
  const inTransit={...paid[1],tracker:{...paid[1].tracker,status:'in_transit'}};
  const updated=await call(booked.version,sync,{...order,shipments:[inTransit,paid[0]]});
  assert.equal(requests.at(-1).method,'GET');
  assert.equal(requests.at(-1).url,'https://api.easypost.com/v2/orders/order_out');
  assert.equal(updated.external.trackingStatus,'partial');
  const attempts=requests.length;
  for (const shipmentId of [undefined,order.id,parts[1].id,'shp_other'])
    await call(updated.version,{...refund,shipmentId},undefined,400);
  assert.equal(requests.length,attempts);
  const first={...refund,shipmentId:parts[0].id};
  const rejected=await call(updated.version,first,{...paid[0],refund_status:'rejected'});
  assert.equal(rejected.external.parcels[0].refundStatus,'rejected');
  assert.equal(rejected.external.status,'booked');
  const submitted=await call(rejected.version,first,{...paid[0],refund_status:'submitted'});
  assert.equal(requests.at(-1).url,'https://api.easypost.com/v2/shipments/shp_alpha/refund');
  assert.equal(submitted.external.status,'refunding');
  assert.equal(submitted.external.parcels[0].labelUrl,undefined);
  assert.deepEqual(submitted.external.parcels[0].forms,[]);
  assert.equal(submitted.external.parcels[1].labelUrl,paid[1].postage_label.label_url);
  await call(submitted.version,first,undefined,400);
  await call(submitted.version,sync,{...order,shipments:[paid[1],{...paid[0],id:'shp_mismatch'}]},400);
  const partial=await call(submitted.version,sync,{...order,shipments:[paid[1],{...paid[0],refund_status:'refunded'}]});
  assert.equal(partial.external.status,'booked');
  assert.equal(partial.external.parcels[0].status,'refunded');
  assert.equal(partial.tracking,'TRACK-1');
  await call(partial.version,first,undefined,400);
  await call(partial.version,buy,undefined,400);
  await call(partial.version,quote,undefined,400);
  const cancel={action:'cancel',date,reason:'تصحيح'};
  await command('stock-shipment','OUT',partial.version,cancel,400);
  const stale=await call(partial.version,sync,paidOrder);
  assert.equal(stale.external.parcels[0].status,'refunded');
  assert.equal(stale.external.parcels[0].labelUrl,undefined);
  const second={...refund,shipmentId:parts[1].id};
  await call(stale.version,second,new Response('',{status:422}),400);
  const reopened=await row();
  assert.equal(reopened.external.status,'booked');
  assert.equal(reopened.external.parcels[1].status,'booked');
  const done=await call(reopened.version,second,{...paid[1],refund_status:'refunded'});
  assert.equal(requests.at(-1).url,'https://api.easypost.com/v2/shipments/shp_beta/refund');
  assert.equal(done.external.status,'refunded');
  assert(done.external.parcels.every(p=>!p.labelUrl && !p.forms.length));
  assert.equal(done.tracking,'');
  assert.deepEqual((await state()).journal,before.journal);
  await command('stock-shipment','OUT',done.version,cancel);
}

async function testRecovery(t) {
  const {call,row,requests}=await setup(t,'recovery');
  const quoteResult=await call(1,quote,order);
  await call(quoteResult.version,buy,{...order,shipments:[paid[0],parts[1]]},400);
  const pending=await row();
  assert.equal(pending.external.status,'buying');
  await call(pending.version,buy,undefined,400);
  assert.equal(requests.length,2);
  for (const broken of [
    {...paidOrder,id:'order_wrong'},
    {...paidOrder,shipments:[paid[0],{...paid[1],selected_rate:{...paid[1].selected_rate,currency:'EUR'}}]},
    {...paidOrder,shipments:[paid[0],{...paid[1],tracker:{shipment_id:parts[0].id}}]},
    {...paidOrder,shipments:[paid[0],paid[0]]},
  ]) await call(pending.version,sync,broken,400);
  const resolved=await call(pending.version,sync,paidOrder);
  assert.equal(resolved.external.status,'booked');
  assert.deepEqual(resolved.external.parcels.map(p=>p.tracking),['TRACK-0','TRACK-1']);
}
