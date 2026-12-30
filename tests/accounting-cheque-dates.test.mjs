import test from 'node:test';
import assert from 'node:assert/strict';
import {chequeDates} from '../public/cheque-dates.js';
import {bankCandidates,automaticMatches,suggestBankDistribution} from '../public/bank-fx.js';
import {setup,tenant,day,due,later,period,bankRow,auto,match,leg} from './fixtures/bank-wallet.mjs';

test('يشمل تاريخ الشيك جميع أرجل السند ويحترم الاختيار الصريح والإصدار المستقل',()=>{
  const method={type:'payment_mode',ref:'CHQ',name:'شيك',modeType:'bank'};
  const payment={type:'receive',ref:'R',refs:['R','R-2'],paymentMode:'CHQ',referenceDate:due};
  const state={events:[method],paymentEntries:[payment]};
  assert.deepEqual([...chequeDates(state)],[['R',due],['R-2',due]]);
  method.isCheque=false;
  assert.equal(chequeDates(state).size,0);
  method.isCheque=true;
  state.banking={cheques:[{paymentRef:'R',chequeDate:later}]};
  assert.deepEqual([...chequeDates(state)],[['R',later],['R-2',due]]);
});

test('مواعيد سندات الشيكات وتفرد الأرقام عند الاعتماد والتسوية',async t=>{
  const {add,post,state,configure,undo}=await setup(t);
  configure();
  const entry='accounting/payment-entry?mode=live';
  const event=(type,ref,body,status=201)=>post('event?mode=live',{event:{type,ref,date:day,...body}},status);
  const submit=(event,status=201)=>post(entry,{action:'submit',version:0,event},status);
  const cancel=ref=>post(entry,{action:'cancel',refs:[ref],reason:'تصحيح'},200);
  const payment=(ref,referenceNo,fields={})=>({ref,type:'pay',date:day,party:'Supplier',amount:'2',
    cashAccount:'111',paymentMode:'CHQ',referenceNo,referenceDate:due,...fields});
  await add('capital','OPEN',{amount:'1000'});
  await add('payment_mode','CHQ',{name:'دفتر البنك',modeType:'bank',isCheque:true});
  await add('payment_mode','WIRE',{name:'شيك',modeType:'bank',isCheque:false});
  await add('bank_profile','BANK',{cashAccount:'111',name:'Bank',accountType:'Current',accountTail:'0017'});
  await add('cheque_template','PRINT',{name:'Print',width:175,height:80,dateLeft:10,dateTop:10,
    payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27});
  const issue=(ref,paymentRef,chequeNo,status)=>event('cheque_issue',ref,{paymentRef,templateRef:'PRINT',
    payee:'Supplier',chequeNo,chequeDate:due},status);
  const clear=(ref,transactionRef,fields,status)=>event('clearance',ref,{transactionRef,cashAccount:'111',...fields},status);
  await t.test('سند قبض موزّع على فاتورتين ومقدّم يمنع التسوية المبكرة ولو جزئيًا أو ضمن دفعة واحدة',async()=>{
    const entries=['AR1','AR2'].map(invoice=>({invoice,amount:'3'}));
    for (const {invoice} of entries) await add('open_due',invoice,{date:period.from,direction:'ar',party:'Client',amount:'3'});
    const receipt=payment('R','00037',{type:'receive',party:'Client',amount:'8.03',entries});
    const {refs}=await submit(receipt);
    assert.deepEqual(refs,['R','R-2','R-3']);
    const before=await state();
    for (const ref of refs) {
      assert.equal(chequeDates(before).get(ref),due);
      assert.match((await clear('EARLY',ref,{},400)).error,/الشيك/);
      await clear('EARLY',ref,{allocatedAmount:1},400);
    }
    await post('accounting/clearances?mode=live',{cashAccount:'111',entries:[
      {ref:'OK',transactionRef:'R',amount:300,date:due},
      {ref:'BAD',transactionRef:'R-2',amount:300,date:day},
    ]},400);
    assert.deepEqual((await state()).clearances,[]);
    await clear('OK','R',{date:due});
    await clear('PART','R-2',{date:later,allocatedAmount:1});
    assert.deepEqual((await state()).journal,before.journal);
    await submit(payment('WIRE-PAY','00037',{paymentMode:'WIRE'}));
    await clear('WIRE-OK','WIRE-PAY',{});
  });
  await t.test('الصادر يحجز رقمه وحده دون الوارد ويمنع إعادة إصدار السند أو أي بند منه',async()=>{
    for (const ref of ['AP1','AP2']) await add('open_due',ref,{date:period.from,direction:'ap',party:'Supplier',amount:'20'});
    const outgoing=payment('P','٠٠٣٧',{entries:['AP1','AP2'].map(invoice=>({invoice,amount:'1'}))});
    await submit(outgoing);
    assert.equal((await submit(outgoing)).alreadySaved,true);
    await clear('P-EARLY','P-2',{},400);
    await issue('ISSUE','P','44',400);
    await issue('ISSUE','P-2','45',400);
    assert.match((await submit(payment('DUP','37'),400)).error,/رقم الشيك/);
    await add('pay','LEGACY',{invoice:'AP1',amount:'2',cashAccount:'111'});
    await issue('ISSUE','LEGACY','۰۰۳۷',400);
    await issue('ISSUE','LEGACY','44');
    await submit(payment('DUP','0044'),400);
    await undo('ISSUE');
    await submit(payment('DUP','0044'));
    await cancel('P');
    await submit(payment('REPLACEMENT','37'));
  });
  await t.test('يرفض اعتماد مسودتين بنفس الرقم معًا ويسمح بتصحيح المطابقات المبكرة القديمة',async()=>{
    const drafts=[];
    for (const ref of ['DRAFT1','DRAFT2']) {
      const {version}=await post(entry,{action:'save',version:0,event:payment(ref,'98')});
      drafts.push({originalRef:ref,version});
    }
    await post(entry,{action:'submit',drafts},400);
    assert.equal((await state()).paymentDrafts.length,2);
    await submit(payment('PRIOR','98'));
    await clear('PREVIOUS','PRIOR',{date:due});
    // Simulate a database saved by the previous version. Nothing should
    // require rewriting this record in order to post an unrelated payment.
    const {transact}=await import('../lib/database.mjs');
    await transact(async db=>{
      const events=db.manager.getRepository('events');
      const key={tenant_id:tenant,mode:'live',ref:'PREVIOUS'};
      const {payload}=await events.findOneByOrFail(key);
      await events.update(key,{date:day,payload:JSON.stringify({...JSON.parse(payload),date:day})});
    },true,tenant);
    await submit(payment('NEW','99'));
    assert.equal((await state()).clearances.find(row=>row.ref==='PREVIOUS').date,day);
    await undo('PREVIOUS');
    await clear('REPEAT','PRIOR',{},400);
    await clear('FIXED','PRIOR',{date:due});
  });
  await t.test('يفصل بين رقم الحساب النقدي والمحفظة ويطابق ثلاثة منازل من تاريخ الاستحقاق',async()=>{
    const wallet={fxAccount:'111',currency:'KWD',precision:3};
    await add('fx_account','111',{currency:'KWD',precision:3,fxName:'Kuwait'});
    await add('fx_rate','RATE',{currency:'KWD',fxRate:'12',purpose:'market'});
    await add('fx_buy','BUY',{cashAccount:'111',fxAccount:'111',units:'10',rateRef:'RATE'});
    const pay=payment('FX','37',{cashAccount:undefined,fxAccount:'111',paymentRateRef:'RATE',amount:'1.005'});
    await submit(pay);
    await submit({...pay,ref:'FX-DUP',referenceNo:'0037'},400);
    await event('fx_clearance','EARLY',{transactionRef:'FX',fxAccount:'111',allocatedAmount:1},400);
    const before=await state();
    const row={...wallet,date:day,amount:-1005,description:'FX'};
    assert.deepEqual(bankCandidates(before,row),[]);
    assert.deepEqual(suggestBankDistribution(before,row).allocations,[]);
    assert.deepEqual(automaticMatches(before,[row]),[]);
    const [candidate]=bankCandidates(before,{...row,date:due});
    assert.deepEqual([candidate.ref,candidate.due,candidate.chequeNo,candidate.amount],['FX',due,'37',-1005]);
    assert.equal(candidate.chequeRef,undefined);
    await post('accounting/bank-statement?mode=live',{...wallet,rows:[
      {date:day,amount:-1005,reference:'FX'},{date:due,amount:-1005,reference:'DUE'},
    ]});
    const early=bankRow(await state(),'FX');
    await post(match,{fxAccount:'111',manual:true,allocations:[{id:early.id,ref:'EX',transactionRef:'FX',allocatedAmount:1}]},400);
    assert.equal((await post(auto,{...wallet,manual:true,from:day,to:day,autoPartial:true})).matched,0);
    assert.equal((await post(auto,{...wallet,manual:true,from:due,to:due})).matched,1);
    const after=await state();
    assert.equal(leg(after,'FX').clearance.date,due);
    assert.deepEqual(bankRow(after,'FX'),early);
    assert.deepEqual(after.journal,before.journal);
  });
});
