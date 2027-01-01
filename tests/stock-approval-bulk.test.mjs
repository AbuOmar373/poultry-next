import assert from 'node:assert/strict';
import test from 'node:test';
import {runMigrations} from '../lib/database.mjs';
import {isolate} from './fixtures/isolate.mjs';
import {date,feed,start,stockFixture} from './fixtures/stock-api.mjs';

const approval='stock-approval',rule='stock-approval-rule';
const reviewer={name:'تدقيق',role:'accountant'};
const supervisor={name:'إدارة',role:'owner'};
const decision=({code,version},action='approve')=>typeof action==='number'?
  {code,version,action:'transition',transition:action}:{code,version,action};
const select=(rows,action)=>rows.map(row=>decision(row,action));

async function setup(t,tenant) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(tenant);
  await farm.staff('warehouse');
  await farm.staff('accountant');
  const configure=(name,fields)=>farm.command(rule,name,0,{action:'save',name,target:'stock-request',operation:'submit',...fields});
  const send=(id,qty=5,actor='warehouse')=>farm.request(id,0,{action:'submit',purpose:'purchase',date,lines:[{...feed,qty}]},200,actor);
  const one=(row,values,as='accountant')=>farm.command(approval,row.code,row.version,values,200,as);
  const bulk=(decisions,reason,status,as='accountant',first=decisions[0],extra)=>farm.command(approval,first.code,first.version,
    {action:'bulk',decisions,reason,...extra},status,as);
  const get=async code=>(await farm.state()).stockRecords.find(r=>r.code===code);
  return {...farm,configure,send,one,bulk,get};
}

test('تجمع القرارات المتسلسلة في مرحلة واحدة مع حفظ سجل كل طلب دون كشف أوامر الترحيل',async t=>{
  const {configure,send,bulk,get}=await setup(t,'stock-bulk-review');
  await configure('R',{steps:[reviewer,supervisor]});
  const rows=[await send('FIRST'),await send('SECOND')];
  const batch=select(rows);
  await bulk(batch,'',403,'warehouse');
  await bulk(batch,'',403,'owner');
  const result=await bulk(batch,'  مطابق  ');
  assert.deepEqual(result,{kind:approval,code:rows[0].code,version:2,
    decisions:rows.map(({code})=>({code,version:2,status:'pending',step:1}))});
  await bulk(batch,'',409);
  assert.equal(await get('FIRST'),undefined);
  const final=await bulk(select(result.decisions),'',200,'owner');
  assert.deepEqual(final.decisions.map(r=>r.status),['approved','approved']);
  for (const {code} of rows) {
    const row=await get(code);
    assert.deepEqual(row.history.map(h=>h.actor),['warehouse','accountant','owner']);
    assert.equal(row.history[1].reason,'مطابق');
    assert.equal((await get(row.document)).status,'submitted');
  }
  await bulk(select(final.decisions),'',409,'owner');
});

test('يمنع التكرار والتحايل على النسخة واختلاف الإجراء ويفرض سبب الرفض',async t=>{
  const {configure,send,bulk,get}=await setup(t,'stock-bulk-guard');
  await configure('R',{steps:[reviewer]});
  const first=await send('FIRST'),second=await send('SECOND');
  const [a,b]=select([first,second]);
  for (const entries of [[],[a],[a,a],[a,{...a,code:' '+a.code+' '}],[a,{...b,action:'withdraw'}],
    [a,{...b,command:{action:'approve'}}],[a,{...b,transition:0}],[a,{...b,action:'reject'}],
    [a,null],[a,{...b,version:'1'}],Array(51).fill(a)]) await bulk(entries,'سبب',400,'accountant',a);
  await bulk([a,b],'',400,'accountant',b);
  await bulk([a,b],'',400,'accountant',a,{command:{action:'approve'}});
  await bulk([a,b],'',409,'accountant',{...a,version:2});
  await bulk([a,{...b,version:2}],'',409);
  await bulk([a,b],'a'.repeat(501),400);
  const refuse=select([first,second],'reject');
  await bulk(refuse,' ',400);
  assert.equal((await get(a.code)).version,1);
  const result=await bulk(refuse,'تكرار');
  assert.deepEqual(result.decisions.map(r=>r.status),['rejected','rejected']);
  assert.equal((await get(b.code)).history.at(-1).reason,'تكرار');
  assert.equal(await get('FIRST'),undefined);
});

test('يتحقق من المسار والمرحلة داخل المسار عند تداخل عدة سياسات',async t=>{
  const {configure,send,one,bulk,get}=await setup(t,'stock-bulk-stage');
  await configure('A',{steps:[reviewer],minQty:10});
  await configure('B',{steps:[reviewer,reviewer]});
  const light=await send('SMALL'),heavy=await send('LARGE',11);
  await bulk(select([light,heavy]),'',400);
  const reviewed=await one(heavy,{action:'approve'});
  const later=await one(await send('LATER'),{action:'approve'});
  await bulk(select([light,later]),'',400);
  assert.equal((await get(light.code)).version,1);
  const group=await bulk(select([light,reviewed]));
  assert.deepEqual(group.decisions.map(r=>r.step),[1,2]);
  const final=await bulk(select([...group.decisions,later]));
  assert(final.decisions.every(r=>r.status==='approved'));
});

// Frappe get_common_transition_actions compares names after filtering. The
// same action may have a different local index and destination for each row.
test('ينفّذ الانتقال المشترك بالاسم وفق شرط كل طلب ويسجّل الإعادة والرفض مع السبب',async t=>{
  const {configure,send,bulk,get}=await setup(t,'stock-bulk-branch');
  const edge=(from,to,action,condition)=>({from,to,action,role:'accountant',condition});
  const workflow={states:['مراجعة','مطابقة'],transitions:[
    edge(0,'approved','إقرار'),edge(0,'rejected','رفض'),edge(0,1,'إقرار',{field:'qty',operator:'gte',value:10}),
    edge(1,'approved','اعتماد'),edge(1,0,'إعادة'),edge(1,'rejected','رفض')]};
  await configure('BR',{workflow});
  const small=await send('SMALL'),large=await send('LARGE',11),extra=await send('EXTRA',12);
  await bulk([decision(small,0),decision(large,0)],'سبب',400);
  await bulk([decision(small,0),decision(large,1)],'',403,'owner');
  await bulk([decision(small,0),decision(large,10)],'',403);
  const batch=[decision(small,0),decision(large,1),decision(extra,1)];
  const result=await bulk(batch);
  assert.deepEqual(result.decisions.map(r=>r.status),['approved','pending','pending']);
  assert.equal((await get('SMALL')).status,'submitted');
  assert.equal(await get('LARGE'),undefined);
  const pending=result.decisions.slice(1);
  await bulk(select(pending,1),'',400);
  await bulk(select(pending,2),'',400);
  const returned=await bulk(select(pending,1),'مراجعة الكميات');
  assert.deepEqual(returned.decisions.map(r=>r.step),[0,0]);
  assert.equal((await get(large.code)).history.at(-1).label,'إعادة');
  const rejected=await bulk(select(returned.decisions,0),'تكرار الطلب');
  assert(rejected.decisions.every(r=>r.status==='rejected'));
});

test('يفحص صلاحية المراجع لكل طلب حتى مع تطابق اسم الإجراء',async t=>{
  const {configure,send,bulk,get}=await setup(t,'stock-bulk-self');
  const workflow={states:['مراجعة'],transitions:[
    {from:0,to:'approved',action:'إقرار',role:'accountant'},
    {from:0,to:'approved',action:'إقرار',role:'owner'}]};
  await configure('BR',{workflow});
  const ordinary=await send('ONE'),self=await send('SELF',4,'accountant');
  await bulk(select([ordinary,self],0),'',403);
  assert.equal((await get(ordinary.code)).version,1);
  assert.equal(await get('ONE'),undefined);
  const result=await bulk(select([ordinary,self],1),'',200,'owner');
  assert(result.decisions.every(r=>r.status==='approved'));
});

test('إجراءان متاحان بالاسم نفسه للمراجع يتطلبان اختيارًا فرديًا',async t=>{
  const {configure,send,bulk,one}=await setup(t,'stock-bulk-choice');
  const transition={from:0,to:'approved',action:'حسم',role:'accountant'};
  await configure('R',{workflow:{states:['مراجعة'],transitions:[
    transition,{...transition,to:'rejected',username:'accountant'}]}});
  const rows=[await send('ONE'),await send('TWO')];
  await bulk(select(rows,0),'',400);
  assert.equal((await one(rows[0],{action:'transition',transition:0})).status,'approved');
});

test('تراجع كامل عن الموافقات والحركات السابقة عند تعارض الترحيل الأخير مع المخزون المحدّث',async t=>{
  const {configure,post,command,state,bulk,one,get}=await setup(t,'stock-bulk-atomic');
  await post({ref:'BASE',date:start,type:'open_stock',...feed,qty:5,amount:50});
  await configure('TRANSFER',{target:'stock-voucher',purpose:'transfer',steps:[reviewer]});
  const transfer=code=>command('stock-voucher',code,0,{action:'submit',date,location:'MAIN',
    purpose:'transfer',to:'SILO',lines:[{item:feed.item,qty:4}]},200,'warehouse');
  const rows=[await transfer('TR1'),await transfer('TR2')],before=await state();
  await bulk(select(rows),'',400);
  const after=await state();
  assert.deepEqual(after.materialMoves,before.materialMoves);
  assert.deepEqual(after.journal,before.journal);
  for (const {code} of rows) {
    const pending=await get(code);
    assert.equal(pending.version,1);
    assert.equal(pending.status,'pending');
    assert.equal(pending.history.length,1);
    assert.equal(await get(pending.document),undefined);
  }
  assert.equal((await one(rows[0],{action:'approve'})).status,'approved');
});
