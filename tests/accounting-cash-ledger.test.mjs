import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {compute} from '../lib/engine.mjs';
import {cashReport} from '../app/accounts/_components/reports/cash-report.js';
import {generalLedger} from '../app/accounts/_components/reports/gl-report.js';

const start='2025-01-01',month='2025-02';
function farm(events,extra={}) {
  const data={mode:'live',name:'Farm',start,barns:[],locations:[],items:[],events,...extra};
  return {...data,...compute(data,month)};
}

const row=(report,code)=>report.rows.find(r=>r.code===code);
function reconcile(state,fields={}) {
  const params=new URLSearchParams({plFreq:'monthly',plFlags:'balances',...fields});
  const report=cashReport({state,tr:String,params},state.month);
  assert.equal(report.error,'');

  // Compare the statement's indirect adjustments to just the bank and cash
  // sides of actual postings, including any opening documents on day one.
  const account=state.chartOfAccounts.filter(a=>a.cash || a.code==='FX1').map(a=>a.code);
  const gl=generalLedger({state,tr:String,ledgerDetails:true,params:new URLSearchParams({
    glMulti:JSON.stringify({account}),glFrom:report.first,glTo:report.last,
    glCurrency:report.currency,glFlags:'allBooks,trialBasis,closingRate',
  })},state.month);
  assert.equal(gl.error,'');
  const opening=row(report,'opening'),closing=row(report,'closing'),net=row(report,'net');
  assert.equal(opening.total,gl.total.opening);
  assert.equal(net.total,gl.total.debit-gl.total.credit);
  assert.equal(closing.total,gl.total.closing);
  for (const [i,amount] of net.values.entries()) {
    assert.equal(opening.values[i]+amount,closing.values[i]);
    assert.equal(['operating','investing','financing'].reduce((sum,key)=>sum+row(report,key).values[i],0),amount);
  }
  return report;
}

test('تعزل التدفقات النقدية الافتتاح والتحويل بين البنك والصندوق وإقفال النتيجة وعكسه',()=>{
  const state=farm([
    {type:'open_cash',date:start,ref:'INITIAL',amount:'100'},
    {type:'journal',date:start,ref:'OPEN',note:'Opening bank balance',opening:true,lines:[
      {account:'119',debit:'40'},{account:'301',credit:'40'},
    ]},
    {type:'journal',date:'2025-01-05',ref:'MOVE',note:'Internal transfer',lines:[
      {account:'111',debit:'10'},{account:'119',credit:'10'},
    ]},
    {type:'capital',date:'2025-01-06',ref:'CAP',amount:'30'},
    {type:'journal',date:'2025-01-09',ref:'J1',note:'Income',lines:[
      {account:'119',debit:'6'},{account:'513',debit:'4'},{account:'406',credit:'10'},
    ]},
    {type:'journal',date:'2025-01-31',ref:'CLOSE',note:'Close',postedClosing:true,lines:[
      {account:'406',debit:'10'},{account:'513',credit:'4'},{account:'301',credit:'6'},
    ]},
    {type:'reverse_journal',date:'2025-02-01',ref:'UNDO',journalRef:'CLOSE',note:'Reopen'},
    {type:'draw',date:'2025-02-02',ref:'DRAW',amount:'2'},
  ],{customAccounts:[{code:'119',name:'Bank',group:'asset',cash:true,accountType:'Bank'}]});
  assert.deepEqual(state.journal.filter(j=>j.periodClosing).map(j=>j.ref),['CLOSE','UNDO']);
  const report=reconcile(state);
  assert.deepEqual(row(report,'opening').values,[14000,17600]);
  assert.deepEqual(row(report,'result').values,[600,0]);
  assert.deepEqual(row(report,'equity').values,[3000,-200]);
  assert.deepEqual(row(report,'net').values,[3600,-200]);
  assert.deepEqual(row(report,'closing').values,[17600,17400]);
});

test('تتطابق تسويات الإهلاك والمخزون والضريبة مع النقدية عند السداد والتحصيل في شهر لاحق',()=>{
  const state=farm([
    {type:'open_cash',date:start,ref:'INITIAL',amount:'700'},
    {type:'asset',ref:'PUMP',date:start,code:'A',category:'equipment',name:'Pump',
      amount:'590',residual:'0',lifeMonths:'2',readyNow:'yes',party:'Vendor',barn:'B'},
    {type:'pay',date:'2025-01-02',ref:'PAID',invoice:'PUMP',amount:'590'},
    {type:'purchase',date:'2025-01-11',ref:'P',party:'Supplier',item:'F',location:'MAIN',qty:'4',price:'2'},
    {type:'sale',date:'2025-01-17',ref:'S',party:'Buyer',product:'item',item:'F',location:'MAIN',qty:'1',price:'10',taxRate:'15'},
    {type:'receive',date:'2025-02-02',ref:'R',invoice:'S',amount:'11.50'},
    {type:'pay',date:'2025-02-03',ref:'PAY',invoice:'P',amount:'8'},
  ],{barns:[{code:'B',name:'Barn'}],locations:[{code:'MAIN',name:'Main'}],
    items:[{code:'F',name:'Feed',group:'feed',unit:'kg'}]});
  const report=reconcile(state);
  // The cash cost of the pump is investing. Depreciation is added back
  // once and the matching credit on accumulated depreciation is offset.
  assert.deepEqual(row(report,'fixed').values,[-59000,0]);
  assert.deepEqual(row(report,'depreciation').values,[31000,28000]);
  assert.deepEqual(row(report,'result').values,[-30200,-28000]);
  assert.deepEqual(row(report,'other').values,[150,0]);
  assert.deepEqual(row(report,'stock').values,[-600,0]);
  assert.deepEqual(row(report,'receivable').values,[-1150,1150]);
  assert.deepEqual(row(report,'payable').values,[800,-800]);
  assert.deepEqual(row(report,'operating').values,[0,350]);
  assert.deepEqual(row(report,'net').values,[-59000,350]);
  assert.deepEqual(row(report,'closing').values,[11000,11350]);
});

test('يبدأ تراكم التدفقات من التاريخ المحدد ويتجدد في السنة التالية دون فقد رصيد السنة السابقة بدقة ثلاث منازل',()=>{
  const state=farm([
    {type:'open_cash',date:'2024-12-01',ref:'INITIAL',amount:'10.001'},
    {type:'capital',date:'2024-12-03',ref:'PRIOR',amount:'20.002'},
    {type:'journal',date:'2024-12-15',ref:'OLD',note:'Income',lines:[
      {account:'111',debit:'3.003'},{account:'406',credit:'3.003'},
    ]},
    {type:'capital',date:'2025-01-12',ref:'CAP',amount:'4.004'},
    {type:'draw',date:'2025-02-10',ref:'DRAW',amount:'1.001'},
    {type:'capital',date:'2025-02-11',ref:'LATER',amount:'6.006'},
  ],{start:'2024-12-01',professional:[{kind:'company',currency:'KWD'}]});
  const dates={plFrom:'2024-12-15',plTo:'2025-02-10'};
  const monthly=reconcile(state,dates);
  assert.deepEqual(row(monthly,'net').values,[3003,4004,-1001]);
  const cumulative=reconcile(state,{...dates,plFlags:'balances,accumulate'});
  assert.deepEqual(row(cumulative,'opening').values,[30003,33006,33006]);
  assert.deepEqual(row(cumulative,'net').values,[3003,4004,3003]);
  assert.deepEqual(row(cumulative,'closing').values,[33006,37010,36009]);
  assert.equal(row(cumulative,'net').total,6006);
  const quarterly=reconcile(state,{...dates,plFreq:'quarterly',plFlags:'balances,accumulate'});
  assert.deepEqual(row(quarterly,'net').values,[3003,3003]);
  const season={kind:'fiscal-year',name:'Season',from:'2024-02',to:'2025-01'};
  const seasonal=reconcile({...state,professional:[...state.professional,season]},
    {...dates,plFlags:'balances,accumulate'});
  assert.deepEqual(row(seasonal,'opening').values,[30003,30003,37010]);
  assert.deepEqual(row(seasonal,'net').values,[3003,7007,-1001]);
  assert.equal(row(seasonal,'net').total,6006);
});

test('يُحوّل التدفق الاستثماري والأرصدة الافتتاحية بسعر عملة العرض في نهاية التقرير',()=>{
  const state=farm([
    {type:'fx_account',ref:'USD',date:start,currency:'USD',precision:2,fxName:'Dollar'},
    {type:'fx_rate',ref:'FIRST',date:start,currency:'USD',purpose:'market',fxRate:'80'},
    {type:'open_cash',ref:'INITIAL',date:start,amount:'850'},
    {type:'asset',ref:'LAND',date:'2025-01-10',code:'A',category:'land',name:'Land',
      amount:'425',residual:'425',lifeMonths:'0',readyNow:'yes',party:'Vendor',barn:'B'},
    {type:'pay',ref:'PAID',date:'2025-01-11',invoice:'LAND',amount:'425'},
    {type:'fx_rate',ref:'END',date:'2025-02-01',currency:'USD',purpose:'market',fxRate:'85'},
    {type:'capital',ref:'CAP',date:'2025-02-02',amount:'170'},
  ],{barns:[{code:'B',name:'Barn'}]});
  const report=reconcile(state,{plCurrency:'USD'});
  assert.deepEqual(row(report,'opening').values,[1000,500]);
  assert.deepEqual(row(report,'investing').values,[-500,0]);
  assert.deepEqual(row(report,'financing').values,[0,200]);
  assert.deepEqual(row(report,'closing').values,[500,700]);
  const january=reconcile(state,{plCurrency:'USD',plTo:'2025-01-31'});
  assert.equal(row(january,'investing').total,-531);
});

test('يدخل رصيد محفظة العملة بقيمته الدفترية مرة واحدة عند التحويل وإعادة التقييم',()=>{
  const state=farm([
    {type:'open_cash',ref:'INITIAL',date:start,amount:'500'},
    {type:'fx_account',ref:'USD',date:start,currency:'USD',precision:2,fxName:'Dollar'},
    {type:'fx_rate',ref:'Q1',date:start,currency:'USD',purpose:'market',fxRate:'3.75'},
    {type:'fx_buy',ref:'BUY',date:start,fxAccount:'USD',cashAccount:'111',rateRef:'Q1',units:'100'},
    {type:'fx_rate',ref:'Q2',date:'2025-02-01',currency:'USD',purpose:'market',fxRate:'4'},
    {type:'fx_revalue',ref:'REVALUE',date:'2025-02-01',fxAccount:'USD',rateRef:'Q2'},
  ]);
  const report=reconcile(state);
  assert.deepEqual(row(report,'net').values,[0,2500]);
  assert.deepEqual(row(report,'closing').values,[50000,52500]);
  assert.equal(row(report,'closing').total,state.balances['111']+state.balances.FX1);
});

test('تطابق تدفقات القطيع وإنتاج البيض أرقام محرك المزرعة في كل شهر',()=>{
  const data=JSON.parse(readFileSync(new URL('./fixtures/reference-ledger.json',import.meta.url),'utf8'));
  const state={...data,...compute(data,'2026-06')};
  const report=reconcile(state);
  assert.deepEqual(row(report,'result').values,state.history.map(r=>r.result));
  assert.deepEqual(row(report,'net').values,state.history.map(r=>r.cashChange));
  assert.deepEqual(row(report,'closing').values,state.history.map(r=>r.cash));
});
