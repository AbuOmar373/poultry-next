import assert from 'node:assert/strict';
import test from 'node:test';
import { createAccounts } from '../app/accounts/_client/accounts.js';
import { salesRequest } from '../app/accounts/_components/invoices/sales-forms.js';
import { isolate } from './fixtures/isolate.mjs';

const form = entries => ({ id:'acc-sales-receivable', dataset:{}, salesRows:entries });

test('يحتفظ حفظ بيانات الذمم بمسار التقرير وفلاتره ويحدّث بيانات المزرعة فقط', async () => {
  const path='/accounts/receivables?desk=professional&party=client&account=112&status=partial';
  const model={page:'accounts',month:'2025-02',mode:'live',accountingPath:path};
  const calls=[];
  const accounts=createAccounts({model,i18n:{tr:String},format:{},widgets:{},fields:{},permissions:{},http:{},
    shell:{},routing:{},workspace:{refresh:async()=>calls.push('refresh')}});
  const entries=[{ref:'SALE',version:5}];
  const metadata={customerGroup:'مطاعم',territory:'الوسطى',salesPerson:'',salesPartner:'شريك'};
  await accounts.submitAccounting({...form(entries),closest:()=>({close:()=>calls.push('close')})},metadata,
    async (route,body)=>{
      assert.equal(route,'accounting/sales-organize');
      assert.deepEqual(body,{entries,...metadata});
      calls.push('save');
      return {count:1};
    },()=>calls.push('saved'));
  assert.deepEqual(calls,['save','close','refresh','saved']);
  assert.equal(model.accountingPath,path);
  assert.equal(model.month,'2025-02');
});

test('تُحفظ تصنيفات الذمم وتعديلات المندوب والشريك بمعزل عن المبالغ وإشعارات التسليم', async t => {
  await isolate(t);
  const { handle }=await import('../lib/server.mjs');
  const origin='http://localhost:3000',date='2025-02-01';
  let cookie='';
  async function api(path,body,status=200) {
    const res=await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const data=await res.json();
    assert.equal(res.status,status,path+' '+JSON.stringify(data).slice(0,200));
    if (res.headers.has('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0];
    return data;
  }
  await api('register',{tenant:'ar-groups',farmName:'المزرعة',username:'owner',name:'مالك',
    email:'ar-groups@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{start:'2025-01-01',name:'المزرعة'});
  const item={date,location:'MAIN',item:'F01',qty:'1',price:'10'};
  await api('event',{event:{...item,type:'purchase',ref:'P',qty:'4',party:'مورد'}},201);
  for (const ref of ['A','B'])
    await api('event',{event:{...item,type:'sale',product:'item',ref,party:'عميل'}},201);
  await api('accounting/sales-delivery',{ref:'DN',date,invoices:['A','B']},201);
  const snapshot=()=>api('state?month=2025-02');
  const before=await snapshot();
  const organize='accounting/sales-organize';
  const entries=[{ref:'A',version:0},{ref:'B',version:0}];
  const metadata={territory:'الوسطى',customerGroup:'مطاعم',salesPerson:'  مندوب  ',salesPartner:'شركة'};
  for (const bad of [{salesPerson:null},{salesPartner:[]},{customerGroup:'س'.repeat(121)},{territory:'أ\nب'}])
    await api(organize,{entries,...metadata,...bad},400);
  await api('accounting/purchase-organize',{entries:[{ref:'P',version:0}],...metadata,tags:'A'},400);
  await api(organize+'?mode=demo',{entries,...metadata},400);
  await api(organize,{entries,...metadata,tags:'محلي'},200);
  const saved=await snapshot();
  const byRef=(state,ref)=>state.salesOrganization.find(row=>row.ref===ref);
  const version=ref=>({ref,version:byRef(saved,ref).version});
  assert.equal(byRef(saved,'A').salesPerson,'مندوب');
  await api(organize,{entries:[version('A'),entries[1]],salesPartner:'تعارض'},409);
  assert.deepEqual((await snapshot()).salesOrganization,saved.salesOrganization);
  const batch=[version('A'),version('B')];
  const [route,patch]=salesRequest(form(batch),{customerGroup:'',territory:'الغربية',salesPerson:' ',salesPartner:''});
  assert.deepEqual(patch,{entries:batch,territory:'الغربية'});
  await api(route,patch);
  const edited=await snapshot();
  for (const ref of ['A','B']) {
    const row=byRef(edited,ref);
    assert.equal(row.customerGroup,'مطاعم');
    assert.equal(row.territory,'الغربية');
    assert.equal(row.salesPartner,'شركة');
    assert.equal(row.tags,'محلي');
  }
  await api(organize,{entries:[{ref:'A',version:byRef(edited,'A').version}],salesPartner:''});
  const last=await snapshot();
  assert.equal(byRef(last,'A').salesPartner,'');
  assert.equal(byRef(last,'B').salesPartner,'شركة');
  for (const key of ['journal','invoices','salesDeliveries','events','trial']) assert.deepEqual(last[key],before[key],key);
});
