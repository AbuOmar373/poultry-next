import assert from 'node:assert/strict';
import test from 'node:test';
import {farmRoute} from '../public/farm-routes.js';
import {balanceReport} from '../app/accounts/_components/reports/balance-report.js';
import {statementLedger,statementValue} from '../app/accounts/_components/reports/statement-report.js';
import {generalLedger} from '../app/accounts/_components/reports/gl-report.js';
import {exportAccountingReport} from '../app/accounts/_components/reports/financial.js';

const trial=[['111','asset'],['119','asset'],['211','liability'],['301','equity'],['406','income'],['519','expense']]
  .map(([account,group])=>({account,group,name:'Account '+account}));
const accounts=[{code:'150',number:'10',isGroup:true,group:'asset',name:'Cash'},
  ...trial.map(t=>({...t,code:t.account,number:t.account==='119'?'9119':t.account,parent:t.group==='asset'?'150':''}))];
function farm(lines,extra={}) {
  const journal=lines.map(([date,debit,credit,amount,scope={}],i)=>({
    ref:'T'+i,date,...scope,lines:[{account:debit,debit:amount,credit:0},{account:credit,credit:amount,debit:0}],
  }));
  return {trial,chartOfAccounts:accounts,month:'2025-02',start:'2024-12-01',mode:'live',journal,
    history:[{month:'2024-12'},{month:'2025-01'},{month:'2025-02'}],
    events:journal.map(({date,ref})=>({ref,date,type:'journal'})),...extra};
}
function context(state,fields={}) {
  const params=farmRoute('/accounts/balance-sheet?'+new URLSearchParams({plFreq:'monthly',...fields})).params;
  return {tr:String,params,state,balanceDetails:true,csv:(name,heads,rows)=>({name,heads,rows})};
}
const report=(state,fields)=>balanceReport(context(state,fields),state.month);
const find=(f,code)=>f.rows.find(row=>row.code===code);
function drill(state,f,code,i) {
  const gl=statementLedger(f,find(f,code),f.columns[i]);
  const {params}=farmRoute('/accounts/general-ledger?'+new URLSearchParams(gl));
  const ledger=generalLedger({tr:String,params,state,ledgerDetails:true},state.month);
  assert.equal(ledger.error,'');
  return ledger;
}

test('يتصل كل مركز بفتراته فقط ويجمع الملخص آخر رصيد مرة واحدة ولا يخلط النمو بين مركزين',()=>{
  const state=farm([
    ['2024-12-02','111','406',200,{center:'A'}],
    ['2025-01-01','111','301',300,{center:'A'}],
    ['2025-01-03','111','211',400,{center:'B'}],
    ['2025-02-04','111','406',100,{center:'A'}],
    ['2025-02-05','519','111',200,{center:'B'}],
    ['2025-02-06','111','301',5000],
  ],{setup:[{type:'cost_center',ref:'P',name:'P',isGroup:true},...['A','B'].map(ref=>({
    type:'cost_center',name:ref,ref,parentCenter:'P'}))]});
  const fields={plGroup:'center',center:'P'};
  const f=report(state,fields);
  assert.equal(f.showTotal,true);
  assert.equal(f.opening,0);
  assert.equal(find(f,'unclosed'),undefined);
  assert.deepEqual(find(f,'150').values,[500,600,400,200]);
  assert.deepEqual(find(f,'provisional').values,[200,300,0,-200]);
  assert.deepEqual(f.summary.map(s=>s.total),[800,400,300,100]);
  assert.equal(find(f,'credit').total,800);
  assert.equal(drill(state,f,'111',0).total.closing,500);
  assert.equal(drill(state,f,'111',3).total.closing,200);
  const growth=report(state,{...fields,plView:'growth'});
  assert.deepEqual(growth.columns.map((_,i)=>statementValue(growth,find(growth,'111'),i)),[5,20,4,-50]);
  assert.equal(growth.showTotal,false);
  const csv=exportAccountingReport('balance-sheet',context(state,{...fields,plView:'growth'}));
  assert.deepEqual(csv.rows.at(-1).slice(1,5),[5,'20.00%',4,'-50.00%']);
  const all=report(state,{plGroup:'center'});
  assert(all.omitted);
  assert.equal(drill(state,all,'111').total.closing,800);
  const blanks=report(state,{plGroup:'center',plMulti:JSON.stringify({center:['']})});
  assert.equal(find(blanks,'111').total,5000);
});

test('تتسق القوالب مع الحسابات والفروع المختارة وتبقى الفروق الجزئية مميزة عن الأرباح',()=>{
  const state=farm([
    ['2025-01-01','111','301',100],['2025-01-02','119','211',50],['2025-02-01','119','406',30],
  ],{setup:[{type:'statement_template',name:'Template',ref:'ST',accounts:['119','211','406']},
    {type:'statement_template',ref:'OP',accounts:['406']}]});
  const scoped=report(state,{plTemplate:'ST',plGroup:'center',plCurrency:'USD'});
  assert.deepEqual(scoped.rows.map(r=>r.total),[80,50,0,30]);
  assert.equal(scoped.currency,'SAR');
  assert.equal(scoped.group,undefined);
  assert.equal(scoped.summary.at(-1).label,'فرق حسابات القالب');
  const detail=report(state,{plTemplate:'ST',plFlags:'details'});
  assert.equal(find(detail,'111'),undefined);
  assert.equal(find(detail,'119').number,'9119');
  assert.equal(drill(state,detail,'150').total.closing,80);
  assert(report(state,{plTemplate:'OP'}).error);
  assert(report(state,{plGroup:'dimension-unknown'}).error);
});

test('يحفظ المركز المالي جانبَي الشجرة المتقابلين ويرفض تجاوز دقة الجمع',()=>{
  const state=farm([['2025-01-02','111','119',500]]);
  const f=report(state,{plView:'margin'});
  assert.equal(f.view,'report');
  assert.deepEqual(find(f,'150').values,[0,0]);
  assert.deepEqual(find(f,'119').values,[-500,-500]);
  assert(!find(f,'211'));
  assert(find(report(state,{plFlags:'zeros'}),'211'));
  assert.match(report(farm([['2025-01-02','111','301',Number.MAX_SAFE_INTEGER],
    ['2025-02-01','111','301',1]])).error,/دقة/);
});

test('تنتقل دقة التقريب والدفتر إلى الأستاذ عند فتح خلية مركز بعملة أجنبية',()=>{
  const state=farm([
    ['2024-12-05','111','301',1,{center:'A'}],['2024-12-06','111','301',3,{center:'B'}],
    ['2025-01-06','111','301',1,{center:'A'}],['2025-01-07','111','301',3,{center:'B'}],
    ['2025-01-08','111','301',200,{center:'A',book:'X'}],['2025-02-01','111','301',2,{center:'B'}],
  ],{setup:[...['A','B'].map(ref=>({type:'cost_center',ref,name:ref})),{type:'finance_book',ref:'X'}],
    fx:{accounts:[{currency:'USD',precision:2}],rates:[{currency:'USD',purpose:'market',date:'2025-02-01',fxRate:2}]}});
  for (const plFlags of ['','movements','allBooks']) {
    const f=report(state,{plFlags,plCurrency:'USD',plGroup:'center'});
    assert.equal(find(f,'total-asset').total,plFlags==='movements'?3:plFlags==='allBooks'?105:5);
    for (const [i,v] of find(f,'111').values.entries()) {
      const gl=drill(state,f,'111',i);
      assert.equal(gl.rateDate,'2025-02-28');
      assert.equal(gl.total.closing,v);
    }
  }
});

test('توثّق الأبعاد على مستوى البند نطاقًا لا يضم جانبي القيد معًا',()=>{
  const state=farm([['2025-01-01','111','301',100]],{professional:[
    {kind:'custom-dimension',code:'D',name:'Section',options:[{code:'E',name:'East'}]}]});
  state.journal[0].lines[0].dimensions={D:'E'};
  const f=report(state,{plGroup:'dimension-D'});
  assert.equal(find(f,'total-asset').total,100);
  assert.equal(f.partial,true);
  assert.equal(find(f,'provisional').label,'فرق الحسابات ضمن النطاق');
  assert.equal(report(state).partial,false);
});
