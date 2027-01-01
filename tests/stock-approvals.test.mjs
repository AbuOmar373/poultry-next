import assert from 'node:assert/strict';
import test from 'node:test';
import {runMigrations} from '../lib/database.mjs';
import {isolate} from './fixtures/isolate.mjs';
import {date,feed,start,stockFixture} from './fixtures/stock-api.mjs';

const owner={name:'المراجعة النهائية',role:'owner',username:'owner'};
const accountant={name:'مراجعة الكمية',role:'accountant'};
const approval='stock-approval',rule='stock-approval-rule';
const submit={action:'submit',purpose:'purchase',date,lines:[{...feed,qty:'4'}]};
const config={action:'save',name:'اعتماد المشتريات',target:'stock-request',operation:'submit',steps:[accountant,owner]};
const approve={action:'approve',reason:'مطابق'};

async function setup(t,tenant) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(tenant);
  await farm.staff('accountant');
  await farm.staff('warehouse');
  const rules=(values={},status,version=0,role)=>farm.command(rule,'R',version,{...config,...values},status,role);
  const decide=(code,version,values=approve,role='owner',status)=>farm.command(approval,code,version,values,status,role);
  return {...farm,rules,decide};
}

test('موافقة طلب المواد على مرحلتين مع حجب البيانات وحماية النسخة والمكلّف',async t=>{
  const {rules,request,decide,state}=await setup(t,'stock-approvals');
  await rules({},403,0,'accountant');
  await rules({steps:[]},400);
  await rules({steps:[{...owner,username:'warehouse'}]},400);
  await rules({steps:[{...owner,role:'worker'}]},400);
  await rules({minQty:4,item:feed.item,location:feed.location});
  await rules({},409);
  const small=await request('SMALL',0,{...submit,lines:[{...feed,qty:'3.999'}]});
  assert.equal(small.status,'submitted');
  await request('IMPOSSIBLE',0,submit,400);
  const draft=await request('MR',0,{...submit,action:'draft'});
  const wait=await request('MR',draft.version,submit,200,'warehouse');
  const {code}=wait;
  assert.deepEqual(wait,{code,status:'pending',version:1,kind:approval});
  const visible=(await state('warehouse')).stockRecords;
  assert(!visible.some(r=>[rule,approval].includes(r.kind)));
  const pending=(await state()).stockRecords.find(r=>r.code===code);
  assert(!pending.command && !pending.fingerprint);
  assert.equal(pending.effects[0].qty,'4');
  assert.equal(pending.requester,'warehouse');
  await rules({disabled:true},400,1);
  await request('MR',1,submit,409);
  await request('MR',1,{action:'cancel'},409);
  await decide(code,1,approve,'warehouse',403);
  await decide(code,1,approve,'owner',403);
  await decide(code,1,{action:'reject'},'accountant',400);
  await decide(code,1,{...approve,values:submit},'accountant',400);
  const reviewed=await decide(code,1,approve,'accountant');
  assert.equal(reviewed.step,1);
  assert.equal(reviewed.status,'pending');
  assert.equal((await state()).stockRecords.find(r=>r.code==='MR').status,'draft');
  await decide(code,1,approve,'owner',409);
  const posted=await decide(code,2);
  assert.equal(posted.status,'approved');
  assert.deepEqual(posted.history.map(h=>h.actor),['warehouse','accountant','owner']);
  assert.equal(posted.postedVersion,2);
  await decide(code,3,approve,'owner',409);
  assert.equal((await state()).stockRecords.find(r=>r.code==='MR').status,'submitted');
  await rules({disabled:true},200,1);
  assert.equal((await request('OFF',0,submit)).status,'submitted');
});

test('رفض الطلب وسحبه وإعادة تقديمه وتراكم المسارات المطابقة دون تجاوز الموافقة الذاتية',async t=>{
  const {rules,request,command,decide,state}=await setup(t,'stock-review');
  await rules({steps:[accountant]});
  await command(rule,'X',0,{...config,steps:[owner],name:'الإدارة',allowSelf:true});
  const send=()=>request('MR',0,submit);
  const wait=await send();
  assert.equal(wait.steps.length,2);
  await decide(wait.code,1,approve,'owner',403);
  await decide(wait.code,1,{action:'withdraw'},'owner',400);
  assert.equal((await decide(wait.code,1,{action:'withdraw',reason:'تعديل الكمية'})).status,'withdrawn');
  const again=await send();
  const result=await decide(again.code,1,{action:'reject',reason:'كمية غير مناسبة'},'accountant');
  assert.equal(result.status,'rejected');
  assert.equal(result.history[1].reason,'كمية غير مناسبة');
  assert(!(await state()).stockRecords.some(r=>r.code==='MR'));
  const next=await send();
  await decide(next.code,1,approve,'accountant');
  assert.equal((await decide(next.code,2)).status,'approved');
});

test('محاكاة قيد المخزون لا ترحّل ولا تسمح بتمرير حركة منفردة أو ترحيل رصيد متغير',async t=>{
  const {rules,command,post,state,decide}=await setup(t,'stock-review-voucher');
  await post({ref:'INITIAL',date:start,type:'purchase',...feed,qty:12,price:5,party:'مورد'});
  const target='stock-voucher';
  await rules({target,steps:[owner],purpose:'transfer',location:'SILO',minQty:2});
  await post({ref:'DIRECT',type:'transfer',...feed,qty:2,to:'SILO'},400);
  await post({ref:'TINY',type:'transfer',...feed,qty:1,to:'SILO'});
  const transfer={action:'submit',date,location:'MAIN',purpose:'transfer',to:'SILO',lines:[{item:feed.item,qty:3}]};
  const submitTransfer=()=>command(target,'TR',0,transfer,200,'warehouse');
  const before=await state();
  const first=await submitTransfer();
  assert.equal(first.status,'pending');
  assert.deepEqual((await state()).materialMoves,before.materialMoves);
  await post({ref:'CHANGE',date:'2025-01-09',type:'stock_issue',...feed,qty:2});
  const changed=await state();
  await decide(first.code,1,approve,'owner',400);
  assert.deepEqual((await state()).materialMoves,changed.materialMoves);
  await decide(first.code,1,{action:'withdraw',reason:'تغيّر الرصيد'});
  const next=await submitTransfer();
  await decide(next.code,1);
  assert.equal((await state()).stockRecords.find(r=>r.code==='TR').status,'posted');
  assert.equal((await state()).materialMoves.filter(m=>m.ref==='TR-001').length,1);
});

test('إقرار استلام أمر المقاول يتحقق من التكلفة ويؤجّل جميع قيود الحركة إلى الموافقة النهائية',async t=>{
  const {state,api,command,post,rules,decide}=await setup(t,'stock-review-subcontract');
  await api('locations',{code:'DONE',name:'المنتج'},201);
  await api('locations',{code:'HOLD',name:'المرفوضات'},201);
  const output=(await state()).inventory.find(i=>i.code!==feed.item).code;
  await post({ref:'IN',date:start,type:'purchase',...feed,qty:8,price:5,party:'مورد'});
  await command('stock-bom','BOM',0,{action:'submit',date:start,item:output,qty:2,lines:[{item:feed.item,qty:4}]});
  const target='stock-subcontract-order';
  await command(target,'SC',0,{action:'submit',date,bom:'BOM',supplier:'متعهّد',source:'MAIN',wip:'SILO',target:'DONE',qty:4,rate:2});
  await command(target,'SC',1,{action:'transfer',date,qty:4});
  await rules({target,operation:'receive',steps:[accountant],minAmount:'2'});
  const before=await state();
  const receipt=await command(target,'SC',2,{action:'receive',date,qty:2,extra:'2',supplierBill:'SUB-1',
    rejectedQty:1,rejectedLocation:'HOLD',rejectionReason:'كسر'});
  assert.equal(receipt.effects[0].amount,'2');
  assert.equal(receipt.effects[0].rejectedQty,'1');
  assert.equal(receipt.effects[0].rejectionReason,'كسر');
  assert.deepEqual((await state()).materialMoves,before.materialMoves);
  assert.deepEqual((await state()).invoices,before.invoices);
  await decide(receipt.code,1,approve,'accountant');
  const after=await state();
  assert.equal(after.stockRecords.find(r=>r.code==='SC').produced,'1');
  assert.equal(after.invoices.length,before.invoices.length+1);
  await rules({target,operation:'return-rejected',location:'HOLD',steps:[accountant]},200,1);
  const back=await command(target,'SC',3,{action:'return-rejected',ref:receipt.effects[0].ref,date,qty:1,reason:'استبدال'});
  assert.equal(back.effects[0].rejectedLocation,'HOLD');
  assert.equal(back.effects[0].rejectedQty,'1');
  assert.deepEqual((await state()).materialMoves,after.materialMoves);
  await decide(back.code,1,approve,'accountant');
  assert.equal((await state()).stockRecords.find(r=>r.code==='SC').pendingRejected,'0');
});

test('فحص شراء الخدمة المجمّعة بالمورّد والقيمة يمنع اعتماد أو إلغاء فرع منفرد',async t=>{
  const {state,api,command,post,rules,decide}=await setup(t,'stock-review-plan');
  const target='stock-subcontract-purchase',order='stock-work-order',supplier='المقاول';
  await api('locations',{code:'MAKER',name:'المقاول'},201);
  const [base,other,top]=(await state()).inventory.filter(i=>i.code!==feed.item).map(i=>i.code);
  await post({ref:'IN',date:start,type:'purchase',...feed,qty:8,price:5,party:'مورد'});
  const bom=(id,item,lines)=>command('stock-bom',id,0,{action:'submit',date:start,item,qty:1,lines});
  for (const [id,item] of [['BASE',base],['OTHER',other]]) {
    await bom(id,item,[{item:feed.item,qty:1}]);
    await command('stock-item',item,0,{subcontract:{supplier,warehouse:'MAKER',rate:'2.125',leadDays:1}});
  }
  await bom('TOP',top,[{item:base,child:'BASE',qty:1},{item:other,child:'OTHER',qty:1}]);
  const plan={action:'submit',date,qty:1,bom:'TOP',source:'MAIN',target:'SILO',
    reserve:true,skipTransfer:true,subassemblies:true,plannedStart:'2025-01-12'};
  const threshold={target,steps:[accountant],minAmount:'4.26',location:'MAKER',supplier};
  await rules(threshold);
  await command(target,'OTHER',0,{action:'submit'},400);
  const waiting=await command(order,'PARENT',0,plan);
  assert.equal(waiting.status,'pending');
  const effect=waiting.effects.find(e=>e.kind===target);
  assert.equal(effect.amount,'4.26');
  assert.equal(effect.party,supplier);
  assert.equal(effect.lines.length,2);
  assert(!(await state()).stockRecords.some(r=>r.kind===order || r.kind===target));
  await decide(waiting.code,1,approve,'accountant');
  const cancel={action:'cancel',reason:'تعديل الخطة'};
  await rules({...threshold,operation:'cancel'},200,1);
  const pending=await command(order,'PARENT',1,cancel);
  const purchase=async()=>(await state()).stockRecords.find(r=>r.kind===target);
  assert.equal((await purchase()).status,'submitted');
  await decide(pending.code,1,approve,'accountant');
  assert.equal((await purchase()).status,'cancelled');
});

test('حدّ قيمة إشعار الاستلام يعتمد أسعار البنود المعتمدة ويستثني المرفوضات',async t=>{
  const {state,rules,command,decide}=await setup(t,'stock-review-value');
  const target='stock-purchase-receipt',supplier='المورد';
  await rules({target,supplier,minAmount:'12.00',steps:[accountant]});
  const receive=(code,qty,party=supplier)=>command(target,code,0,{action:'submit',date,party,
    lines:[{...feed,qty,price:'6',rejectedQty:1,rejectedLocation:'SILO'}]});
  assert.equal((await receive('LOW',1)).status,'unbilled');
  assert.equal((await receive('OTHER',2,'طرف آخر')).status,'unbilled');
  const pending=await receive('REVIEW',2);
  assert.equal(pending.status,'pending');
  assert.equal(pending.effects[0].amount,'12');
  await decide(pending.code,1,approve,'accountant');
  assert((await state()).stockRecords.some(r=>r.kind===target && r.code==='REVIEW'));
});


test('تخفيض حجز بند يخضع لمسار التحرير وتغيّر المسارات يعيد الطلب للمراجعة',async t=>{
  const {post,request,rules,state,command,decide}=await setup(t,'stock-review-release');
  await post({ref:'IN',date:start,type:'purchase',...feed,qty:10,price:5,party:'مورد'});
  await request('MR',0,{...submit,purpose:'issue'});
  await request('MR',1,{action:'reserve'});
  const release={operation:'release',steps:[accountant],minQty:'3'};
  await rules(release);
  const reduce={action:'allocate',index:0,reservedQty:'1',pickedQty:'0'};
  const wait=await request('MR',2,reduce);
  assert.equal(wait.operation,'release');
  assert.equal(wait.effects[0].qty,'3');
  await command(rule,'NEW',0,{...config,...release,name:'مسار جديد'});
  await decide(wait.code,1,approve,'accountant',400);
  assert.equal((await state()).stockRecords.find(r=>r.code==='MR').version,2);
  await decide(wait.code,1,{action:'withdraw',reason:'اعتماد المسار الجديد'});
  const again=await request('MR',2,reduce);
  await decide(again.code,1,approve,'accountant');
  await decide(again.code,2,approve,'accountant');
  assert.equal((await state()).stockRecords.find(r=>r.code==='MR').lines[0].reservedQty,'1');
});

test('المنتج الثانوي ومستودعه والمرفوضات تخضع لمسارات الاستلام مع إظهار أبعاد كل طرف',async t=>{
  const {state,command,post,api,decide}=await setup(t,'stock-review-output');
  const target='stock-subcontract-order';
  for (const code of ['WIP','HOLD','SIDE']) await api('locations',{code,name:code},201);
  await command('stock-inventory-dimension','Rack',0,{action:'save',name:'Rack',mandatory:true,validateNegative:true,
    options:[{code:'A',name:'Shelf A'},{code:'B',name:'Shelf B'}]});
  const [item,by]=(await state()).items.filter(r=>r.code!==feed.item).map(r=>r.code);
  await post({...feed,date:start,type:'stock_receipt',qty:5,amount:50,ref:'RAW',inventoryDimensions:{Rack:'A'}});
  await command('stock-bom','BOM',0,{action:'submit',date:start,item,qty:1,lines:[{item:feed.item,qty:1}],
    secondary:[{item:by,qty:1,type:'scrap',valuation:'percent',percent:10}]});
  const order=(version,values)=>command(target,'MAKE',version,values);
  await order(0,{action:'submit',date,qty:5,bom:'BOM',source:'MAIN',wip:'WIP',target:'SILO',supplier:'المقاول',
    reserve:true,rate:3,inventoryDimensions:{Rack:'A'},toInventoryDimensions:{Rack:'B'}});
  await order(1,{action:'transfer',date,qty:5});
  const before=await state();
  const policy=(id,conditions)=>command(rule,id,0,{action:'save',name:id,target,operation:'receive',
    steps:[accountant],...conditions});
  await policy('BYPRODUCT',{item:by});
  await policy('SIDE',{location:'SIDE'});
  const receive=()=>order(2,{action:'receive',date,qty:3,rejectedLocation:'HOLD',rejectedQty:1,
    secondary:[{item:by,location:'SIDE'}]});
  const first=await receive();
  assert.equal(first.status,'pending');
  assert.deepEqual(first.steps.map(s=>s.policy),['BYPRODUCT','SIDE']);
  assert.deepEqual((await state()).materialMoves,before.materialMoves);
  await decide(first.code,1,{action:'withdraw',reason:'مراجعة المستودعات'});
  await policy('FINISHED',{location:'SILO',item});
  await policy('REJECTED',{location:'HOLD',item});
  const next=await receive();
  assert.deepEqual(next.steps.map(s=>s.policy),['BYPRODUCT','FINISHED','REJECTED','SIDE']);
  const effect=next.effects[0];
  assert.deepEqual([effect.qty,effect.goodQty,effect.rejectedQty],['3','2','1']);
  assert.deepEqual(effect.lines.map(l=>[l.item,l.location,l.qty,l.rejectedQty,l.inventoryDimensions.Rack]),[
    [feed.item,'WIP','3',undefined,'A'],[item,'SILO','2',undefined,'B'],
    [by,'SIDE','3',undefined,'B'],[item,'HOLD','0','1','B']]);
  for (let version=1;version<=next.steps.length;version++) {
    const result=await decide(next.code,version,approve,'accountant');
    assert.equal(result.status,version===next.steps.length?'approved':'pending');
  }
  const posted=await state();
  assert.equal(posted.materialMoves.find(m=>m.item===by && m.location==='SIDE').qty,3000);
  assert.equal(posted.materialMoves.find(m=>m.location==='HOLD').qty,1000);
});
