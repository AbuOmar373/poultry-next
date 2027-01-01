import assert from 'node:assert/strict';
import test from 'node:test';
import {runMigrations} from '../lib/database.mjs';
import {productionPlan} from '../public/stock-production.js';
import {isolate} from './fixtures/isolate.mjs';
import {date,feed,start,stockFixture} from './fixtures/stock-api.mjs';

const kind='stock-subcontract-order';
const qty=5,location='HOLD',wip='MAKER';
const reject={action:'receive',date,qty,rejectedQty:2,rejectedLocation:location,rejectionReason:'كسر'};
const send=(ref,qty=1,more={})=>({action:'return-rejected',ref,date,qty,reason:'استبدال',...more});
const reverse=row=>({action:'reverse',ref:row.operations.findLast(op=>!op.cancelled).ref,reason:'تصحيح'});
const tracking=(batch,serials)=>[{batch,serials}];
const raw=serials=>[{item:feed.item,tracking:tracking('RAW',serials)}];
async function setup(t,tenant,{serial=false,child=false,secondary=false,standard=false}={}) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(tenant);
  const {api,post,state,command}=farm;
  for (const code of [location,wip]) await api('locations',{code,name:code},201);
  const items=(await state()).items;
  const [item,top,by]=items.filter(i=>i.code!==feed.item).map(i=>i.code);
  if (standard) {
    await api('accounting/professional',{kind:'company',code:'company',version:0,
      values:{name:'المزرعة',abbr:'STD',valuationMethod:'Standard Cost'}});
    for (const product of [feed.item,item]) await command('stock-standard-cost','STD-'+product,0,
      {action:'submit',item:product,date:start,rate:product===feed.item?10:15});
  }
  if (serial) for (const [id,batch] of [[item,'RESULT'],[feed.item,'RAW']]) {
    await api('items',{...items.find(i=>i.code===id),originalCode:id,hasSerialNo:true,hasBatchNo:true});
    await command('stock-batch',batch,0,{item:id,manufactured:start,expiry:'2025-04-01'});
  }
  await post({type:'open_stock',date:start,qty,...feed,amount:50,ref:'START',
    ...(serial && {tracking:tracking('RAW','A B C D E')})});
  await command('stock-bom','BASE',0,{action:'submit',date:start,item,qty:1,lines:[{item:feed.item,qty:1}],
    ...(secondary && {secondary:[{item:by,qty:1,type:'scrap',valuation:'percent',percent:10}]})});
  const supplier='المقاول',rate=3;
  let code='SCO';
  if (child) {
    await command('stock-item',item,0,{subcontract:{supplier,warehouse:wip,rate,leadDays:1}});
    await command('stock-bom','TOP',0,{action:'submit',date:start,item:top,qty:1,lines:[{item,qty:1,child:'BASE'}]});
    const main=await command('stock-work-order','PARENT',0,{action:'submit',date,qty,bom:'TOP',source:'MAIN',target:'SILO',
      reserve:true,skipTransfer:true,subassemblies:true,plannedStart:'2025-01-12'});
    code=main.childOrders[0];
  } else await command(kind,code,0,{action:'submit',date,qty,bom:'BASE',source:'MAIN',wip,target:'SILO',rate,supplier});
  const get=async()=> (await state()).stockRecords.find(r=>r.kind===kind && r.code===code);
  const act=async(values,status,as)=>command(kind,code,(await get()).version,values,status,as);
  await act({action:'transfer',date,qty,...(serial && {lines:raw('A B C D E')})});
  return {...farm,act,item,get,by,code};
}

test('يفصل مرفوضات التعاقد ويعيد حصة المواد دون تكلفة ويعيد فتح الأمر ويحمي إلغاء الحركات',async t=>{
  const {act,get,state,post,item,staff,command}=await setup(t,'contract-reject',{secondary:true});
  await staff('warehouse');
  for (const change of [{rejectedLocation:'MAIN'},{rejectedLocation:wip},{rejectedLocation:'SILO'},
    {rejectedLocation:''},{lossQty:4},{rejectedQty:0},{rejectedQty:6}]) await act({...reject,...change},400);
  const row=await act(reject),receipt=row.operations.at(-1);
  assert.deepEqual([row.produced,row.processed,row.pendingRejected,row.status,receipt.extra],['3','5','2','in_progress','15']);
  const snapshot=await state(),stock=snapshot.inventory.find(i=>i.code===item);
  assert.equal(stock.locations.HOLD,2000);
  assert.equal(stock.rejectedQty,2000);
  assert.equal(stock.value,6000); // 90% of materials plus the full service fee.
  assert.equal(snapshot.materialMoves.find(m=>m.ref===receipt.rejectedRef).value,0);
  await post({item,type:'stock_issue',location,qty:1,ref:'USE'},400);
  await act({action:'close'},400);
  await act(send('MISSING'),400);
  await act(send(receipt.ref,3),400);
  await act(send(receipt.ref,1,{extra:1}),400);
  const returned=await act(send(receipt.ref));
  assert.deepEqual([returned.processed,returned.lines[0].consumed,returned.pendingRejected],['4','4','1']);
  const recovery=(await state()).materialMoves.find(m=>m.recoveredFrom);
  assert.deepEqual([recovery.location,recovery.qty,recovery.value],[wip,1000,0]);
  const expense={action:'submit',date,method:'qty',account:'513',amount:3};
  for (const ref of [receipt.rejectedRef,recovery.ref])
    await command('stock-landed-cost','INVALID',0,{...expense,lines:[{ref}]},400);
  await post({item:feed.item,location:wip,type:'stock_issue',qty:1,ref:'HELD'},400);
  const undone=await act(reverse(returned));
  assert.equal(undone.pendingRejected,'2');
  assert.equal((await state()).materialMoves.some(m=>m.recoveredFrom),false);
  const back=await act(send(receipt.ref,2));
  await act(send(receipt.ref),400);
  assert.equal(back.rejectedReturned,'2');
  assert.equal(productionPlan(back,date).secondary[0].output,0);
  const finished=await act({action:'receive',date,qty:2});
  assert.deepEqual([finished.status,finished.produced,finished.operations.at(-1).extra],['completed','5','0']);
  const end=await state();
  assert.equal(end.inventory.find(i=>i.code===item).qty,5000);
  assert.equal(end.materialMoves.filter(m=>m.item===receipt.secondary[0].item).length,1);
  assert.equal(end.invoices.filter(i=>i.ref.endsWith('-FEE')).length,1);
  assert(!(await state('warehouse')).stockRecords.some(r=>r.kind===kind));
  await act(reverse(finished));
  await act(reverse(await get()));
  await act(reverse(await get()));
  assert.equal((await get()).produced,'0');
  assert.equal((await state()).inventory.find(i=>i.code===feed.item).value,5000);
});

test('يقيّد إرجاع الأرقام التسلسلية بسند المرفوضات ويسترد مواد العملية نفسها فقط',async t=>{
  const {act,get,state}=await setup(t,'reject-serial',{serial:true});
  const receive={...reject,tracking:tracking('RESULT','P1 P2 P3'),lines:raw('A B C D E')};
  await act(receive,400);
  const receipt=(await act({...receive,rejectedTracking:tracking('RESULT','P4 P5')})).operations.at(-1);
  const give=serial=>send(receipt.ref,1,{tracking:tracking('RESULT',serial)});
  await act(give('P3'),400);
  await act(give('P5'));
  await act(give('P5'),400);
  assert.deepEqual((await get()).lines[0].tracking[0].serials,['E']);
  const back=await act(send(receipt.ref));
  assert.deepEqual(back.operations.at(-1).tracking[0].serials,['P4']);
  const replace={action:'receive',date,qty:2,tracking:tracking('RESULT','P4 P5')};
  await act({...replace,lines:raw('A B')},400);
  const done=await act({...replace,lines:raw('D E')});
  assert.equal(done.status,'completed');
  assert.equal((await state()).materialMoves.filter(m=>m.recoveredFrom).length,2);
});

test('يبقى أمر شراء الخدمة مفتوحًا ويحجب التجميع حتى تعويض المرفوض ويحترم تاريخ التقرير',async t=>{
  const {act,state,command}=await setup(t,'reject-part',{child:true});
  const purchase=async (month='2025-01')=>(await state('owner',month)).stockRecords.find(r=>r.kind==='stock-subcontract-purchase');
  const result=await act({...reject,rejectedQty:5});
  const ref=result.operations.at(-1).ref;
  assert.equal((await purchase()).status,'partial');
  assert.equal((await purchase()).lines[0].pendingRejected,'5');
  const parent={action:'receive',date:'2025-02-02',qty};
  await command('stock-work-order','PARENT',1,parent,400);
  const back=await act(send(ref,5,{date:'2025-02-01'}));
  assert.equal(productionPlan(back,date).output,0);
  assert.equal((await purchase()).lines[0].pendingRejected,'5');
  await command(kind,back.code,back.version,parent);
  const bill=await purchase('2025-02');
  assert.deepEqual([bill.status,bill.lines[0].received,bill.lines[0].actual],['completed','5','15']);
  await command('stock-work-order','PARENT',1,parent);
});

test('يتوازن استرداد الخام عند التكلفة المعيارية دون مصروف خدمة جديد',async t=>{
  const {act,state}=await setup(t,'contract-standard',{standard:true});
  const receipt=(await act(reject)).operations.at(-1);
  const reversal=(await act(send(receipt.ref,2))).operations.at(-1);
  const result=await state();
  const movements=result.materialMoves.filter(m=>reversal.refs.includes(m.ref));
  assert.deepEqual(movements.map(m=>[m.qty,m.value]),[[-2000,0],[2000,2000]]);
  assert.equal(movements[1].acquisitionValue,0);
  assert.equal(result.inventory.find(i=>i.code===feed.item).value,2000);
  assert.equal(result.invoices.filter(i=>i.ref.endsWith('-FEE')).length,1);
  for (const e of result.journal.filter(e=>reversal.refs.includes(e.ref)))
    assert.equal(e.lines.reduce((n,l)=>n+(l.debit || 0)-(l.credit || 0),0),0);
});

test('يربط الإرجاع بالاستلام الصحيح عند تعدد الشحنات في المستودع نفسه ويمنع تكرار التسلسل',async t=>{
  const {act}=await setup(t,'contract-multiple',{serial:true});
  const part=(qty,letters,good,bad)=>act({...reject,qty,rejectedQty:1,lines:raw(letters),
    tracking:tracking('RESULT',good),rejectedTracking:tracking('RESULT',bad)});
  const first=(await part(2,'A B','F1','F2')).operations.at(-1);
  const second=(await part(3,'C D E','F3 F4','F5')).operations.at(-1);
  await act(send(first.ref,1,{tracking:tracking('RESULT','F5')}),400);
  const back=await act(send(second.ref,1));
  assert.deepEqual(back.operations.at(-1).tracking[0].serials,['F5']);
  assert.deepEqual(back.lines[0].tracking[0].serials,['E']);
  await act(send(first.ref,1));
  const again=await act({...reject,qty:2,tracking:undefined,rejectedTracking:tracking('RESULT','F2 F5'),lines:raw('B E')});
  assert.equal(again.operations.at(-1).extra,'0');
  assert.equal(again.pendingRejected,'2');
  await act(send(again.operations.at(-1).ref,2,{tracking:tracking('RESULT','F5 F5')}),400);
  assert.equal((await act(send(again.operations.at(-1).ref,2))).pendingRejected,'0');
});
