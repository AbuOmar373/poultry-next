import assert from 'node:assert/strict';
import test from 'node:test';
import {compute,TYPES} from '../lib/engine.mjs';
import {ledgerSource,ledgerCurrency} from '../app/accounts/_components/reports/gl-source.js';

const start='2026-01-01',feb='2026-02-01';
const event=(type,ref,data)=>({date:start,type,ref,...data});
const item=(price,qty=1)=>({item:'A',location:'MAIN',price,qty,taxRate:'15'});
const account=(currency,precision)=>event('fx_account',currency,{currency,precision,fxName:currency});
const quote=(currency,fxRate,extra={})=>event('fx_rate','R'+currency,{currency,fxRate,purpose:'market',...extra});
const purchase=event('purchase','PO',{party:'المورد',supplierBill:'AP-5',invoiceRateRef:'RKWD',lines:[item('1.203',5)]});
const opening=[event('open_cash','CAP',{amount:2000}),account('KWD',3),quote('KWD','12.5')];
function actual(...items) {
  const data={events:[...opening,...items],start,mode:'demo',barns:[],locations:[{code:'MAIN'}],
    items:[{code:'A',group:'feed',name:'A',unit:'kg'}]};
  return {...data,...compute(data,'2026-03')};
}
function rows(state) {
  const source=ledgerSource(state,String,TYPES);
  return state.journal.flatMap(j=>j.lines.map((l,i)=>({...l,ref:j.ref,...source(j,l,i)})));
}

test('عرض كشف الأستاذ بسعر السوق الساري في تاريخ التقرير وبدقة العملتين',()=>{
  const state=actual(quote('KWD','13',{ref:'FEB',date:feb}),quote('KWD','11',{ref:'BUY',date:feb,purpose:'buy'}));
  const fx=ledgerCurrency(state);
  assert.deepEqual(fx.currencies,['SAR','KWD']);
  assert.equal(fx.precision('KWD'),3);
  assert.equal(fx.quote('KWD','2025-12-31'),null);
  assert.equal(fx.quote('KWD','2026-01-31'),12.5);
  assert.equal(fx.quote('KWD',feb),13);
  assert.equal(fx.convert(1300,'KWD',feb),1000);
  assert.equal(fx.convert(-1300,'KWD',feb),-1000);
  assert.equal(fx.convert(-1234,'SAR',feb),-1234);
  assert.equal(fx.convert(1,'USD',feb),null);
  const kwd=ledgerCurrency({baseCurrency:'KWD',fx:{rates:[quote('USD','0.3')]}});
  assert.equal(kwd.convert(-3013,'USD',feb),-1004);
});

test('تتبّع بنود فاتورة أجنبية متعددة الأصناف دون خلط بنود التكلفة مع المبيعات',()=>{
  const sale=event('sale','SO',{party:'عميل',invoiceRateRef:'RKWD',lines:[item('2.5'),item('3.5')]});
  const note=event('credit_note','CR',{invoice:'SO',date:feb,note:'خصم',lineNo:2,amount:'1'});
  const result=rows(actual(purchase,sale,note));
  const customer=result.filter(l=>l.partyType==='customer');
  assert.deepEqual(customer.map(l=>[l.ref,l.transactionDebit,l.transactionCredit]),
    [['SO',2875,0],['SO',4025,0],['CR',0,1150]]);
  assert.equal(customer.at(-1).againstVoucher,'SO');
  assert.deepEqual(result.filter(l=>l.againstVoucher==='SO').map(l=>l.account),['112','112','112']);
  assert(customer.at(-1).systemNote);
  assert.equal(customer[0].systemNote,false);
  assert.equal(customer.at(-1).remarks,'خصم');
  const revenues=result.filter(l=>l.account==='405');
  assert.deepEqual(revenues.map(l=>l.transactionCredit),[2500,3500,0]);
  const costs=result.filter(l=>l.account==='518');
  assert.equal(costs.length,2);
  assert(costs.every(l=>l.transactionCurrency==='SAR' && !l.party));
  assert.equal(result.find(l=>l.partyType==='supplier').billNo,'AP-5');
});

test('عملة الفاتورة وسعرها منفصلان عن صافي مبلغ المحفظة والاستقطاع في سند السداد',()=>{
  const state=actual(account('USD',2),quote('USD','3.75'),
    event('fx_buy','BUY',{cashAccount:'111',fxAccount:'USD',rateRef:'RUSD',units:'100'}),purchase,
    event('pay','PAY-2',{invoice:'PO',amount:'3',fxAccount:'USD',settlementRateRef:'RKWD',
      paymentRateRef:'RUSD',withholdingRate:'10',date:feb}));
  state.paymentEntries=[{ref:'PAY',refs:['PAY','PAY-2']}];
  const lines=rows(state).filter(l=>l.ref==='PAY-2');
  const vendor=lines.find(l=>l.account==='211');
  assert.deepEqual([vendor.partyType,vendor.party,vendor.billNo,vendor.voucherRef,vendor.againstVoucher],
    ['supplier','المورد','AP-5','PAY','PO']);
  assert.deepEqual([vendor.transactionCurrency,vendor.transactionDebit,vendor.rate],['KWD',3000,12.5]);
  const wallet=lines.find(l=>l.account==='FX1');
  assert.deepEqual([wallet.transactionCurrency,wallet.transactionCredit,wallet.rate],['USD',900,3.75]);
  assert.equal(wallet.againstVoucher,'');
  const tax=lines.find(l=>l.account==='WH1');
  assert.deepEqual([tax.transactionCurrency,tax.transactionCredit],['USD',100]);
});

test('أسطر الاستقطاع والشطب وعكسها تحتفظ بصافي الأصل والمبلغ المشطوب دون إعادة تحويل',()=>{
  const credit={account:'111',credit:11875,debit:0};
  const ref='JE';
  const doc=event('journal',ref,{voucherType:'bank',note:'إيجار',
    postedWithholding:{side:'supplier',party:'مؤجر',tax:625,line:1,net:11875},
    lines:[{account:'111',credit:'10',currency:'KWD',precision:3,fxRate:'12.5',rateRef:'Q',remark:'أجرة'}]});
  const undo=event('reverse_journal','R',{date:feb,journalRef:ref});
  const wo=event('journal','WO',{voucherType:'write_off',lines:[{account:'211',reference:'PO',party:'المورد',
    currency:'KWD',precision:3,fxRate:'12.5',invoiceAmount:'6.416',debit:'80.21'}]});
  const state={events:[doc,undo,wo],journalEntries:[doc,wo]};
  const source=ledgerSource(state);
  const line=source({ref,date:start},credit,0);
  assert.equal(line.subtypeCode,'bank');
  assert.deepEqual([line.remarks,line.party,line.transactionCredit],['إيجار · أجرة','مؤجر',9500]);
  const reverse=source({ref:'R',date:feb},{debit:11875,credit:0,account:'111'},0);
  assert.equal(reverse.transactionDebit,9500);
  assert.equal(reverse.againstVoucher,'JE');
  const written=source({ref:'WO',date:start},{debit:8021,credit:0,account:'211'},0);
  assert.equal(written.transactionDebit,6416);
  assert.equal(written.againstVoucher,'PO');
  const cancelled=source({ref,date:start,event:{...doc,note:'ملغى'}},credit,0);
  assert.equal(cancelled.remarks,'ملغى · أجرة');
});

test('تتبع الدفعة المقدمة ومطابقتها ثم فكها يحفظ العملة ومرجع كل طرف',()=>{
  const state=actual(purchase,event('advance','DEP',{party:'المورد',direction:'ap',cashAccount:'111',amount:'100'}),
    event('allocate_advance','MATCH',{invoice:'PO',transactionRef:'DEP',amount:'6.25',settlementRateRef:'RKWD',date:feb}),
    event('unlink_payment','UNDO',{invoice:'PO',transactionRef:'MATCH',date:'2026-03-01',note:'تصحيح'}));
  const result=rows(state);
  const linked=result.filter(l=>l.ref==='MATCH');
  const invoice=linked.find(l=>l.account==='211');
  assert.deepEqual([invoice.againstVoucher,invoice.transactionCurrency,invoice.transactionDebit],['PO','KWD',500]);
  const advance=linked.find(l=>l.account==='AD1');
  assert.deepEqual([advance.againstVoucher,advance.transactionCurrency,advance.transactionCredit],['DEP','SAR',625]);
  assert.equal(result.find(l=>l.ref==='UNDO' && l.account==='211').transactionCredit,500);
});

test('تمييز الأسماء المترجمة المتطابقة لنوع الطرف نفسه مع إبقاء الاسم المستقل للمورد',()=>{
  const party='متاجر';
  const state=actual({...purchase,party},event('sale','ONE',{party,lines:[item('1')]}),
    event('sale','TWO',{party,lines:[item('1')]}),
    event('receive','PAY',{invoice:'ONE',amount:'1',cashAccount:'111',date:feb}));
  for (const bill of state.invoices) bill.partyKey='KEY-'+bill.ref;
  const result=rows(state);
  assert.deepEqual(result.filter(l=>l.partyType==='customer').map(l=>l.party),
    ['متاجر · ONE','متاجر · TWO','متاجر · ONE']);
  assert.equal(result.find(l=>l.partyType==='supplier').party,party);
});

test('يستند نوع الطرف في قيد يدوي إلى تصنيف حساب الذمة المخصص',()=>{
  const ref='CUSTOM', lines=[{account:'2115',credit:100,debit:0},{account:'519',debit:100,credit:0}];
  const doc=event('journal',ref,{party:'مستودع',lines});
  const result=rows({events:[doc],journal:[{ref,date:start,lines}],chartOfAccounts:[{code:'2115',accountType:'Payable'}]});
  assert.deepEqual(result.map(r=>[r.party,r.partyType]),[['مستودع','supplier'],['','']]);
});
