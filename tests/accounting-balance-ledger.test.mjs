import assert from 'node:assert/strict';
import test from 'node:test';
import {compute} from '../lib/engine.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {balanceReport} from '../app/accounts/_components/reports/balance-report.js';
import {generalLedger} from '../app/accounts/_components/reports/gl-report.js';
import {trialBalance} from '../app/accounts/_components/reports/trial-report.js';

const month='2025-02', start='2024-12-01';
const row=(f,code)=>f.rows.find(r=>r.code===code);
function stateOf(events,extra={}) {
  const data={mode:'live',name:'Farm',start,barns:[],locations:[],items:[],events,...extra};
  return {...data,...compute(data,month)};
}

function reconcile(state,fields={}) {
  const params=new URLSearchParams({plFreq:'monthly',...fields});
  const f=balanceReport({state,tr:String,params,balanceDetails:true},month);
  assert.equal(f.error,'');
  const tb=trialBalance({state,tr:String,trialDetails:true,params:new URLSearchParams({
    tbFlags:'unclosed',tbFrom:f.first,tbTo:f.last,tbCurrency:f.currency,
  })},month);
  assert.equal(tb.error,'');
  for (const account of ['asset','liability','equity']) {
    const [, ,debit,credit,closingDr,closingCr]=row(tb,account)?.values ?? [0,0,0,0,0,0];
    const path='/accounts/general-ledger?'+new URLSearchParams({...f.gl,account});
    const gl=generalLedger({state,tr:String,ledgerDetails:true,params:farmRoute(path).params},month);
    assert.equal(gl.error,'');
    const net=f.accumulate?closingDr-closingCr:debit-credit;
    assert.equal(f.accumulate?gl.total.closing:gl.total.debit-gl.total.credit,net);
    assert.equal(row(f,'total-'+account).total,account==='asset'?net:0-net);
  }
  // Verify the two sides independently for each column, including periods
  // when a closing voucher has already moved the profit into equity.
  for (const [i,value] of row(f,'total-asset').values.entries()) {
    const otherSide=['total-liability','total-equity','unclosed','provisional']
      .reduce((sum,key)=>sum+(row(f,key)?.values[i] ?? 0),0);
    assert.equal(value,otherSide);
    assert.equal(row(f,'credit').values[i],value);
  }
  return f;
}

test('يستعيد المركز المالي الافتتاحي ورأس المال ويشمل إقفال الأرباح وعكسه دون تكرار النتيجة',()=>{
  const state=stateOf([
    {type:'open_cash',date:start,ref:'CASH',amount:'100'},
    {type:'open_due',date:start,ref:'SUP',amount:'15',direction:'ap',party:'Vendor'},
    {type:'capital',date:'2024-12-10',ref:'CAP',amount:'30'},
    {type:'journal',date:'2025-01-09',ref:'J1',note:'Income',lines:[
      {account:'111',debit:'6'},{account:'513',debit:'4'},{account:'406',credit:'10'},
    ]},
    {type:'journal',date:'2025-01-31',ref:'CLOSE',note:'Close',postedClosing:true,lines:[
      {account:'406',debit:'10'},{account:'513',credit:'4'},{account:'301',credit:'6'},
    ]},
    {type:'reverse_journal',date:'2025-02-01',ref:'UNDO',journalRef:'CLOSE',note:'Reopen'},
    {type:'journal',date:'2025-02-02',ref:'J2',note:'Cost',lines:[
      {account:'513',debit:'2'},{account:'111',credit:'2'},
    ]},
  ]);
  assert.deepEqual(state.journal.filter(r=>r.periodClosing).map(r=>r.ref),['CLOSE','UNDO']);
  const f=reconcile(state);
  assert.equal(f.accumulate,true);
  assert.deepEqual(row(f,'111').values,[13600,13400]);
  assert.deepEqual(row(f,'211').values,[1500,1500]);
  assert.deepEqual(row(f,'302').values,[8500,8500]);
  assert.deepEqual(row(f,'301').values,[3600,3000]);
  assert.deepEqual(row(f,'total-equity').values,[12100,11500]);
  assert.deepEqual(row(f,'provisional').values,[0,400]);
  assert.equal(row(f,'unclosed'),undefined);
  const activity=reconcile(state,{plFlags:'movements'});
  assert.equal(activity.accumulate,false);
  assert.deepEqual(row(activity,'111').values,[600,-200]);
  assert.deepEqual(row(activity,'total-equity').values,[600,-600]);
  assert.deepEqual(row(activity,'provisional').values,[0,400]);
});

test('تبقى الأرباح السابقة منفصلة عن خسارة تعادلها ضمن تاريخين شاملين بدقة ثلاث منازل',()=>{
  const state=stateOf([
    {type:'open_cash',date:start,ref:'CASH',amount:'20.001'},
    {type:'journal',date:'2024-12-31',ref:'OLD',note:'Previous profit',lines:[
      {account:'111',debit:'10.001'},{account:'406',credit:'10.001'},
    ]},
    {type:'journal',date:'2025-01-15',ref:'INCOME',note:'Current revenue',lines:[
      {account:'111',debit:'3.001'},{account:'406',credit:'3.001'},
    ]},
    {type:'journal',date:'2025-02-15',ref:'COST',note:'Current costs',lines:[
      {account:'519',debit:'13.002'},{account:'111',credit:'13.002'},
    ]},
    {type:'capital',date:'2025-02-16',ref:'EXCLUDED',amount:'45'},
  ],{professional:[{kind:'company',currency:'KWD'}]});
  const dates={plFrom:'2025-01-15',plTo:'2025-02-15'};
  const f=reconcile(state,dates);
  assert.deepEqual(row(f,'unclosed').values,[10001,10001]);
  assert.equal(row(f,'unclosed').total,10001);
  assert.deepEqual(row(f,'provisional').values,[3001,-10001]);
  assert.equal(row(f,'provisional').total,-10001);
  assert.deepEqual(row(f,'credit').values,[33003,20001]);
  const activity=reconcile(state,{...dates,plFlags:'movements'});
  assert.equal(row(activity,'unclosed'),undefined);
  assert.deepEqual(row(activity,'provisional').values,[3001,-13002]);
  assert.equal(row(activity,'credit').total,-10001);
});

test('تتبع أرصدة المورد والمخزون سعر نهاية التقرير دون خلط مبلغ الفاتورة الأجنبية بالقيمة الدفترية',()=>{
  const date='2025-01-01';
  const state=stateOf([
    {type:'fx_account',ref:'USD',date,currency:'USD',precision:2,fxName:'Dollar'},
    {type:'fx_rate',ref:'R',date,currency:'USD',purpose:'market',fxRate:'80'},
    {type:'purchase',ref:'INV',date,party:'Supplier',location:'MAIN',item:'F',qty:'1',price:'100',invoiceRateRef:'R'},
    {type:'fx_rate',ref:'END',date:'2025-02-01',currency:'USD',purpose:'market',fxRate:'85'},
    {type:'capital',ref:'CAP',date:'2025-02-02',amount:'850'},
    {type:'journal',date:'2025-02-03',ref:'COST',note:'Cost',lines:[
      {account:'519',debit:'850'},{account:'111',credit:'850'},
    ]},
  ],{start:date,locations:[{code:'MAIN',name:'Main'}],items:[{code:'F',group:'feed',unit:'kg',name:'Feed'}]});
  assert.equal(state.invoices[0].foreign.total,10000);
  const f=reconcile(state,{plCurrency:'USD'});
  assert.deepEqual(row(f,'121').values,[9412,9412]);
  assert.deepEqual(row(f,'211').values,[9412,9412]);
  assert.deepEqual(row(f,'provisional').values,[0,-1000]);
  const january=reconcile(state,{plCurrency:'USD',plTo:'2025-01-31'});
  assert.equal(row(january,'211').total,10000);
});
