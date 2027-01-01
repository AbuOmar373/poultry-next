import test from 'node:test';
import assert from 'node:assert/strict';
import {isolate} from './fixtures/isolate.mjs';
import {stockFixture,feed,start} from './fixtures/stock-api.mjs';
import {runMigrations} from '../lib/database.mjs';
import {correctiveAvailable,scheduleRoute} from '../public/stock-schedule.js';

const employeeKind='stock-employee',cardKind='stock-job-card',orderKind='stock-work-order';
const day='2025-01-05',stamp=t=>day+'T'+t;
const station={action:'save',name:'خط الإنتاج',capacity:2,rate:12,days:[0,1,2,3,4,5,6],
  shifts:[{start:'08:00',end:'18:00'}]};
const plan={action:'submit',order:'W',station:'WS',operation:'خلط',sequence:1,minutes:60,start:stamp('08:00')};
const log={action:'log',start:stamp('08:00'),end:stamp('09:00'),qty:4};
const reason='تصحيح الوزن';
const cancel={action:'cancel',reason};
const undo={action:'undo',reason};
const receive={action:'receive',date:day,qty:3};
const correction={...plan,correctiveFor:'JC',originalVersion:2,operation:'إعادة الخلط',reason,
  start:stamp('09:00'),qty:4,minutes:30,rate:100,includeCost:true};
const reworked={action:'log',start:stamp('09:00'),end:stamp('09:30'),qty:4,employee:'علي'};
const person={action:'save',name:'أحمد',department:'التغذية',designation:'مشغل',joiningDate:start};

async function setup(t,tenant,qty=7) {
  await isolate(t);
  await runMigrations();
  const fixture=await stockFixture(tenant);
  const {command,post,state}=fixture;
  const item=(await state()).inventory.find(i=>i.code!==feed.item).code;
  await post({type:'purchase',ref:'RAW',party:'المورد',date:start,...feed,qty:20,price:5});
  await command('stock-bom','B',0,{date:start,action:'submit',item,qty:1,lines:[{item:feed.item,qty:1}]});
  const order=(...args)=>command(orderKind,'W',...args);
  const create={action:'submit',date:start,bom:'B',qty,source:'MAIN',target:'SILO',skipTransfer:true};
  const work=await order(0,create);
  await command('stock-workstation','WS',0,station);
  const card=(...args)=>command(cardKind,...args);
  const operator=(...args)=>command(employeeKind,...args);
  return {...fixture,item,order,create,work,card,operator};
}

test('يربط دليل الموظفين حسابات المزرعة ويحمي السجل ويجدول الفريق حسب تواريخ العمل والإجازات',async t=>{
  const {api,staff,state,card,operator}=await setup(t,'operator-register');
  await staff('warehouse');
  await operator('A',0,person,403,'warehouse');
  for (const changes of [{username:'missing'},{relievingDate:'2024-12-31'},{holidays:[day,day]},
    {holidays:['2025-02-31']},{disabled:'false'}]) await operator('A',0,{...person,...changes},400);
  await operator('A',0,{...person,username:'Warehouse'});
  await operator('A',0,person,409);
  await operator('a',0,person,400);
  await operator('B',0,{...person,username:'warehouse'},400);
  await operator('B',0,{...person,holidays:[day],relievingDate:'2025-01-07'});
  await operator('D',0,{...person,name:'بدر',disabled:true});
  assert(!(await state('warehouse')).stockRecords.some(r=>r.kind===employeeKind));
  assert.equal((await state('warehouse')).shopUsers,undefined);
  for (const bad of [{employeeCodes:['A','A']},{employeeCodes:['XX']},{employeeCode:'D'},
    {employee:'أحمد'},{employee:'بدر'},{employeeCodes:['A','B'],auto:false}]) await card('JC',0,{...plan,...bad},400);
  const team=await card('JC',0,{...plan,employeeCodes:['A','B'],employee:'غير صحيح'});
  assert.equal(team.start,'2025-01-06T08:00');
  assert.deepEqual(team.employeeNames,['أحمد','أحمد']);
  await operator('A',1,{...person,disabled:true},400);
  await operator('A',1,{...person,holidays:['2025-01-06']},400);
  await operator('A',1,{...person,username:'warehouse',name:'أحمد سعيد'});
  await card('JC',1,log,400);
  await card('JC',1,{...log,start:'2025-01-08T08:00',end:'2025-01-08T09:00'},400);
  const running=await card('JC',1,{action:'start',start:'2025-01-06T08:00'});
  assert.equal(running.logs[0].employee,'أحمد سعيد، أحمد');
  assert.equal(running.employee,'أحمد، أحمد');
  await api('user-status',{username:'warehouse',active:false});
  const paused=await card('JC',2,{action:'pause',end:'2025-01-06T09:00',qty:4});
  assert.equal(paused.actualCost,'12');
  assert.equal(paused.completed,'4');
  await card('JC',3,{action:'resume',start:'2025-01-06T09:00'},400);
  const done=await card('JC',3,{...log,employeeCodes:['B'],start:'2025-01-06T09:00',end:'2025-01-06T10:00',qty:3});
  assert.equal(done.completed,'7');
  assert.equal(done.logs[1].employeeCode,'B');
  await operator('B',1,{...person,joiningDate:'2025-01-07'},400);
  await operator('B',1,{...person,disabled:true});
});

test('يمنع تداخل أي فرد من الفريق عبر المحطات مع السماح بتطابق الأسماء لموظفين مختلفين',async t=>{
  const {command,card,operator,create}=await setup(t,'operator-team');
  await command('stock-workstation','S',0,station);
  await command(orderKind,'W2',0,create);
  await operator('A',0,person);
  await operator('B',0,person);
  await operator('C',0,{...person,name:'علي'});
  await card('ONE',0,{...plan,employeeCodes:['A','C']});
  const second={...plan,order:'W2',station:'S',auto:false};
  await card('TWO',0,{...second,employeeCodes:['B','C']},400);
  const other=await card('TWO',0,{...second,employeeCode:'B'});
  assert.equal(other.start,plan.start);
  await card('ONE',1,log);
  await card('TWO',1,{...log,employeeCodes:['B','C']},400);
  await card('TWO',1,log);
  const independent=await command(orderKind,'W3',0,create);
  const operations=[{...plan,employeeCodes:['A','C']},{...second,operation:'تعبئة',employeeCodes:['B','C']}];
  const template=await command('stock-routing','R',0,{action:'save',name:'تعبئة',operations});
  const preview=scheduleRoute(template.operations,[{...station,code:'WS'},{...station,code:'S'}],[],plan.start,true,
    ['A','B','C'].map(code=>({code})));
  assert.equal(preview[1].start,stamp('09:00'));
  const route=await command('stock-routing','R',1,{action:'schedule',order:independent.code,prefix:'RUN',start:plan.start});
  assert.equal(route.runs[0].end,stamp('11:00'));
  await operator('C',1,{...person,disabled:true},400);
});

test('test_if_corrective_jc_ops_cost_is_added_to_manufacture_stock_entry',async t=>{
  const {card,order,state,item,work}=await setup(t,'operator-corrective');
  await card('JC',0,plan);
  await card('R1',0,{...correction,originalVersion:1},400);
  const original=await card('JC',1,{...log,employee:'علي'});
  assert.equal(correctiveAvailable(work,original,[]),4000);
  for (const bad of [{qty:5},{qty:0},{originalVersion:1},{reason:''},{operation:''},{rate:-1},
    {correctiveFor:'INVALID'},{includeCost:1},{start:stamp('08:00'),auto:false}]) await card('R1',0,{...correction,...bad},400);
  const first=await card('R1',0,correction);
  assert.equal(first.forOperation,plan.operation);
  assert.equal(first.completed,'0');
  assert.equal(first.actualMinutes,0);
  assert.equal(first.plannedCost,'50');
  assert.equal(correctiveAvailable(work,original,[first]),0);
  await order(1,receive,400);
  await card('JC',2,undo,400);
  await card('R1',1,{...reworked,start:stamp('08:30'),employee:'خالد'},400);
  await card('R1',1,reworked);
  await card('SUB',0,{...correction,correctiveFor:'R1'},400);
  const partial=await order(1,receive);
  assert.equal(partial.operations[0].correctiveCost,'37.5');
  assert.equal(partial.operations[0].shopCost,'46.5');
  assert.equal(partial.produced,'3');
  await card('R1',2,undo,400);
  await card('JC',2,{...log,start:stamp('10:00'),end:stamp('11:00'),employee:'علي',qty:3});
  await card('R2',0,{...correction,originalVersion:3,qty:3,rate:80,start:stamp('11:00')});
  await card('R2',1,{...reworked,qty:3,start:stamp('11:00'),end:stamp('11:30')});
  const final=await order(2,{...receive,qty:4});
  assert.equal(final.operations[1].correctiveCost,'52.5');
  assert.equal(final.operations[1].shopCost,'67.5');
  const products=await state();
  assert.equal(products.inventory.find(i=>i.code===item).value,14900);
  assert.equal(products.inventory.find(i=>i.code===item).qty,7000);
  assert.equal(products.inventory.find(i=>i.code===feed.item).qty,13000);
  await order(3,{action:'reverse',reason,ref:final.operations[1].ref});
  await card('R2',2,undo);
  await card('R2',3,cancel);
  const changed=await order(4,{...receive,qty:4});
  assert.equal(changed.operations.at(-1).correctiveCost,'12.5');
  assert.equal((await state()).inventory.find(i=>i.code===item).value,10900);
});

test('test_corrective_operation_cost_is_rounded',async t=>{
  const {card,order,command}=await setup(t,'operator-rounding',1);
  await command('stock-workstation','WS',1,{...station,rate:600});
  await card('JC',0,plan);
  await card('JC',1,{...log,employee:'علي',qty:1});
  for (const hour of ['10','11']) {
    await card(hour,0,{...correction,start:stamp(hour+':00'),rate:1000,minutes:7,qty:1});
    await card(hour,1,{...reworked,start:stamp(hour+':00'),end:stamp(hour+':07'),qty:1});
  }
  const result=await order(1,{...receive,qty:1});
  assert.equal(result.operations[0].correctiveCost,'233.33');
  assert.equal(result.operations[0].shopCost,'833.33');
});

test('تبقى تكاليف التصحيح المستبعدة في البطاقة ولا تغيّر تقييم المنتج أو كميته',async t=>{
  const {card,order,command}=await setup(t,'operator-optional',4);
  await command('stock-workstation','REWORK',0,{...station,rate:25});
  await card('JC',0,plan);
  await card('JC',1,{...log,employee:'علي'});
  const row=await card('R',0,{...correction,includeCost:false,station:'REWORK',rate:'',qty:1});
  assert.equal(row.rate,'25');
  const corrected=await card('R',1,{...reworked,qty:1});
  assert.equal(corrected.actualCost,'12.5');
  const receipt=await order(1,{...receive,qty:4});
  assert.equal(receipt.operations[0].shopCost,'12');
  assert.equal(receipt.operations[0].correctiveCost,'0');
  assert.equal(receipt.produced,'4');
});
