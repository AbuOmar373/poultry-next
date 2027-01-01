import test from 'node:test';
import assert from 'node:assert/strict';
import {isolate} from './fixtures/isolate.mjs';
import {runMigrations} from '../lib/database.mjs';
import {stockFixture,date,feed,start} from './fixtures/stock-api.mjs';
import {stockReport} from '../public/stock-reports.js';
import {stockDiagnostics} from '../public/stock-diagnostics.js';

const receipt='stock-purchase-receipt',delivery='stock-delivery-note';
const submit={date,party:'الطرف',action:'submit',lines:[{...feed,qty:10,price:7}]};
const bill=(ref,qty,price)=>({action:'bill',date,ref,lines:[{index:0,qty,price}]});
const back=(ref,qty,rejected=false)=>({action:'return',date,ref,lines:[{index:0,qty,rejected}]});
const cancel={action:'cancel',reason:'خطأ في البند'};
async function setup(t,name) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(name);
  const note=(kind,id)=>(...args)=>farm.command(kind,id,...args);
  return {...farm,receive:note(receipt,'R1'),deliver:note(delivery,'D1')};
}

test('الاستلام يفصل المرفوضات ويسوي الاستحقاق بالفواتير الجزئية والمرتجعات دون تكرار المخزون',async t=>{
  const {receive,api,state,staff,post}=await setup(t,'unbilled-purchase');
  await staff('warehouse');
  const goods={...submit,lines:[{...submit.lines[0],rejectedQty:2,rejectedLocation:'SILO'}]};
  await receive(0,goods,403,'warehouse');
  await receive(0,{...goods,action:'draft'});
  assert.equal((await state()).materialMoves.length,0);
  const r=await receive(1,goods);
  assert.equal(r.status,'unbilled');
  const initial=await state();
  assert.equal(initial.balances.GRNI,-7000);
  assert.equal(initial.invoices.length,0);
  assert.equal(initial.inventory.find(i=>i.code===feed.item).value,7000);
  assert.equal(initial.inventory.find(i=>i.code===feed.item).locations.SILO,2000);
  const {bins}=stockReport(initial,{item:feed.item,plan:true});
  assert.equal(bins.find(b=>b.location==='SILO').available,0);
  assert.equal(bins.find(b=>b.location==='MAIN').value,7000);
  await post({type:'stock_issue',ref:'BAD',...feed,location:'SILO',qty:1},400);
  await api('void',{ref:r.lines[0].ref,reason:'خطأ'},400);
  await receive(2,bill('B0',11),400);
  assert.equal((await receive(2,bill('B1',4,8))).status,'partial');
  await receive(2,bill('B2',6),409);
  await receive(3,bill('B3',7),400);
  await receive(3,cancel,400);
  await api('void',{ref:'B1',reason:'خطأ'},400);
  const partial=await state();
  assert.equal(partial.materialMoves.length,2);
  assert.equal(partial.balances.GRNI,-4200);
  assert.equal(partial.balances.PN1,400);
  assert.equal(partial.balances['211'],-3200);
  await receive(3,back('RJ1',2,true));
  await receive(4,back('RETURN',1));
  const complete=await receive(5,bill('B4',5));
  assert.equal(complete.status,'billed');
  const done=await state();
  assert.equal(done.balances.GRNI,0);
  assert.equal(done.inventory.find(i=>i.code===feed.item).value,6300);
  assert.equal(done.materialMoves.length,4);
  assert(stockDiagnostics('stock-valuation-comparison',done,{from:start,financial:true}).rows.every(r=>r.status==='matched'));
  await receive(6,{...cancel,action:'cancel-bill',ref:'B4'});
  await receive(7,{...cancel,action:'cancel-return',ref:'RETURN'});
  assert.equal((await state()).balances.GRNI,-4200);
  await receive(8,{...cancel,action:'cancel-bill',ref:'B1'});
  await receive(9,{...cancel,action:'cancel-return',ref:'RJ1'});
  await receive(10,cancel);
  assert.equal((await state()).materialMoves.length,0);
});

test('التسليم يثبت التكلفة مرة واحدة قبل الإيراد ويتيح مرتجعًا قبل الفوترة وبعدها',async t=>{
  const {deliver,post,state,staff}=await setup(t,'unbilled-sale');
  await staff('warehouse');
  await post({date:start,type:'purchase',ref:'IN',...feed,qty:10,price:3,party:'المورد'});
  await deliver(0,submit);
  const initial=await state();
  assert.equal(initial.balances['518'],3000);
  assert.equal(initial.invoices.length,1);
  assert.equal((await state('warehouse')).materialMoves.at(-1).deliveryValue,undefined);
  await deliver(1,bill('S1',5));
  await deliver(2,back('RETURN',1));
  await deliver(3,{...bill('S2',4),date:'2025-02-01'});
  const jan=await state();
  assert.equal(jan.stockRecords.find(r=>r.kind===delivery).status,'partial');
  assert.equal(jan.stockRecords.find(r=>r.kind===delivery).futureActivity,true);
  assert.equal(jan.balances['518'],2700);
  assert.equal(jan.balances['405'],-3500);
  assert.equal(jan.materialMoves.length,3);
  await post({type:'return_item',ref:'CREDIT',invoice:'S1',lineNo:1,qty:2,note:'تالف'});
  const end=await state('owner','2025-02');
  assert.equal(end.stockRecords.find(r=>r.kind===delivery).status,'billed');
  assert.equal(end.balances['518'],2100);
  assert.equal(end.balances['405'],-4900);
  assert.equal(end.inventory.find(i=>i.code===feed.item).value,900);
  assert.equal(end.materialMoves.at(-1).originNote,initial.materialMoves.at(-1).ref);
});

test('تثبيت حسابات الشركة وتأجيل تكلفة المبيعات حتى إصدار الفاتورة مع ضريبة البند',async t=>{
  const {receive,deliver,api,state}=await setup(t,'deferred-cost');
  const company=version=>api('accounting/professional',{kind:'company',code:'company',version,
    values:{name:'المزرعة',abbr:'BY',stockReceivedButNotBilled:'GRNI',stockDeliveredButNotBilled:'SDNB',
      enableStockDeliveredButNotBilled:!version}});
  await company(0);
  await receive(0,submit);
  const tax={...bill('PI',10),supplierBill:'B-001',dueDate:'2025-02-12',lines:[{index:0,qty:10,taxRate:'15'}]};
  await receive(1,tax);
  await deliver(0,submit);
  await company(1);
  const initial=await state();
  assert.equal(initial.balances.SDNB,7000);
  assert.equal(initial.balances['518'] ?? 0,0);
  assert.equal(initial.balances.GRNI,0);
  assert.equal(initial.invoices.find(e=>e.ref==='PI').total,8050);
  await deliver(1,bill('SI',3,9));
  await deliver(2,back('DNRET',1));
  const partial=await state();
  assert.equal(partial.balances.SDNB,4200);
  assert.equal(partial.balances['518'],2100);
  await deliver(3,bill('SI2',6,9));
  const final=await state();
  assert.equal(final.balances.SDNB,0);
  assert.equal(final.balances['518'],6300);
  assert.equal(final.inventory.find(i=>i.code===feed.item).value,700);
});

test('يشترط فحص الاستلام ويحمي الفحص بعد الفوترة والتتبع عند إرجاع سطر برقم تسلسلي',async t=>{
  const {receive,deliver,api,state,command,post}=await setup(t,'receipt-trace');
  const item=(await state()).items.find(i=>i.code===feed.item);
  await api('items',{...item,originalCode:feed.item,inspectionBeforePurchase:true,hasBatchNo:true,hasSerialNo:true});
  await command('stock-batch','LOT',0,{item:feed.item,manufactured:start,expiry:'2025-06-01'});
  const tracking=serials=>[{serials,batch:'LOT'}];
  const line={...feed,price:7,qty:3,tracking:tracking('A B C')};
  await receive(0,submit,400);
  const r=await receive(0,{...submit,lines:[line]});
  await receive(1,bill('PI',3),400);
  await command('stock-quality','Q1',0,{ref:r.lines[0].ref,qty:3,result:'accepted',inspection:'سليم'});
  await receive(1,bill('PI',3));
  await command('stock-quality','Q1',1,cancel,400);
  await deliver(0,{...submit,lines:[{...line,qty:1,tracking:tracking('A')},{...line,qty:2,tracking:tracking('B C')}]});
  await deliver(1,{...bill('SI',1),lines:[{index:0,qty:1},{index:1,qty:1}]});
  const credit={type:'return_item',note:'مرتجع',ref:'CN',invoice:'SI',lineNo:2,qty:1};
  await post({...credit,tracking:tracking('A')},400);
  await post({...credit,tracking:tracking('B')});
  await deliver(2,{...back('RT',1),lines:[{index:1,qty:1,tracking:tracking('C')}]});
  assert.equal((await state()).inventory.find(i=>i.code===feed.item).qty,2000);
});

test('يرجع بضاعة الإشعار من طبقتها الأصلية حتى بعد فاتورة جزئية وتعديل تكلفة الوصول',async t=>{
  const {receive,post,api,state,command}=await setup(t,'unbilled-valuation');
  await api('accounting/professional',{kind:'company',code:'company',version:0,
    values:{name:'المزرعة',abbr:'BY',valuationMethod:'FIFO'}});
  await post({type:'purchase',...feed,ref:'OLD',date:start,price:2,qty:6,party:'مورد آخر'});
  const received=await receive(0,{...submit,lines:[{...feed,qty:3,price:7,rejectedQty:1,rejectedLocation:'SILO'}]});
  const [l]=received.lines;
  await receive(1,bill('PART',2,7));
  const costs=ref=>({action:'submit',date,account:'519',amount:3,method:'qty',lines:[{ref}]});
  await command('stock-landed-cost','LC',0,costs(l.rejectedRef),400);
  await command('stock-landed-cost','LC',0,costs(l.ref));
  await receive(2,back('RET',1));
  await post({type:'return_item',invoice:'PART',ref:'CREDIT',lineNo:1,qty:1,note:'إرجاع'});
  const now=await state();
  assert.deepEqual(now.materialMoves.filter(m=>m.type==='return_item').map(m=>m.value),[-800,-800]);
  assert.equal(now.inventory.find(i=>i.code===feed.item).value,2000);
  assert.equal(now.balances.GRNI,0);
  assert(stockDiagnostics('stock-valuation-comparison',now,{from:start,financial:true}).rows.every(r=>r.status==='matched'));
  await command('stock-landed-cost','LC',1,cancel);
  assert.equal((await state()).inventory.find(i=>i.code===feed.item).value,1900);
});

test('يتبع تعديل تكلفة الوصول اللاحق المكوّن حتى تكلفة مبيع المنتج دون مضاعفة الأجرة',async t=>{
  const {state,receive,deliver,command}=await setup(t,'order-adjusted-value');
  const r=await receive(0,submit);
  const item=(await state()).inventory.find(i=>i.code!==feed.item).code;
  await command('stock-bom','MIX',0,{action:'submit',date,item,qty:1,lines:[{item:feed.item,qty:2}]});
  await command('stock-work-order','W1',0,{action:'submit',date,source:'MAIN',target:'MAIN',
    bom:'MIX',qty:4,rate:'1',skipTransfer:true});
  await command('stock-work-order','W1',1,{action:'receive',date,qty:4});
  await deliver(0,{...submit,lines:[{...feed,item,qty:2,price:30}]});
  await deliver(1,bill('SI',1));
  await receive(1,bill('PI',10));
  assert.equal((await state()).balances['518'],3000);
  await command('stock-landed-cost','LC',0,{action:'submit',date,account:'519',amount:10,method:'qty',
    lines:[{ref:r.lines[0].ref}]});
  const after=await state();
  assert.equal(after.inventory.find(i=>i.code===item).value,3400);
  assert.equal(after.inventory.find(i=>i.code===feed.item).value,1600);
  assert.equal(after.balances['518'],3400);
  assert.equal(after.balances.GRNI,0);
  assert.equal(after.invoices.find(b=>b.ref==='PI').total,7000);
  await command('stock-landed-cost','LC',1,cancel);
  assert.equal((await state()).balances['518'],3000);
});

test('استلام مرفوض بالكامل يحفظ عهدة المورد دون مبلغ أو فاتورة أو أثر في المخزون المتاح',async t=>{
  const {receive,state,api,command}=await setup(t,'rejected-receipt');
  const item=(await state()).items.find(i=>i.code===feed.item);
  await api('items',{...item,originalCode:feed.item,hasBatchNo:true,hasSerialNo:true});
  await command('stock-batch','LOT',0,{item:feed.item,manufactured:start,expiry:'2025-06-01'});
  const tracking=[{batch:'LOT',serials:'A B'}];
  const line={...feed,qty:0,rejectedQty:2,rejectedLocation:'SILO',rejectedTracking:tracking};
  await receive(0,{...submit,lines:[{...line,rejectedQty:0}]},400);
  const receipt=await receive(0,{...submit,lines:[line]});
  assert.equal(receipt.status,'rejected');
  assert.equal(receipt.lines[0].ref,undefined);
  const snapshot=await state();
  assert.equal(snapshot.materialMoves.length,1);
  assert.equal(snapshot.materialMoves[0].value,0);
  assert.equal(snapshot.balances.GRNI ?? 0,0);
  await receive(1,bill('NO',1),400);
  const result=await receive(1,{...back('RET',2,true),lines:[{index:0,rejected:true,qty:2,tracking}]});
  assert.equal(result.status,'returned');
  assert.equal((await state()).inventory.find(i=>i.code===feed.item).qty,0);
});

test('يحجز الاستلام الخاضع للفحص رصيده ويقبل فوترة صافي الكمية بعد رد المرفوض',async t=>{
  const {receive,post,api,state,command}=await setup(t,'inspection-holds');
  const flag=async value=>{
    const item=(await state()).items.find(i=>i.code===feed.item);
    await api('items',{...item,originalCode:feed.item,inspectionBeforePurchase:value});
  };
  await flag(true);
  const {lines:[{ref}]}=await receive(0,submit);
  await flag(false);
  const issue={type:'stock_issue',...feed,qty:1,ref:'ISSUE'};
  await receive(1,bill('PI',8),400);
  await post(issue,400);
  const pending=stockReport(await state(),{plan:true,item:feed.item}).bins.find(b=>b.location==='MAIN');
  assert.equal(pending.available,0);
  await command('stock-quality','Q1',0,{ref,qty:8,result:'accepted',inspection:'سليم'});
  await command('stock-quality','Q2',0,{ref,qty:2,result:'rejected',inspection:'مرفوض'});
  await receive(1,bill('PI',8),400);
  await receive(1,back('RETURN',2));
  await post(issue);
  await command('stock-quality','Q1',1,cancel,400);
  await receive(2,bill('PI',8));
  assert.equal((await state()).balances.GRNI,0);
});
