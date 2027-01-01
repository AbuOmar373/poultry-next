import assert from 'node:assert/strict';
import test from 'node:test';
import { runMigrations } from '../lib/database.mjs';
import { assemblyStock } from '../public/stock-assembly-stock.js';
import { stockReport } from '../public/stock-reports.js';
import { isolate } from './fixtures/isolate.mjs';
import { date,feed,start,stockFixture } from './fixtures/stock-api.mjs';

const work='stock-work-order',contract='stock-subcontract-order',requestKind='stock-request';
const due='2025-01-15',later='2025-01-16',finish='2025-01-17';
const plan={action:'submit',date,plannedStart:due,bom:'TOP',source:'MAIN',target:'SILO',
  subassemblies:true,skipTransfer:true,qty:1,reserve:true};
const projected={...plan,skipAvailable:true,includeIncoming:true};
const vendor={supplier:'مصنع الواحة',warehouse:'CONTRACTOR',rate:'3',leadDays:2};
const cancel={action:'cancel',reason:'تصحيح الخطة'};
const undo=row=>({action:'reverse',reason:'تصحيح الاستلام',ref:row.operations.findLast(o=>!o.cancelled).ref});
const transfer=qty=>({action:'transfer',date:due,qty});
const receive=(qty,fields={})=>({action:'receive',date:finish,qty,...fields});
const orders=state=>state.stockRecords.filter(r=>r.kind===work || r.kind===contract);
const stock=(state,item)=>state.inventory.find(i=>i.code===item);
const held=(state,item,location='MAIN')=>stockReport(state,{plan:true}).bins
  .find(b=>b.item===item && b.location===location)?.reserved ?? 0;
const claims=line=>Object.fromEntries((line.incoming ?? []).map(s=>[s.code,s.qty]));
const part=(item,child,qty=1)=>({item,child,qty});

async function setup(t,tenant) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(tenant);
  const {api,state,command,post,request}=farm;
  await api('locations',{code:vendor.warehouse,name:'عهدة المصنع'},201);
  const [base,top,other,core]=(await state()).inventory.filter(i=>i.code!==feed.item).map(i=>i.code);
  const buy=(ref,item,qty,fields={})=>post({date:start,type:'purchase',ref,qty,item,
    location:'MAIN',party:'المورّد',price:5,...fields});
  const bom=(code,item,lines,fields={})=>command('stock-bom',code,0,
    {action:'submit',date:start,item,qty:1,lines,...fields});
  const products=async (fields={})=>{
    await bom('BASE',base,[part(feed.item)],fields);
    await bom('TOP',top,[part(base,'BASE')]);
  };
  const assign=()=>command('stock-item',base,0,{subcontract:vendor});
  const submit=(code,values,status)=>command(work,code,0,values,status);
  const get=async code=>orders(await state()).find(r=>r.code===code);
  const act=async (code,values,status)=>{
    const row=await get(code);
    return command(row.kind,code,row.version,values,status);
  };
  const purchase=(code,qty,requiredBy=due,fields={})=>request(code,0,{action:'submit',date:start,
    requiredBy,purpose:'purchase',lines:[{item:base,location:'MAIN',qty}],...fields});
  return {...farm,base,top,other,core,buy,bom,products,assign,submit,get,act,purchase};
}

// Local ERPNext test_production_plan_subassembly_default_supplier and
// test_production_plan_for_subcontracting_po. The two parents have different
// destinations but supply their common component from one warehouse.
test('يسند التجميعة المشتركة إلى المقاول الافتراضي ويحتسب أجرة الاستلام مرة واحدة ويحمي عكسها',async t=>{
  const {products,bom,assign,submit,act,get,buy,base,top,other,command,state,staff}=await setup(t,'plan-contract');
  await staff('warehouse');
  await buy('RAW',feed.item,3);
  await command('stock-workstation','WS',0,{action:'save',name:'الخط',capacity:1,rate:30,
    days:[0,1,2,3,4,5,6],shifts:[{start:'08:00',end:'16:00'}]});
  await command('stock-routing','ROUTE',0,{action:'save',name:'محلي',
    operations:[{station:'WS',operation:'تجهيز',sequence:1,minutes:45}]});
  await products({routing:'ROUTE'});
  await bom('OTHER',other,[part(base,'BASE')]);
  await assign();
  const root=await submit('W',{...plan,qty:2,additionalProducts:[{bom:'OTHER',qty:1,target:'MAIN'}]});
  assert.deepEqual(root.childOrders,['W-C001']);
  const [child]=root.childOrders,[second]=root.planOrders;
  const made=await get(child);
  assert.equal(made.kind,contract);
  assert.equal(made.rootOrder,root.code);
  assert.deepEqual(made.parentOrders,[root.code,second]);
  assert.equal(made.qty,'3');
  assert.equal(made.supplier,vendor.supplier);
  assert.equal(made.wip,vendor.warehouse);
  assert.equal(made.rate,vendor.rate);
  assert.equal(made.source,root.source);
  assert.equal(made.target,root.source);
  assert.equal(made.skipTransfer,false);
  assert(!made.routing);
  assert.equal(made.plannedEnd,finish);
  assert(root.plannedStart>=finish);
  assert(!(await state()).stockRecords.some(r=>r.kind==='stock-job-card'));
  assert.equal(held(await state(),feed.item),3000);
  await act(child,cancel,400);
  await act(child,receive(1),400);
  await act(child,transfer(3));
  assert.equal(held(await state(),feed.item,vendor.warehouse),3000);
  await act(root.code,cancel,400);
  const first=await act(child,receive(1,{supplierBill:'INV1'}));
  assert.equal(first.operations.at(-1).extra,'3');
  assert.equal(held(await state('warehouse'),base),1000);
  await act(second,receive(1),400);
  const done=await act(child,receive(2,{supplierBill:'INV2'}));
  const receipt=done.operations.at(-1);
  assert.equal(receipt.extra,'6');
  const received=await state();
  assert.equal(received.invoices.find(i=>i.ref===receipt.expenseRef).balance,600);
  assert.equal(stock(received,base).value,2400);
  assert.equal(held(received,base),3000);
  const limited=await state('warehouse');
  assert.equal(orders(limited).length,0);
  assert.equal(held(limited,base),3000);
  assert(!JSON.stringify(limited.stockRecords).includes(vendor.supplier));
  const otherDone=await act(second,receive(1));
  await act(child,undo(done),400);
  const topDone=await act(root.code,receive(2));
  const final=await state();
  assert.equal(stock(final,base).qty,0);
  assert.equal(stock(final,other).value,800);
  assert.equal(stock(final,top).value,1600);
  for (const row of [topDone,otherDone]) await act(row.code,undo(row));
  for (let i=0;i<3;i++) await act(child,undo(await get(child)));
  await act(root.code,cancel);
  const reversed=await state();
  assert(orders(reversed).every(r=>r.cancelled));
  assert.equal(reversed.invoices.length,1);
  assert.equal(stock(reversed,feed.item).qty,3000);
  assert.equal(held(reversed,feed.item),0);
});

test('يجمع شراء خدمة التجميع لكل مورّد ويحفظ التقدير والفواتير الفعلية عند الاستلام والعكس والإلغاء',async t=>{
  const {api,staff,base,other,core,top,bom,assign,command,submit,buy,state,act,get}=await setup(t,'plan-service');
  const kind='stock-subcontract-purchase';
  const purchases=s=>s.stockRecords.filter(r=>r.kind===kind);
  const supplierPO=async supplier=>purchases(await state()).find(row=>row.supplier===supplier);
  const rowFor=(doc,item)=>doc.lines.find(line=>line.item===item);
  const second={supplier:'مصنع النخيل',warehouse:'SECOND',rate:'2.25',leadDays:1};
  await staff('warehouse');
  await api('locations',{code:second.warehouse,name:'عهدة النخيل'},201);
  await buy('RAW',feed.item,4);
  for (const [id,item] of [['BASE',base],['OTHER',other],['CORE',core]])
    await bom(id,item,[part(feed.item)]);
  await bom('TOP',top,[part(base,'BASE',2),part(other,'OTHER'),part(core,'CORE')]);
  await assign();
  await command('stock-item',other,0,{subcontract:{...vendor,rate:'1.5',leadDays:1}});
  await command('stock-item',core,0,{subcontract:second});
  const draft=await submit('GROUP',{...plan,action:'draft'});
  assert.equal(purchases(await state()).length,0);
  const root=await command(work,draft.code,draft.version,plan);
  const initial=await state();
  const docs=purchases(initial);
  assert.equal(docs.length,2);
  assert.deepEqual(root.servicePurchases.slice().sort(),docs.map(r=>r.code).sort());
  assert.equal(purchases(await state('warehouse')).length,0);
  assert.equal(initial.invoices.length,1);
  const first=docs.find(doc=>doc.supplier===vendor.supplier);
  const another=docs.find(doc=>doc.supplier===second.supplier);
  assert.equal(first.lines.length,2);
  assert.equal(another.lines.length,1);
  assert.equal(first.plannedEnd,finish);
  assert.equal(another.plannedEnd,later);
  assert.equal(rowFor(first,base).amount,'6');
  assert.equal(rowFor(first,other).amount,'1.5');
  assert.equal(rowFor(another,core).amount,'2.25');
  const members=orders(initial).filter(row=>row.kind===contract);
  assert.equal(members.length,3);
  for (const order of members) {
    const doc=docs.find(d=>d.code===order.servicePurchase);
    assert.equal(doc.supplier,order.supplier);
    assert.equal(doc.rootOrder,root.code);
    assert.equal(doc.currency,root.currency);
    assert.equal(doc.status,'submitted');
    const line=rowFor(doc,order.item);
    assert.equal(line.order,order.code);
    for (const key of ['bom','qty','unit','target','wip','rate','plannedEnd']) assert.equal(line[key],order[key]);
    assert.equal(line.actual,'0');
    assert.deepEqual(line.expenses,[]);
  }
  await command(kind,first.code,first.version,cancel,400);
  await command(kind,'FORGED',0,{action:'submit',rootOrder:root.code,lines:first.lines},400);
  const left=rowFor(first,base).order,right=rowFor(first,other).order,last=rowFor(another,core).order;
  for (const order of members) await act(order.code,transfer(order.qty));
  const partial=await act(left,receive(1,{supplierBill:'F1',extra:'3.75'}));
  const current=await supplierPO(vendor.supplier);
  assert.equal(current.status,'partial');
  const received=rowFor(current,base);
  assert.equal(received.received,'1');
  assert.equal(received.processed,'1');
  assert.equal(received.amount,'6');
  assert.equal(received.actual,'3.75');
  assert.deepEqual(received.expenses,[{ref:partial.operations.at(-1).expenseRef,date:finish,
    supplierBill:'F1',amount:'3.75'}]);
  assert.equal(rowFor(current,other).actual,'0');
  const full=await act(left,receive(1,{supplierBill:'F2'}));
  assert.equal((await supplierPO(vendor.supplier)).status,'partial');
  const otherDone=await act(right,receive(1,{supplierBill:'F3'}));
  const complete=await supplierPO(vendor.supplier);
  assert.equal(complete.status,'completed');
  assert.equal(rowFor(complete,base).actual,'6.75');
  assert.equal(rowFor(complete,base).expenses.length,2);
  assert.equal((await supplierPO(second.supplier)).status,'submitted');
  const lastDone=await act(last,receive(1,{supplierBill:'P1'}));
  assert.equal((await supplierPO(second.supplier)).status,'completed');
  assert.equal((await state()).invoices.length,5);
  await act(root.code,cancel,400);
  await act(left,undo(full));
  const reverted=await supplierPO(vendor.supplier);
  assert.equal(reverted.status,'partial');
  assert.equal(rowFor(reverted,base).actual,'3.75');
  assert.deepEqual(rowFor(reverted,base).expenses,received.expenses);
  assert.equal((await supplierPO(second.supplier)).status,'completed');
  for (const order of [lastDone,otherDone,partial]) {
    await act(order.code,undo(order));
    await act(order.code,undo(await get(order.code)));
  }
  await act(root.code,cancel);
  const final=await state();
  assert.equal(final.invoices.length,1);
  assert.equal(purchases(final).length,2);
  for (const doc of purchases(final)) {
    assert.equal(doc.status,'cancelled');
    assert.equal(doc.cancelled,true);
    assert.equal(doc.reason,cancel.reason);
    assert(doc.lines.every(line=>line.received==='0' && line.actual==='0' && !line.expenses.length));
  }
});

test('يفصل التصنيع الداخلي الاختياري عن الإسناد الآلي ويربط تنفيذ المقاول بأمر المستوى الأعمق',async t=>{
  const {submit,bom,buy,assign,get,act,state,base,core,top}=await setup(t,'plan-levels');
  await buy('RAW',feed.item,1);
  await bom('CORE',core,[part(feed.item)]);
  await bom('BASE',base,[part(core,'CORE')]);
  await bom('TOP',top,[part(base,'BASE')]);
  await assign();
  await submit('BAD',{...plan,subcontractMode:'unknown'},400);
  await submit('INT',{...plan,subcontractMode:'internal'});
  const internal=orders(await state());
  assert.equal(internal.length,3);
  assert(internal.every(r=>r.kind===work));
  await act('INT',cancel);
  const root=await submit('AUTO',{...plan,subcontractMode:'auto'});
  const supplier=await get(root.childOrders[0]);
  assert.equal(supplier.kind,contract);
  const leaf=await get(supplier.childOrders[0]);
  assert.equal(leaf.kind,work);
  assert.equal(leaf.parentOrder,supplier.code);
  await act(supplier.code,transfer(1),400);
  const supplied=await act(leaf.code,receive(1,{date:due}));
  const moved=await act(supplier.code,transfer(1));
  await act(leaf.code,undo(supplied),400);
  const completed=await act(supplier.code,receive(1));
  assert.equal(held(await state(),base),1000);
  await act(supplier.code,undo(completed));
  await act(supplier.code,undo(moved));
  await act(leaf.code,undo(supplied));
  await act(root.code,cancel);
  assert(orders(await state()).every(r=>r.cancelled));
});

test('يجمع المتاح مع المتبقي من طلب الشراء والنقل حتى بداية العمل ويسند العجز فقط إلى المقاول',async t=>{
  const {products,buy,assign,purchase,request,submit,get,act,state,post,base,top,staff}=await setup(t,'plan-inbound');
  await staff('warehouse');
  await products();
  await assign();
  await buy('FEED',feed.item,2);
  await buy('STORED',base,2,{location:'SILO'});
  await purchase('BUY',4);
  await buy('ARRIVED',base,1);
  await request('BUY',1,{action:'fulfill',ref:'ARRIVED'});
  const inbound={item:base,location:'SILO',to:'MAIN',qty:2};
  await request('MOVE',0,{action:'submit',date:start,requiredBy:'2025-01-14',purpose:'transfer',lines:[inbound]});
  await purchase('LATE',10,later);
  await purchase('DRAFT',10,due,{action:'draft'});
  await purchase('STOP',10);
  await request('STOP',1,{action:'stop'});
  await purchase('VOID',10);
  await request('VOID',1,cancel);
  await purchase('ELSEWHERE',10,due,{lines:[{item:base,location:'SILO',qty:10}]});
  // Eight needed, one on hand, three open on BUY, two expected by transfer.
  const root=await submit('PLAN',{...projected,qty:8});
  const line=(await get(root.code)).lines[0];
  assert.equal(line.fromStock,'1');
  assert.deepEqual(claims(line),{MOVE:'2',BUY:'3'});
  assert(line.incoming.every(s=>s.kind===requestKind && s.index===0 && s.received==='0'));
  assert.equal(line.incoming.find(s=>s.code==='BUY').date,due);
  const child=await get(root.childOrders[0]);
  assert.equal(child.kind,contract);
  assert.equal(child.qty,'2');
  assert.equal(held(await state(),base),1000);
  assert.equal(held(await state('warehouse'),base),1000);
  await request('MOVE',1,{action:'stop'},400);
  await request('MOVE',1,cancel,400);
  await act(child.code,transfer(2));
  await act(child.code,receive(2));
  assert.equal(held(await state(),base),3000);
  await post({type:'transfer',...inbound,ref:'TX',date:due});
  await request('MOVE',1,{action:'fulfill',ref:'TX'});
  assert.equal(held(await state(),base),5000);
  await buy('REST',base,3,{date:due});
  // Physical stock alone cannot prove that the outstanding purchase was fulfilled.
  await act(root.code,receive(8),400);
  await request('BUY',2,{action:'fulfill',ref:'REST'});
  const ready=await get(root.code);
  assert(ready.lines[0].incoming.every(s=>s.qty===s.received));
  assert.equal(held(await state(),base),8000);
  assert.equal(held(await state('warehouse'),base),8000);
  await request('BUY',3,{action:'unlink',ref:'REST'},400);
  await post({ref:'HELD',type:'stock_issue',item:base,location:'MAIN',qty:1,date:finish},400);
  await act(root.code,receive(8));
  const final=await state();
  assert.equal(stock(final,base).qty,0);
  assert.equal(stock(final,top).qty,8000);
  assert.equal(stock(final,top).value,4600);
  assert.equal(held(final,base),0);
});

test('يخصم كل تخصيص مستقبلي مرة واحدة بين الخطط ويعيد الحصة عند الإلغاء',async t=>{
  const {products,purchase,request,buy,submit,get,act,state,base}=await setup(t,'plan-claims');
  await products();
  await buy('FEED',feed.item,10);
  await purchase('PROMISE',3);
  const ignored=await submit('PHYSICAL',{...plan,skipAvailable:true,qty:2});
  assert.equal((await get(ignored.childOrders[0])).qty,'2');
  assert.deepEqual(claims(ignored.lines[0]),{});
  await act(ignored.code,cancel);
  const first=await submit('FIRST',{...projected,qty:2});
  assert.deepEqual(claims(first.lines[0]),{PROMISE:'2'});
  assert(!first.childOrders?.length);
  const second=await submit('SECOND',{...projected,qty:3});
  assert.deepEqual(claims(second.lines[0]),{PROMISE:'1'});
  assert.equal((await get(second.childOrders[0])).qty,'2');
  assert.equal(held(await state(),base),0);
  await act(first.code,receive(2),400);
  await act(first.code,cancel);
  const replacement=await submit('REPLACE',{...projected,qty:2});
  assert.deepEqual(claims(replacement.lines[0]),{PROMISE:'2'});
  assert(!replacement.childOrders?.length);
  await act(second.code,cancel);
  await request('PROMISE',1,cancel,400);
  await act(replacement.code,cancel);
  await request('PROMISE',1,cancel);
  assert.equal(held(await state(),feed.item),0);
});

test('يعيد تخصيص فجوة الإلغاء من توريد واحد ويحفظ نصيب كل خطة من الأرقام التسلسلية عبر استلامين',async t=>{
  const {api,command,products,base,buy,purchase,request,submit,get,act,state}=await setup(t,'plan-serials');
  const item=(await state()).items.find(i=>i.code===base);
  await api('items',{...item,originalCode:base,hasBatchNo:true,hasSerialNo:true});
  await command('stock-batch','B',0,{item:base,manufactured:start,expiry:'2025-02-01'});
  await products();
  await purchase('ORDER',4);
  await submit('FIRST',projected);
  const retained=await submit('KEPT',{...projected,qty:2});
  assert.equal(retained.lines[0].incoming[0].offset,'1');
  await act('FIRST',cancel);
  const replacement=await submit('NEW',{...projected,qty:2});
  // NEW fills the first and last unit without shifting KEPT's 2-unit interval.
  assert.deepEqual(replacement.lines[0].incoming.map(s=>[s.offset,s.qty]),[['0','1'],['3','1']]);
  const tracking=serials=>[{batch:'B',serials}];
  const assigned=async code=>assemblyStock(await get(code),0).tracking.flatMap(l=>l.serials);
  const use=serials=>receive(2,{lines:[{item:base,tracking:tracking(serials)}]});
  await buy('PART',base,1,{date:due,tracking:tracking('S1')});
  await request('ORDER',1,{action:'fulfill',ref:'PART'});
  assert.deepEqual(await assigned('NEW'),['S1']);
  assert.deepEqual(await assigned('KEPT'),[]);
  await buy('REST',base,3,{date:later,tracking:tracking('S2 S3 S4')});
  await request('ORDER',2,{action:'fulfill',ref:'REST'});
  assert.deepEqual(await assigned('KEPT'),['S2','S3']);
  assert.deepEqual(await assigned('NEW'),['S1','S4']);
  await act('NEW',use('S1 S2'),400);
  const done=await act('KEPT',use('S2 S3'));
  assert.equal(held(await state(),base),2000);
  await act('KEPT',undo(done));
  assert.deepEqual(await assigned('KEPT'),['S2','S3']);
  await act('NEW',use('S1 S4'));
  await act('KEPT',use('S2 S3'));
  assert.equal(stock(await state(),base).qty,0);
});

test('يعتمد الأمر العادي على صافي إنتاج أمرين داخلي وخارجي ويحمي الاستلام المتأخر والعكس',async t=>{
  const {command,submit,act,get,products,buy,state,base,top}=await setup(t,'plan-outputs');
  await products();
  await buy('FEED',feed.item,12);
  const make={action:'submit',date:start,source:'MAIN',target:'MAIN',bom:'BASE',qty:3,
    reserve:true,skipTransfer:true,plannedStart:date,plannedEnd:due};
  await submit('EARLY',make);
  await act('EARLY',receive(1,{date}));
  await submit('LATE',{...make,plannedEnd:later});
  await command(contract,'OUTSIDE',0,{...make,skipTransfer:false,wip:vendor.warehouse,
    supplier:vendor.supplier,rate:vendor.rate,qty:2});
  await act('OUTSIDE',transfer(2));
  const root=await submit('FINISH',{...projected,subassemblies:false,qty:5});
  const line=root.lines[0];
  assert.equal(line.fromStock,'1');
  assert.deepEqual(claims(line),{EARLY:'2',OUTSIDE:'2'});
  assert.equal(line.incoming.find(s=>s.code==='OUTSIDE').kind,contract);
  assert.equal(line.incoming.find(s=>s.code==='EARLY').kind,work);
  assert.equal(held(await state(),base),1000);
  await act('EARLY',{action:'stop'},400);
  const built=await act('EARLY',receive(2,{date:due}));
  assert.equal(held(await state(),base),3000);
  await act('EARLY',undo(built),400);
  await act(root.code,receive(5),400);
  const received=await act('OUTSIDE',receive(2));
  assert.equal(held(await state(),base),5000);
  await act('OUTSIDE',undo(received),400);
  await act(root.code,receive(5,{date:due}),400);
  await act(root.code,receive(5));
  const final=await state();
  assert.equal(stock(final,base).qty,0);
  assert.equal(stock(final,top).value,3100);
  assert.equal((await get('LATE')).status,'submitted');
});

test('يطرح الصرف المنتظر غير المحجوز من الإنتاج المتوقع بعد الفاقد قبل تحديد الكمية الإضافية',async t=>{
  const {base,products,buy,submit,act,get,request,state,post}=await setup(t,'plan-net-yield');
  await products({lossPercent:20});
  await buy('RAW',feed.item,15);
  await submit('SOURCE',{action:'submit',date,qty:10,source:'MAIN',target:'MAIN',bom:'BASE',
    skipTransfer:true,reserve:true,plannedEnd:due});
  const outgoing={item:base,location:'MAIN',to:'SILO',qty:3};
  await request('SHIP',0,{action:'submit',date,purpose:'transfer',requiredBy:due,lines:[outgoing]});
  // SOURCE yields 8 good units. SHIP needs 3, leaving 5 for the new plan.
  const root=await submit('ROOT',{...projected,qty:9});
  const child=await get(root.childOrders[0]);
  assert.deepEqual(claims(root.lines[0]),{SOURCE:'5'});
  assert.equal(child.requiredQty,'4');
  assert.equal(child.qty,'5');
  assert.equal(held(await state(),feed.item),15000);
  await act('SOURCE',receive(10,{date:due,lossQty:2}));
  await act(child.code,receive(5,{date:due,lossQty:1}));
  assert.equal(held(await state(),base),9000);
  await post({type:'transfer',ref:'TX',date:later,...outgoing});
  await request('SHIP',1,{action:'fulfill',ref:'TX'});
  await act(root.code,receive(9));
  assert.equal(stock(await state(),base).qty,3000);
});

test('يحمي نسخة إسناد المقاول ويستبعد المخزون المنتهي قبل تاريخ الاحتياج',async t=>{
  const {state,base,api,command,assign,products,buy,submit,get}=await setup(t,'plan-cutoff');
  const item=(await state()).items.find(i=>i.code===base);
  await api('items',{...item,originalCode:base,hasBatchNo:true});
  await command('stock-batch','EXP',0,{item:base,manufactured:start,expiry:'2025-01-12'});
  await buy('EXPIRING',base,3,{tracking:[{batch:'EXP',qty:'3'}]});
  await buy('FEED',feed.item,1);
  await products();
  await assign();
  await submit('STALE',{...projected,subcontractVersions:{[base]:0}},400);
  assert.equal(orders(await state()).length,0);
  const root=await submit('FRESH',{...projected,subcontractVersions:{[base]:1}});
  assert.equal((await get(root.childOrders[0])).supplier,vendor.supplier);
  assert.equal(root.lines[0].fromStock,undefined);
});

test('يفصل العجز عن الرصيد والشراء المتوقع ويتيح حجز النقص بعد وصوله فقط',async t=>{
  const {products,base,buy,submit,get,act,request,purchase,state}=await setup(t,'plan-gap');
  await products();
  await buy('FREE',base,1);
  await purchase('P',2);
  const direct={...projected,subassemblies:false,qty:5};
  await submit('SHORT',direct,400);
  const pending=await submit('OPEN',{...direct,reserve:false});
  assert.equal(pending.lines[0].fromStock,'1');
  assert.equal(pending.lines[0].uncovered,'2');
  assert.deepEqual(claims(pending.lines[0]),{P:'2'});
  await act('OPEN',{action:'reserve'},400);
  await buy('FILL',base,2,{date});
  await act('OPEN',{action:'reserve'});
  assert.equal((await get('OPEN')).lines[0].supplement.qty,'2');
  assert.equal(held(await state(),base),3000);
  await buy('BUY',base,2,{date:due});
  await request('P',1,{action:'fulfill',ref:'BUY'});
  assert.equal(held(await state(),base),5000);
  await act('OPEN',receive(5));
  assert.equal(stock(await state(),base).qty,0);
});

test('يحمي الحصة المخصّصة دون تعطيل تصحيح استلام لاحق لا يمسّها',async t=>{
  const {products,buy,submit,act,state,base}=await setup(t,'plan-correction');
  await products();
  await buy('RAW',feed.item,4);
  await submit('SOURCE',{action:'submit',date,qty:4,source:'MAIN',target:'MAIN',bom:'BASE',
    reserve:true,skipTransfer:true,plannedEnd:due});
  await submit('USE',{...projected,qty:2});
  const first=await act('SOURCE',receive(2));
  const extra=await act('SOURCE',receive(2));
  await act('SOURCE',undo(extra));
  assert.equal(held(await state(),base),2000);
  await act('SOURCE',undo(first),400);
  await act('USE',receive(2));
});
