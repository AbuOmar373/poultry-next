import assert from 'node:assert/strict';
import test from 'node:test';
import {clearanceRows,clearanceSnapshot} from '../public/bank-clearance.js';
import {payload,render} from '../app/accounts/_components/banking/clearance.js';
import {day,due,later,period,setup,entry,sync,match,bankRow,leg} from './fixtures/bank-wallet.mjs';

const path='accounting/bank-clearance?mode=live';
const query={from:period.from,to:period.to,basis:'posting',includeCleared:true,includeInvoices:false,precision:2};
const cash={...query,cashAccount:'111',currency:'SAR'};
const usd={...query,fxAccount:'111',currency:'USD'};
const edit=(row,date)=>({...clearanceSnapshot(row),date});

test('التواريخ تعرض الفواتير النقدية عند الطلب وتصدّر المرجع وتستثني الصفوف دون تغييرات',()=>{
  const state={events:[{type:'sale',ref:'SI'},{type:'purchase',ref:'PI'}],chartOfAccounts:[{code:'111',cash:true}],
    invoices:[],banking:{cheques:[]},journal:['SI','PI'].map(ref=>({date:day,ref,
      lines:[{account:'111',debit:ref==='SI'?200:0,credit:ref==='PI'?300:0}]}))};
  assert.deepEqual(clearanceRows(state,cash).map(r=>r.transactionRef),['PI']);
  const scope={...cash,includeInvoices:true};
  const rows=clearanceRows(state,scope);
  const ctx={tr:String,TYPE:{sale:'Sale',purchase:'Purchase'},state,params:new URLSearchParams('brInvoices=1'),
    csv:(_,heads,lines)=>lines.map(r=>Object.fromEntries(heads.map((h,i)=>[h,r[i]])))};
  const csv=render(ctx,{...cash,selected:cash},true);
  assert.deepEqual(csv.map(r=>[r['المرجع'],r['مدين'],r['دائن']]),[['PI',0,3],['SI',2,0]]);
  const form={dataset:{scope:JSON.stringify(scope),items:JSON.stringify(rows.map(clearanceSnapshot))},
    elements:{day0:{value:due},day1:{value:''}}};
  assert.deepEqual(payload(form,{})[1].entries.map(r=>r.transactionRef),['PI']);
});

test('تحديث تواريخ المطابقة يدويًا على دفعات في معاملة واحدة وسجل مستقل لكل بند',async t=>{
  const {state,add,api,post,worker,other,bank,configure}=await setup(t);
  const save=(scope,entries,status=201,reason='تصحيح الكشف')=>post(path,{...scope,entries,reason},status);
  const rows=async scope=>clearanceRows(await state(),scope);
  const select=async (scope,ref)=>(await rows(scope)).filter(r=>r.transactionRef===ref);
  await add('capital','CAP',{amount:'1000'});
  await add('journal','JV',{note:'إيداعان',lines:[
    {account:'111',debit:'4.12'},{account:'213',credit:'6.13'},{account:'111',debit:'2.01'}]});
  const original=await state();
  const journal=await select(cash,'JV');
  assert.deepEqual(journal.map(r=>[r.lineNo,r.amount]),[[1,412],[3,201]]);
  const pair=[edit(journal[0],due),edit(journal[1],later)];
  await t.test('التحقق من الصلاحيات والفلاتر والعملة وتفرّد السطور قبل التعديل',async()=>{
    await api(worker,path,{...cash,entries:pair},403);
    await api(other,path,{...cash,entries:pair},400);
    for (const invalid of [{currency:'USD'},{cashAccount:'119'},{from:due},{basis:'reference'},
      {fxAccount:'111'},{precision:3},{includeCleared:'yes'}]) await save({...cash,...invalid},pair,400);
    for (const bad of [{...pair[1],amount:202},{...pair[1],lineNo:2},{...pair[1],date:period.from},pair[0]])
      await save(cash,[pair[0],bad],400);
    assert.deepEqual((await state()).clearances,[]);
    assert.equal((await save(cash,pair)).count,2);
    await save(cash,pair,400);
    assert.deepEqual((await select(cash,'JV')).map(r=>r.previousDate),[due,later]);
  });
  await t.test('تصحيح وإلغاء التاريخ معًا والاحتفاظ بأثر الإلغاء من دون تغيير القيد',async()=>{
    const [a,b]=await select(cash,'JV');
    const changes=[edit(a,later),edit(b,null)];
    await save({...cash,includeCleared:false},changes,400);
    await save(cash,changes,400,'');
    await save(cash,changes);
    await save(cash,changes,400);
    const [updated,pending]=await select(cash,'JV');
    assert.equal(updated.previousDate,later);
    assert.notEqual(updated.clearanceRef,a.clearanceRef);
    assert.equal(pending.previousDate,null);
    assert.deepEqual((await state()).journal,original.journal);
    await add('clearance','PARTIAL',{cashAccount:'111',transactionRef:'JV',lineNo:3,allocatedAmount:100,date:later});
    const partial=(await select(cash,'JV'))[1];
    assert(partial.allocated);
    await save(cash,[edit(updated,null),edit(partial,due)],400);
    assert.equal((await select(cash,'JV'))[0].clearanceRef,updated.clearanceRef);
  });
  await t.test('تصفية تاريخ مرجع السند ورفض تاريخ مبكر حتى مع تطابق تاريخ الترحيل',async()=>{
    await post('master?mode=live',{kind:'account',value:{code:'119',cash:true,group:'asset',name:'Bank'}});
    await post('accounting/payment-entry?mode=live',{action:'submit',version:0,event:{type:'transfer',
      date:day,ref:'TR',cashAccount:'111',toAccount:'119',amount:'1',referenceNo:'REF-1',referenceDate:due}});
    const scope={...cash,basis:'reference',from:due,to:due};
    const [tr]=await rows(scope);
    assert.equal(tr.transactionRef,'TR');
    await save(scope,[edit(tr,day)],400);
    await save(scope,[edit(tr,later)]);
    assert.equal((await select(cash,'TR'))[0].previousDate,later);
  });
  await t.test('الشيكات الأجنبية ومطابقة المحفظة تحتفظ بعملة السداد وتاريخ الاستحقاق',async()=>{
    await add('fx_account','111',{currency:'USD',precision:2,fxName:'USD'});
    await add('fx_rate','RATE',{currency:'USD',fxRate:'3.75',purpose:'market'});
    await add('fx_buy','TRADE',{fxAccount:'111',units:'30',cashAccount:'111',rateRef:'RATE'});
    await add('purchase','PO',{item:'F01',location:'MAIN',qty:'1',price:'20',party:'Supplier',invoiceRateRef:'RATE'});
    await add('pay','PAY',{invoice:'PO',fxAccount:'111',amount:'20',withholdingRate:'5'});
    await add('bank_profile','BANK',{fxAccount:'111',name:'Bank',accountType:'Current',accountTail:'0017'});
    await add('cheque_template','PRINT',{name:'Test',width:175,height:80,dateLeft:10,dateTop:10,
      payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27});
    await add('cheque_issue','CHEQUE',{paymentRef:'PAY',templateRef:'PRINT',payee:'Supplier',
      chequeNo:'000451',chequeDate:due});
    const [pay]=await select(usd,'PAY');
    assert.equal(pay.amount,-1900);
    assert.equal(pay.earliest,due);
    await save(usd,[edit(pay,day)],400);
    await save(usd,[edit(pay,due)]);
    const [cleared]=await select(usd,'PAY');
    assert.equal((await state()).events.find(e=>e.ref===cleared.clearanceRef).type,'cheque_clearance');
    await save(usd,[edit(cleared,later)]);
    assert.equal(leg(await state(),'PAY').clearance.date,later);
    await save(usd,[edit((await select(usd,'PAY'))[0],null)]);
    assert.equal(leg(await state(),'PAY').clearance,undefined);
  });
  await t.test('ترفض التسوية اليدوية تعديل المطابقة بعد فصل المزوّد أو إغلاق الفترة',async()=>{
    bank.rows=[entry('Trade',30)];
    await post(sync,{...period,autoMatch:false});
    const row=bankRow(await state(),'Trade');
    await post(match,{id:row.id,fxAccount:'111',ref:'LOCKED',transactionRef:'TRADE'});
    configure();
    const [linked]=await select(usd,'TRADE');
    assert.equal(linked.clearanceRef,'LOCKED');
    await save(usd,[edit(linked,null)],400);
    await post('close?mode=live',{month:'2024-03',confirmed:true},200);
    const [current]=await select(cash,'JV');
    await save(cash,[edit(current,null)],403);
    assert.equal((await select(cash,'JV'))[0].clearanceRef,current.clearanceRef);
  });
});
