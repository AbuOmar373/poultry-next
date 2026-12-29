import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,statePath,day,due} from './fixtures/bank-wallet.mjs';

const summary = statePath + '&clearanceSummary=1';
const april = '2024-04-10';
const may = '2024-05-01';

test('يعرض ملخص المطابقة تواريخ لاحقة لبنود شهر التقرير دون تغيير دفتر الشهر أو كشف حركات لاحقة', async t => {
  const {api,owner,other,worker,configure,add,undo,state,post} = await setup(t);
  configure();
  const report = () => api(owner,summary);
  const cashAccount = '111', fxAccount = '111';
  await add('capital','CAP',{amount:'1000'});
  await add('journal','J',{note:'إيداعان',lines:[
    {account:cashAccount,debit:'4.12'},{account:'213',credit:'6.13'},{account:cashAccount,debit:'2.01'},
  ]});
  await add('clearance','START',{date:due,transactionRef:'J',lineNo:3,cashAccount,allocatedAmount:101});
  await add('fx_account','111',{currency:'USD',precision:2,fxName:'USD'});
  await add('fx_rate','RATE',{currency:'USD',fxRate:'3.75',purpose:'market'});
  await add('fx_buy','TRADE',{fxAccount,units:'30',cashAccount,rateRef:'RATE'});
  await add('purchase','PO',{item:'F01',location:'MAIN',qty:'1',price:'20',party:'Supplier',invoiceRateRef:'RATE'});
  await add('pay','PAY',{invoice:'PO',fxAccount,amount:'20',withholdingRate:'5'});
  await add('bank_profile','BANK',{fxAccount,name:'Bank',accountType:'Current',accountTail:'0017'});
  await add('cheque_template','PRINT',{name:'Test',width:175,height:80,dateLeft:10,dateTop:10,
    payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27});
  await post('accounting/cheque-template?mode=demo',{action:'publish',version:0,ref:'PRINT'});

  await t.test('يتجاهل الحركات الجديدة والمطابقات الملغاة',async()=>{
    assert.deepEqual((await report()).bankClearance,{});
    await add('capital','FUTURE-CAP',{date:april,amount:'32'});
    await add('clearance','FUTURE-CLEAR',{date:april,cashAccount,transactionRef:'FUTURE-CAP'});
    await add('fx_buy','FUTURE-FX',{date:april,fxAccount,units:'5',cashAccount,rateRef:'RATE'});
    await add('fx_clearance','FUTURE-MATCH',{date:april,fxAccount,transactionRef:'FUTURE-FX'});
    await add('clearance','VOID',{date:april,cashAccount,transactionRef:'J',lineNo:1});
    await undo('VOID');
    assert.deepEqual((await report()).bankClearance,{});
  });
  await t.test('يربط أجزاء المطابقة بسطرها ويحصر حركة العملة في العملية الأصلية',async()=>{
    await add('clearance','END',{date:april,transactionRef:'J',lineNo:3,cashAccount,allocatedAmount:100});
    await add('fx_clearance','MATCH',{date:april,fxAccount,transactionRef:'TRADE',allocatedAmount:993});
    const {bankClearance,clearances,fx} = await report();
    assert.deepEqual(clearances.map(c=>c.ref),['START']);
    assert.deepEqual(bankClearance.clearances.map(c=>[c.ref,c.lineNo,c.allocatedAmount]),
      [['START',3,101],['END',3,100]]);
    assert.deepEqual(bankClearance.movements.map(m=>m.ref),['TRADE','PAY']);
    assert.equal(bankClearance.movements[0].allocatedAmount,993);
    assert.equal(fx.movements[0].allocatedAmount,undefined);
    assert.doesNotMatch(JSON.stringify(bankClearance),/FUTURE|VOID/);
  });
  await t.test('يظهر شيك صدر بعد شهر الترحيل ومطابقته في شهر آخر دون نموذج الطباعة أو الملاحظات',async()=>{
    await add('cheque_issue','CH',{date:april,paymentRef:'PAY',templateRef:'PRINT',payee:'Supplier',
      chequeNo:'000451',chequeDate:april});
    await add('cheque_clearance','CH-END',{date:may,transactionRef:'CH',note:'PRIVATE-NOTE'});
    const {bankClearance,banking,events,fx,journal,balances} = await report();
    assert.deepEqual(banking.cheques,[]);
    assert.ok(events.every(e=>e.date<=due));
    assert.equal(fx.movements.find(m=>m.ref==='PAY').clearance,undefined);
    assert.deepEqual(bankClearance.movements.find(m=>m.ref==='PAY').clearance,{date:may,ref:'CH-END'});
    const [cheque] = bankClearance.cheques;
    assert.deepEqual([cheque.paymentRef,cheque.chequeNo,cheque.date,cheque.clearance.date],['PAY','000451',april,may]);
    assert.doesNotMatch(JSON.stringify(bankClearance),/FUTURE|PRIVATE-NOTE|printTemplate/);
    const normal = await state();
    assert.equal(normal.bankClearance,undefined);
    assert.deepEqual({journal,balances,fx},{journal:normal.journal,balances:normal.balances,fx:normal.fx});
    const current = await api(owner,summary.replace(day.slice(0,7),'2024-05'));
    assert.deepEqual(current.bankClearance,{});
    assert.ok(current.banking.cheques[0].printTemplate);
    assert.equal(current.banking.cheques[0].clearance.note,'PRIVATE-NOTE');
  });
  await t.test('تقتصر التفاصيل على طلب صريح وفي المزرعة والوضع والصلاحيات المالية نفسها',async()=>{
    assert.equal((await api(owner,statePath+'&clearanceSummary=0')).bankClearance,undefined);
    assert.equal((await api(worker,summary)).bankClearance,undefined);
    assert.deepEqual((await api(other,summary)).bankClearance,{});
    assert.deepEqual((await api(owner,'state?mode=live&clearanceSummary=1')).bankClearance,{});
  });
});
