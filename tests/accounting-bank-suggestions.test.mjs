import test from 'node:test';
import assert from 'node:assert/strict';
import { automaticBankAllocations, automaticMatches, suggestBankDistribution } from '../public/bank-fx.js';
import { open, payload } from '../public/accounting-feed.js';

const day = '2026-01-01', booked = '2026-01-04', due = '2026-01-07';
const account = '111';
const line = (amount,lineNo) => ({account,debit:Math.max(0,amount),credit:Math.max(0,-amount),lineNo});
const state = amounts => ({
  chartOfAccounts:[{code:account,cash:true}],events:[],clearances:[],
  journal:Object.entries(amounts).map(([ref,n])=>({date:day,ref,lines:[line(n)]})),
});
const bank = (amount,description='',date=booked) => ({cashAccount:account,date,amount,description});
const compact = allocations => allocations.map(({movement:m,allocatedAmount})=>[m.ref,allocatedAmount]);

test('رصيد السند ورصيد الحركة حدان مستقلان، وتبقى المطابقة الجزئية اختيارية',()=>{
  const ledger = state({'PAY-1':2025,'PAY-2':1001});
  ledger.clearances.push({transactionRef:'PAY-1',cashAccount:account,ref:'EARLY',date:day,allocatedAmount:1024});
  const rows = [bank(100,'دفعة PAY-1'),{...bank(1500,'دفعة ثانية pay-1'),allocatedAmount:599,remainingAmount:901}];
  const before = structuredClone({ledger,rows});
  assert.deepEqual(automaticMatches(ledger,rows),[]);
  assert.deepEqual(compact(automaticBankAllocations(ledger,rows)),[['PAY-1',100],['PAY-1',901]]);
  for (const order of [rows,[...rows].reverse()]) {
    assert.deepEqual(automaticBankAllocations(ledger,[...order,bank(1,'PAY-1')]),[]);
  }
  assert.deepEqual(automaticBankAllocations(ledger,[bank(1001,'',day)]),[]);
  assert.deepEqual({ledger,rows},before);
});

test('المراجع الصريحة تسمح بالتوزيع الكامل وتحجب التنافس بين المطالبات المختلفة',()=>{
  const ledger = state({'A-1':105,'B/2':200,'C-3':305,'R-4':-50});
  const combined = bank(305,'A-1 + B/2',day);
  assert.deepEqual(compact(automaticBankAllocations(ledger,[combined])),[['A-1',105],['B/2',200]]);
  assert.deepEqual(automaticBankAllocations(ledger,[combined,bank(1,'A-1')]),[]);
  assert.deepEqual(automaticBankAllocations(ledger,[bank(105,'',day),bank(1,'A-1')]),[]);
  assert.deepEqual(automaticBankAllocations(ledger,[bank(305,'A-1 / R-4',day)]),[]);
  assert.deepEqual(automaticBankAllocations(ledger,[{...combined,amount:304}]),[]);
  const proposed = suggestBankDistribution(ledger,{...combined,amount:304});
  assert.equal(proposed.reason,'reference');
  assert.deepEqual(compact(proposed.allocations),[['A-1',105],['B/2',199]]);
  assert.deepEqual(compact(automaticBankAllocations(ledger,[bank(105,'',day)])),[['A-1',105]]);
});

test('تُستبعد أرقام الحسابات المحجوبة وأجزاء المبالغ وتداخل المراجع وتكرار البنود',()=>{
  const ledger = state({'9012':500,'JV/5':200,'JV':100,'Rcpt-7':10,'RCPT-7':20});
  ledger.journal.push({ref:'REPEATED',date:day,lines:[line(1,1),line(2,3)]});
  for (const text of ['••••9012','***9012','9012.50','JV/5','rcpt-7','REPEATED']) {
    const row = bank(900,text);
    assert.deepEqual(automaticBankAllocations(ledger,[row]),[],text);
    assert.equal(suggestBankDistribution(ledger,row).reason,'ambiguous',text);
  }
  assert.deepEqual(compact(automaticBankAllocations(ledger,[bank(4,'رقم 9012')])),[['9012',4]]);
  assert.deepEqual(automaticBankAllocations(ledger,[bank(100,'JV-22')]),[]);
});

test('اقتراح مجموعة فريدة بمبالغ صحيحة مع استبعاد الجهات الأخرى والبنود غير المؤهلة',()=>{
  const ledger = state({'R-1':1001,'R-2':2500,'R-3':1400,'R-4':-3501,'R-5':3501});
  ledger.journal.at(-1).date=due;
  ledger.journal.push({ref:'DIFFERENT',date:day,lines:[{...line(3501),account:'222'}]});
  ledger.chartOfAccounts.push({cash:true,code:'222'});
  const row = {...bank(4001),remainingAmount:3501,allocatedAmount:500};
  assert.deepEqual(automaticBankAllocations(ledger,[row]),[]);
  const {reason,allocations} = suggestBankDistribution(ledger,row);
  assert.equal(reason,'combination');
  assert.deepEqual(compact(allocations),[['R-1',1001],['R-2',2500]]);
  assert.equal(suggestBankDistribution(ledger,bank(1400)).reason,'exact');
  assert.equal(suggestBankDistribution(ledger,bank(6000)).reason,'partial');
  assert.equal(suggestBankDistribution(ledger,bank(3501,'R-5')).reason,'unavailable');
  ledger.journal.push({date:day,ref:'ALT',lines:[line(2101)]});
  assert.deepEqual(suggestBankDistribution(ledger,row),{reason:'ambiguous',allocations:[]});
  assert.deepEqual(suggestBankDistribution({...ledger,closedThrough:booked},row),{reason:'unavailable',allocations:[]});
});

test('يتوقف البحث عن مجموع بديل عند الغموض أو تجاوز حدود المعاينة',()=>{
  const repeated = state({A:10,B:10,C:40,D:60});
  assert.equal(suggestBankDistribution(repeated,bank(50)).reason,'ambiguous');
  assert.equal(suggestBankDistribution(repeated,bank(10)).reason,'ambiguous');
  const many = amounts => state(Object.fromEntries(amounts.map((amount,i)=>['PAY-'+i,amount])));
  const large = many(Array.from({length:24},(_,i)=>2**i));
  assert.deepEqual(suggestBankDistribution(large,bank(65537)).allocations,[]);
  assert.deepEqual(suggestBankDistribution(many(Array(101).fill(1)),bank(101)).allocations,[]);
  const one = suggestBankDistribution(state({A:401}),bank(300));
  assert.equal(one.reason,'partial');
  assert.deepEqual(compact(one.allocations),[['A',300]]);
});

test('تستخدم مطابقة الشيك صافي العملة الأجنبية وموعد الاستحقاق ودقة الحساب',()=>{
  for (const precision of [0,2,3]) {
    const wallet = {ref:account,date:day,precision,currency:['JPY',null,'USD','KWD'][precision]};
    const movement = {date:day,ref:'FX-PAY',fxAccount:account,units:-555*10**(3-precision),allocatedAmount:105};
    const cheque = {paymentRef:movement.ref,ref:'CHQ',chequeDate:due,chequeNo:'0007',fxAccount:account};
    const ledger = {fx:{accounts:[wallet],movements:[movement]},banking:{cheques:[cheque]}};
    const row = {date:due,description:'Cheque 0007',fxAccount:account,currency:wallet.currency,precision,amount:-501};
    for (const patch of [{date:booked},{amount:501},{currency:'EUR'},{precision:1},{fxAccount:'other'}]) {
      assert.deepEqual(automaticBankAllocations(ledger,[{...row,...patch}]),[]);
      assert.equal(suggestBankDistribution(ledger,{...row,...patch}).reason,'unavailable');
    }
    const parts = automaticBankAllocations(ledger,[row]);
    assert.equal(parts[0].movement.chequeRef,'CHQ');
    assert.deepEqual(compact(parts),[['FX-PAY',450]]);
    assert.deepEqual(compact(suggestBankDistribution(ledger,row).allocations),compact(parts));
  }
});

test('تفعيل المطابقة بعد المزامنة معزول عن الكشف المحلي ويحفظ الإعداد عند فتح الجدولة',()=>{
  const connection = {cashAccount:account,id:'a'.repeat(64),sandbox:false,provider:'lean'};
  const schedule = {...connection,connectionId:connection.id,enabled:true,autoPartial:true};
  let form;
  const ctx = {state:{...state({}),mode:'live',start:day,accounts:{111:['Bank']},
    bankFeed:{connections:[connection],rows:[],schedules:[schedule]}},
    tr:String,E:String,month:'2026-01',today:()=>due,tf:()=>({}),df:()=>({}),nf:()=>({}),
    formHTML:(id,fields,body,attrs)=>({id,body,attrs}),dialog:(_,title,data)=>{form=data;}};
  const request = {cashAccount:account,from:day,to:due};
  open(ctx,'acc-feed-auto','local:111');
  assert.equal(form.attrs,'data-manual="1"');
  assert.match(form.body,/name="autoPartial">/);
  assert.deepEqual(payload({...form,dataset:{manual:'1'}},{...request,autoPartial:'on'})[1],
    {...request,manual:true,autoPartial:true});
  open(ctx,'acc-feed-sync',account);
  assert.deepEqual(payload(form,request)[1],request);
  assert.deepEqual(payload(form,{...request,autoPartial:'on'})[1],{...request,autoPartial:true});
  open(ctx,'acc-feed-schedule',connection.id);
  assert.match(form.body,/name="autoPartial" checked/);
  assert.doesNotMatch(form.body,/name="autoMatch"/);
});
