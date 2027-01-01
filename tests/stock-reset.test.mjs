import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { stockFixture,feed,start,date } from './fixtures/stock-api.mjs';
import { compute } from '../lib/engine.mjs';
import { stockReport } from '../public/stock-reports.js';

const receipt=(ref,price,location='MAIN')=>({type:'purchase',...feed,ref,location,date:start,party:'مورد',qty:2,price});
const waste=(ref,qty,day)=>({type:'waste',...feed,ref,qty,date:day,note:'تالف'});
const rate={type:'adjust',...feed,date,ref:'COUNT',qty:3,note:'تسوية القيمة',revaluationRate:'3.5'};
const day='2025-01-11';

test('تغيّر تسوية القيمة تكلفة المتبقي دون تعديل الكمية أو مضاعفة رصيد مستودع آخر',()=>{
  for (const valuationMethod of ['FIFO','LIFO','Moving Average']) {
    const data={start,mode:'live',barns:[],items:[{code:'F01',name:'Feed',unit:'kg',group:'feed'}],
      professional:[{kind:'company',valuationMethod}],locations:[{code:'MAIN'},{code:'SILO'}],
      events:[receipt('A',2),receipt('B',4),receipt('C',6,'SILO'),waste('USED',1,'2025-01-02'),rate,
        waste('OUT',2,day),waste('END',1,'2025-01-12')]};
    const state=compute(data,'2025-01');
    const move=state.materialMoves.find(m=>m.ref==='COUNT');
    const pool=valuationMethod==='Moving Average';
    assert.equal(move.qty,0);
    assert.equal(move.valuationReset,true);
    assert.equal(move.resetValue,pool?1750:1050);
    assert.equal(move.balanceValue,pool?1750:2250);
    assert.equal(state.materialMoves.at(-2).value,-700);
    assert.equal(state.materialMoves.at(-1).value,-350);
    assert.equal(state.balances['121'],pool?700:1200);
    const bins=stockReport({...state,valuationMethod},{from:start,to:date}).bins;
    assert.equal(bins.find(b=>b.location==='MAIN').value,1050);
    assert.equal(bins.find(b=>b.location==='SILO').value,pool?700:1200);
  }
});

test('تسوية السعر عند العد المطابق للمالية فقط وتنعكس عند إلغاء السند',async t=>{
  await isolate(t);
  const {state,staff,post,command}=await stockFixture('stock-rate-count');
  await staff('warehouse');
  await post(receipt('BUY',2));
  const save=(line,status,role)=>command('stock-voucher','RESET',0,{date,location:feed.location,action:'submit',
    purpose:'adjust',note:'تسوية الفرق',lines:[{item:feed.item,qty:2,expected:2000,revaluationRate:3,...line}]},status,role);
  await post({...rate,qty:2},400);
  await save({},403,'warehouse');
  for (const wrong of [{revaluationRate:0},{revaluationRate:-1},{qty:3},{price:10},{expected:1000}]) await save(wrong,400);
  await save({});
  const result=await state();
  assert.equal(result.balances['515'],-200);
  assert.equal(result.balances['121'],600);
  const limited=await state('warehouse');
  assert(!('resetValue' in limited.materialMoves.at(-1)));
  assert(!('revaluationRate' in limited.stockRecords.find(r=>r.code==='RESET').lines[0]));
  assert(!limited.events.some(e=>'revaluationRate' in e));
  await command('stock-voucher','RESET',1,{action:'cancel',reason:'تعديل'});
  assert.equal((await state()).balances['121'],400);
});
