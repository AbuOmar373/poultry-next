import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, TYPES } from '../lib/engine.mjs';
import { extraAccountingFields, settlementInput } from '../public/accounting-forms.js';
import { render } from '../public/accounting-fx.js';
import { invoicePrint } from '../public/accounting-invoice.js';
import { partyExport, partyView } from '../public/accounting-parties.js';

const start = '2026-01-01', feb = '2026-02-01', mar = '2026-03-01';
const event = (type,ref,values,date=start) => ({type,ref,date,...values});
const quote = (ref,currency,fxRate,date,purpose='market') => event('fx_rate',ref,{currency,fxRate,purpose},date);
const item = { item:'F', location:'MAIN' };
const customer = { ...item, party:'Customer <C>', product:'item', qty:'1' };
const initial = [
  event('fx_account','USD',{currency:'USD',fxName:'Dollar',precision:2}),
  event('fx_account','EUR',{currency:'EUR',fxName:'Euro <B>',precision:3}),
  quote('US1','USD','3.75'),quote('EU1','EUR','4'),
  event('purchase','PO',{...item,party:'Supplier',qty:'2',price:'50',invoiceRateRef:'US1'}),
  event('sale','SAR-SALE',{...customer,price:'400'}),
  event('sale','USD-SALE',{...customer,price:'40',invoiceRateRef:'US1'}),
  quote('US2','USD','4',feb,'buy'),quote('EU2','EUR','5',feb,'buy'),
  quote('EU-S','EUR','6',feb,'sell'),quote('EU3','EUR','6',mar),
];
const incoming = event('receive','IN',{invoice:'SAR-SALE',amount:'400',fxAccount:'EUR',paymentRateRef:'EU1'});
const outgoing = event('pay','OUT',{invoice:'PO',amount:'50',withholdingRate:'5',fxAccount:'EUR',
  settlementRateRef:'US2',paymentRateRef:'EU2'},feb);
const remittance = event('remit_tax','TAX',{transactionRef:'OUT',amount:'2',fxAccount:'EUR',paymentRateRef:'EU3'},mar);
const posted = [...initial,incoming,outgoing,remittance];

function context(events,view) {
  const source = {start,events,mode:'demo',name:'Test',barns:[],
    locations:[{code:'MAIN',name:'Store'}],items:[{code:'F',group:'feed',name:'Feed',unit:'kg'}]};
  const state = {...source,...compute(source,'2026-03'),accountingSettings:{cashAccount:'111'}};
  const E = s => String(s).replaceAll('<','&lt;');
  const flatten = rows => rows.flat().join(' ');
  return {
    state,view,TYPE:TYPES,params:new URLSearchParams({period:'all'}),month:state.month,today:()=>mar,
    tr:String,monthName:String,F:(v,d=0)=>Number(v).toFixed(d),M:n=>(n/100).toFixed(2),E,refText:E,
    btn:E,pill:E,eventBtn:E,metrics:E,link:(_,title)=>E(title),panel:(_,sub,body)=>body,list:flatten,
    table:(heads,rows)=>{for (const row of rows) assert.equal(row.length,heads.length); return flatten(rows);},
    csv:(_,heads,rows)=>rows.map(row=>{
      assert.equal(row.length,heads.length);
      assert.equal(new Set(heads).size,heads.length);
      return Object.fromEntries(heads.map((key,index)=>[key,row[index]]));
    }),
    sf:(name,label,options)=>({name,label,options}),nf:(name,label)=>({name,label}),
  };
}

function settlementForm(events,type) {
  const ctx = context(events);
  const fields = extraAccountingFields(type,ctx);
  const controls = ['invoice','date','amount','cashAccount','taxTemplate',...fields.map(f=>f.name)];
  const elements = {};
  for (const name of controls) {
    const label = {}, help = {};
    const field = {querySelector:key=>key==='label' ? label : help};
    const options = fields.find(f=>f.name===name)?.options ?? [];
    elements[name] = {name,value:'',help,label,closest:()=>field,setCustomValidity(message){this.message=message;},
      options:[['',''],...options].map(([value])=>({value}))};
  }
  const change = (key,value) => {
    elements[key].value = value;
    settlementInput({elements},ctx,key);
  };
  return { elements,change };
}

test('FX form previews the posted invoice, gross wallet amount, withholding and both gain/loss components', () => {
  const {elements:f,change} = settlementForm([...initial,incoming],'pay');
  change('date',feb);
  change('invoice','PO');
  change('amount','50');
  change('settlementRateRef','US2');
  change('fxAccount','EUR');
  change('withholdingRate','5');
  assert.equal(f.paymentRateRef.value,'EU2');
  assert.ok(f.paymentRateRef.required && f.cashAccount.disabled);
  assert.ok(!f.taxTemplate.disabled && !f.withholdingRate.disabled);
  assert.equal(f.fxAccount.message,'');
  const preview = f.fxAccount.help.textContent;
  assert.match(preview,/40\.000 EUR.*2\.000 EUR.*38\.000 EUR/);
  assert.match(preview,/190\.00 SAR.*10\.00 SAR.*-12\.50 SAR/);
  assert.match(preview,/100\.000 EUR.*62\.000 EUR.*38\.00 SAR/);
  change('date',start);
  assert.ok(f.paymentRateRef.message && f.settlementRateRef.message);
  assert.doesNotMatch(f.fxAccount.help.textContent,/38\.000 EUR/);
  change('paymentRateRef','US1');
  assert.ok(f.paymentRateRef.message);
  change('settlementRateRef','US1');
  change('paymentRateRef','EU1');
  assert.equal(f.paymentRateRef.message,'');
  change('fxAccount','USD');
  assert.equal(f.paymentRateRef.value,'');
  assert.ok(f.paymentRateRef.disabled && !f.paymentRateRef.required);
  assert.ok(f.fxAccount.message);
  change('fxAccount','');
  assert.ok(!f.cashAccount.disabled && !f.fxAccount.message);
  assert.match(f.fxAccount.help.textContent,/187\.50 SAR/);
});

test('SAR bills use only a wallet quote and AR and AP rate purposes cannot be interchanged', () => {
  const {elements:f,change} = settlementForm(initial,'receive');
  change('date',feb);
  change('invoice','SAR-SALE');
  change('amount','120');
  change('fxAccount','EUR');
  assert.ok(f.settlementRateRef.disabled && !f.settlementRateRef.value);
  assert.equal(f.paymentRateRef.value,'EU-S');
  assert.match(f.fxAccount.help.textContent,/20\.000 EUR/);
  change('paymentRateRef','EU2');
  assert.ok(f.paymentRateRef.message);
  change('paymentRateRef','EU-S');
  assert.equal(f.paymentRateRef.message,'');
  change('amount','120.001');
  assert.ok(f.fxAccount.message);
  change('amount','120');
  change('invoice','USD-SALE');
  assert.equal(f.fxAccount.value,'');
  assert.equal(f.settlementRateRef.value,'US1');
  assert.ok(f.paymentRateRef.disabled);
  change('amount','20');
  change('fxAccount','EUR');
  assert.match(f.fxAccount.help.textContent,/12\.500 EUR/);
  change('fxAccount','USD');
  assert.ok(f.paymentRateRef.disabled && !f.paymentRateRef.value);
  assert.match(f.fxAccount.help.textContent,/20\.00 USD/);
});

test('Payment, wallet and invoice exports retain both currencies without representing wallet flows as SAR cash', () => {
  const ctx = context(posted,'payments');
  const payments = partyExport(ctx);
  const payment = payments.find(r=>r['المرجع']==='OUT');
  const keys = ['عملة الفاتورة','المبلغ بعملة الفاتورة','سعر الصرف','عملة السداد','سعر صرف حساب السداد',
    'إجمالي السداد','الاستقطاع بعملة السداد','صافي السداد','دفع','الاستقطاع','فرق صرف الفاتورة','فرق صرف الحساب'];
  assert.deepEqual(keys.map(k=>payment[k]),['USD',50,'4','EUR','5',40,2,38,190,10,-12.5,38]);
  const receipt = payments.find(r=>r['المرجع']==='IN');
  assert.deepEqual([receipt['عملة الفاتورة'],receipt['عملة السداد'],receipt['صافي السداد']],['SAR','EUR',100]);
  const ledger = render({...ctx,view:'currency-ledger'},true);
  const row = ledger.find(r=>r['المرجع']==='OUT');
  assert.deepEqual(['سعر الصرف','حركة العملة','حركة الريال','المقابل بالريال','الاستقطاع بعملة السداد',
    'صافي السداد','فرق صرف الفاتورة','فرق صرف الحساب'].map(k=>row[k]),['5',-38,0,190,2,38,-12.5,38]);
  const remit = ledger.find(r=>r['المرجع']==='TAX');
  assert.deepEqual(['حركة العملة','حركة الريال','المقابل بالريال','فرق صرف الالتزام','فرق صرف الحساب']
    .map(k=>remit[k]),[-2,0,12,-2,4]);
  const invoices = render({...ctx,view:'foreign-invoices'},true);
  assert.equal(invoices.find(r=>r['الفاتورة']==='PO')['صافي السداد'],'38.000 EUR');
  assert.equal(invoices.find(r=>r['الفاتورة']==='SAR-SALE')['صافي السداد'],'100.000 EUR');
  for (const html of [partyView(ctx),render({...ctx,view:'currency-ledger'}),render({...ctx,view:'foreign-invoices'})])
    assert.doesNotMatch(html,/<B>|<C>|undefined|NaN/);
});

test('Printed SAR and USD invoices show account currency, rate and net after withholding without exposing markup', () => {
  const ctx = context(posted);
  const ap = invoicePrint(ctx,'PO'), ar = invoicePrint(ctx,'SAR-SALE');
  assert.match(ap,/50\.00 USD/);
  assert.match(ap,/1 EUR = 5 SAR/);
  assert.match(ap,/40\.000 EUR.*2\.000 EUR.*38\.000 EUR.*190\.00 SAR/);
  assert.match(ap,/-12\.50/);
  assert.match(ap,/38\.00 SAR/);
  assert.match(ar,/100\.000 EUR/);
  for (const html of [ap,ar]) {
    assert.match(html,/&lt;B>/);
    assert.doesNotMatch(html,/<B>|<C>|undefined|NaN/);
  }
});

test('The invoice list groups partial receipts by settlement currency, keeping SAR and wallet totals separate', () => {
  const ctx = context([...posted,
    event('receive','EU-PART',{invoice:'USD-SALE',amount:'20',fxAccount:'EUR',paymentRateRef:'EU-S'},feb),
    event('receive','SAR-PART',{invoice:'USD-SALE',amount:'20',cashAccount:'111'},feb),
  ],'foreign-invoices');
  const row = render(ctx,true).find(r=>r['الفاتورة']==='USD-SALE');
  assert.equal(row['صافي السداد'],'12.500 EUR · 75.00 SAR');
  assert.equal(row['الباقي'],0);
  assert.equal(ctx.state.report.cash,7500);
});
