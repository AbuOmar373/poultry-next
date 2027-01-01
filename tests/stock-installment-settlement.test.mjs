import assert from 'node:assert/strict';
import test from 'node:test';
import {compute,normalizeEvent,settlementAllocation} from '../lib/engine.mjs';
import {installmentSettlement} from '../public/installment-settlement.js';
import {isolate} from './fixtures/isolate.mjs';
import {runMigrations} from '../lib/database.mjs';
import {stockFixture,feed,date,start} from './fixtures/stock-api.mjs';

const party='الواحة',path='accounting/payment-entry';
const term={type:'payment_term',date:start,ref:'EARLY',name:'تجزئة',installments:[
  {percent:40,days:10,discountType:'amount',discount:3,discountValidity:5},
  {percent:60,days:30,discountType:'percentage',discount:2,discountValidity:7}]};
const purchase={type:'purchase',ref:'PI',date,party,...feed,qty:10,price:10,termRef:term.ref,dueDate:'2025-02-09'};
const sale={...purchase,type:'sale',ref:'SI',product:'item'};
const receive={type:'receive',ref:'R',date:'2025-01-17',invoice:'SI',amount:60,installmentNo:2};
const pay={type:'pay',ref:'P',date:'2025-01-15',invoice:'PI',amount:40,installmentNo:1};
const wallet={type:'fx_account',ref:'US',date:start,fxName:'USD',currency:'USD',precision:2};
const quote={type:'fx_rate',ref:'Q',date:start,purpose:'market',currency:'USD',fxRate:'3.75'};
const later={...quote,ref:'L',date:'2025-01-11',fxRate:'4'};
const cash={type:'open_cash',ref:'C',date:start,amount:2000};
const list=[cash,term,purchase,sale];
const run=(events,month='2025-01')=>compute({start,mode:'live',events,name:'تجربة',barns:[],
  items:[{code:feed.item,unit:'kg',group:'feed',name:'علف'}],locations:[{code:'MAIN',name:'صومعة'}]},month);
const invoice=(s,ref='SI')=>s.invoices.find(i=>i.ref===ref);
const balances=(s,ref)=>invoice(s,ref).paymentSchedule.map(r=>r.balance);
const amounts=(s,ref)=>s.journal.find(j=>j.ref===ref).lines.map(l=>[l.account,l.debit-l.credit]);

test('يُسدّد القسط الثاني قبل الأول ويمنح الخصم حتى آخر يوم على إجمالي الفاتورة مرة واحدة',()=>{
  const result=run([...list,receive,pay]);
  assert.deepEqual(balances(result),[4000,0]);
  assert.deepEqual(balances(result,'PI'),[0,6000]);
  const sales=invoice(result);
  assert.equal(sales.nextDueDate,'2025-01-20');
  assert.deepEqual([sales.paid,sales.discounted,sales.paymentSchedule[1].netPaid],[6000,200,5800]);
  assert.deepEqual(amounts(result,'R'),[['111',5800],['112',-6000],['519',200]]);
  assert.deepEqual(amounts(result,'P'),[['211',4000],['111',-3700],['406',-300]]);
  const after=run([...list,{...receive,date:'2025-01-18'}]);
  assert.equal(invoice(after).discounted,undefined);
  assert.equal(after.records.find(r=>r.ref==='R').value,6000);
  const part=run([...list,{...receive,amount:20},{...receive,ref:'R2',amount:40}]);
  assert.deepEqual(part.installmentPayments.map(r=>r.value),[1800,4000]);
  assert.deepEqual(balances(part),[4000,0]);
  assert.throws(()=>run([...list,{...receive,amount:'60.01'}]));
  assert.throws(()=>run([...list,{...receive,installmentNo:3}]));
  assert.throws(()=>normalizeEvent({...receive,installmentNo:-1}));
  assert.throws(()=>run([...list,{...purchase,ref:'ALT',termRef:undefined},{...pay,invoice:'ALT'}]));
});

test('التوزيع التلقائي يبدأ بالأقدم ويُعاد فتح القسط عند فك الارتباط ويُرحّل النقد وحده إلى الدفعة المقدمة',()=>{
  const auto={...receive,installmentNo:undefined,amount:80,date:'2025-01-12'};
  const result=run([...list,auto]);
  assert.deepEqual(balances(result),[0,2000]);
  assert.equal(invoice(result).discounted,500);
  assert.equal(result.records.find(r=>r.ref==='R').value,7500);
  const unlink={type:'unlink_payment',date:receive.date,invoice:'SI',transactionRef:'R',ref:'UNDO',note:'تصحيح'};
  const next=run([...list,auto,unlink]);
  assert.deepEqual(balances(next),[4000,6000]);
  assert.equal(invoice(next).discounted,undefined);
  assert.equal(next.balances['519'],0);
  assert.equal(next.collections.advances[0].balance,7500);
  const match={type:'allocate_advance',date:receive.date,ref:'MATCH',transactionRef:'UNDO',invoice:'SI',installmentNo:2,amount:60};
  const matched=run([...list,auto,unlink,match]);
  assert.deepEqual(balances(matched),[4000,0]);
  assert.equal(matched.collections.advances[0].balance,1500);
  assert.throws(()=>run([...list,auto,unlink,{...match,installmentNo:1}]));
  const restored=run([...list,auto,unlink,match,{...unlink,ref:'DETACH',transactionRef:'MATCH'}]);
  assert.deepEqual(balances(restored),[4000,6000]);
});

test('تُفصل قيمة الخصم بالعملة الدفترية عن ربح الصرف والنقد ورصيد المحفظة عند السداد والفك',()=>{
  const base=[cash,term,wallet,quote,later,purchase,{...sale,invoiceRateRef:'Q'}];
  for (const fxAccount of [undefined,'US']) {
    const transaction={...receive,fxAccount,settlementRateRef:'L'};
    const result=run([...base,transaction]);
    const doc=invoice(result),row=result.fx.settlements[0];
    assert.deepEqual([row.applied,row.value,row.realized,row.amount],[22500,23200,1450,6000]);
    assert.deepEqual([doc.balance,doc.discounted,doc.foreign.discounted],[15000,750,200]);
    assert.equal(doc.paymentSchedule[1].foreign.netPaid,5800);
    assert.equal(doc.paymentSchedule[1].netPaid,21750);
    assert.equal(result.balances['519'],750);
    assert.equal(result.balances.FX2,-1450);
    if (fxAccount) assert.equal(result.fx.accounts[0].units,58000);
    const undo=run([...base,transaction,{type:'unlink_payment',ref:'UNDO',date:'2025-01-18',invoice:'SI',transactionRef:'R',note:'تصحيح'}]);
    assert.equal(undo.collections.advances[0].foreign.balance,5800);
    assert.equal(undo.balances['519'],0);
    assert.equal(undo.balances.FX2,0);
    assert.equal(invoice(undo).foreign.balance,10000);
  }
});

test('يُحتسب الاستقطاع على المقابل النقدي وتبقى قيمة الخصم مقيدة في الحساب المخصص',()=>{
  const result=run([...list,{...pay,withholdingRate:10,postedCompanyAccounts:{defaultDiscountAccount:'513'}}]);
  assert.equal(result.balances.WH1,-370);
  assert.equal(result.balances['513'],-300);
  assert.equal(result.balances['111'],200000-3330);
  assert.equal(invoice(result,'PI').balance,6000);
  const snap=settlementAllocation(result.installmentPayments[0]);
  assert.equal(snap.paymentAmount,3700);
  assert.equal(snap.paymentTax,370);
  assert.throws(()=>run([...list,{...pay,postedAllocation:snap}]));
});

async function setup(t,name) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(name);
  for (const e of list) await farm.post(e);
  return farm;
}

test('يُثبّت الخادم التوزيع ويمنع إعادة تطبيق الخصم بأثر رجعي ويحفظ استقلال القسط عند الإلغاء',async t=>{
  const {post,api,state}=await setup(t,'term-allocated');
  await post({...receive,amount:70},400);
  await post({...receive,amount:30,discounted:1000,baseDiscount:1000});
  const initial=await state();
  const event=initial.events.find(e=>e.ref==='R');
  assert.equal(event.postedAllocation.discounted,200);
  assert.equal(event.postedAllocation.paymentAmount,2800);
  assert.equal((await post({...receive,amount:30})).alreadySaved,true);
  await post({...receive,ref:'BACK',amount:10,date:'2025-01-11'},400);
  await post({...receive,ref:'R1',amount:40,installmentNo:1});
  await api('void',{ref:'R',reason:'تصحيح'});
  const s=await state();
  assert.deepEqual(balances(s),[0,6000]);
  assert.equal(invoice(s).discounted,undefined);
  assert.equal(invoice(s).paymentSchedule[0].paid,4000);
});

test('تُحفظ اختيارات المسودة ويستعمل سند الدفع التاريخ المرجعي ويطابق الصافي دون دفعة مقدمة وهمية',async t=>{
  const {api,state}=await setup(t,'term-entry');
  const event={type:'pay',date:'2025-01-22',party,ref:'PMT',cashAccount:'111',amount:'37',
    referenceNo:'TR',referenceDate:'2025-01-15',entries:[{invoice:'PI',amount:40,installmentNo:1}]};
  const saved=await api(path,{action:'save',version:0,event},201);
  assert.equal(Number(saved.entries[0].installmentNo),1);
  await api(path,{action:'submit',version:saved.version,originalRef:saved.ref},201);
  const s=await state();
  assert.deepEqual(balances(s,'PI'),[0,6000]);
  assert.equal(s.paymentEntries[0].allocatedAmount,'37.00');
  assert.equal(s.paymentEntries[0].unallocatedAmount,'0.00');
  assert.equal(s.collections.advances.length,0);
  assert.equal(s.events.find(e=>e.ref==='PMT').postedAllocation.baseDiscount,300);
  await api(path,{action:'cancel',refs:['PMT'],reason:'تصحيح'});
  assert.deepEqual(balances(await state(),'PI'),[4000,6000]);
  const preview=await api(path,{action:'previewPayables',date:'2025-01-12',refs:['PI']});
  assert.deepEqual([preview.groups[0].paymentAmount,preview.groups[0].discounted],[9500,500]);
});

test('تقتصر معاينة الخصم على الرصيد المتاح وتجمع المستحق ولا تعامل الخصم كدفعة نقدية قابلة للاسترداد',()=>{
  const before=invoice(run(list));
  assert.equal(installmentSettlement(before,{date,installmentNo:1,amount:4001}),null);
  assert.equal(installmentSettlement(before,{date,installmentNo:1,amount:4000}).net,3700);
  const after=run([...list,receive,{type:'return_item',ref:'RET',invoice:'SI',date:'2025-01-21',qty:2,note:'إرجاع'}]);
  assert.equal(invoice(after).paymentSchedule.reduce((n,r)=>n+r.paid,0),6000);
  assert.equal(invoice(after).paymentSchedule.reduce((n,r)=>n+(r.discounted ?? 0),0),200);
  assert.throws(()=>run([...list,receive,{type:'return_item',ref:'RET',invoice:'SI',date:'2025-01-21',qty:10,refundAmount:60,cashAccount:'111',note:'إرجاع'}]));
});

test('يردّ صافي النقد فقط ويعكس الخصم على حسابه الأصلي عند إعادة كامل المبيع والمشتريات',()=>{
  const back={type:'return_item',ref:'RET',invoice:'SI',date:'2025-01-21',qty:10,refundAmount:58,cashAccount:'111',note:'إرجاع'};
  for (const fx of [false,true]) {
    const base=fx?[cash,term,wallet,quote,purchase,{...sale,invoiceRateRef:'Q'}]:list;
    const result=run([...base,receive,back]);
    const doc=invoice(result);
    assert.deepEqual([doc.paid,doc.balance,doc.discounted],[0,0,undefined]);
    assert.equal(result.balances['519'],0);
    assert.equal(doc.refunded,fx?21750:5800);
    assert.ok(amounts(result,'RET').some(([a,v])=>a==='519' && v===(fx?-750:-200)));
    if (fx) assert.deepEqual([doc.foreign.refunded,doc.foreign.discounted,doc.foreign.balance],[5800,undefined,0]);
  }
  const result=run([cash,term,purchase,pay,{...back,invoice:'PI',refundAmount:37}]);
  assert.equal(result.balances['406'],0);
  assert.equal(invoice(result,'PI').refunded,3700);
  assert.deepEqual(balances(result,'PI'),[0,0]);
});


test('لا يستنفد خصم السداد بالعملة الأجنبية آخر وحدة دفترية إذا بقي رصيد مستحق',()=>{
  const foreign={precision:2,currency:'USD',balance:10000,total:10000};
  const row={...foreign,discountType:'amount',discount:'5',discountDate:date};
  const bill={foreign,balance:20,paymentSchedule:[{foreign:row}]};
  assert.equal(installmentSettlement(bill,{date,amount:9999}),null);
  assert.equal(installmentSettlement(bill,{date,amount:10000}).net,9500);
});


test('سند واحد على قسطين من نفس الفاتورة مع خصمين ومبلغ مقدم وإلغاء وتعديل ذري',async t=>{
  const {api,state}=await setup(t,'term-multi');
  const event={type:'receive',ref:'SPLIT',date:'2025-01-15',cashAccount:'111',partyRef:'SI',amount:'64.00',
    entries:[{invoice:'SI',amount:40,installmentNo:2},{invoice:'SI',amount:25,installmentNo:1}]};
  const saved=await api(path,{action:'save',version:0,event},201);
  assert.deepEqual(saved.entries.map(r=>r.installmentNo),['2','1']);
  const request={action:'submit',version:saved.version,originalRef:saved.ref};
  const result=await api(path,request,201);
  assert.deepEqual(result.refs,['SPLIT','SPLIT-2','SPLIT-3']);
  const posted=await state(),voucher=posted.paymentEntries[0];
  assert.equal(posted.paymentEntries.length,1);
  assert.equal(voucher.allocatedAmount,'60.00');
  assert.equal(voucher.unallocatedAmount,'4.00');
  assert.deepEqual(balances(posted),[1500,2000]);
  assert.deepEqual(invoice(posted).paymentSchedule.map(r=>[r.netPaid,r.discounted]),[[2200,300],[3800,200]]);
  assert.equal(posted.collections.advances[0].balance,400);
  assert.deepEqual(posted.installmentPayments.map(r=>[r.ref,r.value,r.baseDiscount]),[['SPLIT',3800,200],['SPLIT-2',2200,300]]);
  assert.ok((await api(path,{action:'submit',version:0,event},201)).alreadySaved);
  await api(path,{action:'cancel',refs:['SPLIT-2'],reason:'تصحيح'},400);
  await api('void',{ref:'SPLIT',reason:'تجزئة'},400);
  await api(path,{action:'cancel',refs:['SPLIT'],reason:'تصحيح'});
  const restored=await state();
  assert.deepEqual(balances(restored),[4000,6000]);
  assert.equal(restored.collections.advances.length,0);
  assert.equal(restored.cancelledPayments.length,1);
  assert.equal(invoice(restored).discounted,undefined);
  const cancelled=restored.cancelledPayments[0];
  assert.deepEqual(cancelled.entries.map(e=>e.installmentNo),['2','1']);
  const amendment={...cancelled,ref:'UPDATED',amendedFrom:'SPLIT',amount:60};
  await api(path,{action:'submit',version:0,event:amendment},201);
  assert.deepEqual(balances(await state()),[1500,2000]);
});

test('يرفض تكرار القسط ومزج التوزيع وتجاوز الأرصدة وتبقى المسودة سليمة عند تغيّر الرصيد',async t=>{
  const {api,state,post}=await setup(t,'term-multi-guard');
  const part=(installmentNo,amount=20)=>({invoice:'PI',amount,installmentNo});
  const event={type:'pay',ref:'SPLIT',date:'2025-01-12',partyRef:'PI',cashAccount:'111',amount:95,
    entries:[part(1,40),part(2,60)]};
  for (const entries of [[part(1),part('01')],[part(1),part()],[part(),part(2)],[part(0),part(1)],
    [part(1),part(3)],[part(1,41),part(2,2)],[part(1,40),part(2,61)],[part(2,59),part(1,1)]])
    await api(path,{action:'submit',version:0,event:{...event,entries}},400);
  await api(path,{action:'submit',version:0,event:{...event,amount:94}},400);
  const saved=await api(path,{action:'save',version:0,event},201);
  await post({...pay,amount:4,date:'2025-01-11',installmentNo:2});
  await api(path,{action:'submit',originalRef:saved.ref,version:saved.version},400);
  const ledger=await state();
  assert.equal(ledger.paymentDrafts[0].version,saved.version);
  assert.equal(ledger.paymentEntries.length,0);
  assert(!ledger.events.some(e=>e.ref.startsWith('SPLIT')));
});

test('يحسب سند صرف واحد صافي القسطين بسعر السداد مع الاستقطاع ويعكسهما معًا',async t=>{
  const {api,state,post}=await setup(t,'term-multi-fx');
  for (const e of [wallet,quote,later,{...purchase,invoiceRateRef:'Q',ref:'IMPORT'}]) await post(e);
  const expense={type:'pay',ref:'PAID',date:'2025-01-19',partyRef:'IMPORT',cashAccount:'111',
    referenceNo:'TT-1',referenceDate:'2025-01-12',settlementRateRef:'L',withholdingRate:5,amount:380,
    entries:[{invoice:'IMPORT',installmentNo:1,amount:40},{invoice:'IMPORT',installmentNo:2,amount:60}]};
  await api(path,{action:'submit',version:0,event:expense},201);
  const ledger=await state(),bill=invoice(ledger,'IMPORT');
  assert.deepEqual([bill.balance,bill.foreign.balance,bill.discounted,bill.foreign.discounted],[0,0,1875,500]);
  assert.equal(ledger.paymentEntries[0].allocatedAmount,'380.00');
  assert.equal(ledger.paymentEntries[0].unallocatedAmount,'0.00');
  assert.equal(ledger.balances.WH1,-1900);
  assert.equal(ledger.balances['111'],200000-36100);
  assert.deepEqual(ledger.fx.settlements.map(r=>[r.applied,r.value,r.realized]),[[15000,14800,-925],[22500,23200,-1450]]);
  await api(path,{action:'cancel',refs:['PAID'],reason:'تصحيح'});
  assert.equal(invoice(await state(),'IMPORT').foreign.balance,10000);
});

test('ينقل تقرير الذمم الدائنة الأقساط المحددة وحدها ويرفض تبديلها بعد المعاينة',async t=>{
  const {api,state}=await setup(t,'term-multi-draft');
  const part=installmentNo=>({invoice:'PI',installmentNo});
  const preview={action:'previewPayables',date:'2025-01-12',refs:['PI'],installments:[part(2)]};
  const plan=await api(path,preview);
  assert.equal(plan.groups[0].paymentAmount,5800);
  assert.equal(plan.groups[0].outstanding,6000);
  const create={...preview,action:'draftPayables',token:plan.token};
  await api(path,{...create,installments:[part(1)]},409);
  await api(path,{...create,installments:[]},409);
  for (const installments of [[part(3)],[part(1),part(1)],[{invoice:'SI',installmentNo:2}]])
    await api(path,{...preview,installments},400);
  const installments=[part(2),part(1)];
  const both=await api(path,{...preview,installments});
  assert.equal(both.groups[0].paymentAmount,9500);
  const body={...create,installments,token:both.token};
  await api(path,body);
  assert.equal((await api(path,body)).alreadySaved,true);
  const draft=(await state()).paymentDrafts[0];
  assert.deepEqual(draft.entries.map(r=>[r.invoice,r.installmentNo,r.amount]),[['PI','1','40.00'],['PI','2','60.00']]);
  await api(path,{action:'submit',originalRef:draft.ref,version:draft.version},201);
  assert.deepEqual(balances(await state(),'PI'),[0,0]);
});


test('تجمع مسودة المورد الأقساط الأجنبية بالترتيب وتستهلك آخر هللة دون مقدم زائد',async t=>{
  const {api,post,state}=await setup(t,'term-split-round');
  const third={type:'payment_term',ref:'THREE',name:'ثلاثة أقساط',date:start,installments:[
    {percent:33.33,days:10},{percent:33.33,days:20},{percent:33.34,days:30}]};
  for (const e of [wallet,quote,third,{...purchase,ref:'I',price:'10.03',qty:1,invoiceRateRef:'Q',termRef:'THREE'}]) await post(e);
  const request={action:'previewPayables',refs:['I'],date:'2025-01-12',
    installments:[3,1,2].map(installmentNo=>({invoice:'I',installmentNo}))};
  const {groups,token}=await api(path,request);
  assert.deepEqual([groups[0].amount,groups[0].paymentAmount,groups[0].outstanding],[1003,3761,3761]);
  await api(path,{...request,action:'draftPayables',token});
  const [draft]=(await state()).paymentDrafts;
  await api(path,{action:'submit',originalRef:draft.ref,version:draft.version},201);
  const s=await state();
  assert.equal(s.paymentEntries[0].refs.length,3);
  assert.deepEqual(balances(s,'I'),[0,0,0]);
  assert.equal(s.collections.advances.length,0);
});
