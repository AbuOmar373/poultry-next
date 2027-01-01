import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { compute, normalizeEvent } from '../lib/engine.mjs';
import { checkCenterPostings } from '../lib/center-guards.mjs';
import { changeBranch } from '../lib/company.mjs';
import { assignItemAccounting } from '../lib/item-accounting.mjs';
import { normalizeSetup } from '../lib/professional-setup.mjs';
import { normalizeBudget } from '../lib/professional-budget.mjs';
import { normalizeTaxTemplate } from '../lib/sales-tax-templates.mjs';

const date = '2025-01-01';
const center = (ref,fields={}) => ({type:'cost_center',ref,name:ref,date,...fields});
const journal = (ref,center) => ({type:'journal',date,ref,center,note:'قيد',
  lines:[{account:'111',debit:'12.50'},{account:'406',credit:'12.50'}]});
const farm = events => ({events,start:date,mode:'live',closedThrough:'',professional:[],
  locations:[],items:[],barns:[],customAccounts:[]});

test('يحتفظ رقم المركز بالأصفار ويقتصر إصدار المركز ومرجع الدمج على بيانات الخادم',()=>{
  const plain = normalizeEvent(center('A'));
  const row = center('A',{centerNumber:' 001-أ ',disabled:true,centerVersion:12,mergedInto:'B'});
  assert.deepEqual(normalizeEvent(row),{...plain,centerNumber:'001-أ',disabled:true});
  assert.deepEqual(normalizeEvent(center('A',{disabled:false,centerNumber:' '})),plain);
  for (const input of [{centerNumber:4},{centerNumber:'X'.repeat(51)},{centerNumber:'X\nY'},{disabled:'false'}])
    assert.throws(()=>normalizeEvent(center('A',input)));
  const {setup} = compute(farm([row,center('B')]),'2025-01');
  assert.deepEqual(setup.find(e=>e.ref==='A'),{...normalizeEvent(row),centerVersion:12,mergedInto:'B',seq:0});
});

test('يقبل النقل إلى مجموعة أنشئت لاحقًا في اليوم نفسه ويرفض الدورات والأصل المتأخر',()=>{
  const child = center('A',{parentCenter:'B'});
  const parent = center('B',{parentCenter:'C',isGroup:true});
  const root = center('C',{isGroup:true});
  const tree = (...events)=>compute(farm(events),'2025-01').setup;
  assert.equal(tree(child,parent,root).length,3);
  assert.throws(()=>tree(child,parent,{...root,parentCenter:'B'}),/مجموعة مراكز/);
  assert.throws(()=>tree(child,parent,{...root,date:'2025-01-02'}),/مجموعة مراكز/);
  assert.throws(()=>tree(child,parent),/مجموعة مراكز/);
});

test('تظل القيود السابقة مقروءة ويُرفض الربط الجديد المباشر والموروث والتوزيع على مركز معطل',()=>{
  const events = [center('A',{disabled:true}),center('B'),journal('OLD','A'),journal('NEW','B')];
  const data = farm(events);
  const ledger = compute(data,'2025-01');
  assert.equal(ledger.journal.find(row=>row.ref==='OLD').center,'A');
  const check = (event={},generated=[]) => checkCenterPostings(farm([...events,{ref:'T',...event}]),
    {journal:[...ledger.journal,...generated]},new Set(['NEW','T']));
  check();
  for (const event of [
    {center:'A'}, {lines:[{center:'A'}]}, {type:'cost_center',parentCenter:'A'},
    {center:'B',centerAllocation:[{center:'A'}]},
    {lines:[{center:'B',centerAllocation:[{center:'A'}]}]},
    {postedSalesTax:[{rows:[{center:'A'}]}]},
    {postedPurchaseTax:[{rows:[{centerAllocation:[{center:'A'}]}]}]},
    {postedCompanyAccounts:{depreciationCostCenter:'A'}},
  ]) assert.throws(()=>check(event),/معطّل/);
  assert.throws(()=>check({type:'credit_note'},[{ref:'T',lines:[{center:'A'}]}]),/معطّل/);
});

test('تقتصر المراكز المربوطة بالإعدادات والضرائب والتوزيع على الفروع النشطة',()=>{
  const data = farm([center('A'),center('B')]);
  const checks = [
    ()=>normalizeSetup({kind:'dimension',code:'center',values:{name:'الأقسام',defaultRef:'A'}},data),
    ()=>changeBranch({name:'فرع',code:'BR',center:'A'},{},data),
    ()=>assignItemAccounting({},{itemDefaults:[{company:'company',sellingCostCenter:'A'}]},data),
    ()=>normalizeBudget({kind:'allocation',code:'DIST',values:{name:'توزيع',source:'B',from:date,
      targets:[{center:'A',percent:'100'}]}},data),
    ()=>normalizeTaxTemplate({kind:'sales-tax-template',code:'VAT',values:{name:'ضريبة',date,
      rows:[{chargeType:'On Net Total',center:'A',account:'213',rate:'15',description:'ضريبة'}]}},data),
  ];
  for (const check of checks) assert.doesNotThrow(check);
  for (const fields of [{disabled:true},{mergedInto:'B'},{isGroup:true},{voided:true}]) {
    data.events[0] = center('A',fields);
    for (const check of checks) assert.throws(check);
  }
});

test('ترفض واجهات الحفظ مراكز معطلة في السندات والمسودات دون حجز الرقم أو تغيير الرصيد',async t=>{
  await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  let cookie = '';
  async function api(path,body,status=200) {
    const response = await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}));
    const data = await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(data).slice(0,190));
    if (response.headers.has('set-cookie')) cookie=response.headers.get('set-cookie').split(';')[0];
    return data;
  }
  const post = (event,status=201)=>api('event',{event},status);
  await api('register',{tenant:'cc-guards',username:'owner',name:'Owner',farmName:'Farm',
    email:'cc-guards@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{start:date,name:'Farm'});
  await post(center('A',{disabled:true}));
  await post(center('B'));
  await post(center('G',{isGroup:true,disabled:true}));
  await post(center('C',{parentCenter:'G'}),400);
  const state = ()=>api('state?month=2025-01');
  const before = await state();
  for (const [path,type] of [['sales-draft','sale'],['purchase-draft','purchase'],['payment-entry','receive'],['journal-entry','journal']]) {
    const event = {type,date,ref:'D1',...(type==='receive'?{center:'A'}:{lines:[{center:'A'}]})};
    const response = await api('accounting/'+path,{action:'save',version:0,event},400);
    assert.match(response.error,/معطّل/);
  }
  await post(journal('D1','A'),400);
  const after = await state();
  for (const key of ['events','salesDrafts','purchaseDrafts','paymentDrafts','journalDrafts','balances'])
    assert.deepEqual(after[key],before[key]);
  await post(journal('D1','B'));
});
