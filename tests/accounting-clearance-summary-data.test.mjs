import assert from 'node:assert/strict';
import test from 'node:test';
import {compute} from '../lib/engine.mjs';
import {clearanceEntries} from '../app/accounts/_components/banking/clearance-summary-data.js';

const date='2026-01-01',next='2026-01-02',feb='2026-02-01';
const event=(type,ref,props)=>({type,ref,date,...props});
function ledger(events,baseCurrency='SAR') {
  const data={mode:'live',start:date,baseCurrency,barns:[],locations:[{code:'MAIN',name:'Store'}],
    items:[{code:'F',group:'feed',name:'Feed',unit:'kg'}],events};
  return {...data,...compute(data,'2026-02')};
}

test('ملخص المطابقة يفصل بنود القيد المتكررة ويعرض تاريخ اكتمال المطابقة حتى بعد فترة الترحيل',()=>{
  const state=ledger([
    event('open_cash','OPEN',{amount:'100'}),
    event('journal','OPEN-J',{opening:true,note:'Opening',lines:[{account:'111',debit:'3'},{account:'301',credit:'3'}]}),
    event('journal','A',{note:'Deposit',lines:[{account:'111',debit:'1.005'},
      {account:'301',credit:'2.010'},{account:'111',debit:'1.005'}]}),
    event('clearance','C1',{transactionRef:'A',lineNo:3,allocatedAmount:701,cashAccount:'111'}),
    event('clearance','C2',{date:feb,transactionRef:'A',lineNo:3,allocatedAmount:304,cashAccount:'111'}),
    event('draw','B',{date:next,amount:'8'}),
  ],'KWD');
  state.journalEntries=[{type:'journal',ref:'A',referenceNo:'0008',referenceDate:date}];
  const rows=clearanceEntries(state,'111',date,next);
  assert.deepEqual(rows.map(r=>[r.kind,r.ref,r.date,r.lineNo,r.amount,r.reference,r.clearanceDate]),[
    ['journal','A',date,1,1005,'0008',''],['journal','A',date,3,1005,'0008',feb],
    ['other','B',next,undefined,-8000,'',''],
  ]);
  assert.equal(rows[0].against,'301 · '+state.accounts['301'][0]);
  assert.deepEqual(rows[1].legs[0].parts,[{ref:'C1',date,allocatedAmount:701},{ref:'C2',date:feb,allocatedAmount:304}]);
  assert.deepEqual(clearanceEntries(state,'111',next,next).map(r=>r.ref),['B']);
  for (const args of [['111',feb,feb],['111',next,date],['301',date,next],['fx:111',date,next]])
    assert.deepEqual(clearanceEntries(state,...args),[]);
});

test('يظهر سند الدفع متعدد البنود مرة واحدة بصافي البنك بعد الاستقطاع ولا تُحسب المطابقة الجزئية كاكتمال',()=>{
  const base=[event('capital','O',{amount:'300'}),
    ...['A','B'].map(ref=>event('open_due',ref,{direction:'ap',party:'Supplier',amount:'100'})),
    event('pay','P',{date:next,invoice:'A',amount:'75',withholdingRate:'10'}),
    event('pay','P-2',{date:next,invoice:'B',amount:'25',withholdingRate:'10'}),
    event('clearance','C',{date:next,cashAccount:'111',transactionRef:'P'}),
    event('clearance','D',{date:next,cashAccount:'111',transactionRef:'P-2',allocatedAmount:1250})];
  const report=events=>{
    const state=ledger(events);
    state.paymentEntries=[{type:'pay',ref:'P',refs:['P','P-2'],referenceNo:'TRAIN-18',referenceDate:next}];
    return clearanceEntries(state,'111',next,next);
  };
  const rows=report(base);
  assert.equal(rows.length,1);
  const [row]=rows;
  assert.deepEqual([row.kind,row.ref,row.against,row.reference,row.amount,row.matched,row.left,row.status,row.clearanceDate],
    ['payment','P','Supplier','TRAIN-18',-9000,8000,1000,'partial','']);
  assert.deepEqual(row.legs.map(l=>l.ref),['P','P-2']);
  const [done]=report([...base,event('clearance','E',{date:feb,cashAccount:'111',transactionRef:'P-2',allocatedAmount:1000})]);
  assert.deepEqual([done.status,done.clearanceDate,done.matched],['cleared',feb,9000]);
});

test('تظهر الفاتورة المسددة فورًا بعملة الحساب وتبقى دفعة مستقلة في التاريخ نفسه سندًا منفصلًا',()=>{
  const stock={item:'F',location:'MAIN',invoiceRateRef:'R',qty:'2',price:'10'};
  const legacy='PAY-004991af-6098-4bf6-8d28-6dc0afeea60b';
  const state=ledger([
    event('open_cash','O',{amount:'400'}),
    event('fx_account','USD',{currency:'USD',precision:2,fxName:'Business'}),
    event('fx_rate','R',{currency:'USD',fxRate:'3.75',purpose:'market'}),
    event('purchase','PI',{...stock,party:'Supplier',supplierBill:'SUP-09'}),
    event('sale','SI',{...stock,product:'item',party:'Customer'}),
    event('pay',legacy,{invoice:'PI',amount:'10'}),
    event('pay','PAY-26000000',{invoice:'PI',amount:'2'}),
    event('receive','POS',{invoice:'SI',amount:'5',postedInvoicePayment:true,referenceNo:'POS-567'}),
    event('clearance','POS-M',{date:next,transactionRef:'POS',cashAccount:'111'}),
  ]);
  const rows=clearanceEntries(state,'111',date,date);
  assert.deepEqual(rows.map(r=>[r.kind,r.ref,r.reference,r.amount,r.against,r.clearanceDate]),[
    ['payment','PAY-26000000','',-750,'Supplier',''],
    ['purchase','PI','SUP-09',-3750,'Supplier',''],
    ['sales','SI','POS-567',1875,'Customer',next],
  ]);
  assert.equal(rows[1].legs[0].ref,legacy);
});

test('يتبع الشيك الأجنبي دقة المحفظة ودفعات المطابقة دون تكرار الحركة أو خلط الحسابين',()=>{
  const state=ledger([
    event('capital','O',{amount:'1000'}),
    event('fx_account','111',{currency:'USD',precision:2,fxName:'W'}),
    event('fx_rate','R',{currency:'USD',fxRate:'3.75',purpose:'market'}),
    event('fx_buy','BUY',{fxAccount:'111',cashAccount:'111',rateRef:'R',units:'20.12'}),
    event('bank_profile','BANK',{fxAccount:'111',name:'Bank',accountTail:'0017',accountType:'Current'}),
    event('cheque_template','PRINT',{name:'Cheque',width:175,height:80,dateLeft:10,dateTop:10,
      payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27}),
    event('open_due','INV',{direction:'ap',amount:'100',party:'Seller'}),
    event('pay','P',{invoice:'INV',fxAccount:'111',amount:'37.5',paymentRateRef:'R',withholdingRate:'5'}),
    event('cheque_issue','CH',{paymentRef:'P',templateRef:'PRINT',payee:'Seller',chequeNo:'009',chequeDate:next}),
    event('cheque_clearance','C1',{date:next,transactionRef:'CH',allocatedAmount:550}),
    event('fx_rate','R2',{date:next,currency:'USD',fxRate:'4',purpose:'market'}),
    event('fx_revalue','REV',{date:next,fxAccount:'111',rateRef:'R2'}),
  ]);
  const rows=clearanceEntries(state,'fx:111',date,next);
  assert.deepEqual(rows.map(r=>[r.ref,r.amount,r.reference,r.referenceDate,r.matched,r.left]),[
    ['P',-950,'009',next,550,400],['BUY',2012,'','',0,2012],
  ]);
  assert.equal(rows[0].legs[0].parts[0].ref,'C1');
  assert.deepEqual(clearanceEntries(state,'111',date,next).map(r=>r.amount),[100000,-7545]);
});

test('يُفرز التحويل حسب الحساب المختار ويُستبعد غير المرحل والملغى',()=>{
  assert.deepEqual(clearanceEntries({},'111',date,date),[]);
  assert.deepEqual(clearanceEntries({},'fx:USD',date,date),[]);
  const journal=[{date,ref:'T',lines:[
    {account:'111',debit:0,credit:500},{account:'119',debit:450,credit:0},{account:'513',debit:50,credit:0},
  ]}];
  const state={chartOfAccounts:['111','119'].map(code=>({code,cash:true})),journal,
    paymentEntries:[{type:'transfer',ref:'T',referenceNo:'X'}],
    paymentDrafts:[{type:'pay',ref:'DRAFT'}],events:[event('journal','T',{transfer:true})]};
  const [out]=clearanceEntries(state,'111',date,date);
  const [incoming]=clearanceEntries(state,'119',date,date);
  assert.deepEqual([out.kind,out.amount,out.againstAccounts,out.reference],['payment',-500,['119','513'],'X']);
  assert.deepEqual([incoming.kind,incoming.amount,incoming.againstAccounts],['payment',450,['111']]);
  state.events[0].voided=true;
  assert.deepEqual(clearanceEntries(state,'111',date,date),[]);
});
