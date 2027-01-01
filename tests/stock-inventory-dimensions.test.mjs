import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { runMigrations } from '../lib/database.mjs';
import { stockFixture,date,feed,start } from './fixtures/stock-api.mjs';
import { dimensionReport } from '../public/stock-inventory-dimensions.js';

const definition='stock-inventory-dimension',allocation='stock-inventory-allocation';
const options=[{code:'A',name:'الأول'},{code:'B',name:'الثاني'}];
const config={action:'save',name:'الرف',options,mandatory:true,validateNegative:true};
const cancel={action:'cancel',reason:'تصحيح'};
const tag=(Rack,other)=>({inventoryDimensions:{Rack,...other}});
const day='2025-01-11';
const receipt={action:'submit',purpose:'stock_receipt',location:'MAIN',date};
const line={item:feed.item,qty:2};
const stock={...receipt,lines:[{...line,amount:20,...tag('A')},{...line,amount:60,...tag('B')}]};
const issue={type:'waste',ref:'OUT',...feed,qty:1,date:day,note:'تالف'};
async function setup(t,name) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(name);
  const save=(...args)=>farm.command('stock-voucher',...args);
  const assign=(...args)=>farm.command(allocation,...args);
  const report=async params=>dimensionReport(await farm.state(),{dimension:'Rack',...params});
  return {...farm,save,assign,report};
}

test('يفصل تقييم كل رف عن دفتر المزرعة ويحمي الرصيد عند الإلغاء وإعادة الترتيب',async t=>{
  const {command,save,post,report,state,api,staff,assign}=await setup(t,'rack-stock');
  await staff('warehouse');
  await command(definition,'Rack',0,config,403,'warehouse');
  await command(definition,'Rack',0,config);
  await save('MISSING',0,{...receipt,lines:[{...line,amount:55}]},400);
  await save('INVALID',0,{...receipt,lines:[{...line,amount:55,...tag('C')}]},400);
  await save('STOCK',0,stock);
  const warehouse=(await state('warehouse')).stockRecords.find(r=>r.code==='STOCK');
  assert.deepEqual(warehouse.lines.map(l=>l.inventoryDimensions.Rack),['A','B']);
  assert.equal(warehouse.lines[0].amount,undefined);
  await assign('OTHER',0,{action:'save',ref:'STOCK-001',...tag('A')},400);
  await post(issue,400);
  await post({...issue,...tag('A')});
  await post({...issue,...tag('B')},400);
  const {rows,entries}=await report({from:day});
  assert.deepEqual(rows.map(r=>[r.tag,r.opening,r.qty,r.value,r.posted,r.variance]),[
    ['A',2000,1000,1000,0,-1000],['B',2000,2000,6000,6000,0]]);
  assert.deepEqual(entries.map(e=>[e.ref,e.qty,e.value,e.posted,e.variance]),[['OUT',-1000,-1000,-2000,-1000]]);
  await post({...issue,ref:'EARLY',date,qty:2,...tag('A')},400);
  await post({...issue,ref:'OTHER',qty:2,...tag('A')},400);
  await command(definition,'Rack',1,{...config,disabled:true},400);
  await command(definition,'Rack',1,{...config,options:options.slice(1)},400);
  const automatic=(await state()).stockRecords.find(r=>r.kind===allocation);
  await assign(automatic.code,1,cancel,400);
  await api('void',{ref:'OUT',reason:'تصحيح'});
  assert((await state()).stockRecords.find(r=>r.code===automatic.code).cancelled);
  assert.equal((await report()).rows[0].qty,2000);
});

test('يحافظ العبور على بُعد المصدر ثم ينقل القيمة إلى بُعد الوجهة عند الاستلام',async t=>{
  const {command,save,report,post,state,api,staff}=await setup(t,'rack-transfer');
  await staff('warehouse');
  await api('locations',{code:'VIA',name:'بالطريق'},201);
  await command(definition,'Rack',0,config);
  await save('STOCK',0,stock);
  const transfer={...receipt,purpose:'transfer',to:'SILO',transit:'VIA',
    lines:[{...line,...tag('A'),toInventoryDimensions:{Rack:'B'}}]};
  await save('MOVE',0,transfer,200,'warehouse');
  const inTransit=(await report()).rows.find(r=>r.location==='VIA');
  assert.deepEqual([inTransit.tag,inTransit.qty,inTransit.value,inTransit.posted],['A',2000,2000,4000]);
  await save('MOVE',1,{action:'receive',date:day,refs:['MOVE-001']},200,'warehouse');
  const after=await report();
  const silo=after.rows.find(r=>r.location==='SILO');
  assert.deepEqual([silo.tag,silo.qty,silo.value,silo.posted],['B',2000,2000,4000]);
  assert.equal((await report({to:date})).rows.some(r=>r.location==='SILO'),false);
  await post({...issue,location:'SILO',...tag('A')},400);
  await save('MOVE',2,cancel);
  assert.equal((await state()).materialMoves.length,2);
});

test('يتحقق من تعيين حركة قائمة ويحمي كل توليفة أبعاد ويرفض الرصيد غير المسند السالب',async t=>{
  const {command,assign,post,api,report}=await setup(t,'rack-assignment');
  const purchase={...feed,type:'purchase',qty:2,party:'المورد',price:20};
  await post({...purchase,ref:'P1'});
  await post({...purchase,ref:'P2'});
  await command(definition,'Rack',0,{...config,mandatory:false});
  await command(definition,'Bay',0,{...config,name:'الممر',mandatory:false});
  const a={action:'save',ref:'P1',...tag('A',{Bay:'A'})};
  await assign('D1',0,a);
  await assign('D1',0,a,409);
  await assign('D2',0,a,400);
  await assign('D2',0,{...a,ref:'P2',...tag('B',{Bay:'B'})});
  await api('void',{ref:'P1',reason:'تصحيح'},400);
  await post({...issue,...tag('A',{Bay:'B'})},400);
  await post(issue,400);
  await post({...issue,...tag('A',{Bay:'A'})});
  await assign('D1',1,cancel,400);
  await assign('D1',1,{...a,...tag('B',{Bay:'A'})},400);
  await assign('D2',1,cancel);
  assert.equal((await report()).rows.find(r=>r.tag==='').qty,2000);
});

test('تعيد المقارنة بناء طبقات الوارد والصادر وتوزع التسويات دون فقد التقريب',()=>{
  const materialMoves=[
    {date:start,ref:'P1',type:'purchase',qty:3000,value:301},
    {date:start,ref:'P2',type:'purchase',qty:2000,value:500},
    {date,ref:'OUT',type:'waste',qty:-1000,value:-60},
    {date:day,ref:'R',type:'adjust',qty:0,valuationReset:true,resetValue:800,value:59},
    {date:day,ref:'OUT2',type:'waste',qty:-4000,value:-800},
  ].map(m=>({...feed,...m}));
  for (const [valuationMethod,cost] of [['FIFO',100],['LIFO',250]]) {
    const {entries,rows}=dimensionReport({materialMoves,valuationMethod},{from:date,dimension:'Rack'});
    assert.equal(entries[0].value,-cost);
    assert.equal(entries[1].balanceValue,800);
    assert.deepEqual([rows[0].qty,rows[0].value,rows[0].posted],[0,0,0]);
  }
});

test('يحمي أبعاد مواد المقاول المحجوزة ويورّثها للاسترداد ويفصل مرفوضاته عن المخزون المملوك',async t=>{
  const {api,state,post,command,assign,report,staff}=await setup(t,'rack-contract');
  await staff('warehouse');
  const kind='stock-subcontract-order';
  const order=(...args)=>command(kind,'MAKE',...args);
  for (const code of ['WIP','HOLD']) await api('locations',{code,name:code},201);
  await command(definition,'Rack',0,config);
  const item=(await state()).items.find(i=>i.code!==feed.item).code;
  const original={...feed,date:start,type:'stock_receipt',qty:3,amount:45};
  await post({...original,ref:'A',...tag('A')});
  await post({...original,ref:'B',...tag('B')});
  await post({...original,ref:'B-WIP',location:'WIP',...tag('B')});
  await command('stock-bom','BOM',0,{action:'submit',date:start,item,qty:1,lines:[{item:feed.item,qty:1}]});
  const plan={action:'submit',date,qty:3,bom:'BOM',source:'MAIN',wip:'WIP',target:'SILO',supplier:'المقاول',
    reserve:true,rate:1,...tag('A'),toInventoryDimensions:{Rack:'B'}};
  await order(0,plan);
  await post({...issue,...tag('A')},400);
  await order(1,{action:'transfer',date,qty:3});
  await post({...issue,location:'WIP',...tag('A')},400);
  const transfer=(await state()).stockRecords.find(r=>r.kind===allocation && r.document==='MAKE');
  assert.equal(transfer.documentKind,kind);
  const limited=(await state('warehouse')).stockRecords.find(r=>r.code===transfer.code);
  assert.equal(limited.inventoryDimensions.Rack,'A');
  assert(!('document' in limited || 'documentKind' in limited || 'updatedBy' in limited));
  await assign(transfer.code,1,{action:'save',ref:transfer.ref,...tag('B')},400);
  const result=await order(2,{action:'receive',date,qty:3,rejectedLocation:'HOLD',rejectedQty:1});
  const source=result.operations.at(-1);
  await order(3,{action:'return-rejected',date:day,qty:1,ref:source.ref,reason:'استبدال'});
  const {entries}=await report();
  assert.deepEqual(entries.filter(e=>e.rejected).map(e=>[e.qty,e.tag,e.value,e.balance]),
    [[1000,'B',0,1000],[-1000,'B',0,0]]);
  assert.deepEqual(entries.filter(e=>e.location==='SILO').map(e=>[e.tag,e.qty]),[['B',2000]]);
  const restored=entries.find(e=>e.location==='WIP' && e.date===day);
  assert.deepEqual([restored.tag,restored.qty,restored.value],['A',1000,0]);
  await assign('OVERRIDE',0,{action:'save',ref:restored.ref,...tag('B')},400);
  await post({...issue,location:'WIP',...tag('A')},400);
  await order(4,{action:'receive',date:day,qty:1});
  assert.deepEqual((await report()).rows.filter(r=>r.location==='SILO').map(r=>r.qty),[3000]);
});

test('يستمد مرتجع الفاتورة البُعد من بند الشراء المحدد ويسمح بتسوية القيمة دون تعيين جديد',async t=>{
  const {post,command,save,report}=await setup(t,'rack-credits');
  await command(definition,'Rack',0,config);
  const row={...feed,qty:2,price:10};
  const purchase={type:'purchase',ref:'PO',party:'المورد',lines:[{...row,...tag('A')},{...row,...tag('B')}]};
  await post(purchase);
  assert.equal((await post(purchase)).alreadySaved,true);
  await post({...issue,lines:[]},400);
  await post({type:'return_item',invoice:'PO',ref:'CREDIT',lineNo:2,qty:1,note:'مرتجع'});
  await save('RESET',0,{date:day,location:feed.location,action:'submit',purpose:'adjust',
    note:'تسوية',lines:[{item:feed.item,expected:3000,qty:3,revaluationRate:15}]});
  const {rows,entries}=await report();
  assert.equal(entries.find(e=>e.ref==='CREDIT').tag,'B');
  assert.deepEqual(rows.map(r=>[r.tag,r.qty,r.value]),[['A',2000,3000],['B',1000,1500]]);
});

test('تظهر الفروق للأبعاد غير المقيدة ولا يُفعّل المنع مع عجز تاريخي ولو عُوّض لاحقًا',async t=>{
  const {post,command,report}=await setup(t,'rack-allow-negative');
  await command(definition,'Rack',0,{...config,validateNegative:false});
  await post({...feed,type:'stock_receipt',ref:'IN',qty:3,amount:60,...tag('A')});
  await post({...issue,...tag('B')});
  assert.equal((await report()).rows.find(r=>r.tag==='B').qty,-1000);
  await post({...feed,type:'stock_receipt',ref:'RESTORE',date:'2025-01-12',qty:1,amount:30,...tag('B')});
  const rest=(await report()).rows.find(r=>r.tag==='B');
  assert.deepEqual([rest.qty,rest.value,rest.variance],[0,0,1000]);
  await command(definition,'Rack',1,config,400);
});

test('يربط أبعاد بنود الإشعارات بالمقبول والمرفوض ويعكس تكلفة البُعد الأصلية عند المرتجع',async t=>{
  const {command,state,report,assign}=await setup(t,'rack-notes');
  await command(definition,'Rack',0,config);
  const receive=(...args)=>command('stock-purchase-receipt','PR',...args);
  const deliver=(...args)=>command('stock-delivery-note','DN',...args);
  const input={date,action:'submit',party:'الطرف'};
  const goods={...input,lines:[{...feed,qty:2,price:10,...tag('A'),rejectedQty:1,rejectedLocation:'SILO'},
    {...feed,qty:2,price:30,...tag('B')}]};
  await receive(0,{...goods,action:'draft'});
  assert.equal((await state()).materialMoves.length,0);
  const saved=await receive(1,goods);
  assert.deepEqual(saved.lines.map(l=>l.inventoryDimensions.Rack),['A','B']);
  const out={...input,date:day,lines:[{...feed,qty:1,price:50,...tag('A')}]};
  await deliver(0,{...out,lines:[{...out.lines[0],qty:3}]},400);
  await deliver(0,out);
  const allocationRow=(await state()).stockRecords.find(r=>r.kind===allocation && r.document==='DN');
  await assign(allocationRow.code,1,{action:'save',ref:allocationRow.ref,...tag('B')},400);
  const back={date:'2025-01-12',action:'return',ref:'CREDIT',lines:[{index:0,qty:1}]};
  await deliver(1,back);
  await receive(2,{...back,ref:'RJ',lines:[{index:0,qty:1,rejected:true}]});
  await receive(3,{...back,ref:'PURCHASE-BACK',lines:[{index:1,qty:1}]});
  const {entries,rows}=await report();
  const sale=entries.find(e=>e.type==='sale');
  const credit=entries.find(e=>e.type==='return_item' && e.qty>0);
  assert.deepEqual([sale.tag,sale.value,sale.posted],['A',-1000,-2000]);
  assert.deepEqual([credit.tag,credit.value,credit.posted],['A',1000,2000]);
  assert.deepEqual(rows.filter(r=>!r.rejected).map(r=>[r.tag,r.qty,r.value]),[['A',2000,2000],['B',1000,3000]]);
  assert.deepEqual(entries.filter(e=>e.rejected).map(e=>[e.tag,e.balance,e.value]),[['A',1000,0],['A',0,0]]);
});
