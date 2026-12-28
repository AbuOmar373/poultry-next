import test from 'node:test';
import assert from 'node:assert/strict';
import {trialBalance} from '../app/accounts/_components/reports/trial-report.js';
import {generalLedger} from '../app/accounts/_components/reports/gl-report.js';
import {numericMatch} from '../app/accounts/_client/trial-balance.js';
import {farmRoute,workspaceURL} from '../public/farm-routes.js';
import {trialYears} from '../public/trial-filters.js';

const trial=[['111','asset'],['119','asset'],['301','equity'],['406','income'],['513','expense']]
  .map(([account,group])=>({account,group,name:'حساب '+account}));
const debit=(account,debit,scope)=>({account,debit,credit:0,...scope});
const credit=(account,credit,scope)=>({account,credit,debit:0,...scope});
const posting=(ref,date,lines,extra)=>({ref,date,lines,...extra});
const day='2025-02-10';
function data(journal,extra={}) {
  return {month:'2025-02',mode:'demo',start:'2024-02-15',trial,
    chartOfAccounts:trial.map(a=>({...a,code:a.account})),journal,
    events:journal.map(({date,ref})=>({date,ref,type:'journal'})),...extra};
}
const report=(state,fields={})=>trialBalance({state,params:new URLSearchParams(fields),tr:String,trialDetails:true},state.month);
function drill(state,tb,account) {
  const {params}=farmRoute('/accounts/general-ledger?'+new URLSearchParams({...tb.gl,account}));
  return generalLedger({state,params,tr:String,ledgerDetails:true},state.month);
}

test('فترات السنة المالية القصيرة والسنوات التقويمية تكمل الحدود وتحمي التواريخ عند إعادة فتح التقرير',()=>{
  const state=data([],{professional:[{kind:'fiscal-year',from:'2024-10',to:'2025-01',name:'موسم'}]});
  assert.deepEqual(trialYears(state).map(y=>[y.from,y.to]),[
    ['2024-01','2024-09'],['2024-10','2025-01'],['2025-02','2025-12'],
  ]);
  const first=report(state,{tbYear:'2024-01'});
  assert.equal(first.first,'2024-02-15');
  assert.equal(first.last,'2024-09-30');
  assert.equal(report(state).first,'2025-02-01');
  assert(report(state,{tbYear:'2024-10',tbFrom:'2024-09-30'}).error);
  assert(report(state,{tbFrom:'2025-02-20',tbTo:'2025-02-18'}).error);
  assert(report(state,{tbTo:'2025-03-02'}).error);
  assert(report(state,{tbYear:'2024-12'}).error);
  const path='/accounts/trial-balance';
  const selection=JSON.stringify({center:['','A'],'dimension-P':['A','B']});
  const url=workspaceURL(path+'?'+new URLSearchParams({tbFrom:'2024-02-29',tbYear:'2024-01',tbTo:'2024-09-30',
    tbFlags:'flat,unclosed,flat,x',tbCurrency:'KWD',tbMulti:selection}),new URLSearchParams('mode=demo&month=2025-02'));
  const {params}=farmRoute(url);
  assert.equal(params.get('tbMulti'),selection);
  assert.equal(params.get('tbFlags'),'unclosed,flat');
  assert.equal(params.get('tbFrom'),'2024-02-29');
  assert.equal(farmRoute(path+'?tbFrom=2025-02-29&tbFlags=unknown&tbMulti=invalid&tbYear=evil').url,path);
  assert.equal(farmRoute('/accounts/balance-sheet?'+new URLSearchParams({tbMulti:selection,tbYear:'2024-01'})).params.size,0);
});

test('اختيار الأرباح والخسائر غير المقفلة لا يقطع رصيد الأصول أو يضيف قيودًا إلى الدفتر',()=>{
  const state=data([
    posting('OLD','2024-12-22',[debit('111',900),credit('406',900)]),
    posting('PRE','2025-01-02',[debit('111',100),credit('406',100)]),
    posting('COST',day,[debit('513',30),credit('111',30)]),
    posting('LATER','2025-02-11',[debit('513',10),credit('111',10)]),
  ]);
  const fields={tbFrom:day,tbTo:day};
  const scoped=report(state,fields);
  assert.deepEqual(scoped.total,[1000,100,30,30,1000,100]);
  assert.equal(drill(state,scoped,'406').total.opening,-100);
  const carried=report(state,{...fields,tbFlags:'unclosed'});
  assert.deepEqual(carried.total,[1000,1000,30,30,1000,1000]);
  assert.equal(drill(state,carried,'406').total.opening,-1000);
  assert.equal(state.journal.length,4);
});

test('يفصل الدفتر المختار ويضم غير المسند عند الطلب ويحترم التقاطع بين المركز والمشروع والبعد',()=>{
  const state=data([posting('JE',day,[
    debit('513',100,{center:'C1',book:'MAIN',dimensions:{PROJECT:'A',TEAM:'R'}}),
    debit('513',200,{center:'C2',book:'ALT',dimensions:{PROJECT:'B',TEAM:'R'}}),
    debit('513',300,{center:'C2',book:'ALT',dimensions:{PROJECT:'A',TEAM:'Z'}}),
    debit('513',30,{center:'C1',dimensions:{PROJECT:'A',TEAM:'R'}}),credit('111',630),
  ])],{setup:[{type:'finance_book',ref:'MAIN'},{type:'finance_book',ref:'ALT'},
    {type:'cost_center',ref:'P'},...['C1','C2'].map(ref=>({type:'cost_center',ref,parentCenter:'P'}))],
    professional:[{kind:'dimension',code:'book',defaultRef:'MAIN'},
      {kind:'custom-dimension',code:'PROJECT',options:[{code:'A'},{code:'B'}]},
      {kind:'custom-dimension',code:'TEAM',options:[{code:'R'},{code:'Z'}]}]});
  const fields={center:'P',tbMulti:JSON.stringify({'dimension-PROJECT':['A','B'],'dimension-TEAM':['R']})};
  for (const [book,tbFlags,expected] of [
    ['','',130],['','noDefault',30],['','allBooks',330],['ALT','noDefault',230],['ALT','onlyBook,noDefault',200],
  ]) {
    const tb=report(state,{...fields,book,tbFlags});
    assert.equal(tb.error,'');
    assert.equal(tb.total[2],expected);
    assert.equal(drill(state,tb,'513').total.debit,expected);
  }
  assert(report(state,{book:'ALT'}).error);
});

test('يحافظ تحويل الأجزاء على تساوي طرفي القيد ودقة الأستاذ بعد الانتقال من الميزان',()=>{
  const state=data([posting('SPLIT',day,[debit('111',1),debit('119',1),credit('301',2)])],{
    fx:{accounts:[{currency:'USD',precision:2}],rates:[{currency:'USD',purpose:'market',date:day,fxRate:2},
      {currency:'USD',purpose:'market',date:'2025-02-11',fxRate:3}]},
  });
  const tb=report(state,{tbTo:day,tbCurrency:'USD',tbFlags:'zeros'});
  assert.deepEqual(tb.total,[0,0,1,1,1,1]);
  for (const row of tb.rows.filter(r=>!r.isGroup)) {
    const {total}=drill(state,tb,row.code);
    assert.deepEqual([total.debit,total.credit],row.values.slice(2,4));
  }
  assert(report(state,{tbTo:'2025-02-09',tbCurrency:'USD'}).error);
  assert.equal(state.journal[0].lines[0].debit,1);
});

test('بحث الأعمدة بالمقارنات ونطاقات الأرقام العربية والهندية',()=>{
  for (const query of ['>=٢٫٥', '٢:٣', '۲٫۵','<३','!=1','=2.50','>1']) assert(numericMatch(query,2.5),query);
  for (const query of ['<2.50','>3','٢:٢','not-a-number','3.00']) assert(!numericMatch(query,2.5),query);
  assert(numericMatch('١٬٠٠٠',1000));
});
