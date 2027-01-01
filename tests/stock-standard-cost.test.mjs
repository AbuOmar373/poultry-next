import test from 'node:test';
import assert from 'node:assert/strict';
import { start,feed,date,stockFixture } from './fixtures/stock-api.mjs';
import { isolate } from './fixtures/isolate.mjs';
import { compareStandardCost,standardCostsAt } from '../public/stock-standard-cost.js';
import { standardCostRecord } from '../lib/stock-standard-cost.mjs';
import { compute } from '../lib/engine.mjs';

const kind='stock-standard-cost';
const first={action:'submit',item:feed.item,date:start,rate:'8.25'};
const cancel={action:'cancel',reason:'تصحيح'};

test('تُوزّع التقريبات على مجموع المستودعات وتراعى دقة عملة الشركة',()=>{
  const lines=compareStandardCost([{location:'A',qty:500,value:0},{location:'B',qty:500,value:0}],1);
  assert.deepEqual(lines.map(l=>l.expected),[1,0]);
  const data={start,barns:[],events:[],items:[{code:'F01',group:'feed',unit:'kg',name:'Feed'}],
    locations:[{code:'MAIN'}],professional:[{kind:'company',currency:'KWD'}]};
  const record=standardCostRecord({values:{...first,rate:'2.235'}},data,null,()=>compute(data,'2025-01'),{role:'owner'});
  assert.equal(record.rate,2235);
  assert.equal(record.currency,'KWD');
  const withMoves=()=>({materialMoves:[{item:feed.item,date:start}]});
  assert.throws(()=>standardCostRecord({values:first},data,null,withMoves,{role:'owner'}),/قبل أول حركة/);
});

test('التكلفة المعيارية محصورة بالمالية مع تسلسل التواريخ ومقارنة الرصيد دون تغيير الدفتر',async t=>{
  await isolate(t);
  const {staff,post,command,state}=await stockFixture('stock-standard-cost');
  await staff('warehouse');
  await staff('accountant');
  const add=(code,values,status=200,as)=>command(kind,code,0,values,status,as);
  await add('A',first,403,'warehouse');
  for(const delta of [{item:'INVALID'},{currency:'USD'},{date:'2099-01-01'},{rate:'0'},
    {rate:'1.235'},{date:'2024-12-28'},{rate:'-1'},{action:'other'}]) await add('A',{...first,...delta},400);
  const original=await add('A',first,200,'accountant');
  assert.equal(original.submittedBy,'accountant');
  assert.equal(original.rate,825);
  assert.deepEqual(original.lines,[]);
  await command(kind,'A',0,first,409);
  await command(kind,'A',1,{...first,rate:'1'},400);
  await add('B',first,400);
  await post({type:'purchase',ref:'IN',party:'المورد',...feed,date,qty:5,price:10});
  await post({type:'transfer',ref:'TR',...feed,date,to:'SILO',qty:2});
  const before=await state();
  await command(kind,'A',1,cancel,400);
  const second={...first,date:'2025-01-11',previous:'A',rate:'12'};
  await add('B',{...second,previous:'OLD'},400);
  await add('B',{...second,date:'2025-01-02'},400);
  const next=await add('B',second);
  assert.equal(next.previousRate,825);
  assert.deepEqual([next.value,next.expected,next.difference],[5000,6000,1000]);
  assert.deepEqual(next.lines.map(r=>[r.location,r.qty,r.expected]),[['MAIN',3000,3600],['SILO',2000,2400]]);
  const after=await state();
  assert.deepEqual(before.journal,after.journal);
  assert.deepEqual(before.materialMoves,after.materialMoves);
  assert(!(await state('warehouse')).stockRecords.some(r=>r.kind===kind));
  assert.equal(standardCostsAt(after.stockRecords,date).get(feed.item).code,'A');
  assert.equal(standardCostsAt(after.stockRecords,second.date).get(feed.item).code,'B');
  await command(kind,'B',1,cancel,403,'warehouse');
  await command(kind,'B',1,cancel);
  assert.equal(standardCostsAt((await state()).stockRecords,second.date).get(feed.item).code,'A');
  await command('stock-closing','END',0,{action:'submit',date:second.date});
  await add('C',second,400);
});
