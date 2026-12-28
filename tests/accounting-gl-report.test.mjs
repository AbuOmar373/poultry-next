import test from 'node:test';
import assert from 'node:assert/strict';
import {generalLedger} from '../app/accounts/_components/reports/gl-report.js';
import {farmRoute} from '../public/farm-routes.js';

const opening='2024-09-01';
const trial=[
  ['111','asset','900'],['119','asset','900'],['112','asset'],['211','liability'],
  ['301','equity'],['405','income'],['519','expense'],['513','expense'],
].map(([account,group,parent])=>({account,group,parent,name:'اسم '+account}));
const chartOfAccounts=[{code:'900',name:'سيولة',group:'asset',isGroup:true},
  ...trial.map(row=>({...row,code:row.account}))];
const debit=(account,debit,scope)=>({account,debit,credit:0,...scope});
const credit=(account,credit,scope)=>({account,debit:0,credit,...scope});
const post=(ref,date,dr,cr,amount,scope)=>({ref,date,lines:[debit(dr,amount),credit(cr,amount)],...scope});
const movements=report=>report.items.filter(r=>!r.kind);
const sections=(report,kind)=>report.items.filter(r=>r.kind===kind);
const multi=selection=>JSON.stringify(selection);

function state(journal,changes={}) {
  return {start:opening,month:'2025-02',trial,chartOfAccounts,baseCurrency:'SAR',journal,
    events:journal.map(({ref,date})=>({ref,date,type:'journal'})),...changes};
}
function report(data,fields={},from='2025-01') {
  const {params}=farmRoute('/accounts/general-ledger?'+new URLSearchParams(fields));
  return generalLedger({state:data,params,tr:String,ledgerDetails:true},from);
}

test('الفترة الفعلية الافتراضية شهر حتى اليوم مع ضبط آخر فبراير وبداية المزرعة',()=>{
  const data=state([],{mode:'live',month:'2024-03',start:'2024-01-01'});
  const range=(params={})=>generalLedger({state:data,tr:String,params:new URLSearchParams(params),
    today:()=>'2024-03-31'},'2024-03');
  assert.equal(range().first,'2024-02-29');
  assert.equal(range().last,'2024-03-31');
  assert.equal(range({from:'2024-03'}).first,'2024-03-01');
  data.start='2024-03-07';
  assert.equal(range().first,'2024-03-07');
});

test('يبدأ دخل السنة ومصروفها من أول شهرها المالي بينما يستمر رصيد البنك عبر السنوات',()=>{
  const data=state([
    post('START',opening,'111','301',1000),
    post('OLD','2024-09-30','519','111',200),
    post('SALE','2024-09-30','111','405',400),
    post('OCT','2024-10-01','519','111',300),
    post('A','2025-01-03','519','111',90),
    post('B','2025-01-04','519','111',25),
    post('C','2025-01-05','519','111',5),
  ],{professional:[{kind:'fiscal-year',from:'2024-10',to:'2025-09'}]});
  data.events[0].type='open_cash';
  const range={glFrom:'2025-01-03',glTo:'2025-01-04'};
  const expenses=report(data,{...range,account:'519'});
  assert.equal(expenses.total.opening,300);
  assert.equal(expenses.total.closing,415);
  assert.equal(report(data,{...range,account:'405'}).total.opening,0);
  const bank=report(data,{...range,account:'111'});
  assert.equal(bank.total.opening,900);
  assert.deepEqual(movements(bank).map(r=>[r.ref,r.balance]),[['A',810],['B',785]]);
  const noOpening=report(data,{...range,account:'111',glFlags:'noOpening'});
  assert.equal(noOpening.total.closing,-115);
  assert.deepEqual(sections(noOpening,'opening'),[]);
  const first={glFrom:opening,glTo:opening,account:'111'};
  assert.equal(report(data,first).count,0);
  assert.equal(report(data,first).total.opening,1000);
  assert.equal(report(data,{...first,glFlags:'showOpening'}).total.debit,1000);
  assert.equal(report(data,{...first,voucher:'START',day:opening}).total.debit,1000);
});

test('تفرّع الحسابات واختيار أكثر من حساب وتصنيفها يعطي المجاميع الفرعية دون مضاعفة الحركات',()=>{
  const data=state([
    post('FIRST','2024-12-15','111','301',4000),
    post('ONE','2025-01-03','119','111',850),
    post('TWO','2025-01-04','112','405',950),
    post('THREE','2025-01-05','111','112',600),
  ],{professional:[{kind:'account-category',code:'BANK',group:'asset',accounts:['119']}]});
  const byAccount=report(data,{account:'900',groupBy:'account'});
  assert.equal(byAccount.count,3);
  assert.deepEqual(sections(byAccount,'closing').map(r=>[r.first.account,r.balance]),[['111',3750],['119',850]]);
  assert.deepEqual(sections(byAccount,'subtotal').map(r=>[r.debit,r.credit]),[[600,850],[850,0]]);
  const category=report(data,{category:'BANK',account:'asset'});
  assert.deepEqual(movements(category).map(r=>r.account),['119']);
  const mixed=report(data,{account:'900',glMulti:multi({account:['111','112']})});
  assert.equal(mixed.count,5);
  assert.equal(mixed.total.closing,4950);
  assert.equal(mixed.total.debit,2400);
  assert.equal(mixed.total.credit,1450);
});

test('يحافظ رابط السند على رصيد الحساب الفعلي وتجمع مراجع الدفعة في سند واحد',()=>{
  const data=state([
    post('START','2024-12-01','111','301',100),
    post('PRE','2025-01-02','111','301',80),
    post('PAY','2025-01-03','111','112',160),
    post('PAY-2','2025-01-03','111','112',240),
    post('POST','2025-01-04','111','301',50),
  ],{paymentEntries:[{ref:'PAY',refs:['PAY','PAY-2'],party:'عميل'}]});
  for (const [i,invoice] of [[2,'INV-A'],[3,'INV-B']]) Object.assign(data.events[i],{type:'receive',invoice});
  const linked=report(data,{voucher:'PAY',day:'2025-01-03',account:'111'});
  assert.deepEqual(movements(linked).map(r=>[r.ref,r.linked,r.balance]),[['PAY',true,340],['PAY-2',true,580]]);
  assert.equal(linked.total.debit,400);
  assert.equal(report(data,{voucher:'PAY',day:'2025-01-04'}).count,0);
  assert.deepEqual(movements(report(data,{against:'INV-B'})).map(r=>[r.ref,r.account]),[['PAY-2','112']]);
  const groups=report(data,{groupBy:'voucher'});
  assert.deepEqual(sections(groups,'subtotal').map(r=>[r.first.ref,r.debit,r.credit]),
    [['PRE',80,80],['PAY',400,400],['POST',50,50]]);
});

test('يطبق مرشحات الدفتر والمشروع والمركز والأبعاد على السطر نفسه ويدعم القيم غير المعيّنة',()=>{
  const date='2025-01-10';
  const data=state([{ref:'J',date,lines:[
    debit('519',100,{center:'C1',book:'MAIN',dimensions:{PROJECT:'A',TEAM:'RED'}}),
    debit('519',200,{center:'C2',book:'SECOND',dimensions:{PROJECT:'B',TEAM:'BLUE'}}),
    debit('519',50),credit('111',350),
  ]}],{
    setup:[{type:'cost_center',ref:'C'},{type:'cost_center',ref:'C1',parentCenter:'C'},
      {type:'cost_center',ref:'C2',parentCenter:'C'},{type:'finance_book',ref:'MAIN'},{type:'finance_book',ref:'SECOND'}],
    professional:[{kind:'dimension',code:'book',defaultRef:'MAIN'},
      {kind:'custom-dimension',code:'TEAM',name:'الفريق',options:[{code:'RED'},{code:'BLUE'}]},
      {kind:'custom-dimension',code:'PROJECT',name:'المشروع',options:[{code:'A',name:'ألف'},{code:'B',name:'باء'}]}],
  });
  const selected=fields=>report(data,{account:'519',...fields});
  assert.equal(selected({center:'C'}).total.debit,100);
  assert.equal(selected({center:'C',glFlags:'allBooks'}).total.debit,300);
  assert.equal(selected({voucher:'J'}).total.debit,350);
  assert.equal(selected({book:'MAIN','dimension-TEAM':'BLUE'}).count,0);
  assert.equal(selected({center:'C1',glMulti:multi({project:['B']})}).count,0);
  assert.equal(selected({glMulti:multi({center:['C1',''],project:['A',''],'dimension-TEAM':['RED','']})}).total.debit,150);
  assert.equal(selected({book:'MAIN'}).total.debit,100);
  assert.equal(selected({glFlags:'defaultBook'}).total.debit,150);
  assert(selected({book:'SECOND',glFlags:'defaultBook'}).error);
});

test('يفصل التجميع الأبعاد ويحفظ ترتيب البنود النقدية المكررة حتى عند إخفاء الأبعاد',()=>{
  const data=state([{ref:'BANK',date:'2025-01-01',lines:[
    debit('519',200,{center:'EAST'}),debit('519',300,{center:'WEST'}),
    credit('111',400,{lineNo:3}),credit('111',100,{lineNo:4}),
  ]}]);
  const before=structuredClone(data);
  assert.equal(report(data).count,4);
  const grouped=report(data,{glFlags:'noDimensions'});
  assert.equal(grouped.count,3);
  assert(grouped.numbered);
  assert.deepEqual(movements(grouped).map(r=>[r.account,r.lineNo,r.balance]),
    [['519',undefined,500],['111',3,-400],['111',4,-500]]);
  assert.equal(report(data,{glFlags:'noDimensions',groupBy:'none'}).count,4);
  assert.deepEqual(data,before);
});

test('يُحسب صافي الحساب المدين والدائن للسند الموحّد دون تغيير بياناته الأصلية',()=>{
  const date='2025-01-02', ref='J';
  const data=state([{date,ref,lines:[debit('112',700),credit('112',210),credit('405',490)]}],
    {events:[{type:'journal',date,ref,party:'موزع'}]});
  const gross=report(data,{account:'112'});
  const net=report(data,{account:'112',glFlags:'net'});
  assert.deepEqual([gross.total.debit,gross.total.credit,gross.total.closing],[700,210,490]);
  assert.deepEqual([net.total.debit,net.total.credit,net.total.closing],[490,0,490]);
  assert.equal(movements(net)[0].meta.transactionDebit,490);
  assert.equal(movements(net)[0].meta.transactionCredit,0);
  assert.equal(report(data,{groupBy:'none',account:'112'}).count,2);
});

test('تُحفظ دقة عملة العملية عند توزيع مركز التكلفة وتُستبعد الأسعار اللاحقة لنهاية الكشف',()=>{
  const date='2025-01-02';
  const data=state([post('FX',date,'519','301',1504,{center:'ALL',
    centerAllocation:[{center:'A',bps:3333},{center:'B',bps:6667}]})],{
    journalEntries:[{ref:'FX',type:'journal',lines:[
      {debit:'1.203',currency:'KWD',precision:3,fxRate:'12.5'},
      {credit:'1.203',currency:'KWD',precision:3,fxRate:'12.5'},
    ]}],
    setup:[{type:'cost_center',ref:'A'},{type:'cost_center',ref:'B'}],
    fx:{accounts:[{currency:'KWD',precision:3}],rates:[
      {date:'2025-01-01',currency:'KWD',fxRate:'12.5',purpose:'market'},
      {date:'2025-01-20',currency:'KWD',fxRate:'13',purpose:'market'},
      {date:'2025-02-01',currency:'KWD',fxRate:'15',purpose:'market'},
    ]},
  });
  const filter={glTo:'2025-01-31',glCurrency:'KWD'};
  const original=report(data,filter);
  assert.equal(original.fxPrecision,3);
  assert.equal(original.total.debit,1203);
  assert.equal(original.total.credit,1203);
  assert.equal(report(data,{...filter,center:'A'}).total.debit,401);
  assert.equal(report(data,{...filter,center:'B'}).total.debit,802);
  const revalued=report(data,{...filter,glFlags:'closingRate,noDimensions'});
  assert.equal(revalued.total.debit,1157);
  assert.equal(revalued.total.credit,1157);
  assert.equal(movements(revalued)[0].meta.transactionDebit,1203);
  assert(report(data,{...filter,glFlags:'company'}).error);
  assert(report(data,{glCurrency:'USD'}).error);
});

test('يفصل كشف الطرف دور المورد عن العميل نفسه ويستبعد الإشعارات وفروق الصرف المطلوبة',()=>{
  const name='المزارع';
  const data=state([
    post('OLD','2024-12-12','112','405',1000),
    post('AR','2025-01-01','112','405',600),
    post('AP','2025-01-02','519','211',300),
    post('RC','2025-01-03','111','112',250),
    post('CN','2025-01-04','405','112',100),
    post('GAIN','2025-01-05','111','405',10),
    post('REVAL','2025-01-06','111','405',20),
  ],{
    invoices:[{ref:'OLD',party:name,side:'ar',account:'112'},{ref:'AR',party:name,side:'ar',account:'112'},
      {ref:'AP',party:name,side:'ap',account:'211'}],
    journalEntries:[{ref:'GAIN',voucherType:'exchange_gain_loss'}],
  });
  ['sale','sale','purchase','receive','credit_note','journal','fx_revalue'].forEach((type,i)=>data.events[i].type=type);
  data.events[3].invoice=data.events[4].invoice='AR';
  const grouped=report(data,{groupBy:'party'});
  assert.deepEqual(sections(grouped,'closing').map(r=>[r.first.meta.partyType,r.balance]),
    [['customer',1250],['supplier',-300]]);
  const customers=report(data,{groupBy:'party',partyType:'customer',glMulti:multi({party:[name]}),glFlags:'ignoreNotes'});
  assert.equal(customers.total.opening,1000);
  assert.equal(customers.total.debit,600);
  assert.equal(customers.total.credit,250);
  assert.equal(customers.total.closing,1350);
  assert.deepEqual(movements(report(data,{account:'111',glFlags:'ignoreFx'})).map(r=>r.ref),['RC']);
});

test('تظهر الحركات الملغاة للمراجعة فقط وتُستبعد من الرصيد الافتتاحي والمجاميع والروابط',()=>{
  const data=state([post('P','2025-01-02','111','301',250)],{
    cancelledLedger:['2024-12-31','2025-01-01'].map((date,i)=>post('VOID'+i,date,'111','301',500,{
      cancelled:true,voidReason:'تصحيح',event:{type:'journal',ref:'VOID'+i,date},
    })),
  });
  const filtered=report(data,{account:'111'});
  const archived=report(data,{account:'111',glFlags:'cancelled'});
  assert.equal(filtered.count,1);
  assert.equal(archived.count,2);
  assert.deepEqual(archived.total,filtered.total);
  assert.deepEqual(movements(archived).map(r=>[r.ref,r.balance,r.linked]),[['VOID1',null,false],['P',250,true]]);
});

test('يرفض نطاقًا غير متاح أو اختيارًا يتعارض مع طريقة التجميع دون عرض أرقام مضللة',()=>{
  const data=state([post('P','2025-01-02','111','301',250)]);
  for (const fields of [
    {glFrom:'2025-01-15',glTo:'2025-01-03'},{glTo:'2025-03-01'},
    {groupBy:'account',account:'111'},{groupBy:'voucher',voucher:'P'},
  ]) {
    const result=report(data,fields);
    assert(result.error);
    assert.equal(result.count,0);
  }
});

test('تغيّر إعادة تقييم المحفظة القيمة الدفترية ولا تغيّر وحدات العملة وعرض سعر التقرير مستقل',()=>{
  const date='2025-01-05';
  const ledger=state([post('BUY1',date,'FX1','111',375),post('BUY2',date,'FX1','111',800),
    post('REVALUE','2025-01-20','FX1','405',5)],{
    trial:[...trial,{account:'FX1',group:'asset',name:'عملات'}],
    events:[{ref:'BUY1',date,type:'fx_buy'},{ref:'BUY2',date,type:'fx_buy'},
      {ref:'REVALUE',date:'2025-01-20',type:'fx_revalue'}],
    fx:{accounts:[{ref:'D1',currency:'USD',precision:2},{ref:'D2',currency:'EUR',precision:2}],
      rates:[{ref:'Q',currency:'USD',purpose:'market',date,fxRate:'3.75'},
        {ref:'END',currency:'USD',purpose:'market',date:'2025-01-18',fxRate:'4'}],
      movements:[{ref:'BUY1',fxAccount:'D1',units:1000,rateRef:'Q'},{ref:'BUY2',fxAccount:'D2',units:2000},
        {ref:'REVALUE',fxAccount:'D1',units:0,rateRef:'END'}]},
  });
  const filter={account:'FX1',fxAccount:'D1'};
  const wallet=report(ledger,filter);
  assert.equal(wallet.currency,'USD');
  assert.deepEqual(movements(wallet).map(r=>[r.ref,r.balance]),[['BUY1',100],['REVALUE',100]]);
  const company=report(ledger,{...filter,glFlags:'company'});
  assert.equal(company.currency,'SAR');
  assert.equal(company.total.closing,380);
  assert.equal(report(ledger,{...filter,glFlags:'closingRate'}).total.closing,95);
  assert.equal(report(ledger,{...filter,glFlags:'company,ignoreFx'}).total.closing,375);
  assert(report(ledger,{account:'FX1',fxAccount:'unknown'}).error);
});

test('لا يخلط التحويل بعملة عرض واحدة أسعار المستند وأسعار الإقفال في القيد نفسه',()=>{
  const date='2025-01-02';
  const data=state([post('FX',date,'519','301',1504)],{
    journalEntries:[{ref:'FX',type:'journal',lines:[
      {debit:'1.203',currency:'KWD',precision:3,fxRate:'12.5'},{credit:'15.04'}]}],
    fx:{accounts:[{ref:'D',currency:'KWD',precision:3}],rates:[
      {date:'2025-01-20',currency:'KWD',fxRate:'13',purpose:'market'}]},
  });
  const result=report(data,{glCurrency:'KWD'});
  assert.deepEqual([result.total.debit,result.total.credit,result.total.closing],[1157,1157,0]);
  assert.equal(movements(result)[0].meta.transactionDebit,1203);
});
