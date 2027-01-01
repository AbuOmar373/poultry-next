import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {stockFixture,feed,start,date} from './fixtures/stock-api.mjs';
import {runMigrations} from '../lib/database.mjs';
import {stockReport} from '../public/stock-reports.js';
import {purchaseOrder,salesOrder} from '../public/stock-trade-orders.js';

const party='العربية',dueDate='2025-01-15',feb='2025-02-03';
const receipt='stock-purchase-receipt',delivery='stock-delivery-note',work='stock-work-order';
const line={...feed,qty:5,price:10};
const order={action:'submit',date,party,dueDate,lines:[line]};
const linked=(qty,props={},order='ORD',orderVersion=1)=>({action:'submit',date,party,order,orderVersion,
  lines:[{...line,orderLine:0,qty,...props}]});
const bill=(qty,ref='B')=>({date,ref,action:'bill',lines:[{index:0,qty}]});
const back=(qty,ref='RET',rejected=false)=>({date,ref,action:'return',lines:[{index:0,qty,rejected}]});
const act=action=>({action,date,reason:'تصحيح'});
const projected=state=>stockReport(state,{plan:true,item:feed.item}).bins.find(r=>r.location==='MAIN');
async function setup(t,name) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(name);
  const find=async (kind,id='ORD',month)=>(await farm.state('owner',month)).stockRecords.find(r=>r.kind===kind && r.code===id);
  return {...farm,find};
}

test('أمر شراء مع استلام جزئي ومرفوض وبديل وفاتورة مشتركة وإعادة فتح الكميات دون قيد مزدوج',async t=>{
  const {command,find,state,staff}=await setup(t,'po-life');
  await staff('warehouse');
  await command(purchaseOrder,'ORD',0,order,403,'warehouse');
  await command(purchaseOrder,'ORD',0,{...order,dueDate:start},400);
  await command(purchaseOrder,'ORD',0,{...order,action:'draft'});
  assert.equal(projected(await state()).expected,0);
  const po=await command(purchaseOrder,'ORD',1,order);
  assert.equal(po.status,'submitted');
  assert.equal(projected(await state()).expected,5000);
  const limited=await state('warehouse');
  assert(!limited.stockRecords.some(r=>r.kind===purchaseOrder || r.party===party));
  assert.equal(projected(limited).expected,5000);
  const first=linked(2,{rejectedQty:1,rejectedLocation:'SILO'},'ORD',2);
  await command(receipt,'RX',0,{...first,orderVersion:1},409);
  await command(receipt,'RX',0,{...first,party:'آخر'},400);
  await command(receipt,'RX',0,linked(6,{},'ORD',2),400);
  await command(receipt,'RX',0,linked(1,{price:11},'ORD',2),400);
  await command(receipt,'RX',0,{...first,action:'draft'});
  assert.equal((await find(purchaseOrder)).lines[0].fulfilled,'0');
  await command(receipt,'RX',1,first);
  assert.equal(projected(await state()).expected,3000);
  await command(receipt,'RX',2,back(1,'RJ',true));
  await command(receipt,'RX',3,back(1));
  const partial=await find(purchaseOrder);
  assert.equal(partial.status,'partial');
  assert.equal(partial.lines[0].remaining,'4');
  await command(receipt,'RY',0,linked(4,{},'ORD',2));
  assert.equal((await find(purchaseOrder)).status,'to-bill');
  await command(receipt,'RX',4,{...act('cancel-return'),ref:'RET'},400);
  await command(receipt,'RX',4,{...bill(1),additional:[{code:'RY',version:1,lines:[{index:0,qty:4}]}]});
  const result=await state();
  assert.equal(result.inventory.find(i=>i.code===feed.item).value,5000);
  assert.equal(result.balances.GRNI,0);
  assert.equal(result.invoices.find(i=>i.ref==='B').balance,5000);
  assert.equal((await find(purchaseOrder)).status,'completed');
  await command(receipt,'RX',5,{...act('cancel-bill'),ref:'B',additional:[{code:'RY',version:2}]});
  await command(receipt,'RY',3,act('cancel'));
  await command(receipt,'RX',6,{...act('cancel-return'),ref:'RET'});
  assert.equal((await find(purchaseOrder)).lines[0].remaining,'3');
  await command(purchaseOrder,'ORD',2,act('cancel'),400);
});

test('حجز أمر البيع يراقب المتاح ويحرر الجزء المسلّم فقط ويعيد الحجز عند الارتجاع',async t=>{
  const {post,state,command,find}=await setup(t,'so-hold');
  const submit={...order,reserve:true};
  await command(salesOrder,'ORD',0,submit,400);
  await post({type:'stock_receipt',...feed,qty:6,amount:60,ref:'ST'});
  await command(salesOrder,'ORD',0,submit);
  const {required,reserved,available,projected:later}=projected(await state());
  assert.deepEqual([required,reserved,available,later],[5000,5000,1000,1000]);
  await post({type:'stock_issue',...feed,qty:2,ref:'OTHER'},400);
  await command(delivery,'D',0,linked(3));
  assert.equal(projected(await state()).reserved,2000);
  await command(delivery,'D',1,back(1));
  assert.equal((await find(salesOrder)).lines[0].reservedQty,'3');
  await command(delivery,'D',2,bill(2));
  assert.equal((await find(salesOrder)).lines[0].billed,'2');
  await command(salesOrder,'ORD',1,act('stop'));
  assert.equal(projected(await state()).reserved,0);
  await command(delivery,'MORE',0,linked(1,{},'ORD',2),400);
  await command(salesOrder,'ORD',2,act('resume'));
  await command(salesOrder,'ORD',3,act('reserve'));
  await command(salesOrder,'ORD',4,act('release'));
  await command(salesOrder,'ORD',5,{...act('close'),date:feb});
  assert.equal((await find(salesOrder)).status,'partial');
  assert.equal((await find(salesOrder)).futureActivity,true);
  assert.equal((await find(salesOrder,'ORD','2025-02')).status,'closed');
});

test('يعتمد المحاسب طلب توريد ويتابع دفتر المخزون تاريخه قبل وصول الشحنة وبعدها',async t=>{
  const {command,staff,find}=await setup(t,'po-approvals');
  await staff('accountant');
  await command('stock-approval-rule','RULE',0,{action:'save',target:purchaseOrder,name:'موافقة',operation:'submit',
    minAmount:50,supplier:party,steps:[{name:'تدقيق',role:'accountant'}]});
  const pending=await command(purchaseOrder,'ORD',0,order);
  assert.equal(pending.status,'pending');
  assert.equal(pending.effects[0].amount,'50');
  assert(!await find(purchaseOrder));
  await command('stock-approval',pending.code,1,{action:'approve'},200,'accountant');
  await command(receipt,'A',0,{...linked(2),date:feb});
  assert.equal((await find(purchaseOrder)).status,'submitted');
  assert.equal((await find(purchaseOrder)).lines[0].fulfilled,'0');
  assert.equal((await find(purchaseOrder,'ORD','2025-02')).lines[0].fulfilled,'2');
});

test('مصدر تصنيع من أمر شراء مستقل يغطّي أمر بيع محددًا ويمنع تكرار التخطيط أو إلغاء توريد مخصّص',async t=>{
  const {command,find,state}=await setup(t,'trade-plan');
  const product=(await state()).inventory.find(i=>i.code!==feed.item).code;
  await command('stock-bom','PART',0,{action:'submit',date:start,item:product,qty:1,lines:[{item:feed.item,qty:1}]});
  await command(purchaseOrder,'ORD',0,order);
  await command(salesOrder,'ORD',0,{...order,lines:[{...line,item:product,location:'SILO',qty:3}]});
  const plan={action:'submit',date,plannedStart:dueDate,source:'MAIN',target:'SILO',qty:3,bom:'PART',
    skipTransfer:true,includeIncoming:true,reserve:true,salesOrder:'ORD',salesOrderLine:0,salesOrderVersion:1};
  const created=await command(work,'W',0,plan);
  assert.equal(created.lines[0].incoming[0].kind,purchaseOrder);
  await command(work,'EXTRA',0,plan,400);
  await command(purchaseOrder,'ORD',1,act('stop'),400);
  await command(salesOrder,'ORD',1,act('cancel'),400);
  const receive={action:'receive',date:dueDate,qty:3};
  await command(work,'W',1,receive,400);
  await command(receipt,'R',0,linked(3));
  await command(receipt,'R',1,act('cancel'),400);
  await command(receipt,'R',1,back(1),400);
  assert.equal(projected(await state()).reserved,3000);
  await command(work,'W',1,receive);
  assert.equal((await find(salesOrder)).lines[0].plannedQty,'3');
  await command(delivery,'DEL',0,{...linked(3,{item:product,location:'SILO'}),date:dueDate});
  assert.equal((await find(salesOrder)).status,'to-bill');
  assert.equal((await find(salesOrder)).lines[0].remaining,'0');
});

test('يحترم أمر البيع مرتجع السطر المفوتر من إشعارين ولا يقبل عكسه بعد تسليم البديل',async t=>{
  const {post,command,find,api,state}=await setup(t,'trade-credit');
  await post({type:'stock_receipt',...feed,qty:8,amount:80,ref:'IN'});
  await command(salesOrder,'ORD',0,{...order,reserve:true});
  await command(delivery,'DN1',0,linked(2));
  await command(delivery,'DN2',0,linked(3));
  await command(delivery,'DN1',1,{...bill(2,'SI'),additional:[{code:'DN2',version:1,lines:[{index:0,qty:3}]}]});
  assert.equal((await find(salesOrder)).status,'completed');
  await post({date:feb,type:'return_item',invoice:'SI',lineNo:2,qty:1,note:'تصحيح',ref:'CN'});
  const snapshot=await find(salesOrder);
  assert.equal(snapshot.status,'completed');
  assert.equal(snapshot.futureActivity,true);
  const current=await find(salesOrder,'ORD','2025-02');
  const [row]=current.lines;
  assert.deepEqual([row.fulfilled,row.billed,row.returned,row.reservedQty],['4','4','1','1']);
  assert.equal(projected(await state('owner','2025-02')).reserved,1000);
  await command(delivery,'DN3',0,linked(1),400);
  await command(delivery,'DN3',0,{...linked(1),date:feb});
  await api('void',{ref:'CN',reason:'خطأ'},400);
  await command(delivery,'DN3',1,act('cancel'));
  await api('void',{ref:'CN',reason:'خطأ'});
  assert.equal((await find(salesOrder,'ORD','2025-02')).status,'completed');
});

test('يمنع حجز رف غير متاح ويطبّق تسعير الشراء تلقائيًا ويحمي السعر المتفق عليه في الإشعار والفاتورة',async t=>{
  const {command,post,find,state}=await setup(t,'trade-price');
  await command('stock-inventory-dimension','Shelf',0,{action:'save',name:'الرف',mandatory:true,validateNegative:true,
    options:[{code:'A',name:'أ'},{code:'B',name:'ب'}]});
  const tags=Shelf=>({inventoryDimensions:{Shelf}});
  const tagged=(shelf,price)=>({...order,lines:[{...line,price,...tags(shelf)}]});
  await command('stock-price','BUY',0,{item:'F01',list:'خاص',from:date,buying:true,rate:'4.5'});
  const po=await command(purchaseOrder,'ORD',0,tagged('A'));
  assert.equal(po.amount,'22.5');
  await command(receipt,'BAD',0,linked(5,{price:'4.5',...tags('B')}),400);
  await command(receipt,'R',0,linked(5,{price:'4.5'}));
  await command(receipt,'R',1,{...bill(5),lines:[{index:0,qty:5,price:'1'}]},400);
  assert.deepEqual((await find(receipt,'R')).lines[0].inventoryDimensions,{Shelf:'A'});
  await command(salesOrder,'ORD',0,{...tagged('B',7),reserve:true},400);
  await command(salesOrder,'ORD',0,{...tagged('A',7),reserve:true});
  await post({type:'stock_issue',...feed,qty:1,ref:'BYPASS',...tags('A')},400);
  await command(delivery,'D',0,linked(5,{price:'7'}));
  assert.equal(projected(await state()).available,0);
});

test('ينتقل حجز الدفعة والرقم التسلسلي من فحص الجودة إلى خطة التصنيع مرة واحدة',async t=>{
  const {api,state,command,find}=await setup(t,'po-inspection');
  const item=(await state()).items.find(i=>i.code===feed.item);
  await api('items',{...item,originalCode:feed.item,inspectionBeforePurchase:true,hasBatchNo:true,hasSerialNo:true});
  await command('stock-batch','LOT',0,{item:feed.item,manufactured:start,expiry:'2025-06-01'});
  const product=(await state()).inventory.find(i=>i.code!==feed.item).code;
  await command('stock-bom','PART',0,{action:'submit',date:start,item:product,qty:1,lines:[{item:feed.item,qty:1}]});
  await command(purchaseOrder,'ORD',0,order);
  await command(work,'W',0,{action:'submit',date,plannedStart:dueDate,bom:'PART',source:'MAIN',target:'SILO',
    qty:3,skipTransfer:true,includeIncoming:true,reserve:true});
  const tracking=[{batch:'LOT',serials:'A B C'}];
  const r=await command(receipt,'R',0,linked(3,{tracking}));
  assert.equal(projected(await state()).reserved,3000);
  assert.equal((await find(work,'W')).lines[0].incoming[0].received,'0');
  const produce={action:'receive',date:dueDate,qty:3,lines:[{item:feed.item,tracking}]};
  await command(work,'W',1,produce,400);
  await command('stock-quality','Q1',0,{ref:r.lines[0].ref,qty:3,result:'accepted',inspection:'سليم'});
  const part=(await find(work,'W')).lines[0];
  assert.equal(part.incoming[0].received,'3');
  assert.deepEqual(part.receipts[0].tracking[0].serials,['A','B','C']);
  assert.equal(projected(await state()).reserved,3000);
  await command(work,'W',1,produce);
  await command('stock-quality','Q1',1,act('cancel'),400);
});

test('يتبع موعد الأمر آخر بنوده وتحتسب الخطة التوريدات المستحقة فقط حتى يوم البدء',async t=>{
  const {command,state,find}=await setup(t,'po-schedules');
  const product=(await state()).inventory.find(i=>i.code!==feed.item).code;
  const lines=[{...line,qty:3,dueDate:feb},{...line,qty:2}];
  await command(purchaseOrder,'ORD',0,{...order,lines:[{...line,dueDate:start}]},400);
  const po=await command(purchaseOrder,'ORD',0,{...order,lines});
  assert.equal(po.dueDate,feb);
  assert.deepEqual((await find(purchaseOrder)).lines.map(l=>l.dueDate),[feb,dueDate]);
  await command('stock-bom','PART',0,{action:'submit',date:start,item:product,qty:1,lines:[{item:feed.item,qty:1}]});
  const plan={action:'submit',date,plannedStart:dueDate,bom:'PART',source:'MAIN',target:'SILO',qty:2,
    skipTransfer:true,includeIncoming:true,reserve:true};
  await command(work,'EARLY',0,{...plan,qty:3},400);
  const workOrder=await command(work,'W',0,plan);
  assert.deepEqual(workOrder.lines[0].incoming.map(l=>[l.index,l.qty,l.date]),[[1,'2',dueDate]]);
  await command(receipt,'RX',0,linked(2,{orderLine:1}));
  await command(work,'W',1,{action:'receive',date:dueDate,qty:2});
  const sale=await command(salesOrder,'SO',0,{...order,dueDate:undefined,lines:[{...line,dueDate}]});
  assert.equal(sale.dueDate,dueDate);
});
