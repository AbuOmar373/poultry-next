import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { runMigrations } from '../lib/database.mjs';
import { stockFixture,date,feed,start } from './fixtures/stock-api.mjs';
import { stockTrace } from '../public/stock-trace.js';
import { billLines } from '../public/stock-voucher.js';

test('جلب مكونات القائمة بوحدة المخزون وعكس الأدوار عند التفكيك',()=>{
  const bill={item:'FG',qty:'2',lines:[{item:'A',qty:'0.123'},{item:'B',qty:'1'}]};
  const rows=billLines(bill,'repack',3);
  assert.deepEqual(rows.map(r=>r.qty),['0.369','3','6']);
  assert.equal(rows.at(-1).share,'100');
  const reversed=billLines(bill,'disassemble',1);
  assert.equal(reversed[0].item,'FG');
  assert(reversed.slice(1).every(r=>r.output && r.share===''));
  assert.deepEqual(billLines(bill,'repack',-1),[]);
});

async function setup(t,id) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(id);
  const stock=await farm.state();
  const [first,second]=stock.inventory.filter(i=>i.code!==feed.item).map(i=>i.code);
  const save=(code,purpose,lines,status,role,options={})=>farm.command('stock-voucher',code,0,
    {action:'submit',purpose,date,location:feed.location,lines,...options},status,role);
  const cancel=code=>farm.command('stock-voucher',code,1,{action:'cancel',reason:'تصحيح'});
  return {...farm,first,second,save,cancel};
}
const raw={item:feed.item,qty:2};
const receipt={...raw,amount:'21.01'};
const output={output:true,qty:1,share:'100'};

test('الاستلام والصرف المستقلان لا ينشئان ذممًا ويحترمان الصلاحيات وتتبع الدفعات',async t=>{
  const {api,state,save,command,staff,post}=await setup(t,'stock-standalone');
  await staff('warehouse');
  const item=(await state()).items.find(i=>i.code===feed.item);
  await api('items',{...item,originalCode:feed.item,hasBatchNo:true});
  await command('stock-batch','LOT',0,{item:feed.item,manufactured:start,expiry:'2025-01-11'});
  const tracking=[{batch:'LOT'}];
  await save('SR','stock_receipt',[receipt],403,'warehouse');
  await save('SR','stock_receipt',[receipt],400);
  await save('SR','stock_receipt',[{...receipt,tracking}]);
  await save('SI','stock_issue',[raw],400,'warehouse');
  await save('SI','stock_issue',[{...raw,qty:1,tracking}],200,'warehouse');
  const s=await state();
  assert.equal(s.invoices.length,0);
  assert.deepEqual(s.materialMoves.map(m=>m.value),[2101,-1051]);
  assert.equal(s.balances['121'],1050);
  assert.equal(s.balances['515'],-1050);
  assert.equal(stockTrace(s.stockRecords,s.materialMoves).invalid,undefined);
  const issue={type:'stock_issue',ref:'Z',...feed,qty:1,tracking};
  await post({...issue,date:'2025-01-16'},400);
  await post({...issue,conversion:{voucher:'X',purpose:'repack'}},400);
  await post(issue);
  assert.equal((await state()).balances['121'],0);
});

test('تستهلك إعادة التعبئة قبل إنتاج البنود وتحفظ آخر هللة وتتراجع بالكامل عند وجود خطأ',async t=>{
  const {state,first,second,save,cancel,staff}=await setup(t,'stock-repacking');
  await staff('warehouse');
  await save('SR','stock_receipt',[receipt]);
  const a={...output,item:first,share:'33.333'};
  const b={...output,item:second,share:'66.667'};
  const opts={to:'SILO'};
  const pack=(lines,status,as)=>save('REP','repack',lines,status,as,opts);
  await pack([a,b,raw],403,'warehouse');
  await pack([a,raw],400);
  await pack([a,b],400);
  await pack([a,b,{...raw,qty:3}],400);
  await pack([a,b,{...raw,amount:'100'}],400);
  assert.equal((await state()).materialMoves.length,1);
  await pack([a,b,raw]);
  const s=await state();
  assert.deepEqual(s.materialMoves.map(m=>m.value),[2101,-2101,700,1401]);
  assert.equal(s.balances['515'],-2101);
  assert.equal(s.materialMoves.at(-1).location,'SILO');
  assert(!('share' in (await state('warehouse')).stockRecords.find(r=>r.code==='REP').lines[0]));
  assert(!('share' in (await state('warehouse')).materialMoves.at(-1).conversion));
  await cancel('REP');
  assert.deepEqual((await state()).materialMoves.map(m=>m.value),[2101]);
  await save('BREAK','disassemble',[raw,{...output,item:first,qty:10}],200,undefined,{to:'MAIN'});
  assert.equal((await state()).materialMoves.at(-1).value,2101);
});

test('تُعاد تكلفة المخرجات والصرف اللاحق عند ترحيل سند وصول على مدخلات سابقة',async t=>{
  const {state,save,command,post,first}=await setup(t,'stock-repack-cost');
  await post({type:'purchase',ref:'P',party:'مورد',...feed,qty:2,price:10});
  await save('BOX','repack',[raw,{...output,item:first,qty:2}],200,undefined,{to:'MAIN'});
  await save('ISS','stock_issue',[{item:first,qty:1}]);
  await command('stock-landed-cost','LC',0,{action:'submit',date,account:'519',method:'value',amount:'4',lines:[{ref:'P'}]});
  const s=await state();
  assert.deepEqual(s.materialMoves.map(m=>m.value),[2400,-2400,2400,-1200]);
  assert.equal(s.balances['515'],1200);
  await command('stock-landed-cost','FINISH',0,{action:'submit',date,account:'519',method:'value',amount:'2',
    lines:[{ref:'BOX-002',expectedValue:2400}]});
  const after=await state();
  assert.deepEqual(after.materialMoves.map(m=>m.value),[2400,-2400,2600,-1300]);
  assert.equal(after.balances['519'],-600);
  assert.equal(after.balances['515'],1300);
  await command('stock-landed-cost','LC',1,{action:'cancel',reason:'تصحيح'},400);
  await command('stock-landed-cost','FINISH',1,{action:'cancel',reason:'تصحيح'});
  assert.equal((await state()).balances['515'],1200);
});
