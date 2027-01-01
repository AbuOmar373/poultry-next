import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {stockFixture,feed,date,start} from './fixtures/stock-api.mjs';
import {runMigrations} from '../lib/database.mjs';
import {purchaseOrder as PO,salesOrder as SO} from '../public/stock-trade-orders.js';

const receipt='stock-purchase-receipt',delivery='stock-delivery-note',party='شركة الوادي';
const line={...feed,qty:5,price:10},submit={date,action:'submit',party,dueDate:'2025-01-25',lines:[line]};
const bill=(ref,qty,extras={})=>({action:'bill',ref,date,lines:[{index:0,qty}],...extras});
const note=(qty,orderVersion=2,extras={})=>({date,action:'submit',order:'ORD',orderVersion,party,
  lines:[{...line,qty,orderLine:0,...extras}]});
const cancel={action:'cancel',date,reason:'تصحيح'};
const undo=ref=>({...cancel,action:'cancel-bill',ref});
const credit=(invoice,ref,qty)=>({type:'return_item',invoice,ref,qty,lineNo:1,note:'تصحيح'});
const item=s=>s.inventory.find(i=>i.code===feed.item);
const progress=r=>[r.lines[0].fulfilled,r.lines[0].billed,r.lines[0].awaitingQty,r.lines[0].directAvailable];
async function setup(t,name) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(name);
  const find=async(kind,code='ORD',month)=>(await farm.state('owner',month)).stockRecords.find(r=>r.kind===kind && r.code===code);
  const order=(kind,version,values,status,as)=>farm.command(kind,'ORD',version,values,status,as);
  return {...farm,find,order};
}

test('تثبت فاتورة الشراء ضريبتها وذمتها قبل الاستلام وتستنفد كميتها عبر استلامين دون تكرار',async t=>{
  const {order,find,state,command,post,api}=await setup(t,'early-purchase');
  await order(PO,0,submit);
  const first=await order(PO,1,bill('PI',3,{dueDate:'2025-01-25',supplierBill:'V123',lines:[{index:0,qty:3,taxRate:15}]}));
  assert.deepEqual(progress(first),['0','3','3','2']);
  const early=await state();
  assert.equal(early.materialMoves.length,0);
  assert.equal(early.balances.GRNI,3000);
  assert.equal(early.balances['211'],-3450);
  assert.equal(early.balances['113'],450);
  assert.equal(early.invoices.find(r=>r.ref==='PI').balance,3450);
  await order(PO,2,bill('NO',3),400);
  await api('void',{ref:'PI',reason:'تصحيح'},400);
  await order(PO,2,cancel,400);
  await post(credit('PI','RET',1),400);
  const a=await command(receipt,'A',0,note(2));
  assert.equal(a.status,'billed');
  assert.equal(a.lines[0].billed,'2');
  assert.deepEqual(progress(await find(PO)),['2','3','1','2']);
  await command(receipt,'A',1,bill('DUP',1),400);
  await order(PO,2,undo('PI'),400);
  await order(PO,2,{...cancel,action:'close'},400);
  assert.equal((await state()).balances.GRNI,1000);
  const b=await command(receipt,'B',0,note(3));
  assert.equal(b.status,'partial');
  assert.deepEqual(b.lines[0].prebilled,[{ref:'PI',lineNo:1,qty:'1'}]);
  await command(receipt,'B',1,bill('TWO',2));
  assert.equal((await find(PO)).status,'completed');
  const end=await state();
  assert.equal(end.balances.GRNI,0);
  assert.equal(end.balances['211'],-5450);
  assert.deepEqual([item(end).qty,item(end).value],[5000,5000]);
  assert.equal(end.materialMoves.length,2);
  await post(credit('PI','RET',1));
  assert.deepEqual(progress(await find(PO)),['4','4','0','1']);
  assert.equal((await state()).balances.GRNI,0);
  await command(receipt,'A',1,cancel,400);
});

test('تُفوتر المبيعات أولًا دون رصيد وتتبع التكلفة حركة التسليم الجزئي وتعود من سندها الأصلي',async t=>{
  const {order,find,state,command,post,api}=await setup(t,'early-sale');
  await api('accounting/professional',{kind:'company',code:'company',version:0,
    values:{name:'المزرعة',abbr:'BY',stockDeliveredButNotBilled:'SDNB',enableStockDeliveredButNotBilled:true}});
  await order(SO,0,submit);
  await order(SO,1,bill('SI1',1));
  await order(SO,2,bill('SI2',2));
  const before=await state();
  assert.equal(before.balances['112'],3000);
  assert.equal(before.balances['405'],-3000);
  assert.equal(before.materialMoves.length,0);
  await command(delivery,'DN',0,note(4,3),400);
  await post({type:'stock_receipt',ref:'IN',qty:5,amount:20,...feed});
  const delivery1=await command(delivery,'DN',0,note(4,3));
  assert.equal(delivery1.lines[0].prebilled.length,2);
  const partial=await state();
  assert.equal(partial.balances['518'],1200);
  assert.equal(partial.balances.SDNB,400);
  await command(delivery,'DN',1,bill('BF',1));
  assert.equal((await state()).balances.SDNB,0);
  await post(credit('SI2','RET',1));
  const after=await state();
  assert.equal(after.balances['518'],1200);
  assert.equal(item(after).qty,2000);
  assert.equal(item(after).value,800);
  assert.deepEqual(progress(await find(SO)),['3','3','0','2']);
  assert.equal(after.materialMoves.at(-1).originNote,delivery1.lines[0].ref);
  await order(SO,3,bill('SI3',2));
  await command(delivery,'MORE',0,note(2,4));
  assert.equal((await find(SO)).status,'completed');
  await api('void',{ref:'RET',reason:'تصحيح'},400);
});

test('يتحرر ربط الفاتورة عند عكس الاستلام وتمنع المدفوعات إلغاءها حتى تسويتها',async t=>{
  const {order,find,state,command,post,api}=await setup(t,'early-cancel');
  await order(PO,0,submit);
  await order(PO,1,bill('PI',5));
  await command(receipt,'A',0,note(5));
  await command(receipt,'A',1,cancel);
  assert.deepEqual(progress(await find(PO)),['0','5','5','0']);
  await post({type:'open_cash',date:start,ref:'C',amount:100});
  await post({type:'pay',ref:'P',invoice:'PI',amount:50});
  await order(PO,2,undo('PI'),400);
  await api('void',{ref:'P',reason:'تصحيح'});
  const result=await order(PO,2,undo('PI'));
  assert.deepEqual(progress(result),['0','0','0','5']);
  assert(result.directInvoices[0].cancelled);
  assert.equal((await state()).balances.GRNI ?? 0,0);
  await order(PO,3,cancel);
});

test('تحتفظ الفاتورة بمرجع كل دفعة عبر الأشهر وترد الرقم من استلامه وتخصم المرفوض من انتظار الفحص',async t=>{
  const {order,find,state,command,post,api}=await setup(t,'early-trace');
  const master=(await state()).items.find(i=>i.code===feed.item);
  await api('items',{...master,originalCode:feed.item,inspectionBeforePurchase:true,hasBatchNo:true,hasSerialNo:true});
  await command('stock-batch','LOT',0,{item:feed.item,manufactured:start,expiry:'2025-06-01'});
  await order(PO,0,submit);
  await order(PO,1,bill('BAD',1.5),400);
  const feb='2025-02-01';
  await order(PO,1,bill('INV',4,{date:feb}));
  const january=await find(PO);
  assert.equal(january.futureActivity,true);
  assert.equal(january.directInvoices.length,0);
  assert.deepEqual(progress(january),['0','0','0','5']);
  const tracking=serials=>[{batch:'LOT',serials}];
  const receive=(id,serials)=>command(receipt,id,0,{...note(2,2,{tracking:tracking(serials)}),date:feb});
  await command(receipt,'OLD',0,note(2,2,{tracking:tracking('A B')}),400);
  const a=await receive('A','A B');
  const b=await receive('B','C D');
  const get=()=>state('owner','2025-02');
  const held=async()=> (await get()).stockRecords.filter(r=>r.kind==='stock-inspection-hold')
    .flatMap(r=>r.lines).reduce((sum,l)=>sum+l.qty,0);
  assert.equal(await held(),4000);
  await command('stock-quality','Q1',0,{ref:b.lines[0].ref,qty:1,result:'rejected',inspection:'تالف'});
  const back={...credit('INV','RET',1),date:feb,tracking:tracking('D')};
  await post({...back,orderSource:a.lines[0].ref},400);
  await post({...back,orderSource:'NO-REF'},400);
  await post(back);
  const snapshot=await get();
  assert.equal(snapshot.materialMoves.find(m=>m.ref==='RET').originNote,b.lines[0].ref);
  assert.equal(await held(),3000);
  assert.equal((await find(receipt,'B','2025-02')).lines[0].creditedQty,'1');
  await command('stock-quality','Q2',0,{ref:b.lines[0].ref,qty:1,result:'accepted',inspection:'سليم'});
  assert.equal(await held(),2000);
  assert.deepEqual(progress(await find(PO,'ORD','2025-02')),['3','3','0','2']);
  await api('void',{ref:'RET',reason:'تصحيح'});
  assert.equal(await held(),4000);
});

test('يحمي هوية الطرف والصلاحيات والتواريخ وحدود الكمية ويمنع تزوير الربط والتعديل بعد الاعتماد',async t=>{
  const {order,state,post,staff,command}=await setup(t,'early-guard');
  await staff('warehouse');
  await order(PO,0,submit);
  const direct=bill('PI',3);
  await order(PO,1,direct,403,'warehouse');
  await order(PO,1,{...direct,date:start},400);
  await order(PO,1,{...direct,party:'آخر'},400);
  await order(PO,1,{...direct,lines:[{index:0,price:9,qty:1}]},400);
  await order(PO,1,{...direct,lines:[{index:0,qty:1},{index:0,qty:1}]},400);
  await order(PO,1,{...direct,lines:[{index:1,qty:1}]},400);
  await order(PO,1,{...direct,lines:[{index:0,qty:0}]},400);
  await post({type:'purchase',ref:'FAKE',party,lines:[line],postedStockBilling:{direct:true,kind:PO,code:'ORD',orderLines:[0]}},400);
  await post({...credit('PI','RET',1),postedOrderSource:'EXTERNAL'},400);
  await order(PO,1,direct);
  await order(PO,1,bill('STALE',1),409);
  const [one,two]=await Promise.all([order(PO,2,bill('SECOND',2)),order(PO,2,bill('SECOND',2),409)]);
  assert.equal(one.lines[0].billed,'5');
  assert(two.error);
  await command(receipt,'R',0,note(4,2),409);
  const restricted=await state('warehouse');
  assert(!restricted.stockRecords.some(r=>r.directInvoices || r.kind===PO));
  assert(!JSON.stringify(restricted.stockRecords).includes('"SECOND"'));
  assert.equal((await state()).invoices.length,2);
});

test('تسدد فاتورة بندين بترتيب مختلف وتنتقل القيم المقربة عبر الاستلام الجزئي دون بقايا',async t=>{
  const {order,state,command,find}=await setup(t,'early-round');
  const two=[{...line,qty:3,price:'0.3333'},{...line,location:'SILO',qty:2,price:8}];
  await order(PO,0,{...submit,lines:two});
  await order(PO,1,bill('PI',0,{lines:[{index:1,qty:2},{index:0,qty:3}]}));
  const atMain=await command(receipt,'FIRST',0,note(1,2,{price:'0.3333'}));
  assert.equal(atMain.lines[0].prebilled[0].lineNo,2);
  await command(receipt,'LAST',0,{...note(2),lines:two.map((l,orderLine)=>({...l,qty:2,orderLine}))});
  assert.equal((await find(PO)).status,'completed');
  const end=await state();
  assert.equal(end.balances.GRNI,0);
  assert.equal(item(end).value,1700);
  assert.equal(end.balances['211'],-1700);
});

test('تتوقف الموافقة إذا تغيرت ضريبة الفاتورة التلقائية بعد مراجعة الأمر',async t=>{
  const {order,staff,command,state,api,find}=await setup(t,'early-tax');
  await staff('accountant');
  const template=(version,rate)=>api('accounting/professional',{kind:'purchase-tax-template',code:'VAT',version,
    values:{name:'ضريبة المشتريات',date:start,isDefault:true,rows:[{chargeType:'On Net Total',rate,account:'113'}]}});
  await template(0,'15');
  await command('stock-approval-rule','TAX',0,{action:'save',name:'مراجعة التوريد',target:PO,
    operation:'bill',steps:[{name:'تدقيق',role:'accountant'}]});
  await order(PO,0,submit);
  const pending=await order(PO,1,bill('INV',2));
  assert.equal(pending.status,'pending');
  assert.equal(pending.effects[0].grandTotal,'23');
  await template(1,'10');
  await command('stock-approval',pending.code,1,{action:'approve'},400,'accountant');
  assert.equal((await find('stock-approval',pending.code)).status,'pending');
  assert(!(await state()).invoices.find(i=>i.ref==='INV'));
  assert.equal((await find(PO)).lines[0].billed,'0');
});
