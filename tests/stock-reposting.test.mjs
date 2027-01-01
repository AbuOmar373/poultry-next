import test from 'node:test';
import assert from 'node:assert/strict';
import { compute } from '../lib/engine.mjs';
import { checkStockClosing, stockRepostingRecord } from '../lib/stock-reposting.mjs';
import { isolate } from './fixtures/isolate.mjs';
import { stockFixture, feed, start, date } from './fixtures/stock-api.mjs';

const receipt={type:'purchase',ref:'P',party:'المورد',date,...feed,price:10,qty:8};
const transfer={type:'transfer',ref:'T',date:'2025-01-13',...feed,to:'SILO',qty:2};
const second={...receipt,date:'2025-01-14',ref:'P2',price:30,qty:2};
const close={action:'submit',date:'2025-01-13'};
const repost={action:'submit',date:'2025-01-14',from:second.date,item:feed.item,location:'SILO'};
const cancel={action:'cancel',reason:'تصحيح'};
function farm(valuationMethod='FIFO') {
  return {start,mode:'live',barns:[],locations:[{code:'MAIN'},{code:'SILO'}],
    items:[{code:feed.item,name:'Feed',unit:'kg',group:'feed'}],events:[receipt,transfer,second],
    professional:[{kind:'company',valuationMethod}]};
}
const ledger=data=>compute(data,'2025-01');
function command(data,kind,values,code='A',previous) {
  const body={kind,code,values};
  return {kind,code,...stockRepostingRecord(body,data,previous,()=>ledger(data),{role:'accountant'})};
}

test('يحفظ الإقفال أرصدة المستودعات حتى اليوم المحدد ويرفض تغيّر الحركات حتى عند ثبات الإجمالي',()=>{
  const data=farm();
  const closed=command(data,'stock-closing',close);
  assert.equal(closed.from,start);
  assert.deepEqual([closed.value,closed.count],[8000,3]);
  assert.deepEqual(closed.lines.map(l=>[l.location,l.qty,l.incoming,l.outgoing,l.value]),
    [['MAIN',6000,8000,2000,6000],['SILO',2000,2000,0,2000]]);
  data.professional.push(closed);
  assert.doesNotThrow(()=>checkStockClosing(data,ledger(data)));
  // A price correction after the cutoff is allowed.
  data.events=[receipt,transfer,{...second,price:99}];
  assert.doesNotThrow(()=>checkStockClosing(data,ledger(data)));
  // Splitting one transfer in two preserves quantity, value and both bin balances.
  data.events=[receipt,{...transfer,qty:1},{...transfer,qty:1,ref:'T2'}];
  assert.throws(()=>checkStockClosing(data,ledger(data)),/2025-01-13/);
  data.events=[receipt,transfer,{type:'adjust',date:close.date,...feed,qty:6,price:0,note:'مطابق',ref:'COUNT'}];
  assert.equal(ledger(data).materialMoves.length,2);
  assert.throws(()=>checkStockClosing(data,ledger(data)),/2025-01-13/);
});

test('يفحص الترحيل نطاق الصنف والمستودع ويكشف إعادة تقييم المتوسط بلا حركة محلية',()=>{
  const data=farm('Moving Average');
  const before=ledger(data);
  const snapshot=command(data,'stock-repost',repost);
  assert.equal(snapshot.lines.length,1);
  assert.deepEqual([snapshot.count,snapshot.value,snapshot.lines[0].openingValue],[0,2800,2000]);
  assert.ok(snapshot.differences.every(row=>!row.difference));
  assert.deepEqual(ledger(data).journal,before.journal);
  for (const extra of [{location:'UNKNOWN'},{item:'UNKNOWN'},{from:'2025-02-01'}])
    assert.throws(()=>command(data,'stock-repost',{...repost,...extra}));
  assert.throws(()=>command(data,'stock-repost',cancel,'A',snapshot));
});

test('تتحكم الإعدادات بنطاق الترحيل ومطابقة الجرد الدوري وتجاهل الأرصدة الثابتة',()=>{
  const data=farm();
  assert.throws(()=>command(data,'stock-repost',repost),/لا توجد حركات/);
  assert.throws(()=>command(data,'stock-reposting-settings',{requireItem:'false'},'settings'));
  assert.throws(()=>command(data,'stock-reposting-settings',{},'other'));
  const options=command(data,'stock-reposting-settings',{
    requireItem:true,skipUnchanged:false,requireReconciled:true,
  },'settings');
  data.professional.push(options);
  assert.throws(()=>command(data,'stock-repost',{...repost,item:''}),/اختيار صنف/);
  const row=command(data,'stock-repost',repost);
  assert.deepEqual([row.count,row.value,row.lines[0].qty],[0,2000,2000]);
  data.accountingSettings={periodicFrom:start};
  assert.throws(()=>command(data,'stock-repost',repost),/فروق المخزون/);
  options.requireReconciled=false;
  assert.equal(command(data,'stock-repost',repost).differences.find(r=>r.account==='121').difference,14000);
});

test('إقفال المخزون المتتابع يحمي القيود من الإدخال الرجعي والإلغاء وسندات الوصول ويُفتح من الأحدث',async t=>{
  await isolate(t);
  const {api,staff,state,post,command}=await stockFixture('stock-reposting');
  await staff('warehouse');
  await post(receipt);
  await post(transfer);
  const lock=(...args)=>command('stock-closing',...args);
  const run=(...args)=>command('stock-repost',...args);
  const settings=(...args)=>command('stock-reposting-settings','settings',...args);
  const first={action:'submit',date:'2025-01-12'};
  await lock('A',0,first,403,'warehouse');
  await settings(0,{requireItem:true},403,'warehouse');
  await run('R',0,repost,403,'warehouse');
  await lock('A',0,first);
  await lock('A',0,first,409);
  await lock('B',0,first,400);
  const latest=await lock('B',0,close);
  assert.deepEqual([latest.from,latest.count,latest.value],[close.date,2,8000]);
  await lock('A',1,cancel,400);
  await api('void',{ref:transfer.ref,reason:'تصحيح'},400);
  await post({...receipt,ref:'BACKDATED'},400);
  await command('stock-landed-cost','FREIGHT',0,{action:'submit',date:second.date,account:'519',
    amount:'2',method:'qty',lines:[{ref:receipt.ref}]},400);
  await post(second);
  await settings(0,{requireItem:true,skipUnchanged:false,requireReconciled:false});
  await run('R',0,{...repost,from:close.date},400);
  await run('R',0,{...repost,item:''},400);
  const snapshot=await run('R',0,repost);
  assert.equal(snapshot.lines.length,1);
  assert.equal(snapshot.lines[0].qty,2000);
  const wh=await state('warehouse');
  assert.ok(!wh.stockRecords.some(r=>['stock-closing','stock-repost','stock-reposting-settings'].includes(r.kind)));
  const before=await state();
  assert.equal(before.stockRecords.filter(r=>r.kind==='stock-landed-cost').length,0);
  assert.equal(before.balances['121'],14000);
  await lock('B',1,cancel);
  await api('void',{ref:transfer.ref,reason:'تصحيح'});
  await post({...receipt,ref:'BACKDATED'},400);
  await lock('A',1,cancel);
  await post({...receipt,ref:'BACKDATED'});
  assert.equal((await state()).balances['121'],22000);
});
