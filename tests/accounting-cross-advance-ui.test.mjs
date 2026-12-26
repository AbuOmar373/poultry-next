import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, TYPES } from '../lib/engine.mjs';
import { open, render } from '../public/accounting-collections.js';

const date = '2026-01-01', supplier = '<Supplier>';
const event = (type,ref,fields) => ({type,ref,date,...fields});
const item = {item:'F',location:'MAIN',qty:'1',party:supplier};
const wallet = {fxAccount:'KWD',paymentRateRef:'KD'};
const cleared = [
  event('capital','C',{amount:'1000'}),
  event('fx_account','KWD',{currency:'KWD',precision:3,fxName:'Current'}),
  event('fx_rate','KD',{currency:'KWD',fxRate:'10',purpose:'market'}),
  event('fx_buy','BUY',{fxAccount:'KWD',units:'50',cashAccount:'111',rateRef:'KD'}),
  event('fx_account','USD',{currency:'USD',precision:2,fxName:'Dollars'}),
  event('fx_rate','US',{currency:'USD',fxRate:'4',purpose:'market'}),
  event('purchase','P',{...item,price:'100',invoiceRateRef:'US'}),
  event('purchase','P2',{...item,price:'10',invoiceRateRef:'KD'}),
  event('pay','PAY',{...wallet,invoice:'P',amount:'100',withholdingRate:'5',settlementRateRef:'US'}),
  event('bank_profile','BANK',{fxAccount:'KWD',name:'Bank',accountTail:'0017',accountType:'Current'}),
  event('cheque_template','PRINT',{name:'Cheque',width:175,height:80,dateLeft:10,dateTop:10,
    payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27}),
  event('cheque_issue','CHEQUE',{paymentRef:'PAY',templateRef:'PRINT',payee:supplier,chequeNo:'007',chequeDate:date}),
  event('cheque_clearance','CLEAR',{transactionRef:'CHEQUE'}),
  event('remit_tax','TAX',{...wallet,transactionRef:'PAY',amount:'2'}),
];
const detached = [...cleared,event('unlink_payment','UNDO',{transactionRef:'PAY',invoice:'P',note:'Review'})];

function context(events,view='unreconcile-payment') {
  const data = {start:date,mode:'demo',events,barns:[],locations:[{code:'MAIN'}],items:[{code:'F',group:'feed'}]};
  const state = {...data,...compute(data,'2026-01'),closedThrough:''};
  const E = v => String(v).replaceAll('<','&lt;');
  const ctx = {state,view,TYPE:TYPES,tr:String,month:'2026-01',today:()=>date,defaultDate:()=>date,newRef:String,
    E,F:(v,d)=>v.toFixed(d),M:v=>(v/100).toFixed(2),btn:(_,action)=>action,link:()=>'',eventBtn:()=>'',metrics:()=>'',
    list:JSON.stringify,dialog:(_,__,html)=>{ctx.html=html;},formHTML:(_,__,extra)=>extra,
    panel:(_,__,body)=>body,tf:String,df:String,noteField:String,
    table:(headers,rows)=>{
      for (const r of rows) assert.equal(r.length,headers.length);
      return rows.flat().join(' ');
    },csv:(_,headers,rows)=>rows.map(row=>{
      assert.equal(row.length,headers.length);
      return Object.fromEntries(headers.map((key,i)=>[key,row[i]]));
    })};
  return ctx;
}

test('A cleared KWD cheque with remitted tax can reopen its USD invoice without losing the voucher trail',()=>{
  const ctx = context(cleared);
  assert.match(render(ctx),/acc-collections-unlink_payment/);
  open(ctx,'acc-collections-unlink_payment','PAY');
  assert.match(ctx.html,/100\.00 USD.*CHEQUE.*007.*قبل الاستقطاع.*20\.00 SAR.*20\.00 SAR/);
  const after = context(detached);
  assert.doesNotMatch(render(after),/acc-collections-unlink_payment|<Supplier>|undefined|NaN/);
  const [row] = render(after,true);
  assert.deepEqual([row['مرجع الشيك'],row['الاستقطاع · SAR'],row['دفعة مقدمة'],row['الحالة']],
    ['CHEQUE',20,'UNDO','فُك الارتباط']);
  assert.deepEqual(after.state.banking.cheques,ctx.state.banking.cheques);
  assert.deepEqual(after.state.collections.remittances,ctx.state.collections.remittances);
  assert.equal(after.state.collections.advances[0].foreign.balance,10000);
  after.view='tax-withholding';
  const [tax] = render(after,true);
  assert.deepEqual([tax['المرجع'],tax['الحالة'],tax['الاستقطاع'],tax['الباقي']],['PAY','فُك الارتباط',2,0]);
  open(after,'acc-collections-certificate','PAY');
  assert.match(after.html,/PAY.*فُك الارتباط/s);
  assert.match(after.html,/TAX.*2\.000 KWD/s);
});

test('Reassignment of a detached USD cheque payment shows both amounts when undoing the KWD allocation',()=>{
  const events = [...detached,event('allocate_advance','USE',{transactionRef:'UNDO',invoice:'P2',
    amount:'25.00',invoiceAmount:'10.000',paymentRateRef:'US',settlementRateRef:'KD'})];
  const ctx = context(events);
  assert.match(render({...ctx,view:'payment-reconciliation'}),/25\.00 USD.*10\.000 KWD/);
  open(ctx,'acc-collections-unlink_payment','USE');
  assert.match(ctx.html,/UNDO.*10\.000 KWD.*25\.00 USD/);
  const after = context([...events,event('unlink_payment','RESTORE',{transactionRef:'USE',invoice:'P2',note:'Correction'})]);
  assert.equal(after.state.collections.advances.length,1);
  assert.equal(after.state.collections.advances[0].foreign.balance,10000);
  assert.deepEqual(after.state.fx.movements,ctx.state.fx.movements);
  assert.doesNotMatch(render(after),/acc-collections-unlink_payment/);
});
