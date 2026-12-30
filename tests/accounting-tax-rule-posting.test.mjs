import assert from 'node:assert/strict';
import test from 'node:test';
import { FarmError, normalizeEvent } from '../lib/engine.mjs';
import { prepareProfessionalEvent, snapshotProfessional } from '../lib/professional-accounting.mjs';
import { isolate } from './fixtures/isolate.mjs';

const date='2025-01-01';
const address={
  billingCity:'الرياض',billingCounty:'الملز',billingState:'الوسطى',billingZipcode:'01234',billingCountry:'SA',
  shippingCity:'الخرج',shippingCounty:'السلمية',shippingState:'الرياض',shippingZipcode:'02345',shippingCountry:'SA',
};
const metadata={...address,taxCategory:'محلي',useForShoppingCart:'no'};
const item={item:'F01',location:'MAIN',qty:'1',price:'100'};
const po={type:'purchase',date,ref:'IN',party:'مورد',supplierGroup:'محلي / أعلاف',...metadata};

test('يحفظ عنوان الفاتورة وفئتها ويمنع تمرير القاعدة من العميل',()=>{
  const single={...po,...item};
  const data={professional:[],events:[]};
  for (const entry of [single,{...po,lines:[item]}]) {
    const row=normalizeEvent(entry);
    for (const key of Object.keys(metadata)) assert.equal(row[key],metadata[key]);
    assert.equal(row.supplierGroup,po.supplierGroup);
    for (const invalid of [{customerGroup:'عملاء'},{supplierGroup:'محلي / / أعلاف'},{billingZipcode:12345},{shippingCountry:'X'.repeat(121)},
      {taxCategory:'Y'.repeat(161)},{useForShoppingCart:'x'},{useForShoppingCart:true},{taxRule:'fake'}])
      assert.throws(()=>prepareProfessionalEvent({...entry,...invalid},data),FarmError);
  }
  assert.throws(()=>prepareProfessionalEvent({...po,lines:[{...item,taxRule:'fake'}]},data),FarmError);
  assert.equal(normalizeEvent({...single,useForShoppingCart:''}).useForShoppingCart,undefined);
});

test('تستعيد إعادة المحاولة قواعد البنود الأصلية بترتيبها بعد تغيير التخصيص',()=>{
  const base={kind:'tax-rule',version:1,appliesTo:'purchase',taxCategory:'محلي',useForShoppingCart:false,priority:1};
  const data={customAccounts:[],events:['A','B'].map((ref,i)=>({
    ref,type:'tax_template',appliesTo:'purchase',name:ref,date,percent:i?'10':'5',
  })),professional:[{...base,code:'RA',name:'عامة',template:'A'},
    {...base,code:'RB',name:'خاصة',item:'F01',template:'B'}]};
  const raw={...po,lines:[item,{...item,item:'F02'},item]};
  const prepared=prepareProfessionalEvent(raw,data);
  const e=normalizeEvent(prepared.event);
  snapshotProfessional(e,data,prepared.defaulted);
  assert.deepEqual(e.lines.map(line=>line.taxRule),['RB','RA','RB']);
  assert.deepEqual(e.postedTaxRules.map(rule=>rule.code),['RB','RA']);
  data.professional=[];
  const retry=prepareProfessionalEvent(raw,data,e);
  assert.deepEqual(normalizeEvent(retry.event),normalizeEvent(e));
  assert(!raw.lines[0].taxRule);
});

test('ترحيل قاعدة الضريبة للمسودات والفواتير السريعة يحفظ الإصدار ويعزل بيانات الفوترة',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  let owner='';
  async function api(path,body,status=200,cookie=owner) {
    const res=await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const result=await res.json();
    assert.equal(res.status,status,path+' '+JSON.stringify(result).slice(0,300));
    return res.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  const tenant='rule-posting',password='Temporary-owner-123';
  owner=await api('register',{tenant,username:'owner',name:'مالك',farmName:'بيّاض',
    email:tenant+'@example.test',password},201);
  await api('settings',{name:'بيّاض',start:date});
  await api('users',{username:'warehouse',name:'المستودع',role:'warehouse',password},201);
  const warehouse=await api('login',{tenant,username:'warehouse',password});
  const state=(cookie=owner)=>api('state?month=2025-01',undefined,200,cookie);
  const save=(code,values,version=0,status=200,kind='tax-rule')=>
    api('accounting/professional',{kind,code,values,version},status);
  const template=(code,account)=>save(code,{date,name:code,rows:[{account,rate:'15',
    chargeType:'On Net Total',description:'ضريبة'}]},0,200,account==='113'?'purchase-tax-template':'sales-tax-template');
  await template('BUY','113');
  await template('SELL','213');
  const filters={...metadata,useForShoppingCart:false};
  const buying={...filters,name:'داخلية',template:'BUY',supplierGroup:'محلي'};
  await save('INPUT',buying);
  const request={...po,...item,qty:'5',billingAddress:'عنوان سري',postedTaxRules:[{code:'fake'}]};
  await api('purchases',{...request,taxRule:'INPUT'},400);
  await api('purchases',request,201);
  const purchase=(await state()).events.find(e=>e.ref===po.ref);
  assert.equal(purchase.taxRule,'INPUT');
  assert.deepEqual(purchase.postedTaxRules,[{code:'INPUT',template:'BUY',version:1,name:'داخلية'}]);
  await save('INPUT',{...buying,disabled:true},1);
  assert.equal((await api('purchases',request,201)).alreadySaved,true);
  await api('purchases',{...request,billingCity:'أخرى'},400);
  await save('INPUT',{deleted:true},2,400);
  const hidden=(await state(warehouse)).events.find(e=>e.ref===po.ref);
  for (const key of [...Object.keys(metadata),'billingAddress','supplierGroup','taxRule','postedTaxRules'])
    assert.equal(hidden[key],undefined);

  // The original supplier identity is looked up in this farm, independent
  // of a translated party label provided by a client.
  const source=await save('LINK',{name:'مورد التصنيف',template:'BUY',partyRef:po.ref,party:'ترجمة'});
  assert.equal(source.party,po.party);
  await api('event',{event:{date,type:'purchase',ref:'LINKED',partyRef:po.ref,party:'ترجمة',lines:[item]}},201);
  assert.equal((await state()).events.find(e=>e.ref==='LINKED').lines[0].taxRule,'LINK');
  const redacted=(await state(warehouse)).events.find(e=>e.ref==='LINKED');
  assert.equal(redacted.lines[0].taxRule,undefined);
  assert.equal(redacted.postedTaxRules,undefined);
  const selling={...filters,name:'تجزئة',template:'SELL',customerGroup:'عملاء'};
  await save('OUTPUT',selling);
  const line={...item,taxRate:'15',taxTemplate:'SELL',taxRevision:'tax-rule/OUTPUT/1/1'};
  const sale={...metadata,date,type:'sale',ref:'OUT',party:'عميل',customerGroup:'عملاء / أفراد',lines:[line,line]};
  const draft='accounting/sales-draft';
  const create=event=>api(draft,{action:'save',version:0,event},201);
  await api(draft,{action:'save',version:0,event:{...sale,lines:[{...line,taxRule:'fake'}]}},400);
  const saved=await create(sale);
  for (const key of Object.keys(metadata)) assert.equal(saved[key],metadata[key]);
  await save('OUTPUT',{deleted:true},1,400);
  await api(draft,{action:'submit',originalRef:saved.ref,version:saved.version},201);
  await save('OUTPUT',{...selling,name:'اسم جديد',disabled:true},1);
  const posted=await state();
  const sold=posted.events.find(e=>e.ref===sale.ref);
  assert.deepEqual(sold.lines.map(l=>l.taxRule),['OUTPUT','OUTPUT']);
  assert.deepEqual(sold.postedTaxRules,[{code:'OUTPUT',version:1,template:'SELL',name:'تجزئة'}]);
  assert.equal(posted.invoices.find(i=>i.ref===sale.ref).total,23000);
  assert.equal((await api('event',{event:sale},201)).alreadySaved,true);
  await save('OUTPUT',{deleted:true},2,400);
  await template('UNUSED','213');
  await save('FREE',{name:'للاختبار',template:'UNUSED'});
  await save('UNUSED',{deleted:true},1,400,'sales-tax-template');
  await save('FREE',{deleted:true},1);
  await save('UNUSED',{deleted:true},1,200,'sales-tax-template');
});
