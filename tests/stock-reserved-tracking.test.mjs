import assert from 'node:assert/strict';
import test from 'node:test';
import { runMigrations } from '../lib/database.mjs';
import { isolate } from './fixtures/isolate.mjs';
import { date,feed,start,stockFixture } from './fixtures/stock-api.mjs';

async function setup(t,tenant,serialized) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(tenant);
  const item=(await farm.state()).items.find(i=>i.code===feed.item);
  await farm.api('items',{...item,originalCode:item.code,hasBatchNo:true,hasSerialNo:serialized});
  for (const batch of ['A','B'])
    await farm.command('stock-batch',batch,0,{item:feed.item,manufactured:start,expiry:'2025-02-01'});
  await farm.post({type:'purchase',party:'المورد',ref:'IN',...feed,qty:6,price:'2',tracking:[
    {batch:'A',qty:'3',...(serialized && {serials:'A1 A2 A3'})},
    {batch:'B',qty:'3',...(serialized && {serials:'B1 B2 B3'})}]});
  const transfer={...feed,to:'SILO',qty:'3'};
  for (const code of ['FIRST','OTHER']) await farm.request(code,0,{date,action:'submit',purpose:'transfer',lines:[transfer]});
  const allocate=(code,tracking,qty,status)=>farm.request(code,1,
    {action:'allocate',index:0,reservedQty:qty,pickedQty:'0',tracking},status);
  const move=(ref,tracking,qty,status=201,version)=>farm.post({...transfer,type:'transfer',ref,tracking,qty,
    ...(version && {stockRequest:{code:'FIRST',version}})},status);
  return {...farm,move,allocate};
}

test('يمنع حجز الرقم نفسه مرتين ويحرّر الرقم المنقول فقط من طلب المواد',async t=>{
  const {move,allocate,request,state}=await setup(t,'serial-holds',true);
  const track=(serials,batch='A')=>[{batch,serials}];
  await allocate('FIRST',track('A1 A2','B'),2,400);
  await allocate('FIRST',track('A1 A2'),3,400);
  await allocate('FIRST',track('A1 A2'),2);
  await allocate('OTHER',track('A1'),1,400);
  await move('DENIED',track('A1'),1,400);
  await move('DIFF',track('A3'),1,400,2);
  await move('USE',track('A2'),1,201,2);
  const active=(await state()).stockRecords.find(r=>r.code==='FIRST');
  assert.equal(active.lines[0].reservedQty,'1');
  assert.deepEqual(active.lines[0].tracking,[{batch:'A',serials:['A1'],qty:'1'}]);
  await move('STILL-HELD',track('A1'),1,400);
  const stopped=await request('FIRST',3,{action:'stop'});
  assert(!('tracking' in stopped.lines[0]));
  await move('FREE',track('A1'),1);
  await allocate('OTHER',track('A3'),1);
});

test('يحمي مجموع الحجز لكل دفعة عند التنفيذ الجزئي وإلغاء الاستلام',async t=>{
  const {move,allocate,request,api,state}=await setup(t,'lot-holds',false);
  const a=[{batch:'A'}],b=[{batch:'B'}];
  await allocate('FIRST',[{batch:'A',qty:2},{batch:'B',qty:1}],3);
  await allocate('OTHER',a,2,400);
  await allocate('OTHER',a,1);
  await move('ONLY-A',a,1,400);
  await move('FREE-B',b,2);
  await move('HELD-A',a,1,201,2);
  const current=(await state()).stockRecords.find(r=>r.code==='FIRST');
  assert.deepEqual(current.lines[0].tracking.map(r=>r.qty),['1','1']);
  await api('void',{ref:'IN',reason:'تصحيح'},400);
  await request('FIRST',3,{action:'release'});
  await move('OK',a,1);
  await move('BLOCK',a,1,400);
});
