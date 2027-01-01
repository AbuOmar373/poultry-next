import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { centerScope, costCenterChart } from '../app/accounts/_components/ledger/cost-centers.js';
import { budgetLedger } from '../public/budget-controls.js';

const date = '2025-01-01';
const row = (ref,fields={}) => ({ref,date,name:ref,...fields});
const byRef = (state,ref) => state.setup.find(e=>e.type==='cost_center' && e.ref===ref);
const expense = (ref,center,amount) => ({type:'expense',ref,date,admin:'yes',party:'فني',costItemId:'electricity',center,amount});

async function session(tenant) {
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  let cookie = '';
  async function api(path,body,status=200) {
    const response = await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','X-Farm-Language':'ar'},
    }));
    const data = await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(data).slice(0,250));
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return data;
  }
  await api('register',{tenant,username:'owner',name:'مالك',farmName:'مزرعة',
    email:tenant+'@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{start:date,name:'المزرعة'});
  const state = () => api('state?month=2025-01');
  const post = (event,status=201) => api('event',{event},status);
  const create = (ref,fields,status) => post({type:'cost_center',...row(ref,fields)},status);
  const command = (body,status) => api('accounting/cost-center',body,status);
  const edit = (ref,version,values,status) => command({action:'edit',ref,version,values},status);
  const remove = (ref,version,status) => command({action:'delete',ref,version,reason:'تصحيح'},status);
  const merge = (ref,version,target,targetVersion,status) => command({action:'merge',ref,version,target,targetVersion},status);
  const upload = (rows,status=201) => command({action:'import',rows},status);
  return {api,state,post,create,edit,remove,merge,upload};
}

test('عمليات دليل مراكز التكلفة عبر واجهة المحاسبة',async t=>{
  await isolate(t);
  await t.test('تعديل مستقل بالإصدار، والنقل والتحويل والحذف في شجرة الشركة الواحدة',async()=>{
    const {create,state,edit,remove} = await session('center-tree');
    await create('A',{centerNumber:'001'});
    assert.equal((await create('A',{centerNumber:'001'})).alreadySaved,true);
    for (const fields of [{centerVersion:2},{mergedInto:'A'},{company:'other'},{centerNumber:'001'}])
      await create('BAD',fields,400);
    await create('B',{isGroup:true});
    await create('FUTURE',{isGroup:true,date:'2025-01-02'});
    await edit('A',1,{parentCenter:'FUTURE'},400);
    await edit('A',1,{date:'2025-01-02'},400);
    const updated = await edit('A',1,{name:'التربية',centerNumber:'002',parentCenter:'B',isGroup:true});
    assert.equal(updated.version,2);
    await edit('A',1,{name:'قديم'},409);
    await remove('A',1,409);
    await edit('B',1,{parentCenter:'A'},400);
    await edit('B',1,{isGroup:false},400);
    await edit('B',1,{disabled:true},400);
    await remove('B',1,400);
    const saved = byRef(await state(),'A');
    assert.deepEqual([saved.name,saved.centerNumber,saved.parentCenter,saved.isGroup,saved.centerVersion],
      ['التربية','002','B',true,2]);
    await edit('A',2,{isGroup:false,parentCenter:'',centerNumber:''});
    await remove('B',1);
    const current = await state();
    assert.equal(byRef(current,'B'),undefined);
    const child = byRef(current,'A');
    assert(!child.parentCenter && !child.centerNumber && !child.isGroup);
    assert.equal(child.centerVersion,3);
  });

  await t.test('يرفض الاستيراد الجزئي وينقل أبناء المجموعة عند دمجها دون كسر نسب الشجرة',async()=>{
    const {state,upload,merge,edit} = await session('center-import');
    const group = {isGroup:true};
    const rows = [row('S',{parentCenter:'G'}),row('G',group),row('T',group)];
    await upload([rows[1],row('EARLY',{date:'2024-12-31'})],400);
    await upload([rows[0],row('G',{...group,parentCenter:'G'})],400);
    await upload([row('X',{...group,parentCenter:'Y'}),row('Y',{...group,parentCenter:'X'})],400);
    await upload([row('X',{centerNumber:'12'}),row('Y',{centerNumber:'12'})],400);
    await upload([row('X'),row('x')],400);
    assert.deepEqual((await state()).setup.filter(e=>e.type==='cost_center'),[]);
    assert.equal((await upload(rows)).count,3);
    await merge('G',1,'S',1,400);
    await merge('G',1,'T',2,409);
    const result = await merge('G',1,'T',1);
    assert.equal(result.mergedInto,'T');
    const snapshot = await state();
    assert.equal(byRef(snapshot,'G').mergedInto,'T');
    assert.equal(byRef(snapshot,'S').parentCenter,'T');
    for (const ref of ['G','S','T']) {
      assert.equal(byRef(snapshot,ref).centerVersion,2);
      await edit(ref,1,{name:'تعديل قديم'},409);
    }
  });

  await t.test('التعطيل والدمج يحفظان القيود الأصلية ويجمعان المصروفات مرة واحدة في المركز الهدف',async()=>{
    const {create,state,post,edit,remove,merge} = await session('center-history');
    await create('A');
    await create('B');
    const source = expense('OLD','A','25');
    await post(source);
    await post(expense('CURRENT','B','5'));
    const before = await state();
    await edit('A',1,{isGroup:true},400);
    await remove('A',1,400);
    await edit('A',1,{disabled:true});
    await post(expense('OTHER','A','1'),400);
    assert.equal((await post(source)).alreadySaved,true);
    await edit('A',2,{disabled:false});
    await merge('A',3,'B',1);
    const after = await state();
    for (const key of ['balances','journal','trial']) assert.deepEqual(after[key],before[key]);
    assert.equal(after.events.find(e=>e.ref==='OLD').center,'A');
    assert.equal(byRef(after,'A').disabled,true);
    const ledger = budgetLedger(after,{account:'513',against:'center',target:'B',from:'2025-01',to:'2025-12'});
    assert.equal(ledger.reduce((sum,e)=>sum+e.amount,0),3000);
    assert.equal(ledger.length,2);
    assert.deepEqual([...centerScope(after,'B')],['B','A']);
    const chart=costCenterChart({state:after,tr:String,periodRows:rows=>rows,csv:(_,__,rows)=>rows},
      after.setup.filter(e=>e.type==='cost_center'),true);
    assert.deepEqual(chart.map(r=>[r[0],r.at(-1)]),[['B',-30]]);
    await post(expense('OTHER','A','1'),400);
    await edit('A',4,{disabled:false},409);
    await remove('B',2,400);
  });

  await t.test('يحمي روابط الشركة والفروع والميزانيات ويعيد الشجرة عند تجاوز الموازنة بالنقل أو الدمج',async()=>{
    const {api,state,create,post,edit,remove,merge} = await session('center-links');
    for (const ref of ['HQ','BR','OTHER']) await create(ref);
    await create('BUDGET',{isGroup:true});
    const company = (version,values)=>api('accounting/professional',{kind:'company',code:'company',version,values});
    await company(0,{name:'مزرعة',abbr:'HQ',depreciationCostCenter:'HQ'});
    await company(1,{action:'saveBranch',code:'WEST',name:'الغرب',center:'BR',primary:true});
    await api('accounting/professional',{kind:'budget-document',code:'',version:0,values:{
      action:'submit',against:'center',target:'BUDGET',from:'2025-01',to:'2025-12',account:'513',amount:'1200',
      controls:{actual:{annual:'stop',period:'warn'}},
    }});
    for (const ref of ['HQ','BR','BUDGET']) {
      await edit(ref,1,{disabled:true},400);
      await remove(ref,1,400);
    }
    await merge('BR',1,'OTHER',1,400);
    await post({type:'purchase',ref:'INV',date,item:'F01',party:'مورد',location:'MAIN',price:'2',qty:'3',branch:'WEST'});
    await post(expense('EXCESS','OTHER','1300'));
    await create('CHILD',{parentCenter:'BUDGET'});
    const before = await state();
    assert.equal(before.events.find(e=>e.ref==='INV').center,'BR');
    const moved = await edit('OTHER',1,{parentCenter:'BUDGET'},400);
    assert.match(moved.error,/1300/);
    const merged = await merge('OTHER',1,'CHILD',1,400);
    assert.match(merged.error,/1300/);
    const after = await state();
    for (const key of ['setup','events','balances','professional']) assert.deepEqual(after[key],before[key]);
  });

  await t.test('يمنع التعطيل والدمج من كسر قواعد البنك أو التكرار النشط',async()=>{
    const {api,create,edit,post,merge}=await session('center-automation');
    await create('CC1');
    await create('CC2');
    await api('accounting/bank-rules',{action:'save',version:0,rule:{name:'رسوم',direction:'withdrawal',kind:'journal',
      checks:[{check:'contains',value:'BANK FEE'}],
      lines:[{account:'519',center:'CC1',debit:'transaction_amount*0.1',credit:''},{account:'513',debit:'',credit:''}]}},201);
    assert.match((await edit('CC1',1,{disabled:true},400)).error,/قاعدة بنكية/);
    await post({date,type:'journal',ref:'RENT',note:'إيجار',center:'CC2',
      lines:[{account:'111',debit:'100'},{account:'406',credit:'100'}]});
    const cmd={action:'repeat',operation:'configure',version:0,originalRef:'RENT',frequency:'monthly',
      output:'save',start:'2090-01-01',end:'2090-03-01'};
    const rule=await api('accounting/journal-entry',cmd);
    assert.match((await merge('CC2',1,'CC1',1,400)).error,/قيد متكرر/);
    await api('accounting/journal-entry',{...cmd,operation:'pause',version:rule.version});
    await edit('CC2',1,{disabled:true});
  });

  await t.test('تقتصر عمليات الدمج والحذف على المالك وتنعزل مراكز المزارع المتشابهة',async()=>{
    const tenant = 'center-roles';
    const {api,state,create,edit,merge,remove} = await session(tenant);
    const other = await session('center-other');
    await other.create('A');
    await create('A');
    await create('B');
    const user = {username:'bookkeeper',password:'Temporary-accountant-123'};
    await api('users',{...user,role:'accountant',name:'محاسب'},201);
    await api('login',{tenant,...user});
    await edit('A',1,{centerNumber:'007'});
    await merge('A',2,'B',1,403);
    await remove('A',2,403);
    await api('void',{ref:'A',reason:'تصحيح'},403);
    assert.equal(byRef(await state(),'A').centerNumber,'007');
    assert.equal(byRef(await other.state(),'A').centerNumber,undefined);
  });
});
