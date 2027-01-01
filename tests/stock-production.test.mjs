import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { runMigrations } from '../lib/database.mjs';
import { stockFixture,date,feed,start } from './fixtures/stock-api.mjs';
import { productionAt,productionHolds,productionRefs,saveProduction } from '../lib/stock-production.mjs';
import { expandBom } from '../public/stock-bom-parts.js';

const work='stock-work-order',external='stock-subcontract-order';
const base={date,bom:'BOM',source:'MAIN',wip:'SILO',target:'DONE',qty:4,rate:'2',reserve:true};
const cancel={action:'cancel',reason:'تصحيح'};
const reverse=op=>({action:'reverse',reason:'تصحيح',ref:op.ref});
const transfer={action:'transfer',date,qty:4};
const receive={action:'receive',date:'2025-02-01',qty:1};
const back={action:'return',date:'2025-02-02',qty:3};
const feb='2025-02';

async function setup(t,id,tracked=false) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(id);
  const {api,post,state,command}=farm;
  await api('locations',{code:'DONE',name:'منتج تام'},201);
  const initial=await state();
  const output=initial.inventory.find(i=>i.code!==feed.item).code;
  if (tracked) {
    const item=initial.items.find(i=>i.code===feed.item);
    await api('items',{...item,originalCode:feed.item,hasSerialNo:true,hasBatchNo:true});
    await command('stock-batch','LOT',0,{item:feed.item,manufactured:start,expiry:'2025-05-01'});
  }
  await post({ref:'IN',date:start,type:'purchase',...feed,qty:8,price:5,party:'مورد',
    ...(tracked && {tracking:[{batch:'LOT',serials:'A B C D E F G H'}]})});
  await command('stock-bom','BOM',0,{action:'submit',date:start,item:output,qty:2,lines:[{item:feed.item,qty:4}]});
  const order=(version,values,status,role)=>command(work,'W1',version,values,status,role);
  const subcontract=(version,values,status,role)=>command(external,'S1',version,values,status,role);
  return {...farm,output,order,subcontract,current:()=>state('owner',feb)};
}

test('أمر التصنيع يحجز المواد ويستهلكها تدريجيًا ويعيد الفائض ويحمي الاعتماد والإقفال',async t=>{
  const {order,staff,post,state,api,current,output,command}=await setup(t,'production-cycle');
  await staff('warehouse');
  await staff('accountant');
  const approve={...base,action:'submit'};
  await order(0,approve,403,'warehouse');
  for (const changes of [{wip:base.source},{wip:base.target},{wip:'NONE'},{qty:0},{bom:'MISSING'},
    {rate:-1},{plannedStart:start},{plannedEnd:start},{qty:'4.1'},{bomVersion:2}])
    await order(0,{...approve,...changes},400);
  await order(0,{...base,action:'draft'});
  assert.equal((await state()).materialMoves.length,1);
  const approved=await order(1,approve,200,'accountant');
  assert.equal(approved.status,'submitted');
  assert.equal(approved.lines[0].qty,'8');
  await order(1,approve,409);
  await command('stock-bom','BOM',1,cancel,400);
  await post({type:'stock_issue',...feed,ref:'NOT-FREE',qty:1},400);
  await order(2,{...transfer,qty:5},400);
  const started=await order(2,transfer);
  assert.equal(started.transferred,'4');
  assert.deepEqual(productionRefs(started),started.operations[0].refs);
  await api('void',{ref:started.operations[0].refs[0],reason:'إلغاء'},400);
  assert(!(await state()).documentEdits[started.operations[0].refs[0]]);
  await order(3,cancel,400);
  await order(3,{action:'stop'});
  await order(4,receive,400);
  await post({type:'stock_issue',...feed,location:'SILO',ref:'WIP-HELD',qty:1},400);
  await order(4,{action:'resume'});
  await order(5,{...receive,qty:5},400);
  const result=await order(5,receive);
  assert.equal(result.produced,'1');
  assert.equal(result.lines[0].consumed,'2');
  assert.equal(result.operations[1].extra,'2');
  await order(6,{action:'close'},400);
  const now=await current();
  assert.equal(now.inventory.find(i=>i.code===output).value,1200);
  assert.equal(now.balances['513'],-200);
  assert.equal(now.balances['515'],0);
  assert.equal(now.invoices.length,1);
  const past=(await state()).stockRecords.find(r=>r.kind===work);
  assert.equal(past.produced,'0');
  assert.equal(past.futureActivity,true);
  assert.equal(past.operations.length,1);
  await order(past.version,receive,409);
  await order(6,{...back,date},400);
  const returned=await order(6,back);
  assert.equal(returned.lines[0].returned,'6');
  const closed=await order(7,{action:'close'});
  assert.equal(closed.status,'closed');
  assert.deepEqual(productionHolds(closed),[]);
  await order(8,{action:'resume'},400);
  await order(8,reverse(closed.operations.at(-1)),400);
  const end=await current();
  assert.equal(end.inventory.find(i=>i.code===feed.item).locations.MAIN,6000);
  assert(!(await state('warehouse',feb)).stockRecords.some(r=>r.kind===work));
});

test('أمر التعاقد يحتسب أجرة المورد على الدفعات ويحمي الفاتورة من التكرار وعكس البنود المنفردة',async t=>{
  const {subcontract,api,current,output,command}=await setup(t,'subcontract-cycle');
  const submit={...base,action:'submit',supplier:'المصنع'};
  await subcontract(0,{...submit,supplier:''},400);
  await subcontract(0,submit);
  const started=await subcontract(1,transfer);
  const signed=await subcontract(2,{...receive,supplierBill:'B-01'});
  const op=signed.operations.at(-1);
  assert.equal(op.extra,'2');
  const before=await current();
  assert.equal(before.invoices.find(i=>i.ref===op.expenseRef).balance,200);
  assert.equal(before.inventory.find(i=>i.code===output).value,1200);
  assert.equal(before.balances['513'],0);
  await api('void',{ref:op.expenseRef,reason:'تصحيح'},400);
  await command('stock-landed-cost','DUP',0,{action:'submit',date:receive.date,method:'value',
    charges:[{expenseRef:op.expenseRef,amount:'1'}],lines:[{ref:op.ref}]},400);
  await subcontract(3,{...receive,supplierBill:'B-01'},400);
  await subcontract(3,reverse(started.operations[0]),400);
  assert.deepEqual((await current()).materialMoves,before.materialMoves);
  const completed=await subcontract(3,{...receive,qty:3,extra:'8',supplierBill:'B-02'});
  assert.equal(completed.status,'completed');
  assert.equal((await current()).inventory.find(i=>i.code===output).value,5000);
  await subcontract(4,receive,400);
  await subcontract(4,reverse(completed.operations.at(-1)));
  assert.deepEqual((await current()).materialMoves,before.materialMoves);
  await subcontract(5,reverse(op));
  assert.equal((await current()).invoices.length,1);
  await subcontract(6,reverse(started.operations[0]));
  const cancelled=await subcontract(7,cancel);
  assert.deepEqual(productionRefs(cancelled),[]);
  assert.equal((await current()).materialMoves.length,1);
});

test('حماية الدفعات والأرقام التسلسلية لدى المتعهد من التداخل مع أمر آخر في المستودع نفسه',async t=>{
  const {command,post,current,staff,state}=await setup(t,'production-serials',true);
  await staff('warehouse');
  const send=(code,version,values,status)=>command(external,code,version,values,status);
  const data=(action,serials,qty=1)=>({action,date,qty,lines:[{item:feed.item,tracking:[{batch:'LOT',serials}]}]});
  for (const [id,serials] of [['FIRST','A B C D'],['SECOND','E F G H']]) {
    await send(id,0,{...base,qty:2,action:'submit',supplier:'المصنع'});
    await send(id,1,data('transfer',serials,2));
  }
  await send('FIRST',2,data('receive','A E'),400);
  await send('FIRST',2,data('return','E F'),400);
  await send('FIRST',2,data('receive','B D'));
  const latest=(await current()).stockRecords.find(r=>r.code==='FIRST');
  assert.deepEqual(latest.lines[0].tracking[0].serials,['A','C']);
  const limited=(await state('warehouse')).stockRecords.find(r=>r.kind==='stock-production-hold' && r.produced==='1');
  assert.deepEqual(limited.operations[1].lines[0].tracking,[{qty:'2',batch:'LOT',serials:['B','D']}]);
  assert.deepEqual(limited.lines[0].tracking,latest.lines[0].tracking);
  assert.doesNotMatch(JSON.stringify(limited),/supplier|expense|rate|extra|المصنع/);
  await send('FIRST',3,data('return','A C'));
  await post({type:'stock_issue',ref:'WRONG',...feed,location:'SILO',qty:1,
    tracking:[{batch:'LOT',serials:'G'}]},400);
  await send('SECOND',2,data('receive','G H'));
});

test('إسقاط الأمر في تاريخه وتقريب الأجرة التراكمية ومنع تقريب نسب المواد غير القابلة للتجزئة',async()=>{
  const data={start,events:[],locations:['MAIN','SILO','DONE'].map(code=>({code})),units:[{enabled:true,aliases:['kg']}],
    items:['FG','F01'].map(code=>({code,name:code,unit:'kg',group:'feed'})),
    professional:[{kind:'stock-bom',code:'BOM',version:1,item:'FG',qty:'3',date:start,lines:[{item:'F01',qty:'2'}]}]};
  const ctx={role:'accountant',actor:'accountant',async post(){},
    async write(row){data.professional[1]=row;}};
  const save=values=>saveProduction({kind:work,code:'W',version:data.professional[1]?.version ?? 0,values},data,ctx);
  const submit={...base,qty:3,action:'submit',rate:'1.005'};
  await assert.rejects(save({...submit,qty:1}),/دقة وحدة المخزون/);
  data.professional[0].qty='1';
  const approved=await save(submit);
  assert.equal(productionHolds(approved)[0].qty,6000);
  data.professional[0].lines[0].qty='5';
  await save({...transfer,qty:3});
  const partial=await save(receive);
  assert.equal(productionHolds(partial)[0].qty,4000);
  assert.equal(partial.operations.at(-1).extra,'1.01');
  const more=await save(receive);
  assert.equal(more.operations.at(-1).extra,'1');
  const done=await save(receive);
  assert.equal(done.operations.at(-1).extra,'1.01');
  assert.deepEqual(productionHolds(done),[]);
  assert.equal(productionAt(done,'2025-01-31').status,'in_progress');
  assert.equal(productionAt(done,'2025-02-28').status,'completed');
});

test('تتنافس الحجوزات على رصيد المصدر وتبقى المواد المحوّلة محمية عند تحرير الحجز',async t=>{
  const {request,order,subcontract,state,post,staff}=await setup(t,'production-holds');
  await staff('warehouse');
  const reserve={action:'reserve'},release={action:'release'};
  await request('MR',0,{date,action:'submit',purpose:'issue',lines:[{...feed,qty:2}]});
  await request('MR',1,reserve);
  const approve={...base,action:'submit',note:'سري'};
  await order(0,approve,400);
  await order(0,{...approve,reserve:false});
  await order(1,reserve,400);
  await request('MR',2,release);
  await order(1,reserve);
  await request('MR',3,reserve,400);
  const sent=await order(2,{...transfer,qty:1,note:'تحويل داخلي'});
  await order(3,release);
  await order(4,release,400);
  await request('MR',3,reserve);
  await order(4,{...transfer,qty:3},400);
  const expense={...approve,qty:1,supplier:'متعهد',wip:base.source,source:base.wip};
  await subcontract(0,expense,400);
  await post({ref:'STAGED',type:'stock_issue',item:feed.item,location:base.wip,qty:1},400);
  const warehouse=await state('warehouse');
  const safe=warehouse.stockRecords.find(r=>r.kind==='stock-production-hold');
  assert.deepEqual(safe.operations,[{date,qty:'1',action:'transfer',lines:[{qty:'2'}]}]);
  assert.equal(safe.reserve,false);
  assert.doesNotMatch(JSON.stringify(safe),/سري|تحويل داخلي|cost|actor|rate|account|WO-W1/);
  await order(4,reverse(sent.operations[0]));
  await order(5,cancel);
  assert(!(await state('warehouse')).stockRecords.some(r=>r.kind==='stock-production-hold'));
});

test('تحافظ الأثلاث على إجمالي المواد والأجور عبر التحويل والإرجاع والاستلام واستخدام حساب الشركة',async t=>{
  const {order,command,output,api,state}=await setup(t,'production-third');
  await api('accounting/professional',{kind:'company',code:'company',version:0,
    values:{name:'المزرعة',abbr:'BY',serviceExpenseAccount:'519'}});
  await command('stock-bom','THIRDS',0,{action:'submit',date:start,item:output,qty:3,lines:[{item:feed.item,qty:2}]});
  await order(0,{...base,bom:'THIRDS',action:'submit',qty:3,rate:'1.005'});
  const one={action:'receive',date,qty:1};
  const send={action:'transfer',date,qty:1};
  await order(1,{...send,lines:[{item:feed.item,qty:'0.666'}]},400);
  await order(1,send);
  await order(2,one);
  await order(3,{...send,qty:2});
  const partial=await order(4,{action:'return',date,qty:1});
  assert.equal(partial.operations.at(-1).lines[0].qty,'0.667');
  await order(5,one);
  await order(6,send);
  const final=await order(7,one);
  const receipts=final.operations.filter(op=>op.action==='receive');
  assert.deepEqual(receipts.map(r=>r.lines[0].qty),['0.667','0.666','0.667']);
  assert.deepEqual(receipts.map(r=>r.extra),['1.01','1','1.01']);
  assert.equal(final.lines[0].consumed,'2');
  const report=await state();
  assert.equal(report.balances['519'],-302);
  assert.equal(report.balances['515'],0);
  assert.equal(report.inventory.find(r=>r.code===output).value,1302);
  assert.equal(report.inventory.find(r=>r.code===feed.item).locations.MAIN,6000);
});

test('يفرض الاستلام تتبّع المنتج التام ويعكس كامل الدفعة مع رد مكوّناتها',async t=>{
  const {api,order,command,state,output}=await setup(t,'production-output',true);
  const item=(await state()).items.find(r=>r.code===output);
  await api('items',{...item,originalCode:output,hasSerialNo:true,hasBatchNo:true});
  await command('stock-batch','FG',0,{item:output,manufactured:start,expiry:'2025-05-01'});
  await order(0,{...base,action:'submit',qty:1,rate:'0'});
  const inputs=[{item:feed.item,tracking:[{batch:'LOT',serials:'A B'}]}];
  const tracking=[{batch:'FG',serials:'FG-1'}];
  const finish={action:'receive',date,qty:1,lines:inputs};
  await order(1,{action:'transfer',date,qty:1,lines:inputs});
  await order(2,finish,400);
  await order(2,{...finish,tracking,lines:[]},400);
  const completed=await order(2,{...finish,tracking});
  const received=completed.operations[1];
  assert.deepEqual(received.tracking,[{batch:'FG',serials:['FG-1'],qty:'1'}]);
  const undone=await order(3,reverse(received));
  assert.deepEqual(undone.lines[0].tracking,[{batch:'LOT',serials:['A','B'],qty:'2'}]);
  assert.equal((await state()).inventory.find(r=>r.code===output).value,0);
  assert.equal((await order(4,{...finish,tracking})).status,'completed');
});

test('تنتج الأوامر المتتابعة في اليوم نفسه دون استهلاك الصنف الوسيط مرتين',async t=>{
  const {order,command,post,output,state,subcontract}=await setup(t,'production-chain');
  const items=(await state()).inventory;
  const final=items.find(r=>![output,feed.item].includes(r.code)).code;
  const receipt={action:'receive',date,qty:1};
  await command('stock-bom','PARENT',0,{action:'submit',date:start,item:final,qty:1,
    lines:[{item:output,qty:1,child:'BOM'},{item:feed.item,qty:1}]});
  const direct={...base,action:'submit',qty:1,target:'MAIN',rate:'0',skipTransfer:true};
  await subcontract(0,{...direct,supplier:'متعهد'},400);
  await subcontract(0,{...direct,supplier:'متعهد',skipTransfer:false,multiLevel:true},400);
  await order(0,direct);
  await order(1,transfer,400);
  await order(1,{action:'return',date,qty:1},400);
  const intermediate=await order(1,receipt);
  assert.equal(intermediate.transferred,'0');
  assert.equal(intermediate.status,'completed');
  const next=(version,values,status)=>command(work,'W2',version,values,status);
  await next(0,{...base,action:'submit',qty:1,bom:'PARENT',rate:0});
  await post({type:'transfer',item:output,ref:'FORGED',location:'MAIN',to:'SILO',qty:1,postedProductionTransfer:true},400);
  await next(1,{...transfer,qty:1});
  const result=await next(2,receipt);
  assert.equal(result.status,'completed');
  await order(2,reverse(intermediate.operations[0]),400);
  const report=await state();
  assert.equal(report.inventory.find(i=>i.code===output).qty,0);
  assert.equal(report.inventory.find(i=>i.code===final).value,1500);
  const explode=(version,values,status)=>command(work,'W3',version,values,status);
  const approved=await explode(0,{...direct,bom:'PARENT',multiLevel:true,qty:2,reserve:false});
  assert.deepEqual(approved.lines.map(l=>[l.item,l.qty]),[[feed.item,'6']]);
  await explode(1,{action:'reserve'},400);
  const part=await explode(1,receipt);
  assert.equal(part.lines[0].consumed,'3');
  assert.equal(part.status,'in_progress');
  const closed=await explode(2,{action:'close'});
  assert.equal(closed.status,'closed');
  assert.equal((await state()).inventory.find(i=>i.code===final).value,3000);
});

test('تُجمع كسور المكوّنات المشتركة قبل فحص الدقة وتُرفض المراجع المفقودة أو الدائرية',()=>{
  const component=(code,item,qty,lines)=>({code,item,qty,lines,date});
  const child=component('C','C-ITEM',3,[{item:'RAW',qty:1}]);
  const left=component('L','L-ITEM',1,[{item:'C-ITEM',qty:1,child:'C'}]);
  const right=component('R','R-ITEM',1,[{item:'C-ITEM',qty:2,child:'C'}]);
  const parent=component('P','FIN',1,[{item:'L-ITEM',qty:1,child:'L'},{item:'R-ITEM',qty:1,child:'R'}]);
  const bills=[parent,left,right,child];
  assert.deepEqual(expandBom(bills,parent,1000),[{item:'RAW',qty:1000}]);
  assert.equal(expandBom(bills,left,1000),null);
  assert.equal(expandBom([left,right,parent],parent,1000),null);
  assert.equal(expandBom([...bills.slice(0,-1),{...child,cancelled:true}],parent,1000),null);
  assert.equal(expandBom([...bills.slice(0,-1),{...child,lines:[{item:'L-ITEM',qty:1,child:'L'}]}],parent,1000),null);
});
