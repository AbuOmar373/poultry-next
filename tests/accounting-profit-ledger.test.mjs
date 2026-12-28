import assert from 'node:assert/strict';
import test from 'node:test';
import {compute,normalizeEvent} from '../lib/engine.mjs';
import {prepareProfessionalEvent,snapshotProfessional} from '../lib/professional-accounting.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {generalLedger} from '../app/accounts/_components/reports/gl-report.js';
import {profitReport} from '../app/accounts/_components/reports/profit-report.js';
import {trialBalance} from '../app/accounts/_components/reports/trial-report.js';

const date='2025-01-01', month='2025-02';
const farm=()=>({mode:'demo',name:'Farm',start:date,barns:[],professional:[],events:[],
  items:[{code:'F',name:'Feed',group:'feed',unit:'kg'}],locations:[{code:'MAIN',name:'Main'}]});

// Compare movements, not ending balances. An income account can be closed
// to equity while the statement still reports the operating activity.
function reconcile(state,filters,expected) {
  const params=new URLSearchParams({plFreq:'monthly',...filters});
  const report=profitReport({state,params,tr:String,profitDetails:true},month);
  assert.equal(report.error,'');
  assert.deepEqual(report.series.map(s=>s.total),expected);
  const tbParams=new URLSearchParams({...filters,tbFlags:'noPriorClosing,noCurrentClosing'});
  if (filters.plFrom) tbParams.set('tbFrom',filters.plFrom);
  if (filters.plTo) tbParams.set('tbTo',filters.plTo);
  const trial=trialBalance({state,params:tbParams,tr:String,trialDetails:true},month);
  assert.equal(trial.error,'');
  let net=0;
  for (const [i,account] of ['income','expense'].entries()) {
    const [, ,debit,credit]=trial.rows.find(r=>r.code===account)?.values ?? [0,0,0,0];
    net+=credit-debit;
    const path='/accounts/general-ledger?'+new URLSearchParams({...report.gl,account});
    const ledger=generalLedger({state,params:farmRoute(path).params,tr:String,ledgerDetails:true},month);
    assert.equal(ledger.error,'');
    assert.deepEqual([ledger.total.debit,ledger.total.credit],[debit,credit]);
    assert.equal(report.series[i].total,i ? debit-credit : credit-debit);
  }
  assert.equal(report.series[2].total,net);
  return report;
}

test('تتطابق نتائج التشغيل مع حركة الميزان والأستاذ قبل إقفال الإيرادات والمصروفات وعند عكس الإقفال',()=>{
  const data={...farm(),events:[
    {type:'journal',date,ref:'J1',note:'Activity',lines:[
      {account:'111',debit:'6'},{account:'513',debit:'4'},{account:'406',credit:'10'},
    ]},
    {type:'journal',date:'2025-01-31',ref:'CLOSE',note:'Close',postedClosing:true,lines:[
      {account:'406',debit:'10'},{account:'513',credit:'4'},{account:'301',credit:'6'},
    ]},
    {type:'reverse_journal',date:'2025-02-01',ref:'UNDO',journalRef:'CLOSE',note:'Reopen'},
    {type:'journal',date:'2025-02-02',ref:'J2',note:'Cost',lines:[
      {account:'513',debit:'2'},{account:'111',credit:'2'},
    ]},
  ]};
  const state={...data,...compute(data,month)};
  assert.deepEqual(state.journal.filter(j=>j.periodClosing).map(j=>j.ref),['CLOSE','UNDO']);
  const all=reconcile(state,{},[1000,600,400]);
  assert.deepEqual(all.rows.find(r=>r.code==='406').values,[1000,0]);
  assert.deepEqual(all.rows.find(r=>r.code==='513').values,[400,200]);
  assert.deepEqual(all.series[2].values,[600,-200]);
  reconcile(state,{plFrom:date,plTo:'2025-01-31'},[1000,400,600]);
  reconcile(state,{plFrom:'2025-02-01',plTo:'2025-02-28'},[0,200,-200]);
});

test('تتبع الإيرادات والتكلفة والإشعار الدائن مركز كل بند وبُعده بدقة ثلاث منازل دون ضريبة المبيعات',()=>{
  const data={...farm(),baseCurrency:'KWD',professional:[
    {kind:'allocation',source:'POOL',from:date,targets:[{center:'A',bps:6000},{center:'B',bps:4000}]},
    {kind:'custom-dimension',code:'BR',name:'الفرع',options:[{code:'N',name:'الشمال'},{code:'S',name:'الجنوب'}]},
  ],events:['POOL','A','B'].map(ref=>({type:'cost_center',ref,name:ref,date}))};
  function post(raw) {
    const {event,defaulted}=prepareProfessionalEvent(raw,data);
    const posted=normalizeEvent(event,data.baseCurrency);
    snapshotProfessional(posted,data,defaulted);
    data.events.push(posted);
  }
  const item={item:'F',location:'MAIN',qty:1,taxRate:'15'};
  post({...item,type:'purchase',ref:'P',date,party:'Supplier',qty:4,price:'2'});
  post({type:'sale',ref:'S',date,party:'Buyer',center:'POOL',dimensions:{BR:'N'},lines:[
    {...item,product:'item',price:'10.001'},
    {...item,product:'item',price:'9.5',center:'B',dimensions:{BR:'S'}},
  ]});
  post({type:'credit_note',ref:'CN',date:'2025-02-03',invoice:'S',lineNo:2,amount:'1.001',note:'Discount'});
  const state={...data,...compute(data,month)};
  const report=reconcile(state,{},[18500,4000,14500]);
  assert.deepEqual(report.rows.find(r=>r.code==='405').values,[19501,-1001]);
  assert.deepEqual(report.rows.find(r=>r.code==='518').values,[4000,0]);
  reconcile(state,{center:'A'},[6001,1200,4801]);
  reconcile(state,{center:'B'},[12499,2800,9699]);
  reconcile(state,{center:'B','dimension-BR':'N'},[4000,800,3200]);
  reconcile(state,{center:'B','dimension-BR':'S'},[8499,2000,6499]);
});
