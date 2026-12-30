import test from 'node:test';
import assert from 'node:assert/strict';
import {chequeDates} from '../public/cheque-dates.js';
import {setup,day,due} from './fixtures/bank-wallet.mjs';

test('القيد البنكي وسند الصرف يشتركان في دفتر الأرقام وتاريخ الاستحقاق مع إبقاء البنود المتكررة منفصلة',async t=>{
  const {add,post,state}=await setup(t);
  await add('capital','CASH',{amount:'100'});
  await add('payment_mode','BOOK',{name:'Bank book',modeType:'bank',isCheque:true});
  const submit=(event,status=201)=>post('accounting/'+(event.type==='journal'?'journal':'payment')+'-entry?mode=live',
    {action:'submit',version:0,event:{...event,date:day,paymentMode:'BOOK',referenceDate:due}},status);
  const journal=(ref,referenceNo)=>({ref,referenceNo,type:'journal',voucherType:'bank',party:'Vendor',
    lines:[{account:'111',credit:'1'},{account:'513',debit:'3'},{account:'111',credit:'2'}]});
  const payment=(ref,referenceNo)=>({ref,referenceNo,type:'pay',party:'Vendor',cashAccount:'111',amount:'1'});
  await submit(journal('J','00038'));
  assert.equal(chequeDates(await state()).get('J'),due);
  await submit(payment('P-DUP','٣٨'),400);
  await submit(journal('J-DUP','038'),400);
  await submit(payment('P','39'));
  await submit(journal('J-OTHER','٠٣٩'),400);
  const clear=(ref,date,status)=>post('event?mode=live',{event:{type:'clearance',cashAccount:'111',ref,date,
    transactionRef:'J',lineNo:3}},status);
  await clear('EARLY',day,400);
  await clear('OK',due,201);
  assert.deepEqual((await state()).clearances.map(c=>[c.ref,c.lineNo]),[['OK',3]]);
});
