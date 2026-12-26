import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, TYPES } from '../lib/engine.mjs';
import { invoicePrint } from '../app/accounts/_components/invoices/print.js';
import { render as banking } from '../app/accounts/_components/banking/instruments.js';
import { render as fx } from '../app/accounts/_components/banking/foreign-currency.js';
import { render as credit } from '../app/accounts/_components/parties/credit.js';
import { partyExport } from '../app/accounts/_components/parties/statements.js';
import { render as performance } from '../app/accounts/_components/reports/performance.js';
import { analyticsView } from '../app/accounts/_components/reports/analytics.js';

const start = '2026-01-01', day = '2026-01-08';
const event = (type,ref,fields,date=day) => ({type,ref,date,...fields});
const wallet = (currency,precision) => event('fx_account',currency,{currency,precision,fxName:'Wallet'},start);
const rate = (currency,ref,fxRate,date=start) => event('fx_rate',ref,{currency,fxRate,purpose:'market'},date);
const stock = {item:'F',location:'MAIN',qty:'1',price:'100',invoiceRateRef:'U1'};
const base = [wallet('USD',2),wallet('EUR',3),rate('USD','U1','3.75'),rate('EUR','E1','4'),
  rate('USD','U2','4',day),rate('EUR','E2','5',day),event('purchase','P',{...stock,party:'Supplier'},start)];
const deposit = event('advance','ADV',{direction:'ar',party:'Client',amount:'40',fxAccount:'EUR',paymentRateRef:'E1'},start);
const local = event('advance','SAR-A',{direction:'ar',party:'Client',amount:'100',cashAccount:'111'},start);
const match = (ref,transactionRef,amount,fields={}) => event('allocate_advance',ref,{transactionRef,invoice:'S',amount,...fields});
const undo = (invoice,transactionRef) => event('unlink_payment','UNDO',{invoice,transactionRef,note:'Reassign'});
const stateOf = events => {
  const data = {events,start,mode:'demo',name:'Test',barns:[],locations:[{code:'MAIN',name:'Main'}],
    items:[{code:'F',group:'feed',name:'Feed',unit:'kg'}]};
  return {...data,...compute(data,'2026-01')};
};
const ctx = (state,view) => ({
  state,view,month:state.month,params:new URLSearchParams({period:'all'}),today:()=>day,TYPE:TYPES,tr:String,
  E:v=>String(v).replaceAll('<','&lt;'),F:(n,d)=>Number(n).toFixed(d),M:n=>(n/100).toFixed(2),
  btn:String,eventBtn:String,pill:String,list:String,panel:(_,sub,body)=>sub+' '+body,monthName:String,refText:String,
  link:(_,label)=>label,table:(heads,rows)=>{
    for (const row of rows) assert.equal(row.length,heads.length);
    return rows.map(r=>r.join(' ')).join('\n');
  },
  csv:(_,heads,rows)=>rows.map(row=>{
    assert.equal(row.length,heads.length);
    assert.equal(new Set(heads).size,heads.length);
    return Object.fromEntries(heads.map((h,i)=>[h,row[i]]));
  }),
});
const pick = (row,...fields) => fields.map(k=>row[k]);
const invoice = state => fx(ctx(state,'foreign-invoices'),true).find(i=>i['الفاتورة']==='S');
const summary = state => performance(ctx(state,'sales-payment-summary'),true)[0];
const period = state => performance(ctx(state,'payment-period'),true);
const healthy = state => assert.ok(analyticsView(ctx(state,'ledger-health'),true).every(r=>r['الفرق']===0));

test('Invoice statements use the historical two matching rates and reverse both currencies without a second collection',()=>{
  const events = [...base,event('sale','S',{...stock,party:'Client',product:'item'},start),deposit,local,
    match('M1','ADV','40',{paymentRateRef:'E2',settlementRateRef:'U2',invoiceAmount:'50'}),
    match('M2','SAR-A','100',{settlementRateRef:'U2',invoiceAmount:'25'})];
  const first = stateOf(events);
  assert.deepEqual(pick(invoice(first),'الدفعات المطابقة بعملاتها','الدفعات المطابقة بعملة الفاتورة','الباقي','فرق محقق'),
    ['40.000 EUR · 100.00 SAR',75,25,-21.25]);
  assert.deepEqual(pick(summary(first),'قبض مباشر','دفعات مطابقة','صافي التحصيل','فرق محقق'),[0,260,260,-21.25]);
  assert.deepEqual(pick(period(first).find(r=>r['المرجع']==='M1'),'مرجع الدفعة المقدمة','المبلغ بعملة الدفعة',
    'المبلغ بعملة الفاتورة','المسدد','النقدية المرتبطة'),['ADV','40.000 EUR','50.00 USD',187.5,0]);
  const after = stateOf([...events,undo('S','M1')]);
  assert.deepEqual(after.fx.movements,first.fx.movements);
  assert.deepEqual(pick(invoice(after),'الدفعات المطابقة بعملاتها','الدفعات المطابقة بعملة الفاتورة','فرق محقق'),
    ['100.00 SAR',25,6.25]);
  const html = invoicePrint(ctx(after),'S');
  assert.match(html,/M1 .*فُك الارتباط.*50\.00 USD.*40\.000 EUR.*1 EUR = 5 SAR/);
  assert.match(html,/UNDO .*-50\.00 USD.*-40\.000 EUR.*27\.50/);
  assert.doesNotMatch(html,/undefined|NaN/);
  healthy(after);
});

test('Foreign advances bring a SAR invoice into the FX report and retain the earlier domestic match',()=>{
  const state = stateOf([...base,event('sale','S',{...stock,party:'Client',product:'item',price:'500',invoiceRateRef:''},start),
    deposit,local,match('SAR-M','SAR-A','100'),match('CROSS','ADV','40',{paymentRateRef:'E2',invoiceAmount:'200'})]);
  assert.deepEqual(pick(invoice(state),'رمز العملة','الدفعات المطابقة بعملاتها','الدفعات المطابقة بعملة الفاتورة','فرق محقق'),
    ['SAR','100.00 SAR · 40.000 EUR',300,-40]);
  const html = invoicePrint(ctx(state),'S');
  assert.match(html,/CROSS .*200\.00 .*40\.000 EUR.*-40\.00/);
  assert.doesNotMatch(html,/undefined|NaN/);
  assert.deepEqual(pick(summary(state),'قبض مباشر','دفعات مطابقة','صافي التحصيل','الباقي'),[0,260,260,200]);
  healthy(state);
});

test('Detached net cheque remains cleared and remitted tax stays with the voucher after reallocation',()=>{
  const events = [...base,event('open_cash','O',{amount:'1000'},start),
    event('fx_buy','BUY',{fxAccount:'EUR',rateRef:'E1',units:'100',cashAccount:'111'},start),
    event('purchase','S',{...stock,price:'400',invoiceRateRef:'',party:'Supplier'},start),
    event('bank_profile','BANK',{fxAccount:'EUR',name:'Bank',accountTail:'0012',accountType:'Current'}),
    event('cheque_template','PRINT',{name:'Cheque',width:175,height:80,dateLeft:10,dateTop:10,payeeLeft:65,payeeTop:26,
      amountLeft:10,amountTop:27}),
    event('pay','PAID',{invoice:'P',amount:'100',withholdingRate:'10',fxAccount:'EUR',paymentRateRef:'E2',settlementRateRef:'U2'}),
    event('cheque_issue','CH',{chequeNo:'007',paymentRef:'PAID',chequeDate:day,payee:'Supplier',templateRef:'PRINT'}),
    event('cheque_clearance','CLR',{transactionRef:'CH'}),
    event('remit_tax','TAX',{transactionRef:'PAID',fxAccount:'EUR',paymentRateRef:'E2',amount:'8'})];
  const first = stateOf(events);
  const after = stateOf([...events,undo('P','PAID'),match('M','UNDO','100',{paymentRateRef:'U2',invoiceAmount:'400'})]);
  assert.deepEqual(after.fx.movements,first.fx.movements);
  const register = ctx(after,'cheque-register');
  const [cheque] = banking(register,true);
  assert.deepEqual(pick(cheque,'الفاتورة','مرجع سند الصرف','صافي الشيك','مرجع المطابقة','ارتباط السند بالفاتورة','مرجع الدفعة المقدمة'),
    ['P','PAID',72,'CLR','فُك الارتباط','UNDO']);
  assert.match(banking(register),/CLR.*فُك الارتباط.*UNDO/);
  const [voucher] = partyExport(ctx(after,'payments'));
  assert.deepEqual(pick(voucher,'مرجع الدفعة المقدمة','الاستقطاع','دفع','صافي السداد'),['UNDO',40,360,72]);
  const movement = fx(ctx(after,'currency-ledger'),true).find(row=>row['المرجع']==='PAID');
  assert.deepEqual(pick(movement,'مرجع الدفعة المقدمة','حركة العملة','مرجع المطابقة'),['UNDO',-72,'CLR']);
  const withheld = ctx(after,'supplier-withholding-summary');
  const [tax] = credit(withheld,true);
  assert.deepEqual(pick(tax,'رمز العملة','الاستقطاع','تم التوريد','الرصيد الختامي','سندات استقطاع فُك ارتباطها بالفواتير'),
    ['EUR',8,8,0,'PAID']);
  assert.match(credit(withheld),/PAID/);
  assert.deepEqual(pick(period(after)[0],'المرجع','المسدد','النقدية المرتبطة','الاستقطاع'),['M',400,0,0]);
  healthy(after);
});
