import assert from 'node:assert/strict';
import test from 'node:test';
import { createAccounts } from '../app/accounts/_client/accounts.js';
import { salesRequest } from '../app/accounts/_components/invoices/sales-forms.js';
import { deliveryDialog } from '../app/accounts/_components/invoices/sales-details.js';
import { salesPreferences, salesRegister, exportSales } from '../app/accounts/_components/invoices/sales-register.js';
import { isolate } from './fixtures/isolate.mjs';

const form = entries => ({id:'acc-sales-payable',dataset:{purchase:'yes'},salesRows:entries});
const organize = 'accounting/purchase-organize';

test('يحفظ تقرير الذمم الدائنة مجموعة الموردين دون الانتقال من التقرير أو فقدان الفلاتر',async()=>{
  const path='/accounts/payables?desk=professional&account=211&status=partial';
  const model={page:'accounts',mode:'demo',month:'2025-02',accountingPath:path};
  const calls=[];
  const accounts=createAccounts({model,i18n:{tr:String},format:{},widgets:{},fields:{},permissions:{},http:{},
    shell:{},routing:{},workspace:{refresh:async()=>calls.push('refresh')}});
  const entries=[{ref:'P1',version:2}],supplierGroup='توريد / محلي';
  await accounts.submitAccounting({...form(entries),closest:()=>({close:()=>calls.push('close')})},
    {supplierGroup,customerGroup:'خاص بالمبيعات'},async (path,body)=>{
      assert.equal(path,organize);
      assert.deepEqual(body,{entries,supplierGroup});
      calls.push('save');
      return {count:1};
    },()=>calls.push('saved'));
  assert.deepEqual(calls,['save','close','refresh','saved']);
  assert.equal(model.accountingPath,path);
  assert.equal(model.month,'2025-02');
  assert.throws(()=>salesRequest({...form(entries),dataset:{}},{supplierGroup}));
});

test('معاينة إشعار الاستلام من الذمم الدائنة للطباعة ولا تعرض إلغاء الاستلام',()=>{
  const state={name:'مزرعة',items:[{code:'F01',name:'علف',unit:'kg'}],
    events:[{ref:'P',type:'purchase',item:'F01',location:'MAIN',qty:2}],
    purchaseReceipts:[{ref:'PR',date:'2025-01-10',invoices:['P'],party:'المورد'}]};
  let html;
  const ctx={state,tr:String,E:String,sales:{purchase:true},view:'payables',list:JSON.stringify,
    table:(_,rows)=>JSON.stringify(rows),btn:(_,action)=>action,dialog:(_,ref,content)=>{html=content;}};
  deliveryDialog(ctx,'delivery-view','PR');
  assert.match(html,/إشعار الاستلام/);
  assert.match(html,/علف/);
  assert.match(html,/acc-print/);
  assert.doesNotMatch(html,/acc-sales-delivery-cancel/);
  deliveryDialog({...ctx,view:'purchase-invoices'},'delivery-view','PR');
  assert.match(html,/acc-sales-delivery-cancel/);
});

test('تنعزل مجموعات الموردين عن المبيعات وتحفظ في المسودة وعبر إعادة الترقيم والتعليق', async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000',date='2025-02-01';
  async function api(cookie,path,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const data=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(data).slice(0,200));
    return response.headers.get('set-cookie')?.split(';')[0] ?? data;
  }
  const tenant='ap-groups',password='Temporary-owner-123';
  const owner=await api('','register',{tenant,farmName:'المزرعة',username:'owner',name:'مالك',
    email:'ap-groups@example.test',password},201);
  await api(owner,'settings',{start:'2025-01-01',name:'المزرعة'});
  await api(owner,'users',{username:'store',name:'مخزن',role:'warehouse',password},201);
  const worker=await api('','login',{tenant,username:'store',password});
  const state=()=>api(owner,'state?month=2025-02');
  const purchase=ref=>({type:'purchase',ref,party:'مورد',date,lines:[{item:'F01',location:'MAIN',qty:'1',price:'25'}]});
  const draft='accounting/purchase-draft';
  const saved=await api(owner,draft,{action:'save',version:0,event:purchase('D')},201);
  await api(owner,'event',{event:purchase('P1')},201);
  await api(owner,'accounting/purchase-hold',{action:'hold',invoices:['P1'],reason:'مراجعة الاستلام'});
  const previous=await state();
  const entries=['D','P1'].map(ref=>({ref,version:0}));
  const payload={entries,supplierGroup:'  أعلاف/محلي ',assignee:'owner',tags:'مراجعة'};
  for (const supplierGroup of [null,1,[],{},'أ'.repeat(121),'أ\nب','أ / / ب','/ب','أ/'])
    await api(owner,organize,{...payload,supplierGroup},400);
  await api(worker,organize,payload,403);
  await api(owner,organize+'?mode=demo',payload,400);
  await api(owner,'accounting/sales-organize',payload,400);
  await api(owner,organize,{...payload,customerGroup:'بيع'},400);
  const one={entries:[entries[0]],supplierTaxId:'VAT-D'};
  for (const supplierTaxId of [null,4,{},'a'.repeat(33),'a\nb'])
    await api(owner,organize,{...one,supplierTaxId},400);
  await api(owner,organize,{...payload,supplierTaxId:'VAT-X'},400);
  await api(owner,'accounting/sales-organize',one,400);
  await api(owner,organize,payload);
  const assigned=await state();
  for (const key of ['journal','invoices','purchaseHolds','purchaseDrafts','trial','events'])
    assert.deepEqual(assigned[key],previous[key],key);
  assert.equal(assigned.purchaseOrganization.length,2);
  const current=assigned.purchaseOrganization.map(({ref,version})=>({ref,version}));
  assert(assigned.purchaseOrganization.every(o=>o.supplierGroup==='أعلاف / محلي' && o.assignee==='owner'));
  assert.equal(assigned.salesOrganization.length,0);
  await api(owner,organize,{entries:[current[0],{...current[1],version:0}],supplierGroup:'قديم'},409);
  assert.deepEqual((await state()).purchaseOrganization,assigned.purchaseOrganization);
  await api(owner,organize,{...one,entries:current.filter(e=>e.ref==='D')});
  const renamed=await api(owner,draft,{action:'save',version:saved.version,originalRef:'D',event:purchase('P2')});
  await api(owner,draft,{action:'submit',version:renamed.version,originalRef:'P2'},201);
  const entriesToEdit=current.filter(e=>e.ref==='P1');
  const [path,patch]=salesRequest(form(entriesToEdit),{supplierGroup:'',supplierTaxId:' VAT-77 '});
  await api(owner,path,patch);
  const final=await state();
  const group=ref=>final.purchaseOrganization.find(o=>o.ref===ref);
  assert.equal(group('D'),undefined);
  assert.equal(group('P1').supplierGroup,'');
  assert.equal(group('P1').tags,'مراجعة');
  assert.equal(group('P1').supplierTaxId,'VAT-77');
  assert.equal(group('P2').supplierTaxId,'VAT-D');
  assert.equal(group('P2').supplierGroup,'أعلاف / محلي');
  assert.deepEqual(final.purchaseHolds,previous.purchaseHolds);
  const ctx={state:final,tr:String,TYPE:{},today:()=>date,month:'2025-02',view:'purchase-invoices',
    params:new URLSearchParams(),sales:{...salesPreferences(true),supplierGroup:'محلي'},
    csv:(_,heads,rows)=>rows[0][heads.indexOf('مجموعة الموردين')]};
  const report=salesRegister(ctx);
  assert.deepEqual(report.rows.map(row=>row.ref),['P2']);
  assert.equal(exportSales(ctx,report),'أعلاف / محلي');
});
