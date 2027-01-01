import assert from 'node:assert/strict';
import test from 'node:test';
import { compute } from '../lib/engine.mjs';
import { stockReport } from '../public/stock-reports.js';
import { isolate } from './fixtures/isolate.mjs';
import { start,date,feed,stockFixture } from './fixtures/stock-api.mjs';

const kind='stock-standard-cost';
const valuationMethod='Standard Cost';
const cost={action:'submit',item:feed.item,date:start,rate:'5'};
const receipt={type:'purchase',party:'مورد',ref:'IN',date,...feed,qty:'4',price:'7'};
const transfer={type:'transfer',ref:'TR',...feed,date,to:'SILO',qty:'1'};
const next='2025-02-01';
const sale={type:'sale',product:'item',party:'عميل',ref:'OUT',date:next,...feed,qty:'1',price:'8'};

test('التكلفة المعيارية تقيّم الرصيد وترحّل الفرق دون تغيير الفاتورة وتحمي تواريخ الاعتماد',async t=>{
  await isolate(t);
  const {api,staff,command,post,state}=await stockFixture('standard-book');
  await staff('warehouse');
  await api('accounting/professional',{kind:'company',code:'company',version:0,
    values:{name:'المزرعة',abbr:'ABC',valuationMethod}});
  assert.match((await post(receipt,400)).error,/التكلفة المعيارية/);
  await command(kind,'A',0,cost);
  await post(receipt);
  await post(transfer);
  const jan=await state();
  assert.deepEqual(jan.materialMoves.map(m=>[m.value,m.standardRate]),[[2000,500],[0,500]]);
  assert.equal(jan.materialMoves[0].acquisitionValue,2800);
  assert.equal(jan.materialMoves[1].transferValue,500);
  assert.equal(jan.balances['5200'],800);
  const revise={...cost,date:next,rate:'6'};
  await command(kind,'B',0,{...revise,date},400);
  const rate=await command(kind,'B',0,revise);
  assert.equal(rate.difference,400);
  const feb=()=>state('owner','2025-02');
  const updated=await feb();
  assert.equal(updated.balances['121'],2400);
  assert.equal(updated.balances['515'],-400);
  assert.equal(updated.materialMoves.at(-1).ref,rate.revaluationRef);
  assert.equal(updated.materialMoves.at(-1).qty,0);
  assert.equal(updated.materialMoves.at(-1).revaluation,true);
  assert.deepEqual((await state()).materialMoves,jan.materialMoves);
  assert.deepEqual(stockReport(updated,{from:start,to:next}).bins.map(b=>b.value).sort((a,b)=>a-b),[600,1800]);
  await post({...receipt,ref:'EARLY'},400);
  await post({...receipt,ref:'LATER',date:'2025-02-02'});
  const edit=(await feb()).documentEdits.LATER;
  await api('audit/edit',{ref:'LATER',reason:'تعديل',changes:{date:'2025-01-20'},version:edit.version},400);
  await api('void',{ref:'LATER',reason:'تصحيح'});
  const cancel={action:'cancel',reason:'تصحيح'};
  await command(kind,'B',1,cancel);
  assert.deepEqual((await feb()).materialMoves,jan.materialMoves);
  await command(kind,'C',0,revise);
  await post(sale);
  await command(kind,'C',1,cancel,400);
  const after=await feb();
  assert.equal(after.balances['121'],1800);
  assert.equal(after.balances['518'],600);
  const restricted=await state('warehouse','2025-02');
  assert(!restricted.materialMoves.some(m=>'standardRate' in m || 'acquisitionValue' in m || 'value' in m));
  await command('stock-landed-cost','LC',0,{action:'submit',date:next,account:'519',method:'value',amount:'2',
    lines:[{ref:'IN',expectedQty:4000,expectedValue:2800}]});
  const landed=await feb();
  assert.equal(landed.materialMoves[0].acquisitionValue,3000);
  assert.equal(landed.balances['5200'],1000);
  assert.equal(landed.balances['121'],1800);
  assert.deepEqual(landed.invoices,after.invoices);
});

test('يراعي الجرد الدوري وفروق التقريب عند تخفيض المعيار وتصريف آخر كسور الوحدة',()=>{
  const data={mode:'live',start,barns:[],items:[{code:'F01',name:'علف',unit:'كجم',group:'feed'}],
    locations:[{code:'MAIN'}],professional:[{kind:'company',valuationMethod},
      {kind,code:'A',date:start,item:feed.item,rate:501},
      {kind,code:'B',date:'2025-01-16',item:feed.item,rate:301}],
    events:[receipt,...[1,2].map(n=>({...sale,ref:'S'+n,qty:'2'}))]};
  const closing=compute(data,'2025-01');
  assert.equal(closing.balances['121'],1204);
  assert.equal(closing.balances['515'],800);
  data.events.splice(1,2,...[1,2,3].map((n,i)=>({...sale,ref:'S'+n,qty:['0.5','1','2.5'][i]})));
  for(const periodicFrom of [undefined,start]) {
    data.accountingSettings={periodicFrom};
    const result=compute(data,'2025-02');
    assert.equal(result.materialMoves.at(-1).balanceValue,0);
    assert.equal(result.balances['518'],1204);
    assert.equal(result.balances['121'],0);
  }
});
