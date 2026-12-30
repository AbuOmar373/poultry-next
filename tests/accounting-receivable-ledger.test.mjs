import test from 'node:test';
import assert from 'node:assert/strict';
import {compute} from '../lib/engine.mjs';
import {ledgerPostings} from '../app/accounts/_components/reports/gl-report.js';
import {receivableVouchers} from '../app/accounts/_components/parties/receivable-ledger.js';

const start='2025-01-01',end='2025-03-31';
const e=(type,ref,fields,date=start)=>({type,ref,date,...fields});
const goods={item:'F',location:'MAIN',qty:'5',price:'10',party:'Store'};
const purchase=e('purchase','P',goods);
const sale=e('sale','S',{...goods,product:'item',party:'Client',dueDate:'2025-01-31'});
function farm(events,extra={}) {
  const data={start,events,mode:'live',barns:[],items:[{code:'F',group:'feed'}],locations:[{code:'MAIN'}],...extra};
  return {...data,...compute(data,end.slice(0,7))};
}

function run(state,reportDate=end,options={},scope={}) {
  const params=new URLSearchParams({glFrom:start,glTo:end,glFlags:'allBooks',...scope});
  const {postings,error}=ledgerPostings({state,tr:String,params},state.month);
  assert.equal(error,'');
  const lines=postings.filter(l=>l.date<=reportDate);
  const rows=receivableVouchers(state,lines,postings.filter(l=>l.date>reportDate),{reportDate,...options});
  for (const row of rows) {
    assert.equal(row.invoiced-row.paid-row.credit,row.outstanding);
    assert.equal(row.remaining,row.outstanding-row.future);
    assert.equal(row.futurePayments.reduce((s,p)=>s+p.amount,0),row.future);
  }
  if (!options.partyCurrency) {
    const accounts=['112',...state.chartOfAccounts.filter(a=>a.accountType==='Receivable').map(a=>a.code)];
    if (options.includeAdvances) accounts.push('AD2');
    const expected=lines.reduce((n,l)=>n+(accounts.includes(l.account)?l.debit-l.credit:0),0);
    assert.equal(rows.reduce((n,row)=>n+row.outstanding,0),expected);
  }
  return rows;
}
const summary=rows=>rows.map(({ref,invoiced,paid,credit,outstanding,future})=>[ref,invoiced,paid,credit,outstanding,future]);

test('تتبع الذمم إشعارات الفاتورة والتحصيل اللاحق بالمرجع دون تعديل الرصيد التاريخي',()=>{
  const state=farm([purchase,sale,
    e('receive','R',{invoice:'S',amount:'10'},'2025-01-11'),
    e('debit_note','D',{invoice:'S',note:'Adjustment',amount:'3'},'2025-01-15'),
    e('credit_note','C',{invoice:'S',note:'Discount',amount:'5'},'2025-01-18'),
    e('receive','R2',{invoice:'S',amount:'38'},'2025-02-01'),
  ]);
  state.paymentEntries=[{ref:'RECEIPT',refs:['R2'],referenceNo:'BANK',referenceDate:'2025-02-02'}];
  assert.deepEqual(run(state),[]);
  const rows=run(state,'2025-01-20');
  assert.deepEqual(summary(rows),[['S',5300,1000,500,3800,3800]]);
  assert.deepEqual(rows[0].futureRefs,['RECEIPT']);
  assert.deepEqual(rows[0].futurePayments,[{ref:'RECEIPT',amount:3800,date:'2025-02-01',
    referenceNo:'BANK',referenceDate:'2025-02-02'}]);
  assert.equal(rows[0].due,'2025-01-31');
  assert.deepEqual(summary(run(state,'2025-01-10')),[['S',5000,0,0,5000,4800]]);
  const cash=farm([purchase,sale,e('receive','POS',{invoice:'S',amount:'50'})]);
  assert.deepEqual(run(cash),[]);
});

test('يفصل شطب فاتورتين وعكسهما في قيد واحد بالأسماء المتطابقة ويفتح الديون في تاريخ العكس',()=>{
  const state=farm([purchase,{...sale,qty:'2'},{...sale,ref:'B',qty:'3'},
    e('journal','WO',{note:'Write-off',postedWriteOff:{side:'ar',refs:['S','B']},
      lines:[{account:'112',credit:'20'},{account:'112',credit:'30'},{account:'519',debit:'50'}]},'2025-01-15'),
    e('reverse_journal','REV',{journalRef:'WO',note:'Correction'},'2025-02-01'),
  ]);
  for (const bill of state.invoices) bill.partyKey='K-'+bill.ref;
  assert.deepEqual(run(state,'2025-01-15'),[]);
  const rows=run(state);
  assert.deepEqual(summary(rows).sort(),[['B',3000,0,0,3000,0],['S',2000,0,0,2000,0]]);
  assert.deepEqual(rows.map(r=>r.partyKey).sort(),['K-B','K-S']);
  assert.notEqual(rows[0].party,rows[1].party);
  assert.deepEqual(summary(run(state,'2025-01-14')),summary(rows));
});

test('يخصم شطب الدين الأجنبي بمبلغ الفاتورة الأصلي مع بيانات القيد التفصيلية وبدونها',()=>{
  const lines=[{account:'112',credit:'125'},{account:'519',debit:'125'}];
  const writeOff=e('journal','WO',{note:'Write-off',lines,postedWriteOff:{side:'ar',refs:['S'],
    foreign:[{currency:'KWD',precision:3,amount:10000,rateRef:'Q'}]}},'2025-01-15');
  const state=farm([
    e('fx_account','FX',{currency:'KWD',precision:3,fxName:'KWD'}),
    e('fx_rate','Q',{currency:'KWD',purpose:'market',fxRate:'12.5'}),
    purchase,{...sale,invoiceRateRef:'Q',price:'2'},writeOff,
  ]);
  const source={...lines[0],reference:'S',party:'Client',currency:'KWD',invoiceAmount:'10',fxRate:'12.5'};
  for (const headers of [[],[{...writeOff,lines:[source,lines[1]]}]]) {
    state.journalEntries=headers;
    assert.deepEqual(summary(run(state,'2025-01-10',{partyCurrency:true})),[['S',10000,0,0,10000,10000]]);
    assert.deepEqual(run(state,end,{partyCurrency:true}),[]);
    assert.deepEqual(run(state),[]);
  }
});

test('تظهر عملة الفاتورة بدقتها عند اختيار عملة الطرف حتى مع الاسترداد النقدي وتغير سعر السداد',()=>{
  const state=farm([
    e('fx_account','FX',{currency:'KWD',precision:3,fxName:'KWD'}),
    e('fx_rate','Q',{currency:'KWD',purpose:'market',fxRate:'12.5'}),
    e('fx_rate','Q2',{currency:'KWD',purpose:'market',fxRate:'13'},'2025-02-01'),
    purchase,{...sale,invoiceRateRef:'Q',price:'2.001'},
    e('receive','R',{invoice:'S',amount:'4.005',settlementRateRef:'Q2'},'2025-02-01'),
    e('return_item','RET',{invoice:'S',qty:'1',refundAmount:'2.001',cashAccount:'111',note:'Refund'},'2025-02-10'),
    e('receive','R2',{invoice:'S',amount:'1.123',settlementRateRef:'Q2'},'2025-02-20'),
  ]);
  const rows=run(state,'2025-02-14',{partyCurrency:true});
  assert.equal(rows[0].currency,'KWD');
  assert.equal(rows[0].precision,3);
  assert.deepEqual(summary(rows),[['S',10005,2004,2001,6000,1123]]);
  assert.deepEqual(summary(run(state,'2025-01-31',{partyCurrency:true})),[['S',10005,0,0,10005,5128]]);
  const book=run(state);
  const bill=state.invoices.find(row=>row.ref==='S');
  assert.equal(book[0].outstanding,bill.balance);
  assert.equal(book[0].paid,bill.paid);
  assert.equal(book[0].credit,bill.returned);
});

test('تعكس المطابقة وإلغاء الربط عملة كل من الفاتورة والدفعة ولا تُحتسب دفعة مفكوكة كتحصيل لاحق',()=>{
  const state=farm([
    e('fx_account','FX',{currency:'USD',precision:2,fxName:'USD'}),
    e('fx_rate','Q',{currency:'USD',purpose:'market',fxRate:'4'}),
    purchase,{...sale,invoiceRateRef:'Q'},
    e('advance','A',{direction:'ar',party:'Client',amount:'100',cashAccount:'111'}),
    e('allocate_advance','APPLY',{transactionRef:'A',invoice:'S',amount:'100',invoiceAmount:'25',settlementRateRef:'Q'},'2025-01-15'),
    e('unlink_payment','UNDO',{invoice:'S',transactionRef:'APPLY',note:'Correction'},'2025-02-01'),
    e('receive','R',{invoice:'S',amount:'10',settlementRateRef:'Q'},'2025-02-02'),
    e('unlink_payment','U',{invoice:'S',transactionRef:'R',note:'Correction'},'2025-02-04'),
  ]);
  assert.deepEqual(summary(run(state,'2025-01-10')),[['S',20000,0,0,20000,0]]);
  const flags={includeAdvances:true,partyCurrency:true};
  assert.deepEqual(summary(run(state,'2025-01-25',flags)),[['S',5000,2500,0,2500,0]]);
  const rows=run(state,end,flags);
  assert.deepEqual(rows.map(r=>[r.ref,r.currency,r.outstanding]).sort(),
    [['A','SAR',-10000],['S','USD',5000],['U','USD',-1000]]);
  assert.equal(run(state,end,{includeAdvances:true}).length,3);
  assert.deepEqual(summary(run(state)),[['S',20000,0,0,20000,0]]);
});

test('تجمع الحسابات حسب السند والطرف وتربط السداد الآجل بالقيد الأصلي وتستبعد القيود الملغاة',()=>{
  const trial=['160','161'].map(account=>({account,name:account,group:'asset'}));
  const chartOfAccounts=trial.map(a=>({...a,code:a.account,accountType:'Receivable'}));
  const lines=[{account:'160',party:'Alice',debit:200,credit:0},{account:'161',party:'Alice',debit:150,credit:0},
    {account:'161',party:'Bob',debit:0,credit:100}];
  const events=[e('journal','J',{lines,dueDate:'2025-01-15',note:'Manual'}),
    e('journal','PAY',{lines:[{account:'160',party:'Alice',reference:'J',credit:130,debit:0}]},'2025-02-03')];
  const state={trial,chartOfAccounts,events,start,month:'2025-03',journal:events.map(row=>({...row}))};
  assert.deepEqual(summary(run(state,'2025-01-31')),[
    ['J',200,0,0,200,130],['J',150,0,0,150,0],['J',0,100,0,-100,0],
  ]);
  const grouped=run(state,end,{groupVoucher:true});
  assert.deepEqual(summary(grouped),[['J',350,130,0,220,0],['J',0,100,0,-100,0]]);
  assert.equal(grouped[0].remarks,'Manual');
  assert.deepEqual(grouped[0].accounts,['160','161']);
  assert.equal(grouped[1].party,'Bob');
  assert.deepEqual(receivableVouchers(state,[{account:'160',cancelled:true}]),[]);
});

test('تظهر فروق إعادة التقييم فقط عند طلبها ولو كان الرصيد المختار صفراً',()=>{
  const posting=(ref,debit,transactionDebit)=>({
    account:'112',ref,date:start,debit,credit:0,meta:{party:'A',voucherCode:'journal',
      transactionCurrency:'KWD',transactionPrecision:3,transactionDebit,transactionCredit:0},
  });
  const lines=[posting('BASE',1,0),posting('FX',0,1),posting('CLOSED',0,0)];
  for (const partyCurrency of [false,true]) {
    assert.deepEqual(receivableVouchers({},lines,[],{partyCurrency}),[]);
    const rows=receivableVouchers({},lines,[],{partyCurrency,revalue:true});
    assert.deepEqual(rows.map(r=>[r.ref,r.baseOutstanding,r.partyOutstanding,r.revaluation]),
      [['BASE',1,0,true],['FX',0,1,true]]);
    assert.deepEqual(rows.map(r=>r.outstanding),partyCurrency?[0,1]:[1,0]);
  }
});
