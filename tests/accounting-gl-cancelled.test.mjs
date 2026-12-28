import test from 'node:test';
import assert from 'node:assert/strict';
import {isolate} from './fixtures/isolate.mjs';
import {readCancelledLedger} from '../lib/cancelled-ledger.mjs';
import {today} from '../lib/engine.mjs';

const start='2025-01-01', date='2025-02-01';

test('تعرض القيود الملغاة القديمة عند وجود بنود دفترية محفوظة بعملة معروفة فقط',()=>{
  const header={ref:'OLD',type:'journal',baseCurrency:'KWD',basePrecision:3,signature:'internal'};
  const data={baseCurrency:'KWD',basePrecision:3,customAccounts:[],journalEntries:[header]};
  const raw={type:'journal',ref:'OLD',date,note:'قيد قديم',lines:[
    {account:'111',debit:'1.234',credit:'0'},{account:'301',debit:'0',credit:'1.234'},
  ]};
  const records=[{payload:JSON.stringify(raw),void_reason:'تصحيح'},
    {payload:JSON.stringify({...raw,ref:'UNKNOWN'})},{payload:JSON.stringify({type:'purchase',ref:'P'})}];
  const rows=readCancelledLedger(data,records,String);
  assert.equal(rows.length,1);
  assert.equal(rows[0].lines[1].credit,1234);
  assert.equal(rows[0].voidReason,'تصحيح');
  assert.equal(rows[0].event.signature,undefined);
  assert.deepEqual(readCancelledLedger({...data,baseCurrency:'JOD'},records,String),[]);
});

test('أرشيف حركات الأستاذ الملغاة يطابق أصل القيد ويستقل عن الأرصدة والصلاحيات والفترة والمزرعة',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000', password='Temporary-owner-123';
  let owner;
  async function api(url,body,status=200,cookie=owner) {
    const response=await handle(new Request(origin+'/api/'+url,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie || '',Origin:origin,'Content-Type':'application/json','X-Farm-Language':'ar'},
    }));
    const value=await response.json();
    assert.equal(response.status,status,url+' '+JSON.stringify(value).slice(0,200));
    return response.headers.get('set-cookie')?.split(';')[0] ?? value;
  }
  const register=tenant=>api('register',{tenant,username:'owner',farmName:tenant,name:'المالك',
    email:tenant+'@example.test',password},201,'');
  const tenant='glcancel';
  owner=await register(tenant);
  await api('settings',{start,name:'اختبار'});
  const state=(cookie,month='2025-02')=>api('state?month='+month,undefined,200,cookie);
  const post=event=>api('event',{event:{date,...event}},201);
  const cancel=(ref,status)=>api('void',{ref,reason:'تصحيح القيد'},status);
  await post({type:'purchase',ref:'P',item:'F01',location:'MAIN',qty:'5',price:'10',party:'المورد',supplierBill:'P-5'});
  await post({type:'sale',product:'item',ref:'S',item:'F01',location:'MAIN',qty:'1',price:'20',party:'العميل',taxRate:'15'});
  await api('accounting/payment-entry',{action:'submit',version:0,event:{
    type:'receive',ref:'PAY',party:'العميل',date,cashAccount:'111',amount:'5',entries:[{invoice:'S',amount:'5'}],
  }},201);
  await post({type:'fx_account',ref:'KWD',fxName:'دينار',currency:'KWD',precision:'3'});
  await post({type:'fx_rate',ref:'Q',currency:'KWD',fxRate:'12.5',purpose:'market'});
  const account=await api('master',{kind:'account',value:{code:'595',group:'expense',name:'النقل'}},201);
  await api('accounting/journal-entry',{action:'submit',version:0,event:{
    type:'journal',ref:'J',date,note:'مجموعة',voucherType:'cash',lines:[
      {account:'111',debit:'1.203',rateRef:'Q'},{account:'111',debit:'2'},
      {account:'595',debit:'5'},{account:'301',credit:'22.04'},
    ],
  }},201);
  const before=await state();
  assert.deepEqual(before.cancelledLedger,[]);
  await cancel('S',400);
  assert.deepEqual((await state()).cancelledLedger,[]);
  await api('accounting/payment-entry',{action:'cancel',refs:['PAY'],reason:'تصحيح'});
  await cancel('S');
  await cancel('P');
  await cancel('J');
  await cancel('Q');
  const edit=(value,status)=>api('master',{kind:'account',originalCode:'595',value:{version:account.version,...value}},status);
  await edit({remove:true},400);
  await edit({name:'نقل الطيور'});
  const after=await state();
  assert.equal(after.balances['111'],0);
  assert.deepEqual(after.journal,[]);
  const rows=after.cancelledLedger;
  assert.equal(rows.length,before.journal.length);
  for (const ref of ['P','S','PAY','J']) {
    const matches=rows.filter(entry=>entry.ref===ref);
    assert(matches.length);
    assert(matches.every(r=>r.cancelled && r.event.voided && r.voidReason && !r.event.signature));
    assert.deepEqual(matches.map(r=>r.lines),before.journal.filter(j=>j.ref===ref).map(r=>r.lines));
  }
  assert.equal(rows.find(r=>r.ref==='P').event.supplierBill,'P-5');
  assert.equal(rows.find(r=>r.ref==='PAY').invoice.ref,'S');
  assert.equal(rows.find(r=>r.ref==='J').event.lines[0].fxRate,'12.5');
  assert.equal(rows.find(r=>r.ref==='J').lines[1].lineNo,2);
  assert.equal(rows.find(r=>r.ref==='J').accountNames['595'],'النقل');
  assert.equal(after.accounts['595'][0],'نقل الطيور');
  assert.deepEqual((await state(owner,'2025-01')).cancelledLedger,[]);
  assert.deepEqual((await api('state?mode=demo&month='+today().slice(0,7))).cancelledLedger,[]);
  await api('users',{username:'warehouse',name:'المخزن',role:'warehouse',password},201);
  const staff=await api('login',{tenant,username:'warehouse',password},200,'');
  assert.equal((await state(staff)).cancelledLedger,undefined);
  const other=await register('othergl');
  await api('settings',{start,name:'أخرى'},200,other);
  assert.deepEqual((await state(other)).cancelledLedger,[]);
});
