import assert from 'node:assert/strict';
import test from 'node:test';
import { shipmentParties, partyAddress } from '../lib/stock-shipment-parties.mjs';
import { isolate } from './fixtures/isolate.mjs';
import { stockFixture,date,feed } from './fixtures/stock-api.mjs';

const address={phone:'+966500000101',street1:'King Street',city:'Riyadh',country:'SA'};
const company={type:'company',...address};
const supplier={type:'supplier',name:'Supplier A',contact:'Supply',...address};
const customer={type:'customer',name:'Customer A',...address,email:'Office@example.COM',lat:'24.70001',lng:'46.70'};
const parcel={count:1,weight:'1',length:'25',width:'12',height:'12'};
const independent={action:'submit',date,standalone:true,refs:[],shipmentType:'goods',declaredValue:'25.50',parcels:[parcel],
  carrier:'Internal',pickupParty:supplier,deliveryParty:customer};
const bill={type:'sale',ref:'SO1',date,party:customer.name,contactPhone:customer.phone,
  contactName:'Recipient',shippingAddress:'Recipient St',shippingCity:'Riyadh',shippingCountry:'SA'};
const purchase={type:'purchase',ref:'PO1',date,party:supplier.name};
const branch={code:'A',name:'Branch',address:'Branch St',phone:'+966500000102'};
const data={name:'Farm',professional:[{kind:'company',name:'Company A',country:'SA',branches:[branch,{...branch,code:'B',disabled:true}]}],
  events:[bill,purchase,{...bill,ref:'VOID',voided:true},{...bill,ref:'LATER',date:'2025-01-11'}]};
const linked=[{ref:bill.ref}];

test('تقبل جهتا الشحنة الأنواع التسعة وتحصر بيانات الناقل في العناوين وجهة الاتصال',()=>{
  for (const pickupParty of [company,supplier,customer]) for (const deliveryParty of [company,supplier,customer]) {
    const result=shipmentParties(data,{...independent,pickupParty,deliveryParty},[]);
    assert.equal(result.pickupParty.type,pickupParty.type);
    assert.equal(result.deliveryParty.type,deliveryParty.type);
    assert.equal(result.valueOfGoods,2550);
    assert.equal(result.goodsCurrency,'SAR');
  }
  const row=shipmentParties({...data,baseCurrency:'KWD'},{...independent,declaredValue:'1.023'},[]);
  assert.equal(row.valueOfGoods,1023);
  assert.equal(row.goodsCurrency,'KWD');
  assert.equal(row.deliveryParty.lng,46.7);
  assert.deepEqual(partyAddress(row.deliveryParty),{name:customer.name,...address,email:'office@example.com'});
  assert.deepEqual(partyAddress(row.pickupParty),{name:'Supply',...address});
  assert.equal(shipmentParties(data,{...independent,shipmentType:'documents',declaredValue:''},[]).valueOfGoods,0);
});

test('يربط العنوان بفرع نشط أو مستند من المزرعة ويحفظ نسخة مستقلة لكل طرف',()=>{
  const input={date,pickupParty:{type:'company',ref:'A',city:'Riyadh'},deliveryParty:{type:'customer',ref:'SO1'}};
  const row=shipmentParties(data,input,linked);
  assert.equal(row.pickupParty.name,'Branch');
  assert.equal(row.pickupParty.street1,'Branch St');
  assert.equal(row.deliveryParty.name,bill.party);
  assert.equal(row.deliveryParty.contact,'Recipient');
  assert.equal(row.deliveryParty.street1,'Recipient St');
  assert.equal(row.destinationCountry,'SA');
  row.deliveryParty.street1='Replaced';
  assert.equal(data.events[0].shippingAddress,'Recipient St');
  for (const ref of ['PO1','DELETED','LATER','VOID']) {
    assert.throws(()=>shipmentParties(data,{...input,deliveryParty:{...customer,ref}},linked));
  }
  assert.throws(()=>shipmentParties(data,{...input,pickupParty:{...company,ref:'B'}},linked));
  assert.throws(()=>shipmentParties(data,{...input,deliveryParty:{...customer,name:'Customer B'}},linked));
  assert.throws(()=>shipmentParties(data,{...input,deliveryParty:{...customer,name:'Customer B',ref:'SO1'}},linked));
  assert.throws(()=>shipmentParties(data,{...input,destinationCountry:'US'},linked));
  assert.equal(shipmentParties(data,{...input,deliveryParty:supplier},linked).deliveryParty.name,supplier.name);
  assert.deepEqual(shipmentParties(data,{date},linked),{});
});

test('لا تقبل الشحنة المستقلة عنوانًا مزوّرًا أو إحداثيات ناقصة أو قيمة صورية',()=>{
  for (const patch of [{pickupParty:undefined},{declaredValue:-1},{declaredValue:0},{shipmentType:undefined},
    {parcels:[]},{standalone:'true'}, {standalone:false}]) {
    assert.throws(()=>shipmentParties(data,{...independent,...patch},[]));
  }
  for (const patch of [{type:'unknown'},{contactId:'forged'},{ref:12},{name:'wrong\nheader'},{email:'invalid'},
    {country:'ZZ'},{country:'US'},{phone:'bad'},{city:''},{lng:''},{lat:null},{lng:'Infinity'},{lat:-91},{lng:181}]) {
    assert.throws(()=>shipmentParties(data,{...independent,deliveryParty:{...customer,...patch}},[]));
  }
  assert.throws(()=>shipmentParties(data,independent,linked));
});

test('تكامل أطراف الشحن مع المخازن والناقل',async t=>{
  await isolate(t);
  await t.test('تعزل واجهة المخازن عناوين الشحن ولا تُنشئ الشحنات المستقلة قيودًا أو حركات وتقبل ربط الرحلة',testPermissions);
  await t.test('لا يبدّل عرض الناقل دولة المستلم أو عنوان الطرفين للشحنة المستقلة',testQuote);
});

async function testPermissions() {
  const {command,state,staff,post}=await stockFixture('shipment-parties');
  await staff('warehouse');
  const send=(code,values,status=200,role)=>command('stock-shipment',code,0,values,status,role);
  await send('DENIED',independent,403,'warehouse');
  await send('MIXED',{...independent,refs:['FORGED']},400);
  const before=await state();
  const saved=await send('RETURN',{...independent,pickupParty:customer,deliveryParty:company});
  // Resolve the original farm identity, not the current language's label.
  assert.equal(saved.deliveryParty.name,'المزرعة');
  assert.equal(saved.destination,'Riyadh');
  assert.equal(saved.valueOfGoods,2550);
  assert.equal(saved.packages,1);
  await command('stock-trip','TRIP',0,{action:'submit',date,driver:'driver',vehicle:'car',refs:['RETURN']});
  await command('stock-trip','TRIP',1,{action:'dispatch',date});
  assert.deepEqual((await state()).materialMoves,before.materialMoves);
  assert.deepEqual((await state()).journal,before.journal);
  assert(!(await state('warehouse')).stockRecords.some(r=>r.kind==='stock-shipment'));
  await post({...purchase,...feed,qty:3,price:10});
  await post({...bill,...feed,product:'item',qty:1,price:20});
  await command('stock-packing','PK',0,{ref:bill.ref,qty:1,packages:1});
  const slip={action:'submit',date,refs:['PK'],carrier:'Internal',pickupParty:company};
  await send('WRONG',{...slip,deliveryParty:{...customer,name:'Other'}},400);
  const linked=await send('PACKED',{...slip,deliveryParty:{type:'customer',ref:bill.ref}});
  assert.equal(linked.deliveryParty.contact,'Recipient');
  assert.equal(linked.valueOfGoods,2000);
  const second=await stockFixture('shipment-other');
  await second.command('stock-shipment','CROSS',0,{...independent,deliveryParty:{...customer,ref:bill.ref}},400);
}

async function testQuote(t) {
  const tenant='shipment-party-quotes';
  const previous=process.env.FARM_SHIPPING_CONNECTIONS;
  t.after(()=>{
    if (previous===undefined) delete process.env.FARM_SHIPPING_CONNECTIONS;
    else process.env.FARM_SHIPPING_CONNECTIONS=previous;
  });
  const provider={provider:'easypost',environment:'test'};
  const from={...address,country:'US',state:'CA',zip:'90001',name:'Old office'};
  process.env.FARM_SHIPPING_CONNECTIONS=JSON.stringify([{...provider,tenant,mode:'live',from,apiKey:'EZTK-shipment-party-test'}]);
  const {command,api}=await stockFixture(tenant);
  await command('stock-shipping-rule','SA',0,{name:'Local',basis:'fixed',amount:'15',countries:['SA']});
  const values={...independent,externalBooking:true,carrier:'EasyPost',rule:'SA'};
  for (const deliveryParty of [customer,supplier,company]) {
    await command('stock-shipment','BLOCK',0,{...values,deliveryParty:{...deliveryParty,country:'AE'}},400);
  }
  const row=await command('stock-shipment','SEND',0,values);
  assert.equal(row.destinationCountry,'SA');
  assert.equal(row.shipping.amount,1500);
  const requests=[];
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    requests.push({url,body:JSON.parse(init.body)});
    return Response.json({id:'shp_party',mode:'test',rates:[{
      id:'rate_party',shipment_id:'shp_party',carrier:'UPS',service:'Next',rate:'10',currency:'USD',
    }]});
  });
  const quote={...provider,action:'quote',code:'SEND',version:row.version,parcel};
  await api('inventory/carrier',{...quote,address:{...partyAddress(row.deliveryParty),email:'other@example.test'}},400);
  await api('inventory/carrier',{...quote,address:{...partyAddress(row.deliveryParty),country:'AE'}},400);
  assert.equal(requests.length,0);
  const result=await api('inventory/carrier',quote,201);
  assert.equal(result.external.address.name,customer.name);
  assert.equal(result.external.from.name,supplier.contact);
  assert.equal(requests.length,1);
  assert.deepEqual(requests[0].body.shipment.from_address,partyAddress(row.pickupParty));
  assert.deepEqual(requests[0].body.shipment.to_address,partyAddress(row.deliveryParty));
  assert(!requests[0].body.shipment.customs_info);
}
