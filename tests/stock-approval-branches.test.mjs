import assert from 'node:assert/strict';
import test from 'node:test';
import {runMigrations} from '../lib/database.mjs';
import {reviewChoices} from '../public/stock-approvals.js';
import {isolate} from './fixtures/isolate.mjs';
import {date,feed,stockFixture} from './fixtures/stock-api.mjs';

const approver='stock-approval',rule='stock-approval-rule';
const config={action:'save',name:'مراجعة الاحتياج',target:'stock-request',operation:'submit'};
const edge=(from,to,action,role='accountant',condition)=>({from,to,action,role,condition});
const threshold={field:'qty',operator:'gte',value:10};
const workflow={states:['مراجعة الطلب','المراجعة المالية','اعتماد الإدارة'],transitions:[
  edge(0,'approved','اعتماد مباشر'),edge(0,1,'تدقيق','accountant',threshold),
  edge(0,'rejected','رفض'),edge(1,0,'إرجاع الطلب'),edge(1,2,'رفع للإدارة'),
  edge(2,'approved','اعتماد نهائي','owner'),edge(2,'rejected','رفض','owner'),
]};
const submit=qty=>({action:'submit',date,purpose:'purchase',lines:[{...feed,qty}]});
const user=role=>({role,username:role});
const go=(transition,reason)=>({action:'transition',transition,reason});
async function setup(t,tenant) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(tenant);
  await farm.staff('accountant');
  await farm.staff('warehouse');
  const add=(settings={},status,version=0)=>farm.command(rule,'BR',version,{...config,workflow,...settings},status);
  const send=async (qty,code='MR',actor='warehouse')=>{
    const pending=await farm.request(code,0,submit(qty),200,actor);
    return (await farm.state()).stockRecords.find(r=>r.code===pending.code);
  };
  const decide=(row,values,role='accountant',status)=>farm.command(approver,row.code,row.version,values,status,role);
  return {...farm,add,send,decide};
}

test('يُسلك فرع الكمية بدل المسار الافتراضي وتخضع الإعادة لهوية المستخدم وتاريخ الطلب',async t=>{
  const {add,send,decide,state}=await setup(t,'stock-branches');
  await add();
  const high=await send(10);
  assert.deepEqual(reviewChoices(high,user('accountant')).map(r=>r.action),['تدقيق','رفض']);
  await decide(high,{action:'approve'},'accountant',400);
  await decide(high,{...go(0),to:'approved'},'accountant',400);
  await decide(high,go(0),'owner',403);
  const second=await decide(high,go(0));
  assert.equal(second.step,1);
  assert.deepEqual(second.path,[0]);
  await decide(high,go(0),'accountant',409);
  await decide(second,go(0),'accountant',400);
  const again=await decide(second,go(0,'راجع الاحتياج'));
  assert.equal(again.step,0);
  assert.deepEqual(again.path,[]);
  assert.equal(again.history.at(-1).label,'إرجاع الطلب');
  const review=await decide(again,go(0));
  const final=await decide(review,go(1));
  assert.equal(final.step,2);
  assert(!(await state()).stockRecords.some(r=>r.code==='MR'));
  await decide(final,go(0),'accountant',403);
  assert.equal((await decide(final,go(0),'owner')).status,'approved');
  assert.equal((await state()).stockRecords.filter(r=>r.code==='MR').length,1);
  const small=await send('9.999','SMALL','owner');
  assert.deepEqual(reviewChoices(small,user('accountant')).map(r=>r.action),['اعتماد مباشر','رفض']);
  assert.equal((await decide(small,go(0))).status,'approved');
  const deny=await send(10,'DENY');
  await decide(deny,go(1),'accountant',400);
  assert.equal((await decide(deny,go(1,'مكرر'))).status,'rejected');
  assert(!(await state()).stockRecords.some(r=>r.code==='DENY'));
});

// The local ERPNext SO Test Workflow uses the same action for two amount
// ranges with different authorized roles. Compare the validated net amount.
test('يحدد مبلغ الإشعار صاحب الإجراء نفسه ويمنع اختيار فرع أدنى أو موافقة ذاتية',async t=>{
  const {add,command,decide}=await setup(t,'stock-conditional');
  const target='stock-purchase-receipt';
  const byValue={states:['مراجعة'],transitions:[
    edge(0,'approved','اعتماد','accountant',{field:'amount',operator:'lt',value:200}),
    {...edge(0,'approved','اعتماد','owner',{field:'amount',operator:'gte',value:200}),username:'owner',allowSelf:true},
  ]};
  await add({target,workflow:byValue});
  const receive=(code,qty,role,status)=>command(target,code,0,{action:'submit',date,party:'المورد',
    lines:[{...feed,qty,price:100,rejectedQty:1,rejectedLocation:'SILO'}]},status,role);
  await receive('SELF',1,'accountant',400);
  const cheap=await receive('LOW',1,'owner');
  assert.equal(cheap.effects[0].amount,'100');
  await decide(cheap,go(0),'owner',403);
  assert.equal((await decide(cheap,go(0))).status,'approved');
  const high=await receive('HIGH',2,'owner');
  assert.equal(high.effects[0].amount,'200');
  await decide(high,go(0),'accountant',403);
  assert.equal((await decide(high,go(0),'owner')).status,'approved');
});

test('يمنع القفز إلى مسار متخطّى ويُكمل المسارات المطابقة قبل الترحيل',async t=>{
  const {add,command,send,decide,state}=await setup(t,'stock-stacked');
  const branch={states:['فحص','مراجعة','قرار'],transitions:[
    edge(0,1,'تدقيق'),edge(0,2,'رفع','accountant',threshold),edge(1,2,'رفع'),
    edge(2,1,'إعادة'),edge(2,'approved','اعتماد'),
  ]};
  await add({workflow:branch});
  const step={role:'owner',name:'اعتماد نهائي'};
  for (const code of ['A','ZZ']) await command(rule,code,0,{...config,name:code,steps:[step]});
  const start=await send(11);
  const first=await decide(start,{action:'approve'},'owner');
  assert.equal(first.step,1);
  const last=await decide(first,go(0));
  assert.equal(last.step,3);
  assert.deepEqual(reviewChoices(last,user('accountant')).map(t=>t.action),['اعتماد']);
  await decide(last,go(0,'تجاوز'),'accountant',403);
  const tail=await decide(last,go(1));
  assert.equal(tail.step,4);
  assert(!(await state()).stockRecords.some(r=>r.code==='MR'));
  assert.equal((await decide(tail,{action:'approve'},'owner')).status,'approved');
});

test('يرفض الحالات المقطوعة والدورات والعبارات غير المهيكلة ويتوقف عند غياب شرط صالح',async t=>{
  const {add,request,state}=await setup(t,'stock-dead-ends');
  const bad=[null,{}, {...workflow,states:['A','B','B']},{...workflow,states:['A','B','C','D']},
    {...workflow,transitions:[edge(0,1,'A'),edge(1,0,'B'),edge(2,'approved','C')]},
    {states:['A'],transitions:[edge(0,0,'A')]}, {states:['A'],transitions:[edge(0,9,'A')]}];
  for (const patch of [{role:'warehouse'},{username:'missing'},{allowSelf:'yes'},{condition:'doc.qty>3'},
    {condition:{...threshold,operator:'execute'}},{condition:{...threshold,field:'command'}},
    {condition:{...threshold,value:-1}},{condition:{field:'amount',operator:'eq',value:2}}])
    bad.push({states:['A'],transitions:[{...edge(0,'approved','A'),...patch}]});
  for (const value of bad) await add({workflow:value},400);
  await add({steps:[]},400);
  await add({workflow:{states:['A'],transitions:[edge(0,'approved','A','accountant',threshold)]}});
  await request('MR',0,submit(2),400);
  assert(!(await state()).stockRecords.some(r=>r.code==='MR' || r.kind===approver));
});

test('يمر سند المرتجع الموحّد باعتماد قيمة الخصم وشرط المرفوضات قبل إعادة أي منتج',async t=>{
  const {state,api,command,post,add,decide}=await setup(t,'stock-return-branches');
  for (const code of ['DONE','HOLD']) await api('locations',{code,name:code},201);
  const [item,by]=(await state()).inventory.filter(i=>i.code!==feed.item).map(i=>i.code);
  await post({ref:'IN',type:'purchase',...feed,qty:5,price:10,party:'مورد'});
  await command('stock-bom','BOM',0,{action:'submit',date,item,qty:1,lines:[{item:feed.item,qty:1}],
    secondary:[{item:by,qty:1,type:'scrap',valuation:'percent',percent:10}]});
  const target='stock-subcontract-order';
  const order=(version,action,values)=>command(target,'SC',version,{action,date,...values});
  await order(0,'submit',{bom:'BOM',supplier:'المقاول',source:'MAIN',wip:'SILO',target:'DONE',qty:5,rate:3});
  await order(1,'transfer',{qty:5});
  const doc=await order(2,'receive',{qty:5,rejectedQty:2,rejectedLocation:'HOLD'});
  await command(rule,'HOLD',0,{action:'save',name:'إرجاع المرفوض',target,operation:'return-rejected',
    location:'HOLD',steps:[{role:'accountant',name:'فحص المرفوض'}]});
  await add({target,operation:'return-products',item:by,workflow:{states:['تدقيق القيمة'],transitions:[
    edge(0,'approved','خصم','accountant',{field:'amount',operator:'eq',value:'15'})]}});
  const snapshot=await state();
  const wait=await order(3,'return-products',{ref:doc.operations.at(-1).ref,qty:3,rejectedQty:2,reason:'تصحيح'});
  assert.deepEqual(wait.steps.map(s=>s.policy),['BR','HOLD']);
  const [effect]=wait.effects;
  assert.deepEqual([effect.amount,effect.goodQty,effect.rejectedQty,effect.qty],['15','3','2','5']);
  assert.deepEqual(effect.lines.map(l=>[l.item,l.location]),[[feed.item,'SILO'],[item,'DONE'],[by,'DONE'],[item,'HOLD']]);
  const pending=await decide(wait,go(0));
  assert.equal(pending.status,'pending');
  assert.deepEqual((await state()).materialMoves,snapshot.materialMoves);
  const result=await decide(pending,{action:'approve'});
  assert.equal(result.status,'approved');
  assert.equal((await state()).invoices.find(i=>i.ref===doc.operations.at(-1).expenseRef).balance,0);
});
