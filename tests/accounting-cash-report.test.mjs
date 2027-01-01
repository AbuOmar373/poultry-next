import assert from 'node:assert/strict';
import test from 'node:test';
import {farmRoute} from '../public/farm-routes.js';
import {cashReport} from '../app/accounts/_components/reports/cash-report.js';
import {statementLedger} from '../app/accounts/_components/reports/statement-report.js';
import {generalLedger} from '../app/accounts/_components/reports/gl-report.js';
import {exportAccountingReport} from '../app/accounts/_components/reports/financial.js';

function farm(lines,extra={}) {
  const trial=[['111','asset'],['112','asset'],['131','asset'],['FX1','asset'],['211','liability'],['LN1','liability'],
    ['301','equity'],['406','income'],['FX4','income'],['LN2','expense'],['519','expense']]
    .map(([account,group])=>({account,group,name:account}));
  const journal=lines.map(([date,debit,credit,value,scope],i)=>({date,ref:'V'+i,...scope,
    lines:[{account:debit,debit:value,credit:0},{account:credit,debit:0,credit:value}]}));
  return {trial,journal,start:'2024-12-01',month:'2025-02',mode:'live',
    chartOfAccounts:trial.map(t=>({...t,code:t.account,cash:t.account==='111'})),
    events:journal.map(({ref,date})=>({ref,date,type:'journal'})),
    history:['2024-12','2025-01','2025-02'].map(month=>({month})),...extra};
}
function context(state,fields) {
  const {params}=farmRoute('/accounts/cash-flow?'+new URLSearchParams({plFreq:'monthly',...fields}));
  return {state,tr:String,params,view:'cash-flow',csv:(name,heads,rows)=>({name,heads,rows})};
}
const run=(s,fields)=>cashReport(context(s,fields),s.month);
const find=(f,key)=>f.rows.find(row=>row.code===key);
function drill(state,f,key,i) {
  const target=statementLedger(f,find(f,key),f.columns[i]);
  assert(target,key);
  const {params}=farmRoute('/accounts/general-ledger?'+new URLSearchParams(target));
  const gl=generalLedger({state,params,tr:String,ledgerDetails:true},state.month);
  assert.equal(gl.error,'');
  return gl;
}

test('يفصل التقرير الحركة عن مستندات الافتتاح داخل النطاق ويرسل بداية التراكم الصحيحة للأستاذ',()=>{
  const state=farm([
    ['2024-12-20','111','406',600],
    ['2025-01-01','111','301',1000],
    ['2025-01-04','111','301',50],
    ['2025-02-03','111','406',100],
  ]);
  state.events[1].opening=true;
  const f=run(state,{plFrom:state.start,plTo:'2025-02-28',plFlags:'balances,accumulate'});
  assert.deepEqual(find(f,'opening').values,[1000,1600,1600]);
  assert.deepEqual(find(f,'net').values,[600,50,150]);
  assert.equal(find(f,'net').total,750);
  const gl=drill(state,f,'equity',2);
  assert.equal(gl.first,'2025-01-01');
  assert.equal(gl.total.credit,50);
  assert.equal(drill(state,f,'net',2).total.debit,150);
  assert.equal(drill(state,f,'closing',2).total.closing,1750);
});

test('تحتفظ الخلية بسعر نهاية التقرير وتقريب حركة المركز مع استبعاد الدفتر الآخر',()=>{
  const state=farm([
    ['2025-01-01','111','301',3,{center:'A'}],
    ['2025-01-10','111','406',3,{center:'B'}],
    ['2025-02-12','111','406',3,{center:'A'}],
    ['2025-02-17','111','406',3,{center:'B'}],
    ['2025-02-20','111','406',500,{book:'ALT',center:'B'}],
  ],{setup:[{type:'finance_book',ref:'ALT'},...['A','B'].map(ref=>({type:'cost_center',ref,name:ref}))],
    fx:{accounts:[{currency:'USD',precision:2}],rates:[{currency:'USD',date:'2025-02-01',purpose:'market',fxRate:2}]}});
  const f=run(state,{plGroup:'center',plCurrency:'USD',plFlags:'balances'});
  assert.equal(find(f,'opening'),undefined);
  assert.equal(find(f,'net').total,6);
  for (const [i,v] of find(f,'net').values.entries()) {
    const ledger=drill(state,f,'net',i);
    assert.equal(ledger.rateDate,'2025-02-28');
    assert.equal(ledger.total.debit,v);
    assert.equal(drill(state,f,'result',i).total.credit,find(f,'result').values[i]);
  }
  assert.equal(run(state,{plFlags:'onlyBook',book:'ALT'}).actual.total,500);
});

test('تُظهر التصفية الجزئية فرق التوزيع ويعتمد الختامي على الطرف النقدي الفعلي',()=>{
  const state=farm([['2025-01-01','111','406',350]],{professional:[
    {kind:'custom-dimension',code:'D',name:'Zone',options:[{code:'E',name:'East'}]}]});
  state.journal[0].lines[0].dimensions={D:'E'};
  const f=run(state,{plFlags:'balances','dimension-D':'E'});
  assert.equal(f.partial,true);
  assert.equal(find(f,'net').total,0);
  assert.equal(find(f,'actual').total,350);
  assert.equal(find(f,'difference').total,350);
  assert.equal(find(f,'closing').total,350);
  assert.equal(run(state).partial,false);
  const grouped=run(state,{plGroup:'dimension-D',plMulti:JSON.stringify({'dimension-D':['E','']})});
  assert.deepEqual(find(grouped,'difference').values,[350,0,-350,0]);
  assert.equal(grouped.omitted,false);
});

test('يحسب قالب التدفقات مؤشرات الفترة من المجاميع ويفصل إعادة التقييم عن التشغيل',()=>{
  const state=farm([
    ['2025-01-01','111','406',10000],
    ['2025-01-03','LN2','111',500],
    ['2025-01-10','111','LN1',5000],
    ['2025-01-11','131','111',1500],
    ['2025-02-01','FX1','FX4',500],
    ['2025-02-12','111','406',1500],
    ['2025-02-15','LN2','111',500],
  ]);
  const fields={plTemplate:'IFRS',plFlags:'balances,accumulate,details'};
  const f=run(state,fields);
  assert.equal(f.accumulate,false);
  assert.equal(find(f,'CF_FIN200').total,5000);
  assert.equal(find(f,'CF_OP100:406').total,11500);
  assert.deepEqual(find(f,'CF_FREE_CASH').values,[8000,1000]);
  assert.deepEqual(find(f,'CF_COVERAGE').values,[-19,-2]);
  assert.equal(find(f,'CF_COVERAGE').total,-10.5);
  assert.equal(find(f,'CF_FX_EFFECT').total,500);
  assert.equal(find(f,'CF_VALIDATION').total,0);
  assert.equal(find(f,'closing').total,14500);
  const csv=exportAccountingReport('cash-flow',context(state,fields));
  const ratio=csv.rows.find(r=>r[0]===find(f,'CF_COVERAGE').label);
  assert.deepEqual(ratio.slice(1,4),[-19,-2,-10.5]);
  assert.equal(ratio.at(-3),'');
  Object.assign(state.journal[4].lines[1],{account:'406',fxControl:'unrealized'});
  const mixed=run(state,fields);
  assert.equal(find(mixed,'CF_FX_EFFECT').total,500);
  assert.equal(find(mixed,'CF_ADJ_FX:406').total,-500);
  assert.equal(find(mixed,'CF_VALIDATION').total,0);
  assert.equal(find(mixed,'closing').total,14500);
});

test('يحافظ العرض المباشر على رصيد المدة ويتجاهل حقول القالب والتجميع المعطلة',()=>{
  const state=farm([['2025-01-01','111','301',100],['2025-02-01','111','406',600]]);
  const csv=exportAccountingReport('cash-flow',context(state,{plFrom:'2025-01-12',plTo:'2025-02-22',plView:'direct',
    plTemplate:'IFRS',plGroup:'center',plFlags:'accumulate'}));
  assert.deepEqual(csv.rows[0].slice(1),['','',1]);
  assert.equal(csv.rows.at(-1)[3],7);
  assert(run(state,{plTemplate:'missing'}).error);
  assert(run(state,{plGroup:'dimension-missing'}).error);
});
