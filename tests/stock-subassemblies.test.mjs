import assert from 'node:assert/strict';
import test from 'node:test';
import { runMigrations } from '../lib/database.mjs';
import { stockReport } from '../public/stock-reports.js';
import { productionTracking } from '../public/stock-production.js';
import { isolate } from './fixtures/isolate.mjs';
import { stockFixture,feed,start,date } from './fixtures/stock-api.mjs';

const work='stock-work-order';
const plan={action:'submit',date,bom:'TOP',qty:1,source:'MAIN',target:'SILO',skipTransfer:true,
  subassemblies:true,reserve:true};
const cancel={action:'cancel',reason:'تصحيح الخطة'};
const receive=(qty,changes={})=>({action:'receive',date,qty,...changes});
const undo=row=>({action:'reverse',ref:row.operations.findLast(op=>!op.cancelled).ref,reason:'تصحيح الكمية'});
const raw={item:feed.item,qty:1};
const owned=(snapshot,item)=>snapshot.inventory.find(r=>r.code===item);
const orders=snapshot=>snapshot.stockRecords.filter(r=>r.kind===work);
const bin=(state,item)=>stockReport(state,{plan:true}).bins.find(r=>r.item===item && r.location==='MAIN');

async function setup(t,tenant) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(tenant);
  const {post,state,command}=farm;
  const [part,finished,other,base]=(await state()).inventory.filter(r=>r.code!==feed.item).map(r=>r.code);
  const bom=(code,item,lines,fields={})=>command('stock-bom',code,0,
    {action:'submit',date:start,item,qty:1,lines,...fields});
  const purchase=(qty,price=5)=>post({ref:'RAW',type:'purchase',date:start,...feed,qty,price,party:'مورد'});
  const order=(...args)=>command(work,...args);
  const get=async code=>orders(await state()).find(r=>r.code===code);
  const act=async(code,values,status)=>order(code,(await get(code)).version,values,status);
  return {...farm,part,finished,other,base,bom,purchase,order,get,act};
}

// Local ERPNext manufacturing/doctype/production_plan/test_production_plan.py
// test_raw_materials_cover_sub_assembly_process_loss: 80 usable units need 100 gross at 20% loss.
test('حجز الناتج الفرعي تدريجيًا والفاقد والخردة وتكلفة الوصول عبر أمرين مرتبطين',async t=>{
  const {part,finished,other,bom,post,purchase,order,act,get,state,staff,command}=await setup(t,'assembly-yield');
  await staff('warehouse');
  await purchase(100,3);
  await bom('SUB',part,[{...raw,qty:100}],{qty:100,lossPercent:20,
    secondary:[{item:other,type:'scrap',qty:10,valuation:'manual',rate:1}]});
  await bom('TOP',finished,[{item:part,child:'SUB',qty:1}]);
  const parent=await order('W1',0,{...plan,qty:80});
  assert.deepEqual(parent.childOrders,['W1-S001']);
  const [id]=parent.childOrders;
  const child=await get(id);
  assert.equal(child.parentOrder,parent.code);
  assert.equal(child.target,parent.source);
  assert.equal(child.skipTransfer,true);
  assert.equal(child.qty,'100');
  assert.equal(child.lines[0].qty,'100');
  const initial=await state('warehouse');
  assert.equal(orders(initial).length,0);
  assert.equal(bin(initial,feed.item).reserved,100000);
  assert.equal(bin(initial,part).plannedOutput,80000);
  assert.equal(bin(initial,part).projected,0);
  assert.equal(bin(initial,part).reserved,0);
  await post({type:'stock_issue',ref:'RAW-HELD',...feed,qty:1},400);
  await act(id,receive(101),400);
  const half=await act(id,receive(50,{extra:20}));
  assert.equal(half.produced,'40');
  assert.equal(half.lossQty,'10');
  const progress=await state('warehouse');
  assert.equal(bin(progress,part).reserved,40000);
  assert.equal(bin(progress,part).available,0);
  await post({type:'stock_issue',ref:'PART-HELD',item:part,location:'MAIN',qty:1},400);
  await act('W1',receive(1),400);
  await act(id,{action:'close'},400);
  await act('W1',cancel,400);
  const done=await act(id,receive(50,{extra:20}));
  assert.equal(done.produced,'80');
  const intermediate=await state();
  assert.equal(owned(intermediate,part).value,33000);
  assert.equal(owned(intermediate,other).value,1000);
  const completed=await act('W1',receive(80,{extra:10}));
  assert.equal(completed.status,'completed');
  await act(id,undo(done),400);
  const result=await state();
  assert.equal(owned(result,feed.item).qty,0);
  assert.equal(owned(result,part).qty,0);
  assert.equal(owned(result,finished).locations.SILO,80000);
  assert.equal(owned(result,finished).value,34000);
  assert.equal(result.balances['515'],0);
  await command('stock-landed-cost','LC',0,{action:'submit',date,account:'519',method:'qty',amount:100,
    lines:[{ref:'RAW'}]});
  const adjusted=await state();
  assert.equal(owned(adjusted,finished).value,44000);
  assert.equal(owned(adjusted,other).value,1000);
  await act('W1',undo(completed));
  await act(id,undo(done));
  await act(id,undo(half));
  await act('W1',cancel);
  const reversed=await state();
  assert(orders(reversed).every(r=>r.cancelled));
  assert.equal(owned(reversed,feed.item).value,40000);
  assert.equal(reversed.materialMoves.length,1);
});

test('ثلاثة مستويات بمادتين وسيطتين وفرع موازٍ تحجز الخام المشترك وتمنع الاستهلاك والعكس بترتيب خاطئ',async t=>{
  const {part,finished,other,base,bom,purchase,order,act,state,post,api}=await setup(t,'assembly-branches');
  await api('locations',{code:'DONE',name:'منتج تام'},201);
  await purchase(16);
  await bom('BASE',base,[raw]);
  await bom('MID',part,[{item:base,qty:1,child:'BASE'},raw]);
  await bom('SIDE',other,[raw]);
  await bom('TOP',finished,[{item:part,qty:1,child:'MID'},{item:other,qty:1,child:'SIDE'},raw]);
  const parent=await order('P',0,{...plan,skipTransfer:false,wip:'SILO',target:'DONE',qty:4});
  const initial=await state();
  const all=orders(initial);
  const byBom=bom=>all.find(r=>r.bom===bom);
  assert.equal(all.length,4);
  const mid=byBom('MID'),side=byBom('SIDE'),leaf=byBom('BASE');
  assert.deepEqual(new Set(parent.childOrders),new Set([mid.code,side.code]));
  assert.deepEqual(mid.childOrders,[leaf.code]);
  assert.equal(leaf.parentOrder,mid.code);
  assert.equal(bin(initial,feed.item).reserved,16000);
  const move={action:'transfer',date,qty:4};
  await act('P',move,400);
  await act(mid.code,move,400);
  await act(leaf.code,move);
  await post({type:'stock_issue',ref:'WIP-HELD',item:raw.item,location:'SILO',qty:1},400);
  await act(leaf.code,receive(4,{extra:1}));
  await act(mid.code,move);
  const midReceipt=await act(mid.code,receive(4,{extra:2}));
  await act('P',move,400);
  await act(side.code,move);
  await act(side.code,receive(4,{extra:3}));
  await act('P',move);
  // Extra unrelated units prevent an ordinary negative-balance check from
  // masking a missing dependency check on the linked intermediate receipt.
  await post({type:'stock_receipt',date:start,ref:'UNRELATED',item:part,location:'MAIN',qty:4,amount:43});
  await act(mid.code,undo(midReceipt),400);
  await act('P',receive(4,{extra:4}));
  const result=await state();
  assert.equal(owned(result,finished).locations.DONE,4000);
  assert.equal(owned(result,finished).value,9000);
  assert.equal(owned(result,part).locations.MAIN,4000);
  for (const item of [feed.item,base,other]) assert.equal(owned(result,item).qty,0);
  assert(orders(result).every(r=>r.status==='completed'));
});

test('المسودة لا تنشئ فروعًا وفشل الحجز أو تعارض المرجع يبقي اعتماد الشجرة ذريًا',async t=>{
  const {part,finished,other,bom,purchase,order,post,state,command,staff}=await setup(t,'assembly-rollback');
  await staff('warehouse');
  await purchase(1);
  await bom('LEFT',part,[raw]);
  await bom('RIGHT',other,[raw]);
  await bom('TOP',finished,[{item:part,child:'LEFT',qty:1},{item:other,child:'RIGHT',qty:1}]);
  await order('ROOT',0,plan,403,'warehouse');
  await order('ROOT',0,{...plan,multiLevel:true},400);
  await command('stock-subcontract-order','SC',0,{...plan,skipTransfer:false,wip:'SILO',
    target:'MAIN',supplier:'متعهد'},400);
  await order('ROOT',0,{...plan,action:'draft'});
  await order('ROOT',1,plan,400);
  const failed=await state();
  assert.deepEqual(orders(failed).map(r=>[r.code,r.status,r.version]),[['ROOT','draft',1]]);
  assert.equal(failed.materialMoves.length,1);
  await post({type:'stock_receipt',date:start,ref:'REST',...feed,qty:1,amount:5});
  await order('ROOT',1,plan);
  await order('ROOT',1,plan,409);
  await order('ROOT-S001',1,cancel,400);
  await order('ROOT',2,cancel);
  const cancelled=await state();
  assert.equal(orders(cancelled).length,3);
  assert(orders(cancelled).every(r=>r.cancelled));
  assert.equal(bin(cancelled,feed.item).reserved,0);
  await order('CLASH-S002',0,{...plan,bom:'LEFT',subassemblies:false,reserve:false});
  await order('CLASH',0,plan,400);
  assert.deepEqual(orders(await state()).filter(r=>!r.cancelled).map(r=>r.code),['CLASH-S002']);
});

// ERPNext test_whole_number_sub_assembly_rounds_up_for_process_loss requires
// a gross order of 12 for 10 good units at 10% expected process loss.
test('يُقرّب أمر الوحدة الصحيحة إلى الأعلى ويمنع فقد الصافي والإرجاع بعد إقفال المخزون',async t=>{
  const {part,finished,bom,purchase,order,act,state,command,post,api}=await setup(t,'assembly-whole');
  const item=(await state()).items.find(i=>i.code===part);
  await api('items',{...item,originalCode:part,wholeUnit:true});
  await purchase(12);
  await post({type:'stock_receipt',ref:'INITIAL',date:start,item:part,location:'MAIN',qty:10,amount:60});
  await bom('SUB',part,[{...raw,qty:10}],{qty:10,lossPercent:10});
  await bom('TOP',finished,[{item:part,qty:1,child:'SUB'}]);
  const parent=await order('P',0,{...plan,date:start,qty:10});
  const [child]=parent.childOrders;
  assert.equal(orders(await state()).find(o=>o.code===child).qty,'12');
  await act('P',receive(10),400);
  const shortage=await act(child,receive(12,{lossQty:3}));
  assert.equal(shortage.produced,'9');
  await act('P',receive(10),400);
  await act(child,undo(shortage));
  const good=await act(child,receive(12,{lossQty:2}));
  // Existing unrelated stock must not make the later child receipt usable retroactively.
  await act('P',receive(10,{date:'2025-01-09'}),400);
  await command('stock-closing','CLOSE',0,{action:'submit',date});
  await act(child,undo(good),400);
  await act('P',receive(10),400);
  const completed=await act('P',receive(10,{date:'2025-01-11'}));
  assert.equal(completed.status,'completed');
  const result=await state();
  assert.equal(owned(result,part).qty,10000);
  assert.equal(owned(result,finished).value,6000);
});

test('تُحجز المحطة للفرع ثم للأصل وتُحسب دقائق كل بطاقة مرة واحدة مع منع كسر ارتباط التصنيع',async t=>{
  const {part,finished,bom,purchase,order,act,state,command}=await setup(t,'assembly-routing');
  await purchase(1);
  await command('stock-workstation','WS',0,{action:'save',name:'التجهيز',capacity:1,rate:12,
    days:[0,1,2,3,4,5,6],shifts:[{start:'08:00',end:'16:00'}]});
  await command('stock-routing','ROUTE',0,{action:'save',name:'مسار التجهيز',
    operations:[{station:'WS',sequence:1,operation:'تجهيز',minutes:60}]});
  await bom('SUB',part,[raw],{routing:'ROUTE'});
  await bom('TOP',finished,[{item:part,qty:1,child:'SUB'}],{routing:'ROUTE'});
  const root=await order('P',0,plan);
  const [sub]=root.childOrders;
  const snapshot=await state();
  const cards=snapshot.stockRecords.filter(r=>r.kind==='stock-job-card');
  assert.equal(cards.length,2);
  const child=cards.find(c=>c.order===sub),parent=cards.find(c=>c.order===root.code);
  assert.equal(child.start,date+'T08:00');
  assert.equal(parent.start,child.end);
  assert.equal(snapshot.stockRecords.find(r=>r.kind==='stock-routing').runs.length,2);
  await act('P',cancel,400);
  await act(sub,receive(1),400);
  const record=(card,status)=>command(card.kind,card.code,card.version,{action:'log',employee:'علي',
    start:card.start,end:card.end,qty:1},status);
  await record(parent,400);
  // Actual work on this subassembly was delayed beyond the parent's
  // planned slot. Even a non-overlapping log must respect the dependency.
  await record({...child,start:date+'T10:00',end:date+'T11:00'});
  const made=await act(sub,receive(1));
  assert.equal(made.operations[0].shopCost,'12');
  await record(parent,400);
  await record({...parent,start:date+'T11:00',end:date+'T12:00'});
  await act(sub,undo(made),400);
  const done=await act('P',receive(1));
  assert.equal(done.operations[0].shopCost,'12');
  assert.equal(owned(await state(),finished).value,2900);
});

test('يلزم تتبّع المنتج الوسيط في كل مرحلة ولا تتكرر أرقامه عند عكس التصنيع',async t=>{
  const {part,finished,bom,purchase,post,order,act,state,api,command}=await setup(t,'assembly-tracking');
  const item=(await state()).items.find(i=>i.code===part);
  await api('items',{...item,originalCode:part,hasSerialNo:true,hasBatchNo:true});
  for (const batch of ['LOT','OLD']) {
    await command('stock-batch',batch,0,{item:part,manufactured:start,expiry:'2025-02-01'});
    await post({ref:'IN-'+batch,type:'purchase',date:start,item:part,location:'MAIN',qty:1,price:5,
      party:'مورد',tracking:[{batch,serials:batch+'-1'}]});
  }
  await purchase(2);
  await bom('SUB',part,[raw]);
  await bom('TOP',finished,[{item:part,qty:1,child:'SUB'}]);
  const root=await order('P',0,{...plan,qty:2});
  const [child]=root.childOrders;
  const tracking=[{batch:'LOT',serials:'S1 S2'}];
  await act(child,receive(2),400);
  const made=await act(child,receive(2,{tracking}));
  await act('P',receive(2),400);
  // Both of these older units exist in MAIN and one shares the production
  // batch. Neither serial belongs to the linked intermediate receipt.
  for (const batch of ['OLD','LOT'])
    await act('P',receive(1,{lines:[{item:part,tracking:[{batch,serials:batch+'-1'}]}]}),400);
  await post({ref:'TAKEN',type:'stock_issue',item:part,location:'MAIN',qty:1,
    tracking:[{batch:'LOT',serials:'S1'}]},400);
  const done=await act('P',receive(2,{lines:[{item:part,tracking}]}));
  assert.equal(owned(await state(),part).qty,2000);
  await act('P',undo(done));
  assert.equal(owned(await state(),part).qty,4000);
  await act(child,undo(made));
  assert.equal(owned(await state(),part).qty,2000);
  const reissued=await act(child,receive(2,{tracking}));
  assert.equal(reissued.produced,'2');
  assert.equal(owned(await state(),part).qty,4000);
  await act('P',receive(1,{lines:[{item:part,tracking:[{batch:'LOT',serials:'S1'}]}]}));
  const held=async()=>productionTracking((await state()).stockRecords,'2025-01-31').serials;
  assert.deepEqual(await held(),new Set(['S2']));
  await act('P',{action:'close'});
  assert.equal((await held()).size,0);
  await post({ref:'FREE',type:'stock_issue',item:part,location:'MAIN',qty:1,
    tracking:[{batch:'LOT',serials:'S2'}]});
});

test('تعود حصة الأمر ورقمه التسلسلي إلى المصدر يوم إرجاعهما ولو أعيد نقلهما واستهلاكهما لاحقًا',async t=>{
  const {part,finished,bom,purchase,order,act,state,api,command}=await setup(t,'assembly-return');
  const item=(await state()).items.find(i=>i.code===part);
  await api('items',{...item,originalCode:part,hasSerialNo:true,hasBatchNo:true});
  await command('stock-batch','B',0,{item:part,manufactured:start,expiry:'2025-02-01'});
  await purchase(1);
  await bom('SUB',part,[raw]);
  await bom('TOP',finished,[{item:part,qty:1,child:'SUB'}]);
  const root=await order('P',0,{...plan,skipTransfer:false,wip:'SILO',target:'MAIN'});
  const [child]=root.childOrders;
  const tracking=[{batch:'B',serials:'SN'}],next='2025-01-11';
  await act(child,{action:'transfer',qty:1,date});
  await act(child,receive(1,{tracking}));
  const operation=(action,date)=>act('P',{action,date,qty:1,lines:[{item:part,tracking}]});
  await operation('transfer',date);
  await operation('return',date);
  await operation('transfer',next);
  await operation('receive',next);
  const {stockRecords}=await state();
  const held=productionTracking(stockRecords,date);
  assert.equal(held.batches.get('B').get('MAIN'),1000);
  assert.equal(held.batches.get('B').get('SILO') ?? 0,0);
  assert.deepEqual(held.serials,new Set(['SN']));
  assert.equal(productionTracking(stockRecords,next).serials.size,0);
});
