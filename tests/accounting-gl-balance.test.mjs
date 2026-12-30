import assert from 'node:assert/strict';
import test from 'node:test';
import {farmRoute} from '../public/farm-routes.js';
import {generalLedger,ledgerPostings} from '../app/accounts/_components/reports/gl-report.js';

const first='2025-01-01', end='2025-03-31';
const flags='trialBasis,closingRate,unclosed,showOpening,allBooks';
const trial=[['111','asset'],['119','asset'],['301','equity']]
  .map(([account,group])=>({account,group,name:account}));
function entry(date,center,account,amount) {
  return {date,center,ref:center+date,lines:[
    {account,debit:amount,credit:0},{account:'301',debit:0,credit:amount},
  ]};
}
const journal=[
  entry('2024-12-04','A','119',1),entry('2024-12-16','B','111',3),
  entry(first,'A','119',1),entry(first,'B','111',3),
  entry('2025-01-08','A','119',1),entry('2025-02-02','B','111',3),
  entry('2025-03-23','B','111',100),
];
const state={start:'2024-12-01',month:'2025-03',mode:'live',trial,
  chartOfAccounts:trial.map(a=>({...a,code:a.account})),journal,
  events:journal.map(({date,ref})=>({date,ref,type:'journal',opening:date===first})),
  setup:['A','B'].map(ref=>({type:'cost_center',ref})),
  fx:{accounts:[{currency:'USD',precision:2}],rates:[
    {currency:'USD',purpose:'market',date:first,fxRate:1},
    {currency:'USD',purpose:'market',date:end,fxRate:2},
  ]},
};
function context(fields) {
  const query=new URLSearchParams({glFrom:first,glTo:end,glFlags:flags,glCurrency:'USD',...fields});
  return {state,params:farmRoute('/accounts/general-ledger?'+query).params,tr:String,ledgerDetails:true};
}
function cell(fields) {
  const ctx=context({account:'111',glTo:'2025-02-28',glRateDate:end,
    glMulti:JSON.stringify({center:['B']}),
    glBasis:JSON.stringify({first,key:'center',primary:'',values:[]}),...fields});
  const gl=generalLedger(ctx,'2025-01');
  assert.equal(gl.error,'');
  return gl;
}

test('يفصل الأستاذ افتتاحي المركز المالي عن حركة الفترة عند فتح عمود بُعد بعملة العرض',()=>{
  const whole=ledgerPostings(context({}),'2025-01');
  assert.deepEqual(whole.postings.filter(p=>p.account==='111').map(p=>[p.date,p.opening,p.debit]),[
    ['2024-12-16',true,1],[first,false,1],['2025-02-02',false,1],['2025-03-23',false,50],
  ]);
  const gl=cell({});
  assert.equal(gl.rateDate,end);
  assert.equal(gl.total.opening,1);
  assert.equal(gl.total.debit,2);
  assert.equal(gl.total.closing,3);
  assert.deepEqual(gl.items.filter(item=>!item.kind).map(row=>[row.ref,row.balance]),
    [['B'+first,2],['B2025-02-02',3]]);
  assert.equal(cell({account:'301'}).total.closing,-3);
});

test('يفتح العمود غير التراكمي حركة شهر واحد مع إبقاء تقريب بقية الفترات والأبعاد',()=>{
  const gl=cell({glFlags:flags+',noOpening',glFrom:'2025-02-01'});
  assert.equal(gl.total.opening,0);
  assert.equal(gl.total.debit,1);
  assert.equal(gl.total.closing,1);
  assert.deepEqual(gl.items.map(row=>row.ref),['B2025-02-02']);
});

test('يظل نطاق الأستاذ العادي مستقلاً عن أسس التحويل غير المطابقة للفترة',()=>{
  const ordinary=cell({glFlags:'trialBasis,closingRate,allBooks'});
  assert.equal(ordinary.total.opening,3);
  assert.equal(ordinary.total.debit,2);
  const wrong=cell({glBasis:JSON.stringify({first:'2024-12-15',key:'center',primary:'',values:[]})});
  assert.equal(wrong.total.opening,2);
  assert.equal(wrong.total.debit,3);
  assert.equal(wrong.total.closing,5);
});
