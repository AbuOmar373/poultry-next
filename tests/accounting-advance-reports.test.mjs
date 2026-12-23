import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, TYPES } from '../lib/engine.mjs';
import { analyticsView } from '../public/accounting-analytics.js';
import { render as credit } from '../public/accounting-credit.js';
import { render as fx } from '../public/accounting-fx.js';
import { invoicePrint } from '../public/accounting-invoice.js';
import { partyExport, partyView } from '../public/accounting-parties.js';
import { render as performance } from '../public/accounting-performance.js';

const date = month => '2026-0' + month + '-01';
const event = (type,ref,fields,month = 1) => ({type,ref,date:date(month),...fields});
const rate = (ref,fxRate,month,currency = 'USD') => event('fx_rate',ref,{currency,fxRate,purpose:'market'},month);
const stock = {item:'F',location:'MAIN',invoiceRateRef:'R1'};
const customer = '<Customer>', vendor = '<Vendor>';
const base = [
  event('fx_account','W',{currency:'USD',fxName:'<Wallet>',precision:2}),
  rate('R1','3.75',1),rate('R2','4',2),rate('R3','4.25',3),
  event('purchase','B',{...stock,party:vendor,qty:'2',price:'50'}),
  event('sale','I',{...stock,party:customer,qty:'1',price:'100',product:'item'}),
];
const deposit = (direction,party,amount) => event('advance','ADV',{direction,party,amount,fxAccount:'W',paymentRateRef:'R2'},2);
const match = (ref,invoice,amount,transactionRef = 'ADV') =>
  event('allocate_advance',ref,{invoice,amount,transactionRef},3);
const unlink = (invoice,transactionRef) => event('unlink_payment','UNLINK',{invoice,transactionRef,note:'Correction'},3);
const refund = event('refund_advance','REFUND',{amount:'10',transactionRef:'ADV',fxAccount:'W',paymentRateRef:'R3'},3);
const stateOf = events => {
  const data = {start:date(1),events,items:[{code:'F',name:'Feed',group:'feed',unit:'kg'}],
    locations:[{code:'MAIN',name:'Main'}],barns:[],mode:'demo',name:'<Farm>'};
  return {...data,...compute(data,'2026-03')};
};
const E = s => String(s).replaceAll('<','&lt;');
const flat = rows => rows.flat().join(' ');
const context = (state,view,params = {}) => ({
  state, view, params:new URLSearchParams({period:'all',...params}), month:state.month,
  E, TYPE:TYPES, tr:String, today:()=>date(3), M:v=>(v/100).toFixed(2), F:(v,d)=>Number(v).toFixed(d),
  monthName:String, refText:E, btn:E, link:(_,label)=>E(label), pill:E, eventBtn:E, metrics:flat, list:flat,
  panel:(title,sub,body)=>[E(title),sub,body].join(' '),
  table:(heads,rows,{total} = {})=>{
    for (const row of total ? [...rows,total] : rows) assert.equal(row.length,heads.length);
    return flat(rows);
  },
  csv:(_,heads,rows)=>rows.map(row=>{
    assert.equal(row.length,heads.length);
    assert.equal(new Set(heads).size,heads.length);
    return Object.fromEntries(heads.map((h,i)=>[h,row[i]]));
  }),
});
const values = (row,...keys) => keys.map(k=>row[k]);
const partyRows = (state,view,params) => partyExport(context(state,view,params));
const report = (state,view,params) => performance(context(state,view,params),true);
const ledger = state => fx(context(state,'currency-ledger'),true);
const invoices = state => fx(context(state,'foreign-invoices'),true);
const health = state => analyticsView(context(state,'ledger-health'),true);
const clean = html => assert.doesNotMatch(html, /<Wallet>|<Customer>|<Vendor>|<Farm>|undefined|NaN|Infinity/);

test('An allocation closes invoice carrying value once, even after undo, rematch and partial wallet refund', () => {
  const state = stateOf([...base,deposit('ar',customer,'60'),match('OLD','I','30'),unlink('I','OLD'),
    match('MATCH','I','20'),refund]);
  const summary = report(state,'sales-payment-summary')[0];
  assert.deepEqual(values(summary,'قبض مباشر','دفعات مطابقة','صافي التحصيل','الباقي','فرق محقق'),[0,80,80,300,5]);
  const paid = report(state,'payment-period');
  assert.equal(paid.length,2);
  assert.deepEqual(values(paid[0],'المرجع','المسدد','النقدية المرتبطة'),['MATCH',75,0]);
  const bill = invoices(state).find(row=>row['الفاتورة']==='I');
  assert.deepEqual(values(bill,'المسدد بعملة الفاتورة','الدفعات المطابقة بعملة الفاتورة','الباقي','فرق محقق'),[20,20,80,5]);
  const vouchers = partyRows(state,'payments');
  assert.deepEqual(vouchers.map(r=>r['المرجع']),['REFUND','ADV']);
  assert.deepEqual(values(vouchers[0],'دفع','عملة السداد','صافي السداد','فرق صرف الحساب','فرق صرف الدفعة المقدمة'),
    [42.5,'USD',10,2.5,-2.5]);
  assert.deepEqual(values(vouchers[1],'قبض','صافي السداد'),[240,60]);
  assert.deepEqual(ledger(state).map(r=>values(r,'المرجع','حركة العملة','حركة الريال','المقابل بالريال','مرجع الدفعة المقدمة')),
    [['ADV',60,0,240,'ADV'],['REFUND',-10,0,42.5,'ADV']]);
  assert.equal(ledger(state)[1]['فرق صرف الدفعة المقدمة'],-2.5);
  assert.equal(state.report.cash,0);
  assert.ok(health(state).every(r=>r['الفرق'] === 0));
  const print = invoicePrint(context(state),'I');
  assert.match(print,/OLD .*ADV.*فُك الارتباط.*30\.00 USD.*120\.00 7\.50/);
  assert.match(print,/UNLINK .*OLD.*-30\.00 USD.*-120\.00 -7\.50/);
  assert.match(print,/MATCH .*20\.00 USD.*80\.00 5\.00/);
  for (const html of [print,partyView(context(state,'payments')),fx(context(state,'currency-ledger')),
    fx(context(state,'foreign-invoices')),credit(context(state,'customer-credit-balance')),
    credit(context(state,'statement-of-accounts'))]) clean(html);
  state.collections.unlinks[0].realized += 1;
  assert.equal(health(state).find(r=>r['البند']==='صافي فروق الصرف المحققة')['الفرق'],-0.01);
});

test('Customer credits keep original currencies apart and party trial balances include both advance controls', () => {
  const state = stateOf([...base,deposit('ar',customer,'60'),match('MATCH','I','20'),refund,
    event('advance','SAR',{direction:'ar',party:customer,amount:'25',cashAccount:'111'},3),
    event('advance','ONLY',{direction:'ar',party:'Only',amount:'5',cashAccount:'111'},3)]);
  const ctx = context(state,'customer-credit-balance');
  const row = credit(ctx,true).find(r=>r['العميل']===customer);
  assert.deepEqual(values(row,'الفواتير المفتوحة','الدفعات غير المطبقة','صافي المستحق','الدفعات غير المطبقة بعملاتها'),
    [300,145,155,'30.00 USD · 25.00 SAR']);
  const statement = credit(context(state,'statement-of-accounts'),true);
  const advance = statement.find(r=>r['المرجع']==='ADV');
  assert.deepEqual(values(advance,'رمز العملة','رصيد المستند بعملته','الدفعات غير المطبقة'),['USD',30,120]);
  const summary = partyRows(state,'customers');
  assert.equal(summary.find(r=>r['العميل']==='Only')['صافي المستحق'],-5);
  assert.equal(summary.find(r=>r['العميل']===customer)['صافي المستحق'],155);
  assert.equal(partyRows(state,'customers',{party:customer}).at(-1)['الرصيد'],155);
  const trial = partyRows(state,'party-trial-balance',{party:customer,period:'month'});
  const ad = trial.find(r=>r['الحساب'].startsWith('AD2'));
  assert.deepEqual(values(ad,'أول المدة دائن','مدين','دائن','آخر المدة دائن'),[240,120,25,145]);
  clean(partyView(context(state,'customers',{party:customer})));
});

test('A supplier advance and refund use opposite transfer directions and distinct realized differences', () => {
  const state = stateOf([...base,event('open_cash','CASH',{amount:'500'}),
    event('fx_buy','BUY',{fxAccount:'W',units:'100',rateRef:'R1',cashAccount:'111'}),
    deposit('ap',vendor,'40'),match('MATCH','B','20'),refund]);
  const received = partyRows(state,'payments',{side:'ar'})[0];
  const sent = partyRows(state,'payments',{side:'ap'})[0];
  assert.deepEqual(values(received,'المرجع','قبض','فرق صرف الدفعة المقدمة'),['REFUND',42.5,2.5]);
  assert.deepEqual(values(sent,'المرجع','دفع','فرق صرف الحساب'),['ADV',160,10]);
  assert.equal(invoices(state).find(row=>row['الفاتورة']==='B')['فرق محقق'],-5);
  assert.equal(partyRows(state,'suppliers',{party:vendor}).at(-1)['الرصيد'],260);
  assert.equal(report(state,'payment-period',{side:'ap'})[0]['المسدد'],75);
  assert.ok(health(state).every(r=>r['الفرق']===0));
});

test('Unlinking cross-currency transfers preserves the original wallet movement and removes invoice-only differences', () => {
  const cross = [...base,
    event('fx_account','EU',{currency:'EUR',fxName:'<Wallet>',precision:3}),
    rate('EU1','4',1,'EUR'),rate('EU2','5',2,'EUR'),
    event('open_cash','CASH',{amount:'500'}),
    event('fx_buy','BUY',{fxAccount:'EU',units:'100',rateRef:'EU1',cashAccount:'111'}),
  ];
  for (const [type,invoice] of [['receive','I'],['pay','B']]) {
    const events = [...cross,event(type,'PAY',{invoice,amount:'50',fxAccount:'EU',paymentRateRef:'EU2',settlementRateRef:'R2'},2),
      unlink(invoice,'PAY')];
    const state = stateOf(events);
    const payment = partyRows(state,'payments')[0];
    assert.deepEqual(values(payment,'الفاتورة','عملة السداد','صافي السداد','فرق صرف الفاتورة','فرق صرف الحساب'),
      ['فُك الارتباط','EUR',40,0,type === 'receive' ? 0 : 40]);
    assert.equal(ledger(state).length,2);
    assert.deepEqual(values(ledger(state)[1],'الفاتورة','فرق صرف الفاتورة','حركة العملة'),
      ['فُك الارتباط',0,type === 'receive' ? 40 : -40]);
    assert.deepEqual(report(state,'payment-period'),[]);
    assert.equal(report(state,'sales-payment-summary')[0]['صافي التحصيل'],0);
    const offset = invoices(state).find(r=>r['الفاتورة']===invoice);
    assert.deepEqual(values(offset,'صافي السداد','فرق صرف الفاتورة','المسدد بعملة الفاتورة'),['',0,0]);
    assert.ok(health(state).every(r=>r['الفرق']===0));
    const reapplied = stateOf([...events,match('MATCH',invoice,'25','UNLINK')]);
    const bill = invoices(reapplied).find(r=>r['الفاتورة']===invoice);
    assert.deepEqual(values(bill,'رمز العملة','المسدد بعملة الفاتورة','فرق صرف الفاتورة','صافي السداد'),
      ['USD',25,type === 'receive' ? 6.25 : -6.25,'']);
    if (type === 'receive') assert.deepEqual(values(report(reapplied,'sales-payment-summary')[0],
      'قبض مباشر','دفعات مطابقة','صافي التحصيل','فرق محقق'),[0,100,100,6.25]);
    const print = invoicePrint(context(reapplied),invoice);
    assert.match(print,/-50\.00 USD/);
    assert.doesNotMatch(print,/40\.000 EUR/);
    clean(print);
  }
});
