import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';

const start='2025-01-01',date='2025-01-20';
const path='accounting/payment-entry';
const preview = refs=>({action:'previewPayables',date,refs});
const confirm = (refs,{token})=>({action:'draftPayables',date,refs,token});
const identity = ({ref,version})=>({originalRef:ref,version});
const purchase = (ref,party='First',fields={})=>({type:'purchase',item:'F01',qty:'1',price:'10',
  location:'MAIN',ref,party,...fields});

async function setup(tenant) {
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  const password='Temporary-owner-123';
  async function api(cookie,url,body,status=200) {
    const result=await handle(new Request(origin+'/api/'+url,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const data=await result.json();
    assert.equal(result.status,status,url+' '+JSON.stringify(data).slice(0,200));
    return result.headers.get('set-cookie')?.split(';')[0] ?? data;
  }
  const owner=await api('','register',{tenant,username:'owner',password,name:'مالك',
    email:tenant+'@example.test',farmName:tenant},201);
  const request=(url,body,status)=>api(owner,url,body,status);
  const command=(body,status)=>request(path,body,status);
  const state=()=>request('state?month=2025-01');
  const post=event=>request('event',{event:{date:start,...event}},201);
  await request('settings',{start,name:'بيّاض'});
  await post({type:'open_cash',amount:'1000',ref:'CAP'});
  return {request,api,post,state,command,password};
}

test('مسودات السداد الجماعية من الذمم الدائنة',async t=>{
  await isolate(t);
  await t.test('يُستبعد غير المستحق والمعلّق ويُجمع المورد مع إزالة تكرار الأقساط دون ترحيل',async()=>{
    const {post,request,state,command}=await setup('apdraftgroup');
    for (const ref of ['PO1','PO2','PAID','HOLD']) await post(purchase(ref));
    await post(purchase('LATE','First',{date:'2025-01-30'}));
    await post(purchase('PO3','Second'));
    await post({type:'pay',ref:'PAY',invoice:'PAID',amount:'10',cashAccount:'111'});
    await post({type:'pay',ref:'PART',invoice:'PO1',amount:'3.33',cashAccount:'111'});
    await request('accounting/purchase-hold',{action:'hold',invoices:['HOLD']});
    const refs=['PO1','PO1','PO2','PO3','PAID','HOLD','MISSING','LATE'];
    const before=await state();
    const plan=await command(preview(refs));
    assert.deepEqual(plan.groups.map(g=>[g.supplier,g.account,g.refs,g.outstanding,g.amount,g.paymentAmount]),[
      ['First','211',['PO1','PO2'],1667,1667,1667],['Second','211',['PO3'],1000,1000,1000],
    ]);
    assert.deepEqual(Object.fromEntries(plan.excluded.map(e=>[e.ref,e.reason])),
      {PAID:'paid',HOLD:'hold',MISSING:'unavailable',LATE:'date'});
    assert.equal((await state()).paymentDrafts.length,0);
    const requestBody={...confirm(refs,plan),event:{type:'receive',amount:'9999',party:'Wrong'}};
    const results=await Promise.all([command(requestBody),command(requestBody)]);
    assert.deepEqual(results.map(d=>d.alreadySaved).sort(),[false,true]);
    assert.deepEqual(results[0].refs,results[1].refs);
    assert.equal(results[0].count,2);
    const after=await state();
    assert.deepEqual(after.balances,before.balances);
    assert.deepEqual(after.invoices,before.invoices);
    assert.deepEqual(after.paymentEntries,[]);
    assert.equal(after.paymentDrafts.length,2);
    const [a,b]=after.paymentDrafts;
    assert.equal(a.partyRef,'PO1');
    assert.equal(a.type,'pay');
    assert.equal(a.amount,'16.67');
    assert.equal(a.cashAccount,'111');
    assert.deepEqual(a.entries,[{invoice:'PO1',amount:'6.67'},{invoice:'PO2',amount:'10.00'}]);
    assert.deepEqual((await command(preview(['PO1']))).excluded,[{ref:'PO1',reason:'draft'}]);
    await command({action:'submit',drafts:[identity(a),identity(b)]});
    const posted=await state();
    assert.deepEqual(posted.paymentDrafts,[]);
    assert.equal(posted.paymentEntries.length,2);
    for (const bill of posted.invoices.filter(i=>i.ref.startsWith('PO'))) assert.equal(bill.balance,0);
    await command(requestBody,409);
  });
  await t.test('يعيد الخادم فحص الأرصدة والتعليق ويرفض تغير الاختيارات أو المسودات بين المعاينة والتأكيد',async()=>{
    const {post,command,state,request}=await setup('apdraftchanged');
    await post(purchase('A'));
    await post(purchase('B','Second'));
    const refs=['A','B'];
    const first=await command(preview(refs));
    await command(confirm(['A'],first),409);
    await post({type:'pay',ref:'POSTED',invoice:'B',amount:'4',cashAccount:'111',date:'2025-01-27'});
    await command(confirm(refs,first),409);
    const second=await command(preview(refs));
    assert.equal(second.groups[1].amount,600);
    await request('accounting/purchase-hold',{action:'hold',invoices:['A']});
    await command(confirm(refs,second),409);
    assert.deepEqual((await state()).paymentDrafts,[]);
    const third=await command(preview(refs));
    await command(confirm(refs,third));
    const [draft]=(await state()).paymentDrafts;
    await command({action:'save',...identity(draft),event:{...draft,note:'changed'}});
    await command(confirm(refs,third),409);
    assert.equal((await state()).paymentDrafts.length,1);
  });
  await t.test('يفصل العملة الأجنبية ويحفظ وحدات الفاتورة الثلاث وسعر السداد الصحيح بعد تغير الصرف',async()=>{
    const {post,command,state}=await setup('apdraftfx');
    await post({type:'fx_account',ref:'KWD',fxName:'دينار',currency:'KWD',precision:'3'});
    await post({type:'fx_rate',ref:'Q',currency:'KWD',fxRate:'12.5',purpose:'market'});
    await post(purchase('A'));
    await post(purchase('B','First',{price:'1.201',invoiceRateRef:'Q'}));
    await post(purchase('C','First',{price:'1.201',invoiceRateRef:'Q'}));
    await post({type:'fx_rate',ref:'Q2',currency:'KWD',fxRate:'13',purpose:'buy',date:'2025-01-10'});
    await post({type:'fx_rate',ref:'SELL',currency:'KWD',fxRate:'15',purpose:'sell',date:'2025-01-11'});
    await post({type:'fx_rate',ref:'NEXT',currency:'KWD',fxRate:'14',purpose:'market',date:'2025-01-21'});
    const refs=['A','B','C'];
    const plan=await command(preview(refs));
    assert.deepEqual(plan.groups.map(g=>[g.currency,g.precision,g.amount,g.outstanding,g.paymentAmount]),[
      ['SAR',2,1000,1000,1000],['KWD',3,2402,3002,3122],
    ]);
    await command(confirm(refs,plan));
    const [,foreign]=(await state()).paymentDrafts;
    assert.equal(foreign.amount,'31.22');
    assert.equal(foreign.settlementRateRef,'Q2');
    assert.deepEqual(foreign.entries,[{invoice:'B',amount:'1.201'},{invoice:'C',amount:'1.201'}]);
    await command({action:'submit',...identity(foreign)},201);
    const posted=await state();
    assert.deepEqual(posted.invoices.filter(i=>i.foreign).map(i=>i.foreign.balance),[0,0]);
    assert.equal(posted.collections.advances.length,0);
  });
  await t.test('تحترم المعاينة صلاحيات المحاسبة ويستعيد فشل آخر مسودة المعاملة بأكملها',async()=>{
    const tenant='apdraftpermissions';
    const {post,request,api,state,password,command}=await setup(tenant);
    await post(purchase('A'));
    await post(purchase('B','Second'));
    const refs=['A','B'];
    const plan=await command(preview(refs));
    await request('users',{role:'warehouse',username:'store',name:'المخزن',password},201);
    const limited=await api('','login',{tenant,username:'store',password});
    for (const body of [preview(refs),confirm(refs,plan)]) await api(limited,path,body,403);
    for (const ids of [[],[{}],[''],Array.from({length:101},(_,n)=>String(n))]) await command(preview(ids),400);
    await command({...confirm(refs,plan),token:''},400);
    const mismatch=await command(preview(['CAP']));
    await command(confirm(['CAP'],mismatch),400);
    const reserved='AP-20250120-'+plan.token.slice(0,16)+'-2';
    await request('accounting/purchase-draft',{action:'save',version:0,event:{type:'purchase',ref:reserved,date}},201);
    await command(confirm(refs,plan),400);
    assert.deepEqual((await state()).paymentDrafts,[]);
  });
  await t.test('يستبعد السعر المتقادم بحسب سياسة المزرعة ويأخذ طريقة الدفع السارية في تاريخ المسودة',async()=>{
    const {post,command,request,state}=await setup('apdraftpolicy');
    await post({type:'fx_account',ref:'USD',fxName:'دولار',currency:'USD',precision:'2'});
    await post({type:'fx_rate',ref:'OLD',currency:'USD',fxRate:'3.7',purpose:'market'});
    await post(purchase('B','First',{invoiceRateRef:'OLD'}));
    await post({type:'payment_mode',ref:'BANK',modeType:'bank',name:'بنك'});
    const refs=['B'];
    const initial=await command(preview(refs));
    await request('accounting/professional',{kind:'policy',code:'policy',version:0,
      values:{enforceFreshRates:true,staleDays:2,paymentMode:'BANK'}});
    await command(confirm(refs,initial),409);
    assert.deepEqual((await command(preview(refs))).excluded,[{ref:'B',reason:'rate'}]);
    await post({type:'fx_rate',ref:'NEW',currency:'USD',fxRate:'3.75',purpose:'buy',date:'2025-01-19'});
    await command(confirm(refs,await command(preview(refs))));
    const [draft]=(await state()).paymentDrafts;
    assert.equal(draft.paymentMode,'BANK');
    assert.equal(draft.settlementRateRef,'NEW');
    await command({action:'submit',...identity(draft)},400);
    assert.equal((await state()).paymentDrafts.length,1);
  });
});
