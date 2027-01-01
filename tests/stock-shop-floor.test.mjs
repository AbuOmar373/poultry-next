import test from 'node:test';
import assert from 'node:assert/strict';
import {isolate} from './fixtures/isolate.mjs';
import {stockFixture,feed,start} from './fixtures/stock-api.mjs';
import {runMigrations} from '../lib/database.mjs';
import {scheduleSlots,logFits} from '../public/stock-schedule.js';
import {shopCost,shopFloorAt} from '../lib/stock-shop-floor.mjs';

const date='2025-01-05';
const at=clock=>date+'T'+clock;
const allDays=[0,1,2,3,4,5,6];
const stationKind='stock-workstation',cardKind='stock-job-card',orderKind='stock-work-order';
const station={action:'save',name:'خط الإنتاج',capacity:1,rate:'12',days:allDays,
  shifts:[{start:'08:00',end:'12:00'},{start:'13:00',end:'17:00'}],holidays:['2025-01-06']};
const plan={action:'submit',order:'W1',station:'WS',operation:'خلط',sequence:1,employee:'أحمد',minutes:120,start:at('08:00')};
const log={action:'log',start:at('08:00'),end:at('09:00'),employee:'سعد',qty:'2'};
const reason='تصحيح';
const cancel={action:'cancel',reason};
const undo={action:'undo',reason};
const receipt={action:'receive',date,qty:2};

async function setup(t,tenant) {
  await isolate(t);
  await runMigrations();
  const fixture=await stockFixture(tenant);
  const {command,post,state}=fixture;
  const item=(await state()).inventory.find(r=>r.code!==feed.item).code;
  await post({type:'purchase',date:start,ref:'IN',...feed,qty:20,price:5,party:'المورد'});
  await command('stock-bom','B',0,{action:'submit',date:start,item,qty:1,lines:[{item:feed.item,qty:1}]});
  const order=(version,values,status)=>command(orderKind,'W1',version,values,status);
  const create={action:'submit',date:start,qty:4,source:'MAIN',target:'SILO',skipTransfer:true,bom:'B'};
  await order(0,create);
  const card=(code,...args)=>command(cardKind,code,...args);
  const machine=(...args)=>command(stationKind,'WS',...args);
  return {...fixture,order,create,item,card,machine};
}

test('تقويم المحطة يوزع دقائق التشغيل على الورديات ويتخطى العطلات ويختبر ذروة الإشغال',()=>{
  const ws={...station,code:'WS',capacity:2};
  const booking=(code,start,end)=>({code,station:'WS',employee:code,slots:[{start:at(start),end:at(end)}]});
  const cards=[booking('A','08:00','10:00'),booking('B','09:00','09:30'),booking('C','10:00','11:00')];
  assert.deepEqual(scheduleSlots(ws,at('08:30'),90,cards),[
    {start:at('08:30'),end:at('09:00')},{start:at('09:30'),end:at('10:30')}]);
  assert.equal(scheduleSlots(ws,at('08:30'),90,cards,false),null);
  assert.deepEqual(scheduleSlots(ws,at('08:30'),90,cards,false,'B'),[{start:at('08:30'),end:at('10:00')}]);
  assert.deepEqual(scheduleSlots(ws,at('11:30'),300,cards),[
    {start:at('11:30'),end:at('12:00')},{start:at('13:00'),end:at('17:00')},
    {start:'2025-01-07T08:00',end:'2025-01-07T08:30'}]);
  assert.equal(scheduleSlots(ws,at('08:00'),30,cards,false,'','a'),null);
  assert.equal(scheduleSlots(ws,'2025-02-31T08:00',30,cards),null);
  assert.equal(scheduleSlots(ws,'2025-01-06T08:00',30,cards,false),null);
  const active=[{station:'WS',code:'RUN',logs:[{start:at('08:00'),employee:'A'}]}];
  assert(!logFits(ws,active,'X',{employee:'A',start:at('08:30'),end:at('09:00')}));
  assert(logFits(ws,active,'X',{employee:'B',start:at('08:30'),end:at('09:00')}));
});

test('تعارض جدول العامل والمحطة وإعادة التخطيط والتحديث القديم وعزل التكلفة والحماية من الإلغاء',async t=>{
  const {command,machine,card,staff,state,order,create}=await setup(t,'shop-planning');
  await staff('warehouse');
  await machine(0,station,403,'warehouse');
  for (const changes of [{capacity:0},{days:[1,1]},{shifts:[{start:'08:00',end:'10:00'},{start:'09:50',end:'11:00'}]},
    {days:[]},{rate:-1},{holidays:['2025-01-32']},{shifts:[{start:'02:00',end:'01:00'}]}])
    await machine(0,{...station,...changes},400);
  await machine(0,station);
  await machine(0,station,409);
  await command(stationKind,'OTHER',0,station);
  await command(orderKind,'W2',0,create);
  await card('JC1',0,plan,403,'warehouse');
  await card('JC1',0,{...plan,sequence:2},400);
  const first=await card('JC1',0,plan);
  assert.equal(first.status,'scheduled');
  assert.equal(first.plannedCost,'24');
  assert.equal(first.end,at('10:00'));
  await machine(1,{...station,disabled:true},400);
  await machine(1,{...station,holidays:[date]},400);
  await card('JC2',0,{...plan,order:'W2',employee:'أمين',auto:false},400);
  await card('JC2',0,{...plan,order:'W2',station:'OTHER',auto:false},400);
  const second=await card('JC2',0,{...plan,order:'W2',auto:true});
  assert.equal(second.start,at('10:00'));
  const moved=await card('JC2',1,{...plan,order:'W2',start:at('16:30'),auto:true});
  assert.equal(moved.end,'2025-01-07T09:30');
  const privateRows=(await state('warehouse')).stockRecords;
  assert(!privateRows.some(r=>[cardKind,stationKind].includes(r.kind)));
  await order(1,cancel,400);
  await card('JC1',0,cancel,409);
  await card('JC1',1,cancel);
  await order(1,cancel);
  await card('JC2',2,cancel);
  await machine(1,{...station,disabled:true});
});

test('تسجيل الزمن والإيقاف والاستئناف وإكمال كمية جزئية وتحميل التكلفة الفعلية على استلام الإنتاج',async t=>{
  const {machine,card,order,state,item}=await setup(t,'shop-time');
  await machine(0,station);
  await card('JC',0,plan);
  await machine(1,{...station,rate:88});
  await order(1,receipt,400);
  await card('JC',1,{...log,start:at('07:45')},400);
  await card('JC',1,{...log,end:at('12:30')},400);
  await card('JC',1,{...log,end:at('08:00')},400);
  await card('JC',1,{action:'start',start:at('08:00')});
  await order(1,{action:'stop'},400);
  await card('JC',2,{action:'abort',reason});
  await card('JC',3,{action:'start',start:at('08:00')});
  await card('JC',4,{action:'complete',end:at('08:30'),qty:2},400);
  const paused=await card('JC',4,{action:'pause',end:at('08:30'),qty:2});
  assert.equal(paused.status,'on_hold');
  assert.equal(paused.actualMinutes,30);
  assert.equal(paused.actualCost,'6');
  await order(1,{...receipt,qty:3},400);
  await order(1,{...receipt,date:'2025-01-04'},400);
  const partial=await order(1,receipt);
  assert.equal(partial.operations[0].shopCost,'6');
  assert.equal((await state()).inventory.find(i=>i.code===item).value,1600);
  await card('JC',5,undo,400);
  await card('LATE',0,{...plan,sequence:2},400);
  await card('JC',5,{action:'resume',start:at('08:45')});
  const done=await card('JC',6,{action:'complete',end:at('10:00'),qty:2});
  assert.equal(done.actualCost,'21');
  assert.equal(done.status,'completed');
  await order(2,{action:'close'},400);
  const completed=await order(2,receipt);
  assert.equal(completed.operations[1].shopCost,'15');
  assert.equal((await state()).inventory.find(i=>i.code===item).value,4100);
  await card('JC',7,undo,400);
  await order(3,{action:'reverse',ref:completed.operations.at(-1).ref,reason});
  await card('JC',7,undo);
  await order(4,{action:'close'});
  await card('JC',8,log,400);
});

test('الترتيب الفعلي يقيّد العملية التالية ويمنع تجاوز إنجاز السابقة والتراجع عنه',async t=>{
  const {command,machine,card,order}=await setup(t,'shop-sequence');
  await machine(0,station);
  await command(stationKind,'WS2',0,station);
  await card('A',0,plan);
  const next={...plan,station:'WS2',sequence:2,operation:'تغليف'};
  await card('B',0,{...next,auto:false},400);
  const planned=await card('B',0,next);
  assert.equal(planned.start,at('10:00'));
  await card('B',1,log,400);
  await card('A',1,log);
  await order(1,receipt,400);
  const after={...log,start:at('09:30'),end:at('10:30')};
  await card('B',1,{...after,qty:3},400);
  await card('B',1,after);
  await card('A',2,undo,400);
  await card('A',2,{...after,qty:2},400);
  await card('A',2,{...after,employee:'سليم'});
  await card('B',2,{...after,employee:'عمر'},400);
  const received=await order(1,receipt);
  assert.equal(received.operations[0].shopCost,'24');
});

test('تكلفة كل زمن موزعة بالتقريب التراكمي وإخفاء السجل اللاحق عن الشهر الأسبق',()=>{
  const card={kind:cardKind,order:'WO',date,logs:[{start:at('08:00'),end:at('08:01'),minutes:1,qty:'0'},
    {start:at('08:01'),end:at('08:02'),minutes:1,qty:'3'},
    {start:'2025-02-15T08:00',end:'2025-02-15T08:03',minutes:3,qty:'1'}],
    rate:'1',currency:'KWD',qty:'4',version:4,status:'completed'};
  const data={baseCurrency:'KWD',professional:[card]};
  const cost=produced=>shopCost(data,{kind:orderKind,code:'WO',produced},date,1000);
  assert.deepEqual([0,1,2].map(cost),['0.011','0.011','0.011']);
  assert.throws(()=>cost(3));
  const past=shopFloorAt(card,'2025-01-31');
  assert.equal(past.completed,'3');
  assert.equal(past.actualMinutes,2);
  assert.equal(past.actualCost,'0.033');
  assert.equal(past.version,0);
  assert.equal(past.futureActivity,true);
});

test('مسار التشغيل يولد البطاقات دفعة واحدة مع توازٍ وتسلسل وتبقى النسخة السابقة مستقلة',async t=>{
  const {command,machine,card,staff,state,create,order}=await setup(t,'shop-route');
  await staff('warehouse');
  await machine(0,station);
  await command(stationKind,'WS2',0,{...station,rate:'6'});
  const route=(...args)=>command('stock-routing','R',...args);
  const line={station:'WS',operation:'خلط',sequence:1,minutes:90,employee:'أحمد'};
  const parallel={...line,station:'WS2',operation:'تهيئة',minutes:120,employee:'صالح'};
  const finalize={...line,operation:'تغليف',sequence:2,minutes:60};
  const template={action:'save',name:'خط الإنتاج',operations:[line,parallel,finalize]};
  await route(0,template,403,'warehouse');
  for (const operations of [[],[finalize],[line,line],[line,{...finalize,sequence:4}],
    [{...line,station:'UNKNOWN'}],[line,finalize,parallel]]) await route(0,{...template,operations},400);
  await route(0,template);
  const action={action:'schedule',order:'W1',start:at('10:30'),prefix:'JOB'};
  await route(1,{...action,auto:false},400);
  assert(!(await state()).stockRecords.some(r=>r.kind===cardKind));
  const result=await route(1,action);
  assert.deepEqual(result.runs[0].cards,['JOB-001','JOB-002','JOB-003']);
  assert.equal(result.runs[0].start,at('10:30'));
  assert.equal(result.runs[0].end,at('14:30'));
  const cards=(await state()).stockRecords.filter(r=>r.kind===cardKind).sort((a,b)=>a.code.localeCompare(b.code));
  assert.equal(cards.length,3);
  assert.equal(cards[0].routingVersion,1);
  assert.equal(cards[1].start,at('10:30'));
  assert.equal(cards[1].slots.length,2);
  assert.equal(cards[1].end,at('13:30'));
  assert.equal(cards[2].start,cards[1].end);
  assert.equal(cards[2].plannedCost,'12');
  await route(1,action,409);
  await route(2,action,400);
  await order(1,receipt,400);
  await card('JOB-001',1,cancel,400);
  await card('JOB-001',1,{...log,start:at('10:30'),end:at('11:30')});
  await card('JOB-002',1,{...log,start:at('10:30'),end:at('11:30'),employee:'علي'});
  await card('JOB-003',1,{...log,start:at('13:00'),end:at('13:30')});
  const received=await order(1,receipt);
  assert.equal(received.operations[0].shopCost,'24');
  await command(orderKind,'W2',0,create);
  await route(2,{...template,operations:[line,finalize]});
  await route(3,{...action,order:'W2'},400);
  await route(3,{...action,order:'W2',prefix:'B'});
  assert.equal((await state()).stockRecords.filter(r=>r.kind===cardKind).length,5);
  assert(!(await state('warehouse')).stockRecords.some(r=>r.kind==='stock-routing' || r.kind===cardKind));
});

test('التعارض في آخر رمز من المسار لا ينشئ بطاقات جزئية ولا يبدّل نسخة القالب',async t=>{
  const {command,machine,card,state,create}=await setup(t,'shop-route-conflict');
  await machine(0,station);
  await command(orderKind,'W2',0,create);
  await card('JC-002',0,{...plan,order:'W2'});
  const op={station:'WS',operation:'خلط',sequence:1,minutes:30};
  const template={action:'save',name:'مسار',operations:[op,{...op,operation:'تغليف',sequence:2}]};
  const route=(...args)=>command('stock-routing','R',...args);
  const action={action:'schedule',start:at('08:00'),order:'W1',prefix:'JC'};
  await route(0,template);
  await route(1,action,400);
  const records=(await state()).stockRecords;
  assert.equal(records.find(r=>r.kind==='stock-routing').version,1);
  assert(!records.some(r=>r.code==='JC-001'));
  await route(1,{...template,disabled:true});
  await route(2,{...action,prefix:'FREE'},400);
});

test('عكس الزمن لا يستعيد موعدًا شغلته بطاقة أخرى ويمنع إقفال زمن لم يُحمّل على الإنتاج',async t=>{
  const {machine,command,create,card,order}=await setup(t,'shop-reschedule');
  await machine(0,station);
  await command(orderKind,'W2',0,create);
  await card('A',0,plan);
  await card('A',1,log);
  await card('B',0,{...plan,order:'W2',start:at('09:00'),minutes:60,auto:false});
  await card('A',2,undo,400);
  await card('B',1,cancel);
  await card('A',2,undo);
  await card('A',3,log);
  await order(1,receipt);
  await card('A',4,{...log,start:at('09:00'),end:at('10:00'),qty:0});
  await order(2,{action:'close'},400);
  await card('A',5,undo);
  await order(2,{action:'close'});
});

test('اعتماد أمر بقائمة لها مسار يجدول البطاقات آليًا ويرفض تضارب المراجع أو نسخة قديمة دون حفظ جزئي',async t=>{
  const {command,create,item,machine,state,card}=await setup(t,'shop-auto-route');
  await machine(0,station);
  const template={action:'save',name:'مسار',operations:[
    {station:'WS',operation:'خلط',sequence:1,minutes:480},{station:'WS',operation:'تغليف',sequence:2,minutes:60}]};
  const bill={action:'submit',date:start,item,qty:1,lines:[{item:feed.item,qty:1}],routing:'R'};
  await command('stock-bom','BR',0,bill,400);
  await command('stock-routing','R',0,template);
  await command('stock-bom','BR',0,bill);
  const values={...create,bom:'BR',plannedStart:date};
  const draft=await command(orderKind,'AUTO',0,{...values,action:'draft'});
  assert.equal(draft.routing,'R');
  assert(!(await state()).stockRecords.some(c=>c.kind===cardKind));
  await command(orderKind,'AUTO',1,{...values,routingVersion:2},400);
  const result=await command(orderKind,'AUTO',1,{...values,routingVersion:1});
  assert.equal(result.plannedEnd,'2025-01-07');
  const records=(await state()).stockRecords;
  assert.equal(records.find(r=>r.code==='AUTO-002').start,'2025-01-07T08:00');
  assert.equal(records.find(r=>r.code==='R').version,2);
  await command(orderKind,'AUTO',2,receipt,400);
  await card('CLASH-002',0,{...plan,start:'2025-01-08T08:00'});
  await command(orderKind,'CLASH',0,values,400);
  assert(!(await state()).stockRecords.some(r=>['CLASH','CLASH-001'].includes(r.code)));
  await command(orderKind,'MANUAL',0,{...values,routing:''});
  assert(!(await state()).stockRecords.some(r=>r.kind===cardKind && r.order==='MANUAL'));
});
