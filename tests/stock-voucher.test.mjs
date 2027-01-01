import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { runMigrations } from '../lib/database.mjs';
import { stockFixture,date,feed,start } from './fixtures/stock-api.mjs';
import { voucherBalances } from '../public/stock-voucher.js';

async function setup(t,tenant) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(tenant);
  await farm.staff('warehouse');
  await farm.api('locations',{code:'VIA',name:'البضاعة في الطريق'},201);
  const stock=await farm.state();
  const second=stock.inventory.find(i=>i.code!=='F01').code;
  const save=(code,version,values,status,role)=>farm.command('stock-voucher',code,version,values,status,role);
  const load=async (id,role,month)=>(await farm.state(role,month)).stockRecords.find(v=>v.kind==='stock-voucher' && v.code===id);
  const purchase=(ref,item='F01')=>farm.post({type:'purchase',...feed,item,qty:8,party:'المورد',price:10,ref});
  return {...farm,second,save,load,purchase};
}
const transfer={date,action:'submit',purpose:'transfer',location:'MAIN',to:'SILO'};
const cancel={action:'cancel',reason:'تصحيح سند'};
const line={item:'F01',qty:4};

test('يقارن الجرد رصيد العبوات قبل الصرف التلقائي لمبيعات اليوم نفسه',()=>{
  const moves=[{...feed,type:'purchase',date,qty:8000},{...feed,type:'consume',packaging:true,date,qty:-1000}];
  assert.equal(voucherBalances(moves,date,'adjust')('F01','MAIN'),8000);
  assert.equal(voucherBalances(moves,'2025-01-11','adjust')('F01','MAIN'),7000);
});

test('قيد متعدد البنود ذري، لا يرحّل المسودة ولا يسمح بإلغاء بند منفرد',async t=>{
  const {second,save,load,purchase,state,api}=await setup(t,'stock-sheet');
  await purchase('F');
  const values={...transfer,lines:[line,{item:second,qty:3}]};
  await save('MOVE',0,{...values,action:'draft'});
  assert.equal((await load('MOVE')).status,'draft');
  await save('MOVE',0,values,409);
  await save('MOVE',1,values,400);
  assert.equal((await state()).events.filter(e=>e.ref.startsWith('MOVE-')).length,0);
  await purchase('G',second);
  await save('MOVE',1,{...values,lines:[line,line]},400);
  const result=await save('MOVE',1,values,200,'warehouse');
  assert.equal(result.lines.length,2);
  assert(!(await state()).documentEdits[result.lines[0].ref]);
  await api('audit/edit',{ref:result.lines[0].ref,version:'0',changes:{qty:'1'},reason:'تعديل'},400);
  assert.equal(result.status,'posted');
  assert.equal((await state()).materialMoves.filter(m=>m.type==='transfer').length,2);
  await api('void',{ref:result.lines[0].ref,reason:'تصحيح'},400);
  await save('MOVE',2,cancel,403,'warehouse');
  await save('MOVE',2,cancel);
  assert((await load('MOVE')).cancelled);
  assert.equal((await state()).materialMoves.filter(m=>m.type==='transfer').length,0);
});

test('الاستلام الجزئي للنقل عبر مخزن وسيط يحترم تاريخ الكشف والإصدار والكميات',async t=>{
  const {second,save,load,purchase,state}=await setup(t,'stock-transit');
  await purchase('F');
  await purchase('G',second);
  const values={...transfer,transit:'VIA',lines:[line,{item:second,qty:3}]};
  await save('MOVE',0,{...values,transit:'SILO'},400);
  const {lines}=await save('MOVE',0,values);
  const receive={action:'receive',date:'2025-02-01',refs:[lines[0].ref]};
  await save('MOVE',1,{...receive,refs:['OTHER']},400);
  await save('MOVE',1,receive,200,'warehouse');
  const jan=await load('MOVE');
  assert.equal(jan.status,'transit');
  assert(!jan.lines[0].receipt);
  assert.equal((await load('MOVE','warehouse','2025-02')).status,'partial');
  await save('MOVE',1,receive,409);
  await save('MOVE',2,receive,400);
  const moved=await save('MOVE',2,{...receive,refs:[lines[1].ref]});
  assert.equal(moved.status,'received');
  const bin=(await state('owner','2025-02')).inventory.find(i=>i.code==='F01');
  assert.equal(bin.locations.SILO,4000);
  assert.equal(bin.locations.VIA,0);
  await save('MOVE',3,cancel);
  assert.equal((await state('owner','2025-02')).materialMoves.filter(m=>m.type==='transfer').length,0);
});

test('يمنع الجرد المتغيّر ويقارن العد مع الرصيد وقت القيد ويحمي تكاليف الافتتاح',async t=>{
  const {second,save,load,purchase,state}=await setup(t,'stock-counts');
  const opening={purpose:'open_stock',date:start,location:'MAIN',action:'submit',lines:[{item:second,qty:6,amount:48}]};
  await save('BEGIN',0,opening,403,'warehouse');
  await save('BEGIN',0,opening);
  assert.equal((await load('BEGIN','warehouse')).lines[0].amount,undefined);
  await purchase('F');
  const values={location:'MAIN',date,purpose:'adjust',action:'submit',note:'عد فعلي',
    lines:[{...line,expected:8000},{item:second,qty:6,expected:6000}]};
  await save('COUNT',0,{...values,action:'draft'});
  await save('MOVE',0,{...transfer,lines:[{item:'F01',qty:1}]});
  await save('COUNT',1,values,400);
  values.lines[0].expected=7000;
  await save('COUNT',1,values);
  const s=await state();
  assert.equal(voucherBalances(s.materialMoves,date,'adjust')('F01','MAIN'),4000);
  assert.equal(s.events.filter(e=>e.type==='adjust').length,2);
  assert.equal(s.materialMoves.filter(m=>m.type==='adjust').length,1);
  assert.equal(s.materialMoves.find(m=>m.type==='adjust').value,-3000);
});

test('ينتقل تتبع الدفعة والرقم التسلسلي نفسه من المصدر إلى العبور ثم إلى الوجهة',async t=>{
  const {save,command,api,state,post}=await setup(t,'stock-sheet-serial');
  const item=(await state()).items.find(i=>i.code==='F01');
  await api('items',{...item,originalCode:'F01',hasBatchNo:true,hasSerialNo:true});
  await command('stock-batch','LOT',0,{item:'F01',manufactured:start,expiry:'2025-05-01'});
  const tracking=[{batch:'LOT',serials:['ABC']}];
  await post({type:'purchase',...feed,qty:1,party:'المورد',price:10,ref:'PO',tracking});
  const values={...transfer,transit:'VIA',lines:[{item:'F01',qty:1}]};
  await save('TX',0,values,400);
  values.lines[0].tracking=tracking;
  const result=await save('TX',0,values);
  await save('TX',1,{action:'receive',date,refs:[result.lines[0].ref]});
  const allocations=(await state()).stockRecords.filter(r=>r.kind==='stock-bundle');
  assert.equal(allocations.length,3);
  assert(allocations.every(r=>r.batch==='LOT' && r.serials[0]==='ABC'));
  await save('TX',2,cancel);
  assert.equal((await state()).stockRecords.filter(r=>r.kind==='stock-bundle' && !r.cancelled).length,1);
});
