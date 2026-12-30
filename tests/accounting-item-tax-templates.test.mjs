import assert from 'node:assert/strict';
import test from 'node:test';
import { chart, FarmError } from '../lib/engine.mjs';
import { accountChange } from '../lib/chart-of-accounts.mjs';
import { professionalRecord } from '../lib/professional-accounting.mjs';
import { validateItemTaxTemplate } from '../lib/item-tax-templates.mjs';
import { itemTaxAccounts } from '../public/item-tax-accounts.js';
import { isolate } from './fixtures/isolate.mjs';

const kind = 'item-tax-template';
const code = 'ITEM-VAT';
const vat = {account:'213',rate:'5.123456'};
const values = {name:'ضريبة الأعلاف',rows:[vat]};
const remove = {deleted:true};
const save = (data,fields,version=0,id=code) =>
  professionalRecord({kind,code:id,version,values:fields},data)?.record;
const farm = () => ({
  professional:[],items:[{code:'F01'},{code:'F02',disabled:true}],events:[],budgets:[],
  itemGroups:[{code:'feed'},{code:'ROOT',isGroup:true}],accountingSettings:{cashAccount:'111'},
  customAccounts:[
    {code:'5101',accountType:'Tax'}, {code:'5102',accountType:'Chargeable'},
    {code:'5103',accountType:'Income Account'}, {code:'5104',accountType:'Expense Account'},
    {code:'5105',accountType:'Expenses Included In Valuation'},
    {code:'5106',isGroup:true,frozen:true}, {code:'5107',accountType:'Tax',parent:'5106'},
    {code:'5108',accountType:'Tax',disabled:true}, {code:'5109',accountType:'Payable'},
  ],
});

test('يسمح بحسابات ضرائب الشراء والبيع دون تكرار ويميّز غير المنطبق عن نسبة الصفر', () => {
  const data = farm();
  const accounts = itemTaxAccounts(chart(data.customAccounts)).map(row => row.code);
  assert.equal(accounts.length,new Set(accounts).size);
  for (const ref of ['113','213','5101','5102','5103','5104','5105']) assert(accounts.includes(ref));
  for (const ref of ['111','112','5106','5107','5108','5109']) assert(!accounts.includes(ref));
  const rows = [vat,{account:'113',rate:'15',notApplicable:true},{account:'5101',rate:'0'},
    {account:'5102',rate:'100'},{account:'5103',rate:''}];
  const template = save(data,{...values,rows});
  assert.deepEqual(template.rows.map(row => [row.rate,row.notApplicable]),
    [['5.123456',false],['0',true],['0',false],['100',false],['0',false]]);
  assert.deepEqual(validateItemTaxTemplate(template,data),template.rows);
  assert.equal(rows[1].rate,'15');
  for (const override of [{rate:-1},{rate:'100.000001'},{rate:'0.0000001'},{rate:'2e1'},
    {account:'5107'},{account:'5109'},{account:'missing'},{notApplicable:1},{isTax:true}])
    assert.throws(() => save(data,{...values,rows:[{...vat,...override}]}),FarmError);
  for (const bad of [[],null,[null],[vat,{...vat,rate:'0',notApplicable:true}],Array(51).fill(vat)])
    assert.throws(() => save(data,{...values,rows:bad}),FarmError);
  for (const override of [{kind:'item-tax'},{disabled:true},{deleted:true}])
    assert.throws(() => validateItemTaxTemplate({...template,...override},data),FarmError);
  data.customAccounts[0].disabled = true;
  assert.throws(() => validateItemTaxTemplate(template,data),FarmError);
});

test('يتحقق من الربط بالصنف أو المجموعة وفترة السريان وحدود صافي السعر لكل فئة', () => {
  const data = farm();
  const scoped = {item:'F01',taxCategory:'Local',validFrom:'2025-01-01',minimumNetRate:'1.001',maximumNetRate:'20'};
  const links = [scoped,{item:'F01',taxCategory:'Export'},{itemGroup:'feed'},{itemGroup:'ROOT'},{itemGroup:'all'}];
  const record = save(data,{...values,assignments:links});
  assert.deepEqual(record.assignments[0],{...scoped,itemGroup:''});
  assert.deepEqual(record.assignments.at(-1),
    {item:'',itemGroup:'all',taxCategory:'',validFrom:'',minimumNetRate:'',maximumNetRate:''});
  for (const override of [{item:''},{item:'F02'},{item:'unknown'},{itemGroup:'feed'},
    {item:'',itemGroup:'unknown'},{validFrom:'2025-02-29'},{minimumNetRate:'21'},
    {maximumNetRate:''},{maximumNetRate:'1.000999'},{minimumNetRate:'-1'},{maximumNetRate:'1.0000001'},
    {company:'Other'}])
    assert.throws(() => save(data,{...values,assignments:[{...scoped,...override}]}),FarmError);
  assert.throws(() => save(data,{...values,assignments:[scoped,
    {...scoped,taxCategory:' LOCAL ',validFrom:'2025-06-30'}]}),FarmError);
  assert.throws(() => save(data,{...values,assignments:[{itemGroup:'all'},{itemGroup:'all'}]}),FarmError);
  data.professional.push(record);
  assert.throws(() => save(data,remove,1),FarmError);
  assert.equal(save(data,{...values,name:'شريحة أخرى',assignments:[
    {...scoped,minimumNetRate:'20.000001',maximumNetRate:'100'},
  ]},0,'BAND').assignments.length,1);
});

test('يحمي القالب وحساباته من الحذف عند وجود حركة أو مسودة أو ارتباط محفوظ في الفاتورة', () => {
  const data = farm();
  const template = save(data,{...values,rows:[{account:'5102',rate:'3'}]});
  data.professional.push(template);
  const drop = () => accountChange(data,{version:0,remove:true},'5102');
  assert.throws(drop,FarmError);
  for (const docs of [{events:[{itemTaxTemplate:code,voided:true}]},
    {salesDrafts:[{lines:[{itemTaxTemplate:code}]}]}, {purchaseDrafts:[{itemTaxTemplate:code}]},
    {salesDrafts:[{draftItemTax:[template]}]},
    {events:[{lines:[{itemTaxTemplate:code}]}]},{events:[{postedItemTax:[template]}]}])
    assert.throws(() => save({...data,...docs},remove,1),FarmError);
  data.professional[0] = save(data,remove,1);
  assert.equal(drop().remove,true);
  data.purchaseDrafts = [{draftItemTax:[template]}];
  assert.throws(drop,FarmError);
  data.purchaseDrafts = [];
  data.events.push({postedItemTax:[template],voided:true});
  assert.throws(drop,FarmError);
});

async function setup(t) {
  await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie,path,body,status=200) {
    const response = await handle(new Request(origin+'/api/'+path,{
      method:body ? 'POST' : 'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const result = await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(result).slice(0,260));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  const password='Temporary-owner-123', tenant='item-taxes';
  const register = tenant => api('','register',{tenant,username:'owner',name:'مالك',farmName:tenant,
    email:tenant+'@example.test',password},201);
  return {api,register,password,tenant};
}

test('تعزل واجهة الحفظ المزرعة والوضع والإصدارات وقوالب النسبة القديمة',async t => {
  const {api,register,password,tenant} = await setup(t);
  const owner = await register(tenant), other = await register('isolated-tax');
  const user = async role => {
    await api(owner,'users',{username:role,name:role,role,password},201);
    return api('','login',{tenant,username:role,password});
  };
  const accountant = await user('accountant'), warehouse = await user('warehouse');
  const path = 'accounting/professional';
  const update = (values,version=0,status=200,cookie=owner,id=code) =>
    api(cookie,path,{kind,code:id,version,values},status);
  const legacy = await api(owner,path,{kind:'item-tax',code,version:0,
    values:{name:values.name,appliesTo:'sale',percent:'15',item:'F01'}});
  const links = [{item:'F01'},{itemGroup:'feed'},{itemGroup:'all'}];
  await update(values,0,403,warehouse);
  await update({...values,company:'Other'},0,400);
  const initial = await update({...values,assignments:links},0,200,accountant);
  assert.equal(initial.assignments.length,3);
  assert.equal((await api(warehouse,'state')).professional,undefined);
  assert.deepEqual((await api(other,'state')).professional,[]);
  assert.deepEqual((await api(owner,'state?mode=demo')).professional,[]);
  await update(values,0,409);
  await update({...values,name:' ضريبة   الأعلاف '},0,400,owner,'OTHER');
  await update(remove,1,400);
  const edited = await update({...values,name:'نسبة معدّلة',disabled:true,assignments:[]},1);
  assert.equal(edited.version,2);
  assert.equal(edited.disabled,true);
  await update(remove,1,409);
  assert.equal((await update(remove,2)).deleted,true);
  await update(values,3,400);
  const list = (await api(owner,'state')).professional;
  assert.deepEqual(list.filter(row => row.kind==='item-tax'),[legacy]);
  assert.equal(list.filter(row => row.kind===kind && !row.deleted).length,0);
  await t.test('تقبل مسودتا الشراء والبيع الإصدار المحفوظ عند التعطيل فقط وترفضان تبديل الضريبة',
    () => testDrafts(api,other,owner));
});

async function testDrafts(api,owner,other) {
  const date='2025-01-01';
  await api(owner,'settings',{start:date,name:'بيّاض'});
  const save=(values,version=0,status=200)=>api(owner,'accounting/professional',{kind,code,version,values},status);
  const fields={...values,rows:[{account:'213',rate:'5'},{account:'113',rate:'15'}]};
  const active=await save(fields);
  const buy='accounting/purchase-draft', sell='accounting/sales-draft';
  const item={product:'item',item:'F01',location:'MAIN',qty:'1',price:'100',itemTaxTemplate:code};
  const fake=[{...active,rows:[{account:'113',rate:'99'}]}];
  const po={date,type:'purchase',party:'مورد',ref:'IN',lines:[item],draftItemTax:fake,postedItemTax:fake};
  const so={date,type:'sale',party:'عميل',ref:'OUT',lines:[{...item,itemTaxRevision:'manual/'+code+'/1'}]};
  const draft=event=>({action:'save',version:0,event});
  const submit=row=>({action:'submit',originalRef:row.ref,version:row.version});
  await api(other,buy,draft(po),400);
  await api(owner,buy,draft({...po,lines:[{...item,itemTaxRevision:'manual/'+code+'/2'}]}),400);
  const purchase=await api(owner,buy,draft(po),201);
  const sale=await api(owner,sell,draft(so),201);
  assert.deepEqual(purchase.draftItemTax,[active]);
  assert.equal(purchase.postedItemTax,undefined);
  assert.equal(purchase.lines[0].itemTaxRevision,'manual/'+code+'/1');
  await save(remove,1,400);
  await save({...fields,disabled:true},1);
  await api(owner,buy,draft({...po,ref:'NEW'}),400);
  await api(owner,'event',{event:{...po,ref:'NEW'}},400);
  await api(owner,buy,{...submit(purchase),event:{...purchase,lines:[{...purchase.lines[0],price:'1'}]}},400);
  await api(owner,buy,submit(purchase),201);
  await api(owner,sell,{...submit(sale),event:{...so,draftItemTax:fake}},201);
  const state=await api(owner,'state?month=2025-01');
  for (const [ref,account,total] of [['IN','113',11500],['OUT','213',10500]]) {
    const event=state.events.find(e=>e.ref===ref);
    assert.equal(event.draftItemTax,undefined);
    assert.equal(event.postedItemTax[0].version,1);
    assert.deepEqual(event.postedItemTax[0].rows.map(row=>row.account),[account]);
    assert.equal(state.invoices.find(i=>i.ref===ref).total,total);
  }
  await save(remove,2,400);
  await save(fields,2);
  const stale=await api(owner,buy,draft({...po,ref:'STALE'}),201);
  await save({...fields,rows:[{account:'113',rate:'11'}]},3);
  await api(owner,buy,submit(stale),400);
  await api(owner,buy,{...submit(stale),event:{...po,ref:'STALE'}},400);
  await api(owner,buy,{...submit(stale),event:{...po,ref:'STALE',
    lines:[{...item,itemTaxRevision:'manual/'+code+'/4'}]}},201);
  await api(owner,sell,draft({...so,ref:'WRONG',lines:[item]}),400);
  const pending=await api(owner,buy,draft({...po,ref:'CHANGED'}),201);
  await save({...fields,disabled:true},4);
  await api(owner,buy,submit(pending),400);
}
