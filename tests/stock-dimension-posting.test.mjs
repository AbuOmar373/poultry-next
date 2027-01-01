import assert from 'node:assert/strict';
import test from 'node:test';
import {compute} from '../lib/engine.mjs';
import {runMigrations} from '../lib/database.mjs';
import {dimensionReport} from '../public/stock-inventory-dimensions.js';
import {stockAtDate} from '../public/periodic-inventory.js';
import {stockDiagnostics} from '../public/stock-diagnostics.js';
import {stockReport} from '../public/stock-reports.js';
import {isolate} from './fixtures/isolate.mjs';
import {stockFixture,date,feed,start} from './fixtures/stock-api.mjs';

const kind='stock-dimension-posting',axis='stock-inventory-dimension';
const options=[{code:'A',name:'الأول'},{code:'B',name:'الثاني'}];
const config={action:'save',name:'الرف',options,mandatory:true,validateNegative:true};
const enable={action:'start',date,dimension:'Rack',account:'515',dimensionVersion:1};
const stop={action:'stop',date:'2025-03-01',reason:'إيقاف'};
const tag=Rack=>({inventoryDimensions:{Rack}});
const day='2025-01-11';
const issue={type:'waste',ref:'OUT',...feed,qty:1,date:day,note:'تالف',...tag('A')};
const adjustments=s=>s.journal.filter(e=>e.dimensionPosting);
const stock=s=>s.inventory.find(i=>i.code===feed.item);
const check=state=>stockDiagnostics('stock-valuation-comparison',state,{from:start,financial:true}).rows;
function matched(state) {
  assert.deepEqual(check(state).filter(r=>r.status!=='matched'),[]);
  assert.deepEqual(stockDiagnostics('ledger-invariants',state,{from:start,financial:true}).rows,[]);
}
async function setup(t,name,method) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(name);
  const {command,api,post}=farm;
  if (method) await api('accounting/professional',{kind:'company',code:'company',version:0,
    values:{name:'المزرعة',abbr:'INV',valuationMethod:method}});
  await command(axis,'Rack',0,config);
  const policy=(version,v,status,as)=>command(kind,'AUTO',version,v,status,as);
  for (const [code,amount] of [['A',20],['B',60]])
    await post({date,type:'stock_receipt',ref:code,...feed,qty:2,amount,...tag(code)});
  return {...farm,policy};
}

test('يرحّل فرق بُعد المخزون تلقائيًا مرة واحدة مع حماية حسابات المزرعة والعكس',async t=>{
  const {state,api,post,policy,command,staff}=await setup(t,'dim-ledger');
  for (const role of ['warehouse','accountant']) {
    await staff(role);
    await policy(0,enable,403,role);
  }
  for (const bad of [{dimension:'Missing'},{date:'2024-01-02'},{dimensionVersion:2},{account:'111'},{account:'121'}])
    await policy(0,{...enable,...bad},400);
  await policy(0,enable);
  await command(axis,'Rack',1,{...config,validateNegative:false},400);
  await command(kind,'SECOND',0,enable,400);
  await post(issue);
  assert((await post(issue)).alreadySaved);
  const result=await state();
  matched(result);
  const changed=structuredClone(result);
  changed.materialMoves.at(-1).value++;
  assert.equal(check(changed).at(-1).status,'mismatch');
  assert.equal(stock(result).value,7000);
  assert.equal(result.report.stockValue,7000);
  assert.equal(result.balances['121'],7000);
  assert.equal(stockAtDate(result,day,'121')[0].difference,0);
  const changes=adjustments(result);
  assert.equal(changes.length,1);
  const [change]=changes;
  assert.equal(change.ref,'OUT');
  assert.deepEqual(change.lines.map(l=>[l.account,l.debit,l.credit]),[['121',1000,0],['515',0,1000]]);
  assert.deepEqual(change.lines[0].inventoryDimensions,{Rack:'A'});
  assert.deepEqual(adjustments(await state()),changes);
  assert.equal(dimensionReport(result,{dimension:'Rack'}).rows[0].variance,0);
  assert.equal(dimensionReport(result,{dimension:'Rack',basis:true}).rows[0].variance,-1000);
  const limited=await state('warehouse');
  assert(!limited.stockRecords.some(r=>r.kind===kind));
  assert(!limited.materialMoves.some(m=>m.dimensionPosting || m.value!=null));
  await api('void',{ref:'OUT',reason:'خطأ'});
  assert.equal(adjustments(await state()).length,0);
  assert.equal((await state()).balances['121'],8000);
});

test('يسوي فرقًا سابقًا في تاريخ مفتوح ويعكس المتبقي فقط يوم الإيقاف ويحترم إقفال المخزون',async t=>{
  const {state,command,policy,post}=await setup(t,'dim-carry');
  await post(issue);
  const before=await state();
  await command('stock-closing','CLOSE',0,{action:'submit',date:'2025-01-31'});
  await policy(0,enable,400);
  const preview={through:'2025-02-28',debit:1000,credit:0,opening:1000};
  await policy(0,{...enable,date:'2025-02-01',preview:{...preview,debit:0}},400);
  await policy(0,{...enable,date:'2025-02-01',preview});
  const jan=await state();
  assert.equal(stock(jan).value,6000);
  assert.deepEqual(jan.journal,before.journal);
  const feb=await state('owner','2025-02');
  assert.equal(stock(feb).value,7000);
  assert.deepEqual(adjustments(feb).map(r=>[r.date,r.dimensionPosting.amount]),[['2025-02-01',1000]]);
  assert.equal(dimensionReport(feb,{dimension:'Rack'}).rows[0].variance,0);
  await policy(1,{...stop,date:'2025-02-01'},400);
  await policy(1,stop);
  const mar=await state('owner','2025-03');
  matched(mar);
  assert.equal(stock(mar).value,6000);
  assert.equal(mar.balances['121'],6000);
  assert.equal(stock(mar).qty,3000);
  assert.deepEqual(adjustments(mar).map(r=>r.dimensionPosting.amount),[1000,-1000]);
  assert.equal(dimensionReport(mar,{dimension:'Rack'}).rows[0].variance,-1000);
  assert.deepEqual((await state('owner','2025-02')).journal,feb.journal);
  assert.equal(stockAtDate(mar,stop.date,'121')[0].difference,0);
});

test('يغيّر نقل المواد توزيع البُعد بين المواقع دون تغيير ربح المزرعة ويصفّر الفرق عند نفاد الكمية',async t=>{
  const {state,policy,post}=await setup(t,'dim-transfer');
  await policy(0,enable);
  await post({...feed,type:'transfer',date:day,ref:'TR',to:'SILO',qty:1,...tag('A')});
  const result=await state();
  matched(result);
  assert.equal(stock(result).value,8000);
  assert.equal(result.materialMoves.find(m=>m.ref==='TR').transferValue,1000);
  assert.equal(adjustments(result).reduce((n,r)=>n+r.dimensionPosting.amount,0),0);
  const bins=stockReport(result,{item:feed.item}).bins;
  assert.equal(bins.find(r=>r.location==='SILO').value,1000);
  assert.equal(bins.find(r=>r.location==='MAIN').value,7000);
  await post({...issue,location:'SILO'});
  assert.equal(stock(await state()).value,7000);
  await post({...issue,date:'2025-01-12',ref:'SECOND'});
  await post({...issue,date:'2025-01-12',ref:'LAST',qty:2,...tag('B')});
  const final=await state();
  matched(final);
  assert.equal(stock(final).qty,0);
  assert.equal(stock(final).value,0);
  assert.equal(final.balances['121'],0);
  assert.equal(adjustments(final).reduce((n,r)=>n+r.dimensionPosting.amount,0),0);
});

test('يدعم فروق طبقات الوارد الأول ويعيد حساب صرف لاحق عند تغيير توزيع حركة غير مقفلة',async t=>{
  const {state,policy,post,command}=await setup(t,'dim-fifo','FIFO');
  await policy(0,enable);
  await post({...issue,...tag('B')});
  const result=await state();
  matched(result);
  assert.equal(stock(result).value,5000);
  const assignment=result.stockRecords.find(r=>r.kind==='stock-inventory-allocation' && r.ref==='OUT');
  await command(assignment.kind,assignment.code,assignment.version,{action:'save',ref:'OUT',...tag('A')});
  assert.equal(stock(await state()).value,7000);
  assert.equal(adjustments(await state()).length,0);
});

function fixture(valuationMethod,qty,activation,periodicFrom) {
  const professional=[{kind:'company',valuationMethod},
    {kind,code:'PV',date:activation,dimension:'Rack',account:'515'}];
  if (valuationMethod==='Standard Cost')
    professional.push({kind:'stock-standard-cost',code:'SC',date:start,item:feed.item,rate:501});
  const events=[];
  for (const [shelf,amount] of [['A',10],['B',30]]) {
    events.push({type:'stock_receipt',...feed,qty,ref:'IN'+shelf,date:start,amount},
      {type:'waste',...feed,qty,ref:'OUT'+shelf,date:day,note:'تالف'});
    for (const name of ['IN','OUT']) professional.push({kind:'stock-inventory-allocation',ref:name+shelf,...tag(shelf)});
  }
  const data={mode:'live',start,barns:[],items:[{code:feed.item,name:'علف',unit:'كجم',group:'feed'}],
    locations:[{code:'MAIN'}],professional,events,accountingSettings:{periodicFrom}};
  return {data,read:()=>({...data,valuationMethod,stockRecords:professional,...compute(data,'2025-02')})};
}

test('تتوازن فروق الرفوف المتعاكسة عند تفعيل السياسة بعد نفاد الكمية بلا رصيد وهمي',()=>{
  for (const method of ['Moving Average','LIFO']) {
    const {read}=fixture(method,1,'2025-02-01');
    const state=read();
    assert.equal(adjustments(state).length,2);
    const [settlement]=state.materialMoves.filter(r=>r.dimensionPosting?.boundary);
    assert.deepEqual([settlement.qty,settlement.value,settlement.balanceValue],[0,0,0]);
    assert.equal(settlement.dimensionPosting.parts.length,2);
    assert(!dimensionReport(state,{dimension:'Rack'}).rows.some(r=>r.variance));
    assert.equal(stockReport(state,{ledger:true,from:'2025-02-01'}).rows[0].warehouseValue,0);
    matched(state);
  }
});

test('توزيع الفلس الأخير بالتكلفة المعيارية والجرد الدوري لا يضاعف التسوية أو يغير فواتير الاستلام',()=>{
  for (const periodicFrom of [undefined,start]) {
    const {data,read}=fixture('Standard Cost',0.5,start,periodicFrom);
    const removed=data.events.pop();
    const state=read();
    matched(state);
    assert.deepEqual(adjustments(state).map(j=>j.dimensionPosting.amount),[1,-1]);
    assert.equal(stock(state).value,251);
    assert.equal(stockAtDate(state,day,'121')[0].difference,periodicFrom?251:0);
    data.events.push(removed);
    const complete=read();
    matched(complete);
    assert.equal(stock(complete).value,0);
    assert.equal(stockAtDate(complete,day,'121')[0].difference,0);
  }
});
