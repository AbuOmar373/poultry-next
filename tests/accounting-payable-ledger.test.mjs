import assert from 'node:assert/strict';
import test from 'node:test';
import {compute} from '../lib/engine.mjs';
import {ledgerPostings} from '../app/accounts/_components/reports/gl-report.js';
import {payableAdvanceSources,receivableVouchers} from '../app/accounts/_components/parties/receivable-ledger.js';

const start='2025-01-01',end='2025-03-31';
const e=(type,ref,fields,date=start)=>({type,ref,date,...fields});
const cash=e('open_cash','O',{amount:'5000'});
const bill=e('purchase','P',{item:'F',location:'MAIN',party:'Vendor',qty:'5',price:'10',
  supplierBill:'EXT-7',billDate:'2024-12-25',dueDate:'2025-01-31',note:'Feed'});
const pay=(ref,amount,date,fields={})=>e('pay',ref,{amount,invoice:'P',...fields},date);
function farm(events,extra={}) {
  const data={mode:'live',events,start,barns:[],items:[{code:'F',group:'feed'}],locations:[{code:'MAIN'}],...extra};
  return {...data,...compute(data,'2025-03')};
}
function run(state,reportDate=end,options={},filters={}) {
  const params=new URLSearchParams({glFlags:'allBooks',glFrom:start,glTo:end,...filters});
  const {postings,error}=ledgerPostings({state,params,tr:String},state.month);
  assert.equal(error,'');
  const through=postings.filter(l=>l.date<=reportDate);
  const after=postings.filter(l=>l.date>reportDate);
  const rows=receivableVouchers(state,through,after,{payable:true,reportDate,...options});
  for (const r of rows) {
    assert.equal(r.invoiced-r.paid-r.credit,r.outstanding);
    assert.equal(r.futurePayments.reduce((n,p)=>n+p.amount,0),r.future);
    assert.equal(r.remaining,r.outstanding-r.future);
  }
  if (!options.partyCurrency) {
    const accounts=new Set(['211','212',...state.chartOfAccounts.filter(a=>a.accountType==='Payable').map(a=>a.code)]);
    const advance=payableAdvanceSources(state,reportDate);
    const expected=through.reduce((n,line)=>{
      const include=accounts.has(line.account) || line.account==='AD1' &&
        (options.includeAdvances || options.employeeAdvances && advance(line)?.employee);
      return include && !line.cancelled?n+line.credit-line.debit:n;
    },0);
    assert.equal(rows.reduce((n,r)=>n+r.outstanding,0),expected);
  }
  return rows;
}
const amounts=rows=>rows.map(r=>[r.ref,r.invoiced,r.paid,r.credit,r.outstanding,r.future]);

test('تظهر أرقام فواتير المورد وتواريخها والخصومات وصافي الرصيد مع الاستقطاع والدفعات اللاحقة',()=>{
  const state=farm([cash,bill,pay('FIRST','20','2025-01-02',{withholdingRate:'10'}),
    e('remit_tax','TAX',{transactionRef:'FIRST',amount:'2',cashAccount:'111'},'2025-01-03'),
    e('debit_note','EXTRA',{invoice:'P',amount:'4',note:'Extra'},'2025-01-08'),
    e('credit_note','DISC',{invoice:'P',amount:'3',note:'Credit'},'2025-01-09'),
    pay('SECOND','31','2025-02-11'),
  ]);
  state.paymentEntries=[{ref:'BANK',refs:['SECOND'],referenceNo:'001',referenceDate:'2025-02-12'}];
  assert.deepEqual(run(state),[]);
  const rows=run(state,'2025-01-20');
  assert.deepEqual(amounts(rows),[['P',5400,2000,300,3100,3100]]);
  const [r]=rows;
  assert.deepEqual([r.party,r.partyType,r.billNo,r.billDate,r.due,r.remarks],
    ['Vendor','supplier','EXT-7','2024-12-25','2025-01-31','Feed']);
  assert.deepEqual(r.futurePayments,[{ref:'BANK',date:'2025-02-11',amount:3100,referenceNo:'001',referenceDate:'2025-02-12'}]);
  assert.deepEqual(amounts(run(state,start)),[['P',5000,0,0,5000,5000]]);
});

test('تنعكس تعديلات تكلفة الأصل في أصل الالتزام عند الترحيل وتبقى ذمم الأجور مستقلة عن المورد',()=>{
  const state=farm([cash,e('open_due','W',{party:'Vendor',direction:'wages',amount:'33'}),
    e('asset','E',{code:'A',name:'Pump',category:'equipment',amount:'610',lifeMonths:'5',readyNow:'yes',
      party:'Vendor',barn:'B'}),
    e('asset_edit','EDIT',{asset:'A',previousRef:'E',category:'equipment',amount:'626',lifeMonths:'5',
      residual:'0',allocationScope:'single',barn:'B'},'2025-01-21'),
    e('asset_edit','EDIT2',{asset:'A',previousRef:'EDIT',category:'equipment',amount:'604',lifeMonths:'5',
      residual:'0',allocationScope:'single',barn:'B'},'2025-02-02'),
    pay('P1','5','2025-01-22',{invoice:'W'}),pay('P2','100','2025-02-01',{invoice:'E'}),
  ],{barns:[{code:'B',name:'Barn'}]});
  const asset=day=>amounts(run(state,day)).find(a=>a[0]==='E');
  assert.deepEqual(asset(start),['E',61000,0,0,61000,10000]);
  assert.deepEqual(asset('2025-01-27'),['E',62600,0,0,62600,10000]);
  assert.deepEqual(asset(end),['E',60400,10000,0,50400,0]);
  const [wages]=run(state,end,{}, {account:'212'});
  assert.deepEqual([wages.partyType,wages.outstanding,wages.billDate],['other',2800,'']);
  assert.equal(run(state).length,2);
});

test('يعرض السداد اللاحق رقم الشيك وتاريخه مع خصم كامل سداد المورد مرة واحدة',()=>{
  const state=farm([cash,bill,
    e('bank_profile','B',{name:'Bank',accountTail:'0012',accountType:'Current',cashAccount:'111'}),
    e('cheque_template','T',{name:'Print',width:175,height:80,dateLeft:10,dateTop:10,payeeLeft:65,payeeTop:26,
      amountLeft:10,amountTop:27}),
    pay('PAY','30','2025-02-01',{withholdingRate:'10'}),
    e('cheque_issue','C',{paymentRef:'PAY',templateRef:'T',chequeDate:'2025-02-11',chequeNo:'007',payee:'Vendor'},
      '2025-02-02'),
  ]);
  const [row]=run(state,start);
  assert.deepEqual(row.futurePayments,[{ref:'PAY',date:'2025-02-01',amount:3000,referenceNo:'007',referenceDate:'2025-02-11'}]);
  assert.equal(row.remaining,2000);
  assert.equal(run(state)[0].paid,3000);
});

test('يرتبط المرتجع النقدي بالدفع الإجمالي في عملة المورد ذات المنازل الثلاث بسعرها وقت القيد',()=>{
  const state=farm([cash,
    e('fx_account','KWD',{currency:'KWD',precision:3,fxName:'KWD'}),
    e('fx_rate','Q1',{currency:'KWD',purpose:'market',fxRate:'12.5'}),
    e('fx_rate','Q2',{currency:'KWD',purpose:'market',fxRate:'13'},'2025-02-01'),
    {...bill,invoiceRateRef:'Q1',price:'2.001'},
    pay('OUT','4.005','2025-02-02',{settlementRateRef:'Q2'}),
    e('return_item','BACK',{invoice:'P',qty:'1',refundAmount:'2.001',cashAccount:'111',note:'Refund'},'2025-02-10'),
    pay('OUT2','1.123','2025-02-20',{settlementRateRef:'Q2'}),
  ]);
  const rows=run(state,'2025-02-14',{partyCurrency:true});
  assert.equal(rows[0].currency,'KWD');
  assert.deepEqual(amounts(rows),[['P',10005,2004,2001,6000,1123]]);
  const [current]=run(state);
  const [invoice]=state.invoices;
  assert.deepEqual([current.outstanding,current.paid,current.credit],[invoice.balance,invoice.paid,invoice.returned]);
});

test('تُرد المبالغ المطابقة والمفكوكة إلى دفعة المورد الأصلية دون سداد لاحق وهمي',()=>{
  const state=farm([cash,e('fx_account','USD',{currency:'USD',precision:2,fxName:'USD'}),
    e('fx_rate','Q',{currency:'USD',purpose:'market',fxRate:'4'}),{...bill,invoiceRateRef:'Q'},
    e('advance','A',{direction:'ap',party:'Vendor',amount:'100',cashAccount:'111'}),
    e('allocate_advance','MATCH',{invoice:'P',transactionRef:'A',amount:'100',settlementRateRef:'Q',
      invoiceAmount:'25'},'2025-01-04'),
    e('unlink_payment','UNDO',{invoice:'P',transactionRef:'MATCH',note:'Cancel'},'2025-01-15'),
    pay('PP','5','2025-02-02',{settlementRateRef:'Q',withholdingRate:'10'}),
    e('unlink_payment','REOPEN',{invoice:'P',transactionRef:'PP',note:'Detach'},'2025-02-12'),
  ]);
  assert.deepEqual(amounts(run(state,start)),[['P',20000,0,0,20000,0]]);
  const options={includeAdvances:true,partyCurrency:true};
  assert.equal(run(state,start,{...options,groupVoucher:true}).find(row=>row.ref==='P').future,0);
  assert.deepEqual(amounts(run(state,'2025-01-08',options)),[['P',5000,2500,0,2500,0]]);
  assert.deepEqual(run(state,end,options).map(r=>[r.ref,r.currency,r.outstanding]).sort(),
    [['A','SAR',-10000],['P','USD',5000],['REOPEN','USD',-500]]);
  assert.equal(run(state,end,{includeAdvances:true}).length,3);
});

test('معالجة سلف الموظفين تتطلب ارتباطًا صريحًا بالأجور في تاريخ التقرير ولا تدمج الطرف المتطابق بالاسم',()=>{
  const state=farm([cash,e('open_due','W',{direction:'wages',party:'Worker',amount:'100'}),
    e('advance','WORK',{direction:'ap',party:'Worker',amount:'30',cashAccount:'111'}),
    e('advance','OTHER',{direction:'ap',party:'Worker',amount:'10',cashAccount:'111'}),
    e('allocate_advance','APPLY',{transactionRef:'WORK',invoice:'W',amount:'20'},'2025-01-10'),
    pay('WAGES','15','2025-02-03',{invoice:'W'}),
    e('unlink_payment','DETACH',{invoice:'W',transactionRef:'WAGES',note:'Split'},'2025-02-10'),
  ]);
  const options={employeeAdvances:true};
  assert.deepEqual(run(state,start,options).map(r=>r.ref),['W']);
  assert.deepEqual(run(state,'2025-01-15',options).map(r=>[r.ref,r.outstanding,r.partyType]).sort(),
    [['W',8000,'other'],['WORK',-1000,'other']]);
  const rows=run(state,end,{...options,includeAdvances:true});
  assert.deepEqual(rows.filter(r=>r.employeeAdvance).map(r=>[r.ref,r.outstanding]).sort(),[['DETACH',-1500],['WORK',-1000]]);
  assert.equal(rows.find(r=>r.ref==='OTHER').partyType,'supplier');
  assert.equal(run(state).length,1);
});

test('تغلق قيود الشطب الأجنبية ذمم المورد وتستعيدها في تاريخ العكس بدقة الدينار',()=>{
  const lines=[{account:'211',debit:'125'},{account:'406',credit:'125'}];
  const writeOff=e('journal','WO',{note:'Relief',lines,postedWriteOff:{side:'ap',refs:['P'],
    foreign:[{currency:'KWD',precision:3,amount:10000,rateRef:'Q'}]}},'2025-01-15');
  const state=farm([e('fx_account','FX',{currency:'KWD',precision:3,fxName:'KWD'}),
    e('fx_rate','Q',{currency:'KWD',purpose:'market',fxRate:'12.5'}),
    {...bill,invoiceRateRef:'Q',price:'2'},writeOff,
    e('reverse_journal','REV',{journalRef:'WO',note:'Undo'},'2025-02-01'),
  ]);
  const source={...lines[0],reference:'P',party:'Vendor',currency:'KWD',invoiceAmount:'10',fxRate:'12.5'};
  for (const headers of [[],[{...writeOff,lines:[source,lines[1]]}]]) {
    state.journalEntries=headers;
    assert.deepEqual(amounts(run(state,'2025-01-10',{partyCurrency:true})),[['P',10000,0,0,10000,0]]);
    assert.deepEqual(run(state,'2025-01-16'),[]);
    assert.deepEqual(amounts(run(state,end,{partyCurrency:true})),[['P',10000,0,0,10000,0]]);
  }
});

test('يحسب رصيد الحسابات الدائنة المخصصة لكل طرف ويربط التسوية الجزئية بالفاتورة أو القيد',()=>{
  const trial=['260','261'].map(account=>({account,name:account,group:'liability'}));
  const chartOfAccounts=trial.map(a=>({...a,code:a.account,accountType:'Payable'}));
  const lines=[{account:'260',party:'A',credit:200,debit:0},{account:'261',party:'A',credit:150,debit:0},
    {account:'261',party:'B',credit:0,debit:100}];
  const events=[e('journal','J',{lines,dueDate:'2025-01-15',note:'Manual'}),
    e('journal','PAY',{lines:[{account:'260',party:'A',reference:'J',debit:0,credit:30},
      {account:'260',party:'A',reference:'J',debit:160,credit:0}]},'2025-02-03')];
  const state={trial,chartOfAccounts,events,start,month:'2025-03',journal:events.map(row=>({...row})),
    journalEntries:[{...events[0],billNo:'PI-7',billDate:'2024-12-26'}]};
  assert.deepEqual(amounts(run(state,start)),[
    ['J',200,0,0,200,130],['J',150,0,0,150,0],['J',0,100,0,-100,0],
  ]);
  const rows=run(state,end,{groupVoucher:true});
  assert.deepEqual(amounts(rows),[['J',350,130,0,220,0],['J',0,100,0,-100,0]]);
  assert.deepEqual([rows[0].billNo,rows[0].billDate,rows[0].partyType],['PI-7','2024-12-26','supplier']);
  assert.deepEqual(rows[0].accounts,['260','261']);
  state.invoices=[{ref:'J',account:'260',party:'A',side:'ap',date:start}];
  assert.equal(run(state).find(r=>r.account==='260').outstanding,70);
  assert.deepEqual(receivableVouchers(state,[{account:'260',cancelled:true}],[],{payable:true}),[]);
});

test('تظهر بواقي التقييم في الحساب الدائن فقط عند تفعيل خيار إعادة التقييم',()=>{
  const leg=(ref,credit,transactionCredit)=>({account:'211',ref,date:start,credit,debit:0,
    meta:{party:'Supplier',voucherCode:'journal',transactionCurrency:'KWD',transactionPrecision:3,
      transactionCredit,transactionDebit:0}});
  const lines=[leg('BOOK',1,0),leg('LOCAL',0,1),leg('BALANCED',0,0)];
  for (const partyCurrency of [false,true]) {
    assert.deepEqual(receivableVouchers({},lines,[],{payable:true,partyCurrency}),[]);
    const rows=receivableVouchers({},lines,[],{payable:true,partyCurrency,revalue:true});
    assert.deepEqual(rows.map(r=>[r.ref,r.baseOutstanding,r.partyOutstanding]),[['BOOK',1,0],['LOCAL',0,1]]);
    assert.deepEqual(rows.map(r=>r.outstanding),partyCurrency?[0,1]:[1,0]);
  }
});
