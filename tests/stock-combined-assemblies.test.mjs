import assert from 'node:assert/strict';
import test from 'node:test';
import { runMigrations } from '../lib/database.mjs';
import { assemblyStock } from '../public/stock-assembly-stock.js';
import { productionTracking } from '../public/stock-production.js';
import { stockReport } from '../public/stock-reports.js';
import { isolate } from './fixtures/isolate.mjs';
import { stockFixture,feed,start,date } from './fixtures/stock-api.mjs';

const work='stock-work-order';
const plan={action:'submit',date,bom:'TOP',qty:1,source:'MAIN',target:'SILO',skipTransfer:true,
  subassemblies:true,reserve:true};
const twoProducts={...plan,additionalProducts:[{bom:'SECOND',qty:'1',target:'MAIN'}]};
const cancel={action:'cancel',reason:'تصحيح الخطة'};
const receive=(qty,fields={})=>({action:'receive',date,qty,...fields});
const undo=row=>({action:'reverse',ref:row.operations.findLast(op=>!op.cancelled).ref,reason:'تصحيح الكمية'});
const raw={item:feed.item,qty:1};
const part=(item,child)=>({item,child,qty:1});
const orders=s=>s.stockRecords.filter(r=>r.kind===work);
const bin=(s,item)=>stockReport(s,{plan:true}).bins.find(r=>r.item===item && r.location==='MAIN');
const stock=(s,item)=>s.inventory.find(i=>i.code===item);

async function setup(t,tenant) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(tenant);
  const {post,state,command}=farm;
  const [base,left,right,finished,core]=(await state()).inventory.filter(i=>i.code!==feed.item).map(i=>i.code);
  const bom=(code,item,lines,fields={})=>command('stock-bom',code,0,
    {action:'submit',date:start,item,qty:1,lines,...fields});
  const products=async()=>{
    await bom('BASE',base,[raw]);
    await bom('TOP',left,[part(base,'BASE')]);
    await bom('SECOND',right,[part(base,'BASE')]);
  };
  const branches=async()=>{
    await bom('LEFT',left,[part(base,'BASE')]);
    await bom('RIGHT',right,[part(base,'BASE')]);
    await bom('TOP',finished,[part(left,'LEFT'),part(right,'RIGHT')]);
  };
  const purchase=(qty,item=raw.item)=>post({type:'purchase',ref:'BUY-'+item,date:start,
    item,location:'MAIN',price:5,qty,party:'مورد'});
  const order=(...args)=>command(work,...args);
  const get=async code=>orders(await state()).find(r=>r.code===code);
  const act=async(code,fields,status)=>order(code,(await get(code)).version,fields,status);
  return {...farm,base,left,right,finished,core,bom,products,branches,purchase,order,get,act};
}

// ERPNext test_production_plan_combine_subassembly. The intermediate warehouse
// is shared even when the two finished products go to different warehouses.
test('يجمع احتياج منتجين مختلفين في خطة واحدة ويدعم تعطيل الدمج ويفصل قوائم الصنف المختلفة',async t=>{
  const {base,right,bom,products,purchase,order,get,act,state}=await setup(t,'combined-plan');
  await purchase(2);
  await products();
  await order('BAD',0,{...twoProducts,combineSubassemblies:'yes'},400);
  await order('BAD',0,{...plan,additionalProducts:[{bom:'UNKNOWN',qty:1,target:'MAIN'}]},400);
  assert.equal(orders(await state()).length,0);
  const leader=await order('W',0,twoProducts);
  assert.equal(leader.planOrders.length,1);
  const second=await get(leader.planOrders[0]);
  assert.equal(second.bom,'SECOND');
  assert.equal(second.target,'MAIN');
  assert.equal(leader.target,'SILO');
  assert.deepEqual(second.childOrders,leader.childOrders);
  const shared=await get(leader.childOrders[0]);
  assert.equal(shared.rootOrder,leader.code);
  assert.equal(shared.parentOrder,leader.code);
  assert.deepEqual(shared.parentOrders,[leader.code,second.code]);
  assert.equal(shared.target,leader.source);
  assert.equal(shared.requiredQty,'2');
  assert.equal(shared.qty,'2');
  assert.equal(orders(await state()).length,3);
  await act(shared.code,cancel,400);
  await act(second.code,cancel,400);
  await act(leader.code,cancel);
  const cancelled=await state();
  assert(orders(cancelled).every(r=>r.cancelled && r.version===2));
  assert.equal(bin(cancelled,raw.item).reserved,0);
  const separate=await order('S',0,{...twoProducts,combineSubassemblies:false});
  const unmerged=orders(await state()).filter(r=>!r.cancelled);
  assert.equal(unmerged.length,4);
  const children=unmerged.filter(r=>r.bom==='BASE');
  assert.deepEqual(children.map(r=>r.qty),['1','1']);
  assert.deepEqual(new Set(children.map(r=>r.parentOrder)),new Set(['S',...separate.planOrders]));
  await act('S',cancel);
  await bom('BASE2',base,[raw]);
  await bom('OTHER',right,[part(base,'BASE2')]);
  await order('R',0,{...plan,additionalProducts:[{bom:'OTHER',qty:'1',target:'MAIN'}]});
  const revisions=orders(await state()).filter(r=>!r.cancelled && r.item===base);
  assert.deepEqual(revisions.map(r=>r.bom).sort(),['BASE','BASE2']);
});

test('يحفظ إعدادات الخطة في المسودة ويعيد فحص الرصيد والمراجع عند الاعتماد دون إنشاء أوامر جزئية',async t=>{
  const {base,products,purchase,order,state,get}=await setup(t,'combined-draft');
  await products();
  const values={...twoProducts,skipAvailable:true};
  const draft=await order('PLAN',0,{...values,action:'draft'});
  assert.equal(draft.combineSubassemblies,true);
  assert.equal(draft.skipAvailable,true);
  assert.equal(draft.additionalProducts[0].bomVersion,1);
  assert.equal(draft.additionalProducts[0].target,'MAIN');
  assert.equal(orders(await state()).length,1);
  await order('PLAN',draft.version,{...values,additionalProducts:[{...draft.additionalProducts[0],bomVersion:2}]},400);
  await order('PLAN',draft.version,values,400);
  assert.equal((await get('PLAN')).status,'draft');
  assert.equal(orders(await state()).length,1);
  await purchase(2,base);
  const leader=await order('PLAN',draft.version,values);
  assert.equal(leader.version,2);
  const result=await state();
  assert.equal(orders(result).length,2);
  assert(orders(result).every(row=>row.lines[0].fromStock==='1' && !row.childOrders));
  assert.equal(bin(result,base).reserved,2000);
  await order('PLAN',draft.version,values,409);
  assert.equal(orders(await state()).length,2);
});

// ERPNext test_consolidated_subassembly_required_qty_with_projected_stock.
// An earlier order has reserved 250 of 1000 on hand, leaving 750 for this plan.
test('يخصم المتاح غير المحجوز مرة واحدة فقط من احتياج ٢٠٠٠ ويصنّع ١٢٥٠',async t=>{
  const {left,right,base,products,purchase,order,act,get,post,state,staff}=await setup(t,'combined-stock');
  await staff('warehouse');
  await products();
  await purchase(1250);
  await purchase(1000,base);
  await order('EXISTING',0,{...plan,subassemblies:false,qty:250});
  const values={...plan,qty:'1000',additionalProducts:[{bom:'SECOND',qty:'1000',target:'SILO'}]};
  await order('ALL',0,values,400);
  assert.deepEqual(orders(await state()).map(r=>r.code),['EXISTING']);
  const leader=await order('PLAN',0,{...values,skipAvailable:true});
  const [child]=leader.childOrders,[second]=leader.planOrders;
  const shared=await get(child);
  assert.equal(shared.requiredQty,'1250');
  assert.equal(shared.qty,'1250');
  assert.deepEqual(shared.parentOrders,['PLAN',second]);
  assert.equal(leader.lines[0].qty,'1000');
  const initial=await state('warehouse');
  assert.equal(orders(initial).length,0);
  assert.equal(bin(initial,raw.item).reserved,1250000);
  assert.equal(bin(initial,base).reserved,1000000);
  assert.equal(bin(initial,base).plannedOutput,1250000);
  await act(child,receive(250));
  const partial=await state();
  assert.equal(bin(partial,base).reserved,1250000);
  assert.equal(assemblyStock(orders(partial).find(r=>r.code==='PLAN'),0).qty,1000000);
  await act('PLAN',receive(1000),400);
  await act(second,receive(1),400);
  await act(child,receive(1000));
  assert.equal(bin(await state('warehouse'),base).reserved,2250000);
  await post({ref:'DENIED',type:'stock_issue',item:base,location:'MAIN',qty:1},400);
  await act(second,receive(1000));
  await act('PLAN',receive(1000));
  const result=await state();
  assert.equal(stock(result,left).locations.SILO,1000000);
  assert.equal(stock(result,right).locations.SILO,1000000);
  assert.equal(stock(result,raw.item).qty,0);
  assert.equal(stock(result,base).qty,250000);
  assert.equal(bin(result,base).reserved,250000);
});

test('لا ينشئ أمرًا فرعيًا للحصة التي يغطيها المخزون ويحررها عند إلغاء الخطة',async t=>{
  const {base,products,purchase,order,act,get,state}=await setup(t,'combined-covered');
  await products();
  await purchase(1);
  await purchase(1,base);
  const leader=await order('W',0,{...twoProducts,skipAvailable:true});
  assert.equal(leader.childOrders?.length ?? 0,0);
  assert.equal(leader.lines[0].childOrder,undefined);
  const second=await get(leader.planOrders[0]);
  const child=await get(second.childOrders[0]);
  assert.equal(child.parentOrder,second.code);
  assert.equal(child.requiredQty,'1');
  assert.equal(bin(await state(),base).reserved,1000);
  await act(child.code,receive(1));
  await act('W',cancel,400);
  assert(orders(await state()).every(r=>!r.cancelled));
  await act(child.code,undo(await get(child.code)));
  await act('W',cancel);
  const cancelled=await state();
  assert(orders(cancelled).every(r=>r.cancelled));
  assert.equal(bin(cancelled,base).reserved,0);
  assert.equal(bin(cancelled,raw.item).reserved,0);
});

test('يخصّص الأرقام المتاحة بالأقرب انتهاءً لمنتج كامل وآخر جزئي ويستبعد المحجوز والمنتهي والمنقول لاحقًا',async t=>{
  const {base,api,state,command,products,purchase,post,request,order,get,act}=await setup(t,'combined-serials');
  const item=(await state()).items.find(i=>i.code===base);
  await api('items',{...item,originalCode:base,hasSerialNo:true,hasBatchNo:true});
  const tracking=(batch,serials)=>[{batch,serials}];
  for (const [batch,expiry,serials] of [
    ['LATE','2025-03-01','L1 L2 L3'],['EARLY','2025-02-01','E1 E2'],['OLD','2025-01-05','Z1'],
  ]) {
    await command('stock-batch',batch,0,{item:base,manufactured:start,expiry});
    await post({type:'purchase',ref:'IN-'+batch,date:start,party:'مورد',item:base,location:'MAIN',
      qty:serials.split(' ').length,price:5,tracking:tracking(batch,serials)});
  }
  await purchase(1);
  await products();
  const transfer={item:base,location:'MAIN',to:'SILO',qty:1};
  await request('MR',0,{action:'submit',purpose:'transfer',date,lines:[transfer]});
  await request('MR',1,{action:'allocate',index:0,reservedQty:1,pickedQty:0,tracking:tracking('LATE','L1')});
  // L2 is physically in the source at both cutoffs, but a backdated issue
  // would break the later, already posted transfer.
  const move={type:'transfer',...transfer,tracking:tracking('LATE','L2')};
  await post({...move,date:'2025-01-11',ref:'AWAY'});
  await post({...move,date:'2025-01-12',ref:'BACK',location:'SILO',to:'MAIN'});
  const leader=await order('P',0,{...plan,qty:2,skipAvailable:true,
    additionalProducts:[{bom:'SECOND',qty:'2',target:'SILO'}]});
  const second=await get(leader.planOrders[0]);
  const child=await get(second.childOrders[0]);
  assert.equal(leader.lines[0].childOrder,undefined);
  assert.deepEqual(leader.lines[0].stockTracking,[{batch:'EARLY',qty:'2',serials:['E1','E2']}]);
  assert.deepEqual(second.lines[0].stockTracking,[{batch:'LATE',qty:'1',serials:['L3']}]);
  assert.equal(child.requiredQty,'1');
  const held=async()=>productionTracking((await state()).stockRecords,'2025-01-31').serials;
  assert.deepEqual(await held(),new Set(['E1','E2','L3']));
  await act(child.code,receive(1,{tracking:tracking('LATE','L4')}));
  assert.deepEqual(await held(),new Set(['E1','E2','L3','L4']));
  const use=(batch,serials)=>receive(2,{lines:[{item:base,tracking:tracking(batch,serials)}]});
  await act('P',use('LATE','L3 L4'),400);
  await act('P',use('EARLY','E1 E2'));
  await act(second.code,use('LATE','L3 L4'));
  assert.equal((await held()).size,0);
  const result=await state();
  assert.equal(stock(result,base).qty,3000);
  assert.equal(bin(result,base).reserved,1000);
});

test('يقرّب فاقد التجميعة المشتركة بعد الجمع وينقل التكلفة إلى الفرعين ويحمي العكس والإلغاء',async t=>{
  const {core,base,finished,branches,bom,purchase,api,post,order,act,state}=await setup(t,'combined-yield');
  const item=(await state()).items.find(i=>i.code===base);
  await api('items',{...item,originalCode:base,wholeUnit:true});
  await purchase(3);
  // Spare stock at the same unit cost makes dependency checks independent
  // of ordinary negative-balance checks. It must be ignored by default.
  await post({type:'stock_receipt',date:start,ref:'SPARE',item:base,location:'MAIN',qty:2,amount:18});
  await bom('CORE',core,[raw]);
  await bom('BASE',base,[{...part(core,'CORE'),qty:10}],{qty:10,lossPercent:10});
  await branches();
  const root=await order('W',0,plan);
  const initial=await state(),all=orders(initial);
  assert.equal(all.length,5);
  const shared=all.find(r=>r.bom==='BASE'),leaf=all.find(r=>r.bom==='CORE');
  assert.deepEqual(new Set(shared.parentOrders),new Set(root.childOrders));
  assert.equal(shared.parentOrder,shared.parentOrders[0]);
  for (const code of root.childOrders) assert.deepEqual(all.find(r=>r.code===code).childOrders,[shared.code]);
  assert.equal(shared.requiredQty,'2');
  assert.equal(shared.qty,'3');
  assert.equal(leaf.parentOrder,shared.code);
  assert.equal(leaf.qty,'3');
  assert.equal(bin(initial,raw.item).reserved,3000);
  const coreMade=await act(leaf.code,receive(3,{extra:1}));
  const shortage=await act(shared.code,receive(3,{lossQty:2}));
  assert.equal(shortage.produced,'1');
  for (const code of shared.parentOrders) await act(code,receive(1),400);
  await act(shared.code,undo(shortage));
  const made=await act(shared.code,receive(3,{lossQty:1,extra:2}));
  assert.equal(made.produced,'2');
  const [first,second]=shared.parentOrders;
  const right=await act(second,receive(1,{extra:3}));
  await act(shared.code,undo(made),400);
  await act(root.code,cancel,400);
  assert(orders(await state()).every(r=>!r.cancelled));
  const left=await act(first,receive(1,{extra:4}));
  const done=await act(root.code,receive(1,{extra:5}));
  const result=await state();
  assert.equal(stock(result,finished).value,3000);
  assert.equal(stock(result,base).qty,2000);
  assert.equal(stock(result,base).value,1800);
  for (const row of [done,left,right,made,coreMade]) await act(row.code,undo(row));
  await act(root.code,cancel);
  const cancelled=await state();
  assert(orders(cancelled).every(r=>r.cancelled));
  assert.equal(stock(cancelled,raw.item).qty,3000);
  assert.equal(bin(cancelled,raw.item).reserved,0);
});

test('يعتمد أعمق مسار للتجميعة المباشرة وغير المباشرة ويجدول بطاقتها ويحتسب أجرها مرة واحدة',async t=>{
  const {base,left,finished,bom,purchase,order,act,command,state}=await setup(t,'combined-route');
  await purchase(2);
  await command('stock-workstation','WS',0,{action:'save',name:'التجهيز',capacity:2,rate:12,
    days:[0,1,2,3,4,5,6],shifts:[{start:'08:00',end:'16:00'}]});
  await command('stock-routing','ROUTE',0,{action:'save',name:'مسار التجهيز',
    operations:[{station:'WS',sequence:1,operation:'تجهيز',minutes:60}]});
  const route={routing:'ROUTE'};
  await bom('BASE',base,[raw],route);
  await bom('MID',left,[part(base,'BASE')],route);
  // The shorter path is encountered first. Station capacity alone would
  // allow both jobs to run in parallel, so the dependency must set the time.
  await bom('TOP',finished,[part(base,'BASE'),part(left,'MID')],route);
  const root=await order('W',0,plan);
  const snapshot=await state(),all=orders(snapshot);
  const shared=all.find(r=>r.bom==='BASE'),mid=all.find(r=>r.bom==='MID');
  assert.equal(all.length,3);
  assert.equal(shared.depth,2);
  assert.deepEqual(new Set(shared.parentOrders),new Set([root.code,mid.code]));
  const cards=snapshot.stockRecords.filter(r=>r.kind==='stock-job-card');
  assert.equal(cards.length,3);
  const [first,second,last]=[shared,mid,root].map(row=>cards.find(c=>c.order===row.code));
  assert.equal(first.qty,'2');
  assert.equal(first.start,date+'T08:00');
  assert.equal(second.start,first.end);
  assert.equal(last.start,second.end);
  const log=(card,status)=>command(card.kind,card.code,card.version,
    {action:'log',employee:'علي',start:card.start,end:card.end,qty:card.qty},status);
  await log(second,400);
  await log(first);
  const made=await act(shared.code,receive(2));
  await log(last,400);
  await log(second);
  await act(shared.code,undo(made),400);
  await act(mid.code,receive(1));
  await log(last);
  await act(root.code,receive(1));
  assert.equal(stock(await state(),finished).value,4600);
});

test('تتوزع الدفعة وأرقامها بين الفرعين بلا تكرار حتى عند الاستلام الجزئي وعكس الاستهلاك',async t=>{
  const {base,bom,branches,api,command,purchase,state,act,get,order}=await setup(t,'combined-tracking');
  const item=(await state()).items.find(i=>i.code===base);
  await api('items',{...item,originalCode:base,hasSerialNo:true,hasBatchNo:true});
  await command('stock-batch','B',0,{item:base,manufactured:start,expiry:'2025-02-01'});
  await purchase(4);
  await bom('BASE',base,[raw]);
  await branches();
  await order('P',0,{...plan,qty:2});
  const shared=orders(await state()).find(r=>r.bom==='BASE');
  const [first,second]=shared.parentOrders;
  const held=async()=>productionTracking((await state()).stockRecords,'2025-01-31').serials;
  const assigned=async code=>assemblyStock(await get(code),0).tracking.flatMap(lot=>lot.serials);
  const tracking=serials=>[{batch:'B',serials:serials.join(' ')}];
  const use=serials=>receive(serials.length,{lines:[{item:base,tracking:tracking(serials)}]});
  await act(shared.code,receive(1,{tracking:tracking(['S1'])}));
  assert.equal(bin(await state(),base).reserved,1000);
  assert.deepEqual(await held(),new Set(['S1']));
  await act(shared.code,receive(3,{tracking:tracking(['S2','S3','S4'])}));
  const a=await assigned(first),b=await assigned(second);
  assert.equal(a.length,2);
  assert.equal(b.length,2);
  assert.deepEqual(new Set([...a,...b]),new Set(['S1','S2','S3','S4']));
  await act(first,use([b[0]]),400);
  const consumed=await act(second,use([b[0]]));
  assert.deepEqual(await held(),new Set([...a,b[1]]));
  await act(second,undo(consumed));
  assert.deepEqual(await assigned(second),b);
  await act(first,use(a));
  assert.deepEqual(await held(),new Set(b));
  await act(second,use(b));
  assert.equal((await held()).size,0);
  await act('P',receive(2));
  assert.equal(stock(await state(),base).qty,0);
});
