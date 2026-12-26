import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, FarmError, normalizeEvent, TYPES } from '../lib/engine.mjs';
import { invoicePrint } from '../public/accounting-invoice.js';
import { render as fxReport } from '../public/accounting-fx.js';
import { render as performance } from '../public/accounting-performance.js';
import { proposedMatches } from '../public/accounting-matching.js';
import { invoiceAmount } from '../public/accounting-forms.js';
import { partyExport } from '../public/accounting-parties.js';

const start = '2026-01-01', feb = '2026-02-01';
const event = (type,ref,data = {}) => ({type, ref, date:start, ...data});
const report = (events, month = '2026-02') => {
  const data = {
    events, start, mode:'demo', name:'Test', barns:[], locations:[{code:'MAIN',name:'Store'}],
    items:[{code:'F',group:'feed',name:'Feed',unit:'kg'}],
  };
  return { ...data, ...compute(data,month) };
};
const account = event('fx_account','FX',{ currency:'USD', precision:2, fxName:'US' });
const rate = event('fx_rate','JAN',{ currency:'USD', purpose:'market', fxRate:'3.75' });
const next = {...rate, ref:'FEB', date:feb, fxRate:'4'};
const goods = {item:'F', location:'MAIN', party:'<customer>', qty:'3', taxRate:'15', invoiceRateRef:'JAN'};
const purchase = event('purchase','BUY',{...goods, price:'10', freight:'2'});
const sale = event('sale','SELL',{...goods, price:'20', product:'item'});
const receipt = event('receive','RECEIPT',{date:feb,invoice:'SELL',settlementRateRef:'FEB',amount:'40'});
const payment = event('pay','PAY',{date:feb,invoice:'BUY',settlementRateRef:'FEB',amount:'36.80'});
const base = [account,rate,purchase,sale,next];

test('Historical invoice prices, stock, VAT, partial receipts and supplier settlement use distinct SAR values', () => {
  for (const e of [...base,receipt,payment]) assert.deepEqual(normalizeEvent(normalizeEvent(e)),normalizeEvent(e));
  const jan = report([...base,receipt,payment], '2026-01');
  assert.deepEqual(jan.invoices.map(i => [i.net,i.tax,i.total,i.foreign.net,i.foreign.tax,i.foreign.total]),
    [[12000,1800,13800,3200,480,3680],[22500,3375,25875,6000,900,6900]]);
  assert.equal(jan.report.itemCogs,12000);
  assert.equal(jan.report.itemSales,22500);
  assert.equal(jan.report.result,10500);
  const current = report([...base,receipt,payment]);
  assert.deepEqual(current.history[0],jan.report);
  assert.equal(current.report.cash,1280);
  assert.equal(current.balances.FX1,0);
  assert.equal(current.balances.FX2,-1000);
  assert.equal(current.balances.FX3,920);
  assert.equal(current.report.result,80);
  assert.ok(current.report.payables === 0);
  assert.equal(current.report.receivables,10875);
  assert.equal(current.invoices[1].foreign.balance,2900);
  assert.equal(invoiceAmount(current.invoices[1]),'29.00');
  assert.deepEqual(current.fx.settlements.map(r => [r.applied,r.value,r.realized]),[[15000,16000,1000],[13800,14720,-920]]);
  const closed = report([...base,receipt,payment,{...receipt, ref:'LAST', amount:'29', settlementRateRef:'JAN'}]);
  assert.equal(closed.report.receivables,0);
  assert.equal(closed.invoices[1].foreign.balance,0);
  assert.equal(closed.invoices[1].paid,25875);
});

test('Transaction rounding closes each last halala, even with three decimals and fractional quantities', () => {
  const rows = [
    {...account, precision:3}, {...rate,fxRate:'1.234567'},
    {...purchase, qty:'0.125',price:'24.008',freight:'0.001'},
    event('capital','START',{amount:'100'}),
    ...['1.001','0.999','1.452'].map((amount,n) => event('pay','P'+n,{invoice:'BUY',settlementRateRef:rate.ref,amount})),
  ];
  const ledger = report(rows);
  const bill = ledger.invoices[0];
  assert.equal(bill.foreign.net,3002);
  assert.equal(bill.foreign.tax,450);
  assert.equal(bill.foreign.total,3452);
  assert.equal(bill.net,371);
  assert.equal(bill.tax,56);
  assert.equal(bill.balance,0);
  assert.equal(bill.paid,427);
  assert.equal(ledger.fx.settlements.reduce((n,r) => n+r.realized,0),0);
  assert.equal(ledger.inventory[0].value,371);
  assert.equal(ledger.balances['113'],56);
});

test('A falling rate realizes an AR loss and AP gain without repricing earlier bills or wallet stock', () => {
  const ledger = report([...base.slice(0,4), {...next, fxRate:'3.50'}, receipt, payment,
    event('capital','CAPITAL',{amount:'100'}),
    event('fx_buy','WALLET',{fxAccount:'FX',rateRef:'JAN',units:'2',cashAccount:'111'}),
  ]);
  assert.equal(ledger.invoices[0].foreign.fxRate,'3.75');
  assert.equal(ledger.invoices[1].foreign.fxRate,'3.75');
  assert.equal(ledger.fx.accounts[0].units,2000);
  assert.equal(ledger.fx.accounts[0].book,750);
  assert.equal(ledger.balances.FX1,750);
  assert.equal(ledger.balances.FX2,-920);
  assert.equal(ledger.balances.FX3,1000);
  assert.equal(ledger.report.result,-80);
  assert.equal(ledger.report.cashChange,1120);
  assert.equal(ledger.report.receivables,10875);
});

test('Cash refunds reverse the original invoice basis and restore inventory and foreign balances', () => {
  const credit = event('return_item','CREDIT',{date:feb,invoice:sale.ref,qty:'1',refundAmount:'23',cashAccount:'111',note:'damaged'});
  const ledger = report([...base,receipt,credit]);
  assert.equal(ledger.balances['111'],7375);
  assert.equal(ledger.inventory[0].value,4000);
  assert.equal(ledger.balances['213'],-2250);
  assert.equal(ledger.invoices[1].balance,10875);
  assert.equal(ledger.invoices[1].foreign.balance,2900);
  assert.equal(ledger.invoices[1].foreign.paid,1700);
  assert.equal(ledger.invoices[1].foreign.refunded,2300);
  assert.equal(ledger.returns[0].foreign.tax,300);
  assert.equal(ledger.returns[0].refund,8625);
  assert.equal(ledger.report.result,-2500);
  const undone = report([...base,receipt,credit,{...credit,ref:'CREDIT2',qty:'2',refundAmount:'17'}]);
  assert.equal(undone.invoices[1].balance,0);
  assert.equal(undone.invoices[1].foreign.balance,0);
  assert.equal(undone.inventory[0].value,12000);
  assert.equal(undone.earnings,1000);
});

test('Foreign AP withholding and cheque face value use the converted cash amount', () => {
  const ledger = report([...base,receipt,{...payment,withholdingRate:'5'},
    event('bank_profile','BANK',{name:'Bank', accountTail:'0012',accountType:'Current',cashAccount:'111'}),
    event('cheque_template','PRINT',{name:'Print',width:175,height:80,dateLeft:10,dateTop:10,
      payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27}),
    event('cheque_issue','CHECK',{date:feb,paymentRef:'PAY',templateRef:'PRINT',chequeDate:feb,chequeNo:'01',payee:'Payee'}),
  ]);
  assert.equal(ledger.collections.withheld[0].amount,14720);
  assert.equal(ledger.collections.withheld[0].tax,736);
  assert.equal(ledger.report.cash,2016);
  assert.equal(ledger.balances.WH1,-736);
  assert.equal(ledger.balances.FX3,920);
  assert.equal(ledger.banking.cheques[0].value,13984);
  assert.ok(ledger.report.payables === 0);
});

test('Missing, future or wrong-side quotes and overpayment are rejected, including SAR allocations without a quote', () => {
  const advance = event('advance','ADV',{cashAccount:'111',direction:'ar',party:sale.party,amount:'100'});
  for (const events of [
    [account,rate,{...purchase,invoiceRateRef:'missing'}],
    [account,rate,next,{...purchase,invoiceRateRef:'FEB'}],
    [account,{...rate,purpose:'sell'},purchase],
    [account,{...rate,purpose:'buy'},purchase,sale],
    [account,rate,{...purchase,freight:'0.001'}],
    [...base,{...receipt,date:start}],
    [...base,{...receipt,settlementRateRef:'missing'}],
    [...base,{...receipt,amount:'69.01'}],
    [...base,{...receipt,amount:'2.001'}],
    [...base,{...account,currency:'EUR',ref:'E'}, {...rate,ref:'X',currency:'EUR'}, {...receipt,settlementRateRef:'X'}],
    [...base,receipt,event('unlink_payment','UNLINK',{date:feb, invoice:'BUY',transactionRef:'RECEIPT',note:'correction'})],
    [...base,advance,event('allocate_advance','MATCH',{invoice:'SELL',transactionRef:'ADV',amount:'20'})],
    [account,rate,{...purchase,invoiceRateRef:''},{...sale,invoiceRateRef:''},{...receipt,settlementRateRef:'JAN'}],
  ]) assert.throws(()=>report(events),FarmError);
  const [proposal] = proposedMatches(report([...base,advance]));
  assert.deepEqual([proposal.currency,proposal.amount,proposal.invoiceCurrency,proposal.invoiceAmount,proposal.settlementRateRef],
    ['SAR',10000,'USD',2500,'FEB']);
  const matched = report([...base,advance,event('allocate_advance','MATCH',{date:feb,invoice:'SELL',
    transactionRef:'ADV',amount:'100',settlementRateRef:proposal.settlementRateRef,invoiceAmount:'25'})]);
  assert.equal(matched.collections.advances[0].balance,0);
  assert.equal(matched.invoices.find(i=>i.ref==='SELL').foreign.paid,2500);
  const reopened = report([...base,receipt,event('unlink_payment','UNLINK',{
    date:feb,invoice:'SELL',transactionRef:receipt.ref,note:'correction'})]);
  assert.equal(reopened.collections.advances[0].foreign.balance,4000);
  assert.equal(reopened.collections.advances[0].balance,16000);
  assert.equal(reopened.balances.FX2,0);
  assert.equal(reopened.report.cash,16000);
});

test('Invoice print and exports show original currency and keep carrying amount separate from actual cash', () => {
  const state = report([...base,receipt]);
  const E = value => String(value).replaceAll('<','&lt;');
  const flat = rows => rows.flat().join(' ');
  const ctx = { state, E, tr:s=>s, TYPE:TYPES, month:state.month, today:()=>feb, refText:E, F:(n,d)=>Number(n).toFixed(d),
    M:n=>(n/100).toFixed(2), table:(_,rows)=>flat(rows), list:flat, pill:E, params:new URLSearchParams(), csv:(_,heads,rows)=>rows };
  const html = invoicePrint(ctx,'SELL');
  assert.match(html,/69.00 USD/);
  assert.match(html,/40.00 USD/);
  assert.match(html,/29.00 USD/);
  assert.match(html,/33.75/);
  assert.match(html,/160.00/);
  assert.doesNotMatch(html,/<customer>|undefined|NaN/);
  assert.deepEqual(fxReport({...ctx,view:'foreign-invoices'}, true)[0].slice(4),['USD','3.75',69,29,258.75,108.75,10]);
  assert.deepEqual(performance({...ctx,view:'payment-period'},true)[0].slice(10),[150,160,0]);
  const all = new URLSearchParams({period:'all'});
  const summary = performance({...ctx,view:'sales-payment-summary',params:all},true);
  assert.deepEqual(summary[0].slice(1),[1,258.75,0,160,0,0,160,108.75,10]);
  assert.deepEqual(summary.at(-1).slice(1),summary[0].slice(1));
});

test('Payment register and customer account distinguish SAR cash from the invoice balance cleared', () => {
  const state = report([...base,receipt,{...payment, withholdingRate:'5'}]);
  const rows = (view, params = {}) => partyExport({
    state, view, params:new URLSearchParams(params), month:state.month, TYPE:TYPES, today:()=>feb,
    E:String, tr:String, monthName:String, eventBtn:String, F:String, link:String,
    csv:(_,heads,data)=>data.map(row=>Object.fromEntries(heads.map((key,index)=>[key,row[index]]))),
  });
  const received = rows('payments',{side:'ar'})[0], sent = rows('payments',{side:'ap'})[0];
  assert.deepEqual(['قبض','دفع','رمز العملة','المبلغ بالعملة الأجنبية','سعر الصرف','فرق محقق'].map(k=>received[k]),
    [160,0,'USD',40,'4',10]);
  assert.deepEqual(['قبض','دفع','الاستقطاع','المبلغ بالعملة الأجنبية','فرق محقق'].map(k=>sent[k]),
    [0,139.84,7.36,36.8,-9.2]);
  assert.equal(rows('customers')[0]['المسدد'],150);
  assert.equal(rows('customers',{party:sale.party}).at(-1)['الرصيد'],108.75);
  assert.equal(rows('suppliers')[0]['المسدد'],138);
});
