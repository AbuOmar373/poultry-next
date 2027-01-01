import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { date, feed, start, stockFixture } from './fixtures/stock-api.mjs';
import { unpackedStock } from '../app/stock/_components/tools.js';

test('قوائم التعبئة والشحنات ورحلات التسليم', async t=>{
  await isolate(t);
  const {command,post,state,staff}=await stockFixture('stock-shipping');
  await staff('warehouse');
  await post({type:'purchase',ref:'PO',party:'المورد',...feed,qty:8,price:10});
  const pack=(...args)=>command('stock-packing',...args);
  const ship=(...args)=>command('stock-shipment',...args);
  const trip=(...args)=>command('stock-trip',...args);
  for (const ref of ['A','B','C']) {
    await post({type:'sale',ref,product:'item',...feed,qty:2,price:20,party:ref==='C'?'العميل الثاني':'العميل الأول'});
    await pack('P'+ref,0,{ref,qty:2,packages:1});
  }
  const before=await state();
  const shipment={action:'submit',date,carrier:'نقل',destination:'الرياض',refs:['PA','PB']};
  const route={action:'submit',date,driver:'سالم',vehicle:'123',refs:['S2','S1']};
  const cancel={action:'cancel',date,reason:'تصحيح'};
  const dispatch={action:'dispatch',date};
  const deliver={action:'deliver',date,receivedBy:'المستلم'};
  await ship('S1',0,shipment,403,'warehouse');
  await trip('T1',0,route,403,'warehouse');
  for (const fields of [{refs:[]},{refs:['PA','PA']},{date:start},{refs:['PA','PC']},{destination:''},{refs:['UNKNOWN']}])
    await ship('S1',0,{...shipment,...fields},400);
  await ship('S1',0,shipment);
  await ship('S2',0,shipment,400);
  await pack('PA',1,cancel,400);
  await trip('T1',0,route,400);
  await ship('S2',0,{...shipment,refs:['PC']});
  await trip('T1',0,route);
  await trip('T1',0,route,409);
  await trip('T2',0,route,400);
  await ship('S1',1,cancel,400);
  await trip('T1',1,deliver,400);
  await trip('T1',1,cancel);
  await ship('S1',1,cancel);
  await ship('S3',0,shipment);
  const planned=await trip('T2',0,{...route,refs:['S3','S2']});
  assert.deepEqual(planned.refs,['S3','S2']);
  await trip('T2',1,{...dispatch,date:start},400);
  await trip('T2',1,{...dispatch,date:'2025-02-03'});
  await trip('T2',2,{...cancel,date:'2025-02-05'},400);
  await trip('T2',2,deliver,400);
  await trip('T2',2,{...deliver,date:'2025-03-10'});
  const find=s=>s.stockRecords.find(r=>r.kind==='stock-trip' && r.code==='T2');
  assert.equal(find(await state()).departed,undefined);
  const transit=find(await state('owner','2025-02'));
  assert.equal(transit.departed,'2025-02-03');
  assert.equal(transit.receivedBy,undefined);
  const after=await state('owner','2025-03');
  assert.equal(find(after).receivedBy,'المستلم');
  assert.equal((await state('warehouse','2025-03')).stockRecords.some(r=>
    ['stock-packing','stock-trip','stock-shipment'].includes(r.kind)),false);
  assert.deepEqual(before.journal,after.journal);
  assert.deepEqual(before.inventory,after.inventory);
  await t.test('تُخصم مرتجعات كل بند من المتاح للتعبئة والشحن والانطلاق دون تغيير التسليم السابق',returnedStock);
  await t.test('تُحفظ إيصالات المحطات فرادى ويُغلق المسار بعد آخر تسليم',confirmedStops);
  await t.test('تعبئة إشعار التسليم قبل الفوترة وربط العميل وخصم المرتجع المفوتر وغير المفوتر',earlyDelivery);
});

async function confirmedStops() {
  const {command,post,state,staff}=await stockFixture('stock-trip-stops');
  await staff('warehouse');
  await post({type:'purchase',ref:'PO',party:'المورد',...feed,qty:5,price:10});
  for (const ref of ['A','B','C']) {
    await post({type:'sale',ref,party:ref,product:'item',...feed,qty:1,price:15});
    await command('stock-packing','P'+ref,0,{ref,qty:1,packages:1});
    await command('stock-shipment','S'+ref,0,{action:'submit',date,carrier:'نقل',destination:ref,refs:['P'+ref]});
  }
  const save=(...args)=>command('stock-trip','STOPS',...args);
  const route=async month=>(await state('owner',month)).stockRecords.find(r=>r.kind==='stock-trip');
  const planned={action:'submit',date,driver:'سالم',vehicle:'123',refs:['SA','SB']};
  const first={shipment:'SB',date:'2025-03-01',deliveryTime:'13:25',receivedBy:'عبدالله'};
  const second={shipment:'SA',date:'2025-02-22',deliveryTime:'11:30',receivedBy:'أحمد'};
  const stop={action:'deliverstop',...first};
  const bulk={action:'deliver',date:first.date,receivedBy:'مندوب'};
  await save(0,planned);
  await save(1,stop,400);
  await save(1,{action:'dispatch',date:'2025-01-15'});
  await save(2,stop,403,'warehouse');
  await save(2,{...bulk,shipment:'SB'},400);
  for (const changes of [{shipment:'SC'},{shipment:'missing'},{shipment:null},{date},
    {receivedBy:' '},...['24:00','12:60','9:20','',null,1234].map(deliveryTime=>({deliveryTime}))])
    await save(2,{...stop,...changes},400);
  const partial=await save(2,stop);
  assert.deepEqual(partial.receipts,[first]);
  assert.equal(partial.delivered,undefined);
  await save(2,{action:'deliverstop',...second},409);
  await save(3,{...stop,receivedBy:'تعديل'},400);
  await save(3,bulk,400);
  await save(3,{action:'cancel',date:first.date,reason:'إلغاء'},400);
  const complete=await save(3,{action:'deliverstop',...second});
  assert.deepEqual(complete.refs,planned.refs);
  assert.deepEqual(complete.receipts,[first,second]);
  assert.equal(complete.delivered,first.date);
  assert.equal(complete.receivedBy,undefined);
  await save(4,bulk,400);
  await save(4,stop,400);
  assert.equal((await route('2025-01')).receipts,undefined);
  const february=await route('2025-02');
  assert.deepEqual(february.receipts,[second]);
  assert.equal(february.delivered,undefined);
  assert.deepEqual((await route('2025-03')).receipts,[first,second]);
}

async function returnedStock() {
  const {command,post,state}=await stockFixture('stock-ship-returns');
  await post({type:'purchase',ref:'PO',party:'المورد',...feed,qty:20,price:10});
  const line={product:'item',...feed,qty:2,price:20};
  const sale={type:'sale',party:'العميل'};
  await post({...sale,ref:'MULTI',lines:[line,line]});
  await post({...sale,...line,ref:'SPLIT',qty:3});
  await post({...sale,...line,ref:'FULL'});
  await post({...sale,...line,ref:'VOIDED-QTY'});
  const returned=(invoice,qty,day,lineNo)=>post({type:'return_item',ref:'R-'+invoice,invoice,qty,date:day,lineNo,note:'إرجاع'});
  const pack=(code,ref,qty,lineNo=0,status=200)=>command('stock-packing',code,0,{ref,qty,lineNo,packages:1},status);
  const ship=(code,refs,day,status=200)=>command('stock-shipment',code,0,
    {action:'submit',date:day,carrier:'النقل',destination:'المزرعة',refs},status);
  const next='2025-01-11', later='2025-01-12';
  const rejected=async request=>assert.equal((await request).error,'كمية التعبئة تتجاوز المتبقي بعد مرتجعات البيع.');

  await returned('VOIDED-QTY',2,next);
  await rejected(pack('P0','VOIDED-QTY',1,0,400));
  await returned('MULTI',1.125,next,2);
  await pack('P1','MULTI',2,1);
  await rejected(pack('P2','MULTI',1,2,400));
  await pack('P2','MULTI',0.875,2);
  await rejected(pack('P3','MULTI',0.001,2,400));
  await ship('MULTI',['P1','P2'],next);

  await pack('PA','SPLIT',1);
  await pack('PB','SPLIT',2);
  await ship('SA',['PA'],date);
  await returned('SPLIT',0.5,next,1);
  await rejected(ship('SB',['PB'],next,400));
  await command('stock-shipment','SA',1,{action:'cancel',date:later,reason:'تصحيح'});
  await rejected(ship('SB',['PB'],next,400));
  await ship('SB',['PB'],later);

  await pack('PC','FULL',2);
  await ship('SC',['PC'],date);
  const trip=(version,values,status)=>command('stock-trip','TRIP',version,values,status);
  await trip(0,{action:'submit',date,driver:'سالم',vehicle:'123',refs:['SC']});
  await returned('FULL',2,'2025-02-01');
  await rejected(trip(1,{action:'dispatch',date:'2025-02-01'},400));
  await trip(1,{action:'dispatch',date:next});
  await trip(2,{action:'deliver',date:later,receivedBy:'صالح'});
  const after=await state('owner','2025-02');
  assert.equal(after.stockRecords.find(r=>r.kind==='stock-trip').delivered,later);
  assert.equal(after.materialMoves.find(m=>m.ref==='R-FULL').qty,2000);
}

async function earlyDelivery() {
  const {command,post,state}=await stockFixture('stock-ship-early');
  await post({type:'purchase',ref:'PO',party:'المورد',...feed,qty:10,price:6});
  const party='عميل التسليم';
  const line={...feed,qty:4,price:10};
  const note=(version,values)=>command('stock-delivery-note','DN',version,{date,...values});
  const delivery=await note(0,{action:'submit',party,lines:[line,line]});
  const [first,second]=delivery.lines;
  const pack=(code,ref,qty,status)=>command('stock-packing',code,0,{ref,qty,packages:1},status);
  const ship=(code,refs,extra={},status)=>command('stock-shipment',code,0,
    {action:'submit',date,carrier:'النقل الداخلي',destination:'الرياض',refs,...extra},status);
  await pack('A',first.ref,1);
  const address={phone:'+966500000000',street1:'الملك فهد',city:'الرياض',country:'SA'};
  const pickupParty={type:'company',...address},deliveryParty={type:'customer',ref:first.ref,...address};
  await ship('SHORT',['A'],{pickupParty,deliveryParty:{...deliveryParty,name:'عميل آخر'}},400);
  const shipment=await ship('SA',['A'],{pickupParty,deliveryParty});
  assert.equal(shipment.deliveryParty.name,party);
  assert.equal(shipment.valueOfGoods,1000);
  await note(1,{action:'return',ref:'DR',lines:[{index:0,qty:1}]});
  await note(2,{action:'bill',ref:'SI',lines:[{index:0,qty:2},{index:1,qty:3}]});
  await post({type:'return_item',ref:'CREDIT',invoice:'SI',lineNo:2,qty:1,note:'إرجاع للعميل'});
  const ledger=await state();
  assert.equal(ledger.materialMoves.find(m=>m.ref==='CREDIT').originNote,second.ref);
  const remaining=unpackedStock(ledger.stockRecords,ledger.materialMoves);
  assert.equal(remaining.get(JSON.stringify([first.ref,0])),2000);
  assert.equal(remaining.get(JSON.stringify([second.ref,0])),3000);
  await pack('B',first.ref,3,400);
  await pack('C',second.ref,4,400);
  await pack('B',first.ref,2);
  await pack('C',second.ref,3);
  assert.equal((await ship('SB',['B','C'])).valueOfGoods,5000);
}
