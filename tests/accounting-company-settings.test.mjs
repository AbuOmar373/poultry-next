import test from 'node:test';
import assert from 'node:assert/strict';
import {isolate} from './fixtures/isolate.mjs';
import {professionalRecord} from '../lib/professional-accounting.mjs';
import {companyLinks} from '../public/company-settings.js';
import {farmRoute} from '../public/farm-routes.js';

const start='2025-01-01';
const definition=(values,version=0)=>({kind:'company',code:'company',values,version});
const data=()=>({name:'مزرعة',start,professional:[],locations:[{code:'MAIN'}],customAccounts:[],events:[]});

test('شركة واحدة بعملة تقارير ثابتة وتحقق من الفرع والاختصار والتواريخ ومدخلات الاتصال',()=>{
  const farm=data();
  const save=values=>professionalRecord(definition(values,farm.professional[0]?.version),farm).record;
  const original=save({name:'شركة النخيل',currency:'KWD',dateOfIncorporation:'1998-12-01',dateOfCommencement:'1998-12-02',
    creditLimit:'19.002',monthlySalesTarget:'0.015',country:'KW',website:'https://example.org'});
  assert.equal(original.abbr,'شا');
  assert.equal(original.creditLimit,19002);
  assert.equal(original.reportingCurrency,'KWD');
  farm.professional.push(original);
  assert.equal(save({phone:'0555555555'}).monthlySalesTarget,15);
  for (const patch of [{abbr:'A'},{dateOfCommencement:'1997-01-02'},{dateOfIncorporation:'1998-02-30'},
    {currency:'AED'},{currency:'AED',creditLimit:0,monthlySalesTarget:0},{defaultWarehouse:'OTHER'},{reportingCurrency:'USD'},{website:'javascript:1'},
    {country:'NOT_A_COUNTRY'},{parentCompany:'OTHER'},{isGroup:true},{branches:[]},{defaultBranch:'UNKNOWN'},
    {defaultBankAccount:'406'},{enableProvisionalAccountingForNonStockItems:true},{enableStockDeliveredButNotBilled:true},
    {bookAdvancePaymentsInSeparatePartyAccount:true},{creditLimit:'1.0001'}])
    assert.throws(()=>save(patch),undefined,JSON.stringify(patch));
  assert.throws(()=>professionalRecord({...definition({name:'B'}),code:'other'},farm));
  const branch={action:'saveBranch',code:'A',name:'الفرع الأول',primary:true};
  assert.throws(()=>save({...branch,disabled:true}));
  assert.throws(()=>save({...branch,center:'OTHER'}));
  farm.professional[0]=save(branch);
  assert.equal(farm.professional[0].defaultBranch,'A');
  assert.throws(()=>save(branch));
  assert.throws(()=>save({...branch,code:'B',original:'A'}));
  const changed=save({...branch,original:'A',primary:false,disabled:true});
  assert.equal(changed.defaultBranch,'');
  assert.equal(changed.branches[0].disabled,true);
  assert.equal(farmRoute('/accounts/settings?section=company&coTab=branches').params.get('desk'),'professional');
  for (const value of ['?section=company&coTab=invalid','?section=fiscal-year&coTab=accounts'])
    assert(!farmRoute('/accounts/settings'+value).params.has('coTab'));
});

test('حفظ القوالب والإعدادات المرتبطة معًا وحماية الإصدارات والأدوار ومنع التغيير الرجعي للجرد',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  let cookie='';
  async function api(path,body,status=200) {
    const result=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}));
    const json=await result.json();
    assert.equal(result.status,status,path+' '+JSON.stringify(json).slice(0,200));
    if (result.headers.has('set-cookie')) cookie=result.headers.get('set-cookie').split(';')[0];
    return json;
  }
  const password='Temporary-owner-123';
  const owner='company-defaults';
  const post=(event,status=201)=>api('event',{event:{date:start,...event}},status);
  const setup=(values,version,status)=>api('accounting/professional',definition(values,version),status);
  const state=()=>api('state?month=2025-01');
  await api('register',{tenant:owner,username:'owner',name:'المالك',farmName:'الضيعة',email:'owner@example.test',password},201);
  await api('settings',{start,name:'الضيعة'});
  await post({type:'cost_center',ref:'CC',name:'إنتاج'});
  await post({type:'finance_book',ref:'BOOK',name:'عام'});
  await post({type:'payment_term',ref:'NET7',days:7,name:'أسبوع'});
  const versions=companyLinks(await state()).versions;
  await setup({name:'النخيل',costCenter:'CC',defaultFinanceBook:'BOOK',saleTerm:'NET7',purchaseTerm:'NET7',
    exceptionRole:'owner',versions},0);
  const links=companyLinks(await state());
  assert.deepEqual([links.costCenter,links.defaultFinanceBook,links.saleTerm,links.purchaseTerm,links.exceptionRole],
    ['CC','BOOK','NET7','NET7','owner']);
  await setup({costCenter:'',versions},1,409);
  const taxes={action:'createTaxes',date:start,rate:'15'};
  await setup(taxes,1);
  await setup(taxes,2,400);
  await setup({...taxes,rate:'5'},2);
  const templates=(await state()).professional.filter(row=>row.kind.endsWith('-tax-template'));
  assert.equal(templates.length,6);
  assert.deepEqual(templates.filter(r=>r.isDefault).map(t=>t.rows[0].rate),['15','15']);
  await setup({enablePerpetualInventory:false,periodicFrom:start,versions:links.versions},3);
  const current=await state();
  assert.equal(current.accountingSettings.periodicFrom,start);
  await post({type:'purchase',ref:'B',item:'F01',location:'MAIN',party:'P',price:'5',qty:'1'});
  await setup({enablePerpetualInventory:true,versions:companyLinks(current).versions},4,400);
  assert.equal((await state()).professional.find(r=>r.kind==='company').version,4);
  await api('users',{name:'محاسب',username:'finance',role:'accountant',password},201);
  cookie='';
  await api('login',{username:'finance',tenant:owner,password});
  await setup({action:'createTaxes',date:start,rate:'10'},4,403);
  await setup({action:'saveBranch',code:'B',name:'البعيد'},4,403);
});
