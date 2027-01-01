import assert from 'node:assert/strict';
import test from 'node:test';
import {compute} from '../lib/engine.mjs';
import {dashboardData} from '../app/accounts/_components/reports/dashboard-data.js';
import {accountingDashboard} from '../app/accounts/_components/reports/dashboard.js';

const start = '2025-01-01';
const e=(type,ref,fields={},date=start)=>({type,ref,date,...fields});
const settings=(currency='KWD')=>[{kind:'company',currency},{kind:'fiscal-year',name:'FY',from:'2025-03',to:'2026-02'}];
const stateOf=(events,month='2025-04',options={})=>{
  const data = {start,events,mode:'live',barns:[],items:[{code:'F',group:'feed'}],locations:[{code:'MAIN'}],
    professional:settings(),budgets:[],...options};
  return {...data,...compute(data,month)};
};
const read=(state,account,now='2026-04-30')=>dashboardData({state,month:state.month,today:()=>now,params:new URLSearchParams(account?{account}:{})});
const sku={item:'F',qty:'3',price:'10',taxRate:'15',location:'MAIN',party:'Farm'};
const march='2025-03-15',april='2025-04-01';
const opening=e('open_cash','OPEN',{amount:'100'});

test('تحترم لوحة القيادة يوم بداية السنة وتحتفظ بتاريخ المبيعات ورصيد البنك وتطابق روابط التقارير',()=>{
  const state=stateOf([opening,
    e('purchase','P',sku,'2025-03-10'),
    e('sale','EARLY',{...sku,product:'item',qty:'1',price:'18'},'2025-03-14'),
    e('sale','ON-DAY',{...sku,product:'item',qty:'1',price:'20'},march),
    e('receive','OLD',{invoice:'EARLY',amount:'5'},'2025-03-14'),
    e('receive','NOW',{invoice:'ON-DAY',amount:'7'},march),
  ],'2025-04',{professional:[{kind:'fiscal-year',from:'2025-03',to:'2025-04',name:'Short',
    startDate:march,endDate:'2025-04-15',isShortYear:true}],
    budgets:['2025-03','2025-04'].map(code=>({code,lines:[{account:'518',amount:1300}]}))});
  const ctx={state,month:state.month,params:new URLSearchParams(),today:()=> '2025-04-10',tr:String,
    E:String,I:String,F:String,M:String,url:String,header:String,table:String,btn:String};
  const d=dashboardData(ctx);
  assert.equal(d.first,march);
  assert.equal(d.history[2].sales,3800);
  assert.deepEqual([d.totals.sales,d.totals.purchases,d.totals.received],[2000,0,700]);
  assert.deepEqual([d.totals.income,d.totals.expense,d.totals.result],[2000,1000,1000]);
  assert.deepEqual([d.totals.budget,d.totals.actual,d.totals.bank],[1300,1000,11200]);
  const links=new Map();
  accountingDashboard({...ctx,link:(view,title,query)=>{links.set(view,query);return title;}});
  assert.deepEqual(links.get('profit-and-loss'),{plFrom:march,plTo:'2025-04-10'});
  assert.deepEqual(links.get('budget'),{section:'budget-variance',bvFrom:'2025-03',bvTo:'2025-03'});
  const rows=accountingDashboard({...ctx,csv:(_,heads,rows)=>rows},true);
  assert.deepEqual(rows[0].slice(1,3),[march,'2025-04-10']);
  const after=read(state);
  assert.equal(after.first,'2025-04-16');
  assert.equal(after.totals.budget,1300);
  assert.equal(after.totals.sales,0);
});

test('السنة التي تنتهي قبل نهاية أول شهر لا ترث ميزانية السنة التالية',()=>{
  const state=stateOf([opening,e('advance','ADV',{cashAccount:'111',direction:'ar',party:'A',amount:'2'},march)],
    '2025-03',{professional:[{kind:'fiscal-year',from:'2025-03',to:'2025-03',startDate:march,endDate:'2025-03-20'}],
      budgets:[{code:'2025-03',lines:[{account:'518',amount:400}]}]});
  const result=read(state,undefined,'2025-03-19');
  assert.equal(result.totals.received,200);
  assert.equal(result.totals.budget,0);
  assert.equal(result.hasBudget,false);
  assert.deepEqual(result.budgetRange,{});
});

test('Fiscal cards use net base amounts and budgeted expenses only, while trends retain earlier periods',()=>{
  const s=stateOf([opening,
    e('purchase','OLD',{...sku,price:'2'}),
    e('purchase','P',sku,march),
    e('sale','S',{...sku,price:'20',product:'item'},march),
    e('return_item','RET',{invoice:'S',qty:'1',note:'Return'},april),
    e('credit_note','C',{invoice:'P',amount:'1.001',lineNo:1,note:'Rebate'},april),
    e('debit_note','D',{invoice:'S',amount:'1.001',lineNo:1,note:'Reprice'},april),
    e('receive','R',{invoice:'S',amount:'10.001'},march),
    e('pay','PAY',{invoice:'P',amount:'20',withholdingRate:'5'},april),
  ], '2025-04',{budgets:[{code:'2025-03',lines:[{account:'405',amount:20000},{account:'518',amount:23000}]},
       {code:'2025-04',lines:[{account:'518', amount:1000}]}]});
  const d = read(s);
  assert.equal(d.from,'2025-03');
  assert.equal(d.to,'2025-04');
  assert.equal(d.cutoff,'2025-04-30');
  assert.deepEqual(d.fiscalMonths.map(row=>row.month),['2025-03','2025-04']);
  assert.deepEqual(d.history.map(row=>row.purchases),[6000,0,30000,-1001]);
  assert.deepEqual(d.history.map(row=>row.bank),[100000,100000,110001,91001]);
  assert.deepEqual(d.totals,{
    sales:41001,purchases:28999,received:10001,paid:19000,
    income:41001,expense:10999,result:30002,budget:24000,actual:12000,variance:12000,bank:91001,
  });
  assert.equal(d.previous.sales,60000);
  assert.equal(d.previous.purchases,30000);
  assert.equal(d.previous.paid,0);
  assert.equal(d.hasBudget,true);
  assert.deepEqual(d.daily.at(-1),{date:april,sales:-18999,purchases:-1001,received:0,paid:19000,bank:91001});
  assert.deepEqual(d.ageing,{ar:[0,0,37150,0,0,0],ap:[0,0,13349,0,6900,0]});
  assert.equal(d.totals.bank,s.balances['111']);
});

test('Wallet and cash with the same code are distinct, including FX revaluation and tax withheld',()=>{
  const s=stateOf([opening,
    e('fx_account','111',{currency:'USD',precision:2,fxName:'USD'}),
    e('fx_rate','Q',{currency:'USD',purpose:'market',fxRate:'0.25'}),
    e('fx_buy','BUY',{fxAccount:'111',rateRef:'Q',cashAccount:'111',units:'300'}),
    e('purchase','P',{...sku,invoiceRateRef:'Q'},march),
    e('pay','PAY',{invoice:'P',amount:'30',fxAccount:'111',paymentRateRef:'Q',withholdingRate:'10'},march),
    e('fx_rate','Q2',{currency:'USD',purpose:'market',fxRate:'0.3'},april),
    e('fx_revalue','REV',{fxAccount:'111',rateRef:'Q2'},april)
  ]);
  const cash = read(s), wallet = read(s,'fx:111');
  assert.equal(cash.bankAccount,'111');
  assert.deepEqual(cash.bankAccounts.map(a=>a.code),['111','fx:111']);
  assert.equal(cash.totals.bank,25000);
  assert.equal(read(s,'invalid').bankAccount,'111');
  assert.deepEqual(wallet.history.map(row=>row.bank),[75000,75000,68250,81900]);
  assert.deepEqual(wallet.daily.map(row=>row.bank),[75000,68250,81900]);
  assert.equal(wallet.totals.purchases,7500);
  assert.equal(wallet.totals.paid,6750);
  assert.equal(wallet.totals.received,0);
  assert.equal(wallet.totals.bank,s.balances.FX1);
  assert.equal(wallet.hasBudget,false);
});

test('Reallocating or unlinking payments does not create a second cash flow',()=>{
  const s=stateOf([
    opening,e('open_due','OPEN-AR',{party:'A',direction:'ar',amount:'60'}),
    e('receive','R',{invoice:'OPEN-AR',amount:'10'},march),
    e('unlink_payment','U',{transactionRef:'R',invoice:'OPEN-AR',note:'Reclassify'},april),
    e('advance','ADV',{cashAccount:'111',direction:'ar',party:'A',amount:'25'},march),
    e('refund_advance','RE',{cashAccount:'111',transactionRef:'ADV',amount:'5'},april),
    e('allocate_advance','ALL',{transactionRef:'ADV',invoice:'OPEN-AR',amount:'20'},april),
    e('advance','DEP',{cashAccount:'111',direction:'ap',party:'S',amount:'12'},march),
    e('refund_advance','REF',{cashAccount:'111',transactionRef:'DEP',amount:'2'},april),
  ]);
  const d = read(s);
  assert.deepEqual(d.daily.map(row=>[row.received,row.paid]),[[0,0],[35000,12000],[2000,5000]]);
  assert.equal(d.totals.sales,0);
  assert.equal(d.totals.purchases,0);
  assert.equal(d.totals.received,37000);
  assert.equal(d.totals.paid,17000);
  assert.equal(d.totals.bank,120000);
});

test('Ageing uses due dates through the live cut-off, including the 30/60/90/120 boundaries',()=>{
  const end='2025-04-03';
  const due=n=>new Date(Date.parse(end)-n*86400000).toISOString().slice(0,10);
  const events=[-1,0,30,31,60,61,90,91,120,121].map((n,i)=>e('open_due','AR'+i,{amount:'1',party:'customer',direction:'ar',dueDate:due(n)}));
  events.push(e('open_due','AP',{amount:'2',party:'supplier',direction:'ap',dueDate:due(91)}));
  const s=stateOf(events,'2025-04');
  const d = read(s,undefined,end);
  assert.equal(d.cutoff,end);
  assert.deepEqual(d.ageing.ar,[1000,2000,2000,2000,2000,1000]);
  assert.deepEqual(d.ageing.ap,[0,0,0,0,2000,0]);
});

test('The trailing year includes both end months, distinct from calendar or short fiscal totals',()=>{
  const rows = [opening,e('advance','ADV',{cashAccount:'111',direction:'ar',party:'A',amount:'1'},'2026-01-02')];
  const d = read(stateOf(rows,'2026-04'));
  assert.deepEqual([d.from,d.to],['2026-03','2026-04']);
  assert.equal(d.history.length,16);
  assert.equal(d.months.length,13);
  assert.equal(d.months[0].month,'2025-04');
  assert.equal(d.totals.received,0);
  assert.equal(d.totals.bank,101000);
  const calendar = read(stateOf(rows,'2026-04',{professional:[]}));
  assert.equal(calendar.from,'2026-01');
  assert.equal(calendar.totals.received,100);
  const empty = read(stateOf([], '2025-03'));
  assert.deepEqual(empty.daily,[]);
  assert.equal(empty.previous.sales,0);
  assert.equal(empty.totals.bank,0);
});
