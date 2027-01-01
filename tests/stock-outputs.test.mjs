import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { runMigrations } from '../lib/database.mjs';
import { stockFixture,date,start,feed } from './fixtures/stock-api.mjs';
import {stockReport} from '../public/stock-reports.js';

const bom='stock-bom',work='stock-work-order';
async function setup(t,tenant) {
  await isolate(t);
  await runMigrations();
  const f=await stockFixture(tenant);
  const [main,other,scrap,co]= (await f.state()).inventory.map(i=>i.code).filter(i=>i!==feed.item);
  await f.post({...feed,type:'purchase',date:start,price:5,qty:20,ref:'PUR',party:'مورد'});
  const recipe={date:start,action:'submit',item:main,qty:10,lines:[{item:feed.item,qty:20}]};
  const plan={action:'submit',date,bom:'KIT',qty:10,skipTransfer:true,source:'MAIN',target:'MAIN',reserve:true};
  return {...f,main,other,co,scrap,recipe,plan,
    define:(v,status)=>f.command(bom,'KIT',0,{...recipe,...v},status),
    order:(version,v,status)=>f.command(work,'WO',version,v,status)};
}
const receive={action:'receive',date,qty:10};
const inv=(s,item)=>s.inventory.find(i=>i.code===item);

test('توزيع نسبة تكلفة المكونات بعد خصم المسعّر وحساب خسارة التصنيع وإعادة التقييم والإلغاء',async t=>{
  const {main,other,scrap,co,define,order,plan,state,staff,command,api,post}=await setup(t,'output-split');
  await staff('warehouse');
  await post({date:start,type:'purchase',item:co,qty:4,location:'MAIN',price:3,party:'مورد',ref:'CO'});
  const secondary=[{type:'by-product',item:other,qty:4,valuation:'percent',percent:25,lossPercent:50},
    {type:'scrap',item:scrap,qty:2,valuation:'manual',rate:5},
    {type:'co-product',item:co,qty:2,valuation:'rate'}];
  for (const invalid of [{lossPercent:101},{secondary:[{...secondary[0],percent:101}]},
    {secondary:[secondary[0],secondary[0]]},{secondary:[{...secondary[1],item:main}]},
    {secondary:[{...secondary[0],valuation:'bad'}]}]) await define(invalid,400);
  await define({secondary,lossPercent:10});
  await order(0,{...plan,rate:1});
  const startState=await state('warehouse');
  assert.equal(startState.stockRecords.find(r=>r.kind===bom).secondary[1].rate,undefined);
  const projection=stockReport(startState,{plan:true}).bins;
  assert.equal(projection.find(b=>b.item===main && b.location==='MAIN').plannedOutput,9000);
  assert.equal(projection.find(b=>b.item===other && b.location==='MAIN').plannedOutput,2000);
  await order(1,{...receive,lossQty:11},400);
  await order(1,{...receive,secondary:[{item:other,rate:2}]},400);
  await order(1,{...receive,secondary:[{item:scrap,rate:-1}]},400);
  await order(1,{...receive,secondary:[{item:scrap,qty:21}]},400);
  await order(1,{...receive,secondary:[{item:main,qty:3}]},400);
  assert.equal((await state()).materialMoves.length,2);
  const result=await order(1,{...receive,secondary:[{item:scrap,location:'SILO'},{item:other,qty:2}]});
  assert.equal(result.produced,'9');
  assert.equal(result.processed,'10');
  assert.equal(result.lossQty,'1');
  assert.equal(result.secondary[0].lossQty,'1');
  assert.equal(result.secondary[0].produced,'1');
  assert.equal(result.status,'completed');
  const op=result.operations[0];
  const first=await state();
  assert.equal(inv(first,main).qty,9000);
  assert.equal(inv(first,main).value,7300);
  assert.equal(inv(first,other).value,2100);
  assert.equal(inv(first,scrap).value,1000);
  assert.equal(inv(first,co).value,1800);
  assert.equal(inv(first,scrap).locations.SILO,2000);
  assert.equal(first.balances['515'],0);
  await api('void',{ref:op.secondary[0].ref,reason:'تجربة'},400);
  await command('stock-landed-cost','LC',0,{action:'submit',date,account:'519',method:'qty',amount:20,lines:[{ref:'PUR'}]});
  const next=await state();
  assert.equal(inv(next,main).value,8800);
  assert.equal(inv(next,other).value,2600);
  assert.equal(inv(next,scrap).value,1000);
  await order(2,{action:'reverse',ref:op.ref,reason:'تصحيح'});
  const cleared=await state();
  assert.equal(inv(cleared,main).qty,0);
  assert.equal(inv(cleared,co).value,1200);
  assert.equal(inv(cleared,feed.item).value,12000);
  assert.equal(cleared.materialMoves.length,2);
});

test('تنفيذ جزئي على شهرين يحفظ الكمية الإجمالية والصافي والأرقام التسلسلية للنواتج',async t=>{
  const {main,other,define,order,plan,state,api,post}=await setup(t,'output-partial');
  const s=await state();
  const master=inv(s,other);
  const item=s.items.find(i=>i.code===master.code);
  await api('items',{...item,originalCode:item.code,hasSerialNo:true});
  await define({secondary:[{item:other,qty:10,type:'additional',valuation:'percent',percent:20}]});
  await order(0,plan);
  await order(1,{...receive,qty:4,lossQty:1},400);
  const row=serials=>[{item:other,tracking:[{serials}]}];
  const result=await order(1,{...receive,qty:4,lossQty:1,secondary:row('A B C D')});
  assert.equal(result.processed,'4');
  assert.equal(result.produced,'3');
  await post({...feed,ref:'TAKEN',qty:1,type:'stock_issue'},400);
  await order(2,{...receive,qty:7,secondary:row('E F G H I J K')},400);
  const end=await order(2,{...receive,date:'2025-02-01',qty:6,lossQty:2,secondary:row('E F G H I J')});
  assert.equal(end.lossQty,'3');
  assert.equal(end.produced,'7');
  assert.equal(end.secondary[0].produced,'10');
  assert.equal(end.status,'completed');
  const jan=await state();
  assert.equal(jan.stockRecords.find(r=>r.kind===work).secondary[0].produced,'4');
  assert.equal(inv(jan,main).value,3200);
  const final=await state('owner','2025-02');
  assert.equal(inv(final,main).value,8000);
  assert.equal(inv(final,other).value,2000);
  assert.equal(inv(final,main).qty,7000);
  assert.equal(inv(final,feed.item).qty,0);
});

test('الفاقد الكلي يستهلك المواد مرة واحدة دون إنشاء منتج وهمي ويقبل العكس',async t=>{
  const {main,define,order,plan,state}=await setup(t,'output-loss');
  await define({});
  await order(0,plan);
  const done=await order(1,{...receive,lossQty:10});
  assert.equal(done.produced,'0');
  assert.equal(done.lossQty,'10');
  assert.equal(done.status,'completed');
  const after=await state();
  assert.equal(after.materialMoves.length,2);
  assert.equal(after.balances['515'],10000);
  assert.equal(inv(after,main).value,0);
  await order(2,{action:'reverse',ref:done.operations[0].ref,reason:'عكس الخسارة'});
  assert.equal(inv(await state(),feed.item).value,10000);
});
