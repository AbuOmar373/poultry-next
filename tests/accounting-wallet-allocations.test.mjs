import assert from 'node:assert/strict';
import test from 'node:test';
import { setup, entry, bankRow, leg, day, due, later, period, sync, match, auto } from './fixtures/bank-wallet.mjs';

test('توزيع كشف الدولار بين سندات متعددة وتسوية صافي شيك على مرحلتين', async t => {
  const {add,post,state,undo,bank} = await setup(t);
  await add('capital','CAP',{amount:'1000'});
  await add('fx_account','111',{currency:'USD',precision:2,fxName:'Wallet'});
  await add('fx_rate','USD',{currency:'USD',fxRate:'3.75',purpose:'market'});
  for (const [ref,units] of [['USD-A','11.23'],['USD-B','10']])
    await add('fx_buy',ref,{fxAccount:'111',units,cashAccount:'111',rateRef:'USD'});
  await add('purchase','PO',{item:'F01',location:'MAIN',qty:'1',price:'20',party:'Supplier',invoiceRateRef:'USD'});
  await add('pay','PAY',{invoice:'PO',fxAccount:'111',amount:'20',withholdingRate:'5'});
  await add('bank_profile','BANK',{fxAccount:'111',name:'Bank',accountType:'Current',accountTail:'0017'});
  await add('cheque_template','PRINT',{name:'Test',width:175,height:80,dateLeft:10,dateTop:10,
    payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27});
  await add('cheque_issue','CHEQUE',{paymentRef:'PAY',templateRef:'PRINT',payee:'Supplier',
    chequeNo:'000451',chequeDate:due});
  bank.rows = [entry('Deposit A',15),entry('Deposit B',6.23,later),entry('Early',-5),
    entry('Debit A',-10,due),entry('Debit B',-9,later)];
  await post(sync,{...period,autoMatch:false});
  const before = await state();
  const split = (name,transactionRef,ref,allocatedAmount) => ({id:bankRow(before,name).id,transactionRef,ref,allocatedAmount});
  const allocate = (allocations,status=201) => post(match,{fxAccount:'111',allocations},status);
  const first = split('Deposit A','USD-A','ONE',1123);
  const second = split('Deposit A','USD-B','TWO',377);
  const third = split('Deposit B','USD-B','THREE',623);
  for (const invalid of [split('Early','PAY','EARLY',500),{...first,lineNo:1},split('Debit B','USD-A','OUT',123),
    {...first,allocatedAmount:1124},split('Debit B','CHEQUE','CHEQUE-REF',200)])
    await allocate([invalid],400);
  await post(match,{cashAccount:'111',allocations:[first]},400);
  assert.deepEqual(await allocate([first,second,third]),{count:3});
  const deposit = await state();
  assert.equal(leg(deposit,'USD-B').clearance.date,later);
  assert.equal(leg(deposit,'USD-B').remainingAmount,0);
  assert.equal(bankRow(deposit,'Deposit A').allocations.length,2);
  await undo('TWO');
  const reduced = await state();
  assert.equal(bankRow(reduced,'Deposit B').remainingAmount,0);
  assert.equal(bankRow(reduced,'Deposit A').remainingAmount,377);
  assert.equal(leg(reduced,'USD-B').remainingAmount,377);
  assert.equal(leg(reduced,'USD-B').clearance,undefined);
  const debit = split('Debit A','PAY','PART-A',1000);
  await allocate([debit]);
  const pending = await state();
  assert.equal(pending.banking.cheques[0].remainingAmount,900);
  assert.equal(leg(pending,'PAY').remainingAmount,900);
  assert.equal(leg(pending,'PAY').clearance,undefined);
  assert.deepEqual(await post(auto,period),{matched:0,remaining:3});
  await allocate([split('Debit B','PAY','PART-B',900)]);
  const full = await state();
  assert.equal(full.banking.cheques[0].clearance.ref,'PART-B');
  assert.equal(leg(full,'PAY').clearance.date,later);
  assert.equal(leg(full,'PAY').allocatedAmount,1900);
  assert.equal(bankRow(full,'Debit A').allocations[0].transactionRef,'PAY');
  await undo('PART-A');
  const released = await state();
  assert.equal(leg(released,'PAY').remainingAmount,1000);
  assert.equal(released.banking.cheques[0].clearance,undefined);
  assert(!bankRow(released,'Debit A').clearanceRef);
  assert.equal(bankRow(released,'Debit B').clearanceRef,'PART-B');
  assert.deepEqual(released.balances,before.balances);
  assert.deepEqual(released.journal,before.journal);
});
