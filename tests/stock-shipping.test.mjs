import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { date, feed, start, stockFixture } from './fixtures/stock-api.mjs';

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
});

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
