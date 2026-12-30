import assert from 'node:assert/strict';
import test from 'node:test';
import {compute} from '../lib/engine.mjs';
import {chequeReferences} from '../app/accounts/_components/banking/cheque-references.js';
import {chequeData} from '../app/accounts/_components/banking/cheque-report.js';
import {setup,period,day as posting,due as maturity} from './fixtures/bank-wallet.mjs';

const date='2026-01-01',due='2026-01-10';
const event=(type,ref,fields)=>({type,ref,date,...fields});
const mode=event('payment_mode','M',{name:'Bank instrument',modeType:'bank',isCheque:true});
const reference={referenceNo:'00094',referenceDate:due,paymentMode:'M'};
function ledger(events,baseCurrency='SAR') {
  const data={events:[mode,...events],mode:'live',baseCurrency,start:date,barns:[],items:[],locations:[]};
  return {...data,...compute(data,'2026-01')};
}

test('سند قبض موزع على فاتورتين يحتفظ برقم شيك واحد مع مبلغ ومطابقة كل طرف',()=>{
  const state=ledger([
    event('open_due','I-1',{direction:'ar',party:'Customer',amount:'8'}),
    event('open_due','I-2',{direction:'ar',party:'Customer',amount:'2'}),
    event('receive','PAY',{invoice:'I-1',amount:'8'}),
    event('receive','PAY-2',{invoice:'I-2',amount:'2'}),
    event('clearance','CLEAR',{transactionRef:'PAY',date:due,cashAccount:'111'}),
  ]);
  state.paymentEntries=[{type:'receive',ref:'PAY',refs:['PAY','PAY-2'],...reference}];
  const [one,two]=chequeReferences(state);
  assert.deepEqual([one.headerRef,two.headerRef,one.paymentRef,two.paymentRef],['PAY','PAY','PAY','PAY-2']);
  assert.deepEqual([one.direction,two.source,one.chequeNo,two.chequeDate,one.payee],['in','payment','00094',due,'Customer']);
  assert.deepEqual([one.invoice,two.invoice,one.value,two.value],['I-1','I-2',800,200]);
  assert.deepEqual([one.remainingAmount,two.remainingAmount,one.clearance.ref],[0,200,'CLEAR']);
  state.banking.cheques.push({paymentRef:'PAY'});
  assert.deepEqual(chequeReferences(state).map(r=>r.ref),['PAY-2']);
});

test('صافي الشيك من المحفظة بعد الاستقطاع يدعم المطابقة الجزئية والصرف الأصلي',()=>{
  const state=ledger([
    event('capital','C',{amount:'100'}),
    event('fx_account','111',{currency:'JPY',precision:0,fxName:'JPY'}),
    event('fx_rate','R',{currency:'JPY',fxRate:'0.025',purpose:'market'}),
    event('fx_buy','BUY',{fxAccount:'111',cashAccount:'111',rateRef:'R',units:'1000'}),
    event('open_due','I',{direction:'ap',amount:'100',party:'Vendor'}),
    event('pay','PAY',{invoice:'I',fxAccount:'111',paymentRateRef:'R',amount:'10',withholdingRate:'7.5'}),
    event('fx_clearance','PART',{date:due,fxAccount:'111',transactionRef:'PAY',allocatedAmount:350}),
  ]);
  state.paymentEntries=[{type:'pay',ref:'PAY',...reference}];
  const [row]=chequeReferences(state);
  assert.deepEqual([row.value,row.direction,row.fxAccount,row.cashAccount,row.payee],[925,'out','111',undefined,'Vendor']);
  assert.deepEqual([row.paymentNet,row.paymentCurrency,row.paymentPrecision,row.paymentRateRef,row.paymentFxRate],
    [370,'JPY',0,'R','0.025']);
  assert.deepEqual([row.allocatedAmount,row.remainingAmount,row.allocations[0].ref,row.clearance],[350,20,'PART',undefined]);
  state.banking.cheques.push({paymentRef:'PAY'});
  assert.deepEqual(chequeReferences(state),[]);
});

test('قيد شيكات بثلاث منازل يميز بنود الحساب المكرر بحسب ترتيب السطر الأصلي',()=>{
  const lines=[{account:'111',debit:'1.001'},{account:'213',credit:'2.002'},{account:'111',debit:'1.001'}];
  const state=ledger([
    event('journal','JV',{note:'Deposit',lines}),
    event('clearance','P',{transactionRef:'JV',cashAccount:'111',lineNo:3,date:due,allocatedAmount:1000}),
  ],'KWD');
  state.journalEntries=[{type:'journal',ref:'JV',...reference,
    lines:[{...lines[0],party:'One'},lines[1],{...lines[2],party:'Two'}]}];
  const [one,two]=chequeReferences(state);
  assert.notEqual(one.key,two.key);
  assert.deepEqual([one.source,one.lineNo,two.lineNo,one.payee,two.payee],['journal',1,3,'One','Two']);
  assert.deepEqual([two.paymentNet,two.paymentCurrency,two.paymentPrecision,one.remainingAmount,two.remainingAmount],
    [1001,'KWD',3,1001,1]);
  const [group]=chequeData(state).rows;
  assert.deepEqual([group.legs.length,group.net,group.matched,group.left],[2,2002,1000,1002]);
  state.journalEntries[0].lines=[lines[0],{...lines[1],party:'Customer'},lines[2]];
  assert.deepEqual(chequeReferences(state).map(r=>r.payee),['Customer','Customer']);
});

test('طرفا التحويل مستقلان وإشارة طريقة الدفع الصريحة تسبق الاستدلال من اسمها',()=>{
  const state={chartOfAccounts:['111','112'].map(code=>({code,cash:true})),
    journal:[{ref:'T',date,lines:[
      {account:'111',debit:0,credit:500},{account:'112',debit:450,credit:0},{account:'513',debit:50,credit:0},
    ]}],paymentEntries:[{type:'transfer',ref:'T',...reference}],
    clearances:[{transactionRef:'T',ref:'CLR',date:due,cashAccount:'112'}]};
  for (const [name,isCheque,expected] of [
    ['تحويل بنكي',true,true],['Cheque',false,false],['Bank',undefined,false],
    ['Cheque',undefined,true],['شيكات آجلة',undefined,true],['चेक',undefined,true],
    ['Bank Transfer / Check',undefined,false],['Checkbook',undefined,false],
  ]) {
    state.setup=[{...mode,name,isCheque}];
    const [outgoing,incoming]=chequeReferences(state);
    assert.deepEqual([outgoing.confirmed,incoming.confirmed],[expected,expected],name);
    assert.notEqual(outgoing.key,incoming.key);
    assert.deepEqual([outgoing.direction,incoming.direction,incoming.source],['out','in','transfer']);
    assert.deepEqual([outgoing.remainingAmount,incoming.remainingAmount,incoming.value],[500,0,450]);
  }
  state.paymentEntries[0].voided=true;
  assert.deepEqual(chequeReferences(state),[]);
  assert.deepEqual(chequeReferences({}),[]);
  assert.deepEqual(chequeReferences({...state,paymentEntries:undefined}),[]);
});

test('يعرض سجل الشيكات صافي سند محفظة واحد موزع على ذمتين ومقدمًا في الحالة المرسلة للمتصفح',async t=>{
  const {add,post,state}=await setup(t);
  const party='عميل المحفظة';
  await add('payment_mode','MODE',{name:'Instrument',modeType:'bank',isCheque:true});
  await add('fx_account','K',{currency:'KWD',precision:'3',fxName:'KWD'});
  await add('fx_rate','KD',{currency:'KWD',fxRate:'12.5',purpose:'market'});
  const entries=[{invoice:'I-A',amount:'10'},{invoice:'I-B',amount:'2.5'}];
  for (const {invoice,amount} of entries) await add('open_due',invoice,{date:period.from,direction:'ar',party,amount});
  const path='accounting/payment-entry?mode=live';
  const payment={date:posting,referenceDate:maturity,paymentMode:'MODE',fxAccount:'K',paymentRateRef:'KD'};
  await post(path,{action:'submit',version:0,event:{...payment,type:'receive',ref:'RC',party,partyRef:'I-A',
    entries,amount:'1.001',referenceNo:'00012'}});
  await post(path,{action:'submit',version:0,event:{...payment,type:'pay',ref:'PP',party:'مورد المحفظة',
    entries:[],amount:'0.500',referenceNo:'00013'}});
  const snapshot=await state();
  const rows=chequeReferences(snapshot);
  const incoming=rows.filter(row=>row.headerRef==='RC');
  const outgoing=rows.filter(row=>row.headerRef==='PP');
  assert.deepEqual(incoming.map(r=>[r.ref,r.invoice,r.paymentNet]),[
    ['RC','I-A',800],['RC-2','I-B',200],['RC-3','',1],
  ]);
  assert.equal(incoming.reduce((n,r)=>n+r.paymentNet,0),1001);
  assert.equal(incoming[2].advance,'RC-3');
  assert.equal(incoming.reduce((n,r)=>n+r.value,0),1251);
  assert(incoming.every(r=>r.confirmed && r.direction==='in' && r.payee===party && r.chequeNo==='00012' &&
    r.paymentRateRef==='KD' && r.paymentCurrency==='KWD' && r.paymentPrecision===3));
  assert.equal(outgoing.length,1);
  assert.deepEqual([outgoing[0].payee,outgoing[0].direction,outgoing[0].paymentNet,outgoing[0].value],
    ['مورد المحفظة','out',500,625]);
  assert.equal(new Set(rows.map(r=>r.key)).size,4);
  const groups=chequeData(snapshot).rows;
  assert.equal(groups.length,2);
  const receipt=groups.find(r=>r.headerRef==='RC');
  assert.deepEqual([receipt.net,receipt.value,receipt.invoices,receipt.legs.length],[1001,1251,['I-A','I-B'],3]);
  await post(path,{action:'cancel',refs:['PP'],reason:'تصحيح'},200);
  assert.deepEqual(chequeReferences(await state()),incoming);
});
