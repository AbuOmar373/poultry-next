import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { FarmError, chart } from '../lib/engine.mjs';
import { checkDefinitionRemoval, professionalRecord, snapshotProfessional } from '../lib/professional-accounting.mjs';
import { validateSalesTaxTemplate } from '../lib/sales-tax-templates.mjs';
import { salesTaxAccounts } from '../public/sales-tax-accounts.js';
import { invoiceTemplates, salesTemplates } from '../public/sales-tax-templates.js';

const date = '2025-01-01';
const kind = 'sales-tax-template';
const vat = {chargeType:'On Net Total',account:'213',rate:'15',description:'ضريبة المخرجات'};
const charge = {chargeType:'Actual',account:'519',amount:'3.125',description:'نقل'};
const values = {name:'ضريبة المبيعات',date,rows:[vat]};
const remove = {deleted:true};

test('تطابق حسابات القالب مع حسابات الشركة والتحقق من أبعاد البنود عند الحفظ والترحيل', () => {
  const data = {
    professional:[{kind:'custom-dimension',code:'SITE',name:'الموقع',options:[{code:'N'},{code:'S',disabled:true}]}],
    customAccounts:[
      {code:'5001',name:'رسوم',accountType:'Chargeable'},
      {code:'5002',name:'ضريبة',accountType:'Tax',taxRate:'5.00'},
      {code:'5003',name:'نقل',accountType:'Expense Account'},
      {code:'5004',isGroup:true,frozen:true},
      {code:'5005',accountType:'Tax',parent:'5004'},
      {code:'5006',accountType:'Tax',disabled:true},
    ],
    events:[{type:'cost_center',ref:'BR',date},{type:'cost_center',ref:'GR',date,isGroup:true},
      {type:'cost_center',ref:'LATE',date:'2025-01-02'}],
  };
  const accounts = salesTaxAccounts(chart(data.customAccounts)).map(row => row.code);
  for (const account of ['213','513','519','5001','5002','5003']) assert(accounts.includes(account));
  for (const account of ['111','5004','5005','5006','112','121']) assert(!accounts.includes(account));
  const create = changes => professionalRecord({kind,code:'VAT',version:0,values:{...values,...changes}},data).record;
  const first = {chargeType:'On Net Total',account:'5002',center:'BR',project:'A',dimensions:{SITE:'N'}};
  const rows = [first,charge,{...vat,chargeType:'On Previous Row Amount',rowId:'2',rate:'1.123456'},
    {...vat,chargeType:'On Previous Row Total',rowId:3},{...vat,chargeType:'On Item Quantity'}];
  const record = create({rows});
  assert.equal(record.rows[0].rate,'5.00');
  assert.equal(record.rows[0].description,'ضريبة');
  assert.equal(record.rows[1].rate,'0');
  assert.equal(record.rows[2].rowId,2);
  assert.deepEqual(validateSalesTaxTemplate(record,data,date),record.rows);
  for (const override of [
    {account:'111'}, {account:'5004'}, {account:'5005'}, {center:'GR'}, {center:'LATE'}, {center:'OTHER'},
    {dimensions:{SITE:'S'}}, {dimensions:{OTHER:'N'}}, {dimensions:{SITE:'UNKNOWN'}}, {rate:'1.0000001'},
    {rowId:1}, {rate:'-1'}, {description:' '}, {includedInPaidAmount:'true'}, {chargeType:'On Previous Row Total'},
    {chargeType:'Unknown'}, {postedAmount:'1'},
  ]) assert.throws(() => create({rows:[{...first,...override}]}),FarmError,JSON.stringify(override));
  for (const badRows of [[],Array(51).fill(vat),[null],[{...charge,amount:'1.1234'}],
    [{...charge,includedInPaidAmount:true}], [{...charge,includedInPrintRate:true}],
    [vat,{...rows[2],rowId:2}], [vat,{...rows[2],rowId:1,includedInPrintRate:true}],
    [vat,{...vat,includedInPaidAmount:true},{...rows[3],rowId:2,includedInPaidAmount:true}]])
    assert.throws(() => create({rows:badRows}),FarmError);
  assert.throws(() => create({company:'another'}), FarmError);
  assert.throws(() => validateSalesTaxTemplate(record,data,'2024-12-31'),FarmError);
  data.customAccounts[1].disabled = true;
  assert.throws(() => validateSalesTaxTemplate(record,data,date),FarmError);
});

test('يحفظ توزيع مركز تكلفة الرسم عند الترحيل ويمنع تغيير التوزيع بأثر رجعي', () => {
  const centers = ['S','A','B'].map(ref => ({type:'cost_center',ref,date}));
  const data = {events:centers,start:date,closedThrough:'',professional:[]};
  const create = (kind,code,values) => professionalRecord({kind,code,version:0,values},data).record;
  const rule = {name:'توزيع',source:'S',from:date,targets:[{center:'A',percent:'25'},{center:'B',percent:'75'}]};
  const allocation = create('allocation','SPLIT',rule);
  const template = create(kind,'SHIP',{...values,rows:[{...charge,center:'S'}]});
  data.professional.push(allocation,template);
  const event = {type:'sale',ref:'SALES-1',date,taxTemplate:'SHIP'};
  snapshotProfessional(event,data);
  data.events = [...centers,event];
  const row = event.postedSalesTax[0].rows[0];
  assert.deepEqual(row.centerAllocation,[{center:'A',bps:2500},{center:'B',bps:7500}]);
  assert(!template.rows[0].centerAllocation);
  allocation.disabled = true;
  template.rows[0].center = '';
  assert.equal(row.center,'S');
  for (const center of centers) assert.throws(() => checkDefinitionRemoval(data,center),FarmError);
  assert.throws(() => create('allocation','LATE',rule),FarmError);
  assert.throws(() => professionalRecord({kind,code:'SHIP',values:remove,version:1},data),FarmError);
  event.voided = true;
  assert.throws(() => professionalRecord({kind,code:'SHIP',values:remove,version:1},data),FarmError);
});

test('يحفظ القوالب بإصدارات معزولة ويحمي الافتراضي والفئات والقوالب القديمة والمراجع', async t => {
  const transact = await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie,path,body,status=200) {
    const res = await handle(new Request(origin+'/api/'+path,{
      method:body ? 'POST' : 'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const result = await res.json();
    assert.equal(res.status,status,path+' '+JSON.stringify(result).slice(0,260));
    return res.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  const tenant = 'tax-template', password = 'Temporary-owner-123';
  const register = tenant => api('','register',{tenant,password,username:'owner',farmName:tenant,name:'مالك',
    email:tenant+'@example.test'},201);
  const owner = await register(tenant), other = await register('tax-separated');
  await api(owner,'settings',{name:'بيّاض',start:date});
  async function user(role) {
    await api(owner,'users',{username:role,role,name:role,password},201);
    return api('','login',{tenant,username:role,password});
  }
  const accountant = await user('accountant'), warehouse = await user('warehouse');
  const state = (cookie=owner) => api(cookie,'state?month=2025-01');
  const post = (event,status=201) => api(owner,'event',{event:{date,...event}},status);
  const save = (code,values,version=0,status=200,cookie=owner) =>
    api(cookie,'accounting/professional',{kind,code,version,values},status);
  const first = {...values,isDefault:true,taxCategory:'Local'};
  const next = {...first,name:'ضريبة أخرى',taxCategory:'Second',rows:[charge,vat]};
  await save('FIRST',first,0,403,warehouse);
  await save('FIRST',first,0,200,accountant);
  assert.equal((await state(warehouse)).professional,undefined);
  assert.deepEqual((await api(other,'state')).professional,[]);
  assert.deepEqual((await api(owner,'state?mode=demo')).professional,[]);
  await save('NEXT',{...next,taxCategory:' local '},0,400);
  await save('NEXT',{...next,name:first.name},0,400);
  await save('NEXT',{...next,disabled:true},0,400);
  assert.equal((await state()).professional[0].version,1);
  await save('NEXT',next);
  const before = (await state()).professional;
  assert.deepEqual(before.map(t => [t.code,t.version,t.isDefault]),[['FIRST',2,false],['NEXT',1,true]]);
  await save('FIRST',first,1,409);
  await save('NEXT',remove,0,409);
  assert.deepEqual((await state()).professional,before);
  const logs = await transact(db => db.prepare(
    "SELECT detail FROM audit WHERE tenant_id=? AND action='accountingSettings' ORDER BY id"
  ).all(tenant), false);
  assert(logs.some(log => log.detail===kind+':FIRST · 2'));
  await save('FIRST',{...first,name:'تعديل',isDefault:false,disabled:true},2);
  await save('NEXT',{...next,taxCategory:'Local'},1);
  await save('FIRST',first,3,400);
  assert.deepEqual(invoiceTemplates(await state()).map(t => t.ref),['NEXT']);
  const legacy = {type:'tax_template',ref:'ضريبة / 1',appliesTo:'sale',percent:'12',name:'قالب سابق'};
  await post(legacy);
  await post({...legacy,ref:'FIRST'},400);
  await save('غير موجود / 1',values,0,400);
  await save(legacy.ref,{...values,name:'إعادة تسمية'});
  const after = await state();
  assert.equal(salesTemplates(after).filter(t => t.code === legacy.ref).length,1);
  assert.equal(invoiceTemplates(after).find(t => t.ref === legacy.ref).percent,'15.00');
  assert.equal(after.events.find(e => e.ref === legacy.ref).percent,'12.00');
  await api(owner,'void',{ref:legacy.ref,reason:'قالب محرر'},400);
  await save(legacy.ref,remove,1);
  assert(!salesTemplates(await state()).some(t => t.code === legacy.ref));
  await save(legacy.ref,values,2,400);
  await post({...legacy,ref:'PUR',appliesTo:'purchase'});
  await save('PUR',values,0,400);
  const account = await api(owner,'master',{kind:'account',value:{
    name:'رسوم',code:'5201',group:'income',accountType:'Chargeable',
  }},201);
  await post({ref:'CC',type:'cost_center',name:'الإنتاج'});
  await save('LINKED',{...values,rows:[{...charge,account:'5201',center:'CC'}]});
  const dropAccount = status => api(owner,'master',{kind:'account',originalCode:'5201',
    value:{version:account.version,remove:true}},status);
  await dropAccount(400);
  await api(owner,'void',{ref:'CC',reason:'مرتبط'},400);
  const draft = await api(owner,'accounting/sales-draft',{action:'save',version:0,
    event:{date,type:'sale',ref:'DRAFT',lines:[{taxTemplate:'LINKED'}]}},201);
  await save('LINKED',remove,1,400);
  await api(owner,'accounting/sales-draft',{action:'delete',originalRef:draft.ref,version:draft.version});
  await save('LINKED',remove,1);
  await dropAccount(200);
  await api(owner,'accounting/professional',{kind:'tax-rule',code:'RULE',version:0,
    values:{name:'قاعدة',template:'NEXT'}});
  await save('NEXT',remove,2,400);
  await save('NEXT',{...next,date:'2025-01-02'},2,400);
});
