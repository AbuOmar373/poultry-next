import test from 'node:test';
import assert from 'node:assert/strict';
import {farmRoute} from '../public/farm-routes.js';
import {profitReport,profitValue,profitLedger} from '../app/accounts/_components/reports/profit-report.js';
import {generalLedger} from '../app/accounts/_components/reports/gl-report.js';
import {exportAccountingReport} from '../app/accounts/_components/reports/financial.js';

const trial=[['111','asset'],['405','income'],['406','income'],['519','expense']]
  .map(([account,group])=>({account,group,name:'Account '+account}));
function farm(journal,extras={}) {
  return {mode:'demo',month:'2025-03',start:'2025-01-01',history:[{month:'2025-01'},{month:'2025-02'},{month:'2025-03'}],
    chartOfAccounts:[{code:'450',number:'40',name:'Revenue',group:'income',isGroup:true},
      ...trial.map(t=>({...t,code:t.account,number:t.account==='405'?'9405':t.account,parent:t.group==='income'?'450':''}))],
    trial,journal,events:journal.map(({date,ref})=>({date,ref,type:'journal'})),...extras};
}
let sequence=0;
function entry(month,account,amount,extra={}) {
  const date='2025-0'+month+'-01';
  const credit=Math.max(0,amount),debit=Math.max(0,-amount);
  return {date,ref:'T'+(++sequence),lines:[{account,credit,debit,...extra},{account:'111',credit:debit,debit:credit}]};
}
const ctx=(state,filters={})=>({state,tr:String,profitDetails:true,csv:(name,heads,rows)=>({name,heads,rows}),
  params:farmRoute('/accounts/profit-and-loss?'+new URLSearchParams({plFreq:'monthly',...filters})).params});
const run=(state,filters)=>profitReport(ctx(state,filters),state.month);
const find=(f,id)=>f.rows.find(r=>r.code===id);
const display=(f,id)=>f.columns.map((_,i)=>profitValue(f,find(f,id),i));
function drill(state,f,code,index) {
  const fields=profitLedger(f,find(f,code),f.columns[index]);
  const params=farmRoute('/accounts/general-ledger?'+new URLSearchParams(fields)).params;
  const gl=generalLedger({state,params,tr:String,ledgerDetails:true},state.month);
  assert.equal(gl.error,'');
  return gl;
}

test('يبقى الحساب الأب ظاهرًا عند تعادل الأبناء وتحترم الشجرة الرقم المعدّل ولا تكرّر الإيرادات',()=>{
  const state=farm([entry(1,'405',10000),entry(1,'406',-10000),entry(2,'519',-500)]);
  const f=run(state);
  assert.deepEqual(find(f,'450').values,[0,0,0]);
  assert.equal(find(f,'405').number,'9405');
  assert.deepEqual(f.series.map(s=>s.total),[0,500,-500]);
  assert.deepEqual(drill(state,f,'450').count,2);
  assert.equal(drill(state,f,'net').total.credit,10000);
  assert(!find(run(farm([])),'405'));
  assert(find(run(farm([]),{plFlags:'zeros'}),'405'));
  const overflow=run(farm([entry(1,'405',Number.MAX_SAFE_INTEGER),entry(2,'406',1)]));
  assert.match(overflow.error,/دقة/);
});

test('يقارن النمو فترتين متتاليتين ولا يحوّل النسب إلى مبالغ، ويعالج الهامش عند انعدام الإيراد',()=>{
  const state=farm([entry(1,'519',-2000),entry(2,'405',5000),entry(3,'405',10000),entry(3,'519',-15000)]);
  const growth=run(state,{plView:'growth'});
  assert.deepEqual(display(growth,'405'),[0,100,100]);
  assert.deepEqual(display(growth,'net'),[-20,0,-200]);
  assert.equal(growth.showTotal,false);
  const margin=run(state,{plView:'margin'});
  assert.deepEqual(display(margin,'405'),[0,100,100]);
  assert.deepEqual(display(margin,'519'),[null,0,150]);
  assert.deepEqual(display(margin,'net'),[null,100,-50]);
  const csv=exportAccountingReport('profit-and-loss',ctx(state,{plView:'margin'}));
  assert.deepEqual(csv.rows.at(-1).slice(1,4),['','100.00%','-50.00%']);
  assert.equal(csv.rows.find(r=>r[0].startsWith('9405'))[5],'9405');
  assert.equal(csv.rows.at(-1)[6],'SAR');
  assert.equal(margin.series[2].total,-2000);
});

test('يفصل التجميع مشروعات متشابهة ويبدأ النمو من جديد ويحترم اختيار القيم الفارغة',()=>{
  const state=farm([
    entry(1,'405',100,{dimensions:{PROJECT:'A-1'}}),entry(3,'405',500,{dimensions:{PROJECT:'A-1'}}),
    entry(1,'405',200,{dimensions:{PROJECT:'A_1'}}),entry(2,'405',-50,{dimensions:{PROJECT:'A_1'}}),
    entry(2,'405',600),
  ],{professional:[{kind:'custom-dimension',code:'PROJECT',name:'Project',
    options:[{code:'A-1',name:'A'},{code:'A_1',name:'B',disabled:true}]}]});
  const f=run(state,{plGroup:'project',plFlags:'accumulate',plView:'growth'});
  assert.equal(f.omitted,true);
  assert.deepEqual(display(f,'net'),[1,0,500,2,-25,0]);
  assert.equal(f.series[2].total,750);
  assert.equal(drill(state,f,'405').total.credit,800);
  assert.equal(drill(state,f,'405',4).total.credit,200);
  assert.equal(drill(state,f,'405',4).total.debit,50);
  const key='dimension-PROJECT';
  const partial=run(state,{plGroup:key,plMulti:JSON.stringify({[key]:['A-1','']}),plFlags:'accumulate'});
  assert.deepEqual(find(partial,'405').values,[100,100,600,0,600,600]);
  assert.equal(partial.showTotal,true);
  assert.equal(find(partial,'405').total,1200);
  assert.equal(drill(state,partial,'405',5).total.credit,600);
  assert(!farmRoute('/accounts/trial-balance?plGroup=project').params.has('plGroup'));
});

test('تتبع عملة العرض سعر نهاية التقرير حتى عند فتح شهر أسبق وتحجب العرض إن غاب السعر',()=>{
  const state=farm([entry(1,'405',125),entry(3,'519',-1)],{
    fx:{accounts:[{currency:'KWD',precision:3}],rates:[
      {currency:'KWD',purpose:'market',fxRate:5,date:'2025-01-01'},
      {currency:'KWD',purpose:'market',fxRate:10,date:'2025-03-01'}]}});
  const f=run(state,{plCurrency:'KWD'});
  assert.equal(f.fxPrecision,3);
  assert.deepEqual(display(f,'net'),[.125,0,-.001]);
  const first=drill(state,f,'405',0);
  assert.equal(first.total.credit,125);
  assert.equal(first.last,'2025-01-31');
  assert.equal(first.rateDate,'2025-03-31');
  state.fx.rates.shift();
  assert.match(run(state,{plCurrency:'KWD',plTo:'2025-02-28'}).error,/صرف/);
});

test('تتبع قوالب القوائم حسابات النتيجة فقط وتتيح ملخصًا وتفصيلاً لهما نطاق الأستاذ نفسه',()=>{
  const state=farm([entry(1,'405',700),entry(2,'406',100),entry(1,'519',-200)],{
    setup:[{type:'statement_template',ref:'ST',accounts:['111','405','519']},
      {type:'statement_template',ref:'BS',accounts:['111']}]});
  const summary=run(state,{plTemplate:'ST',plGroup:'center',plView:'margin',plCurrency:'USD'});
  assert.deepEqual(summary.rows.map(r=>r.total),[700,200,500]);
  assert.equal(summary.template.mixed,true);
  assert.equal(summary.view,'report');
  assert.equal(summary.currency,'SAR');
  assert.equal(drill(state,summary,'net').count,2);
  assert.equal(drill(state,summary,'total-income').count,1);
  const detail=run(state,{plTemplate:'ST',plFlags:'details'});
  assert(!find(detail,'406'));
  assert.equal(find(detail,'405').total,700);
  assert.equal(drill(state,detail,'450').count,1);
  assert(run(state,{plTemplate:'BS'}).error);
});

test('تطابق الفلاتر مراكز التكلفة التابعة والدفتر الافتراضي والمشترك والدفتر المنفرد',()=>{
  const state=farm([entry(1,'405',100,{book:'D',center:'A'}),entry(2,'405',300,{center:'B'}),
    entry(3,'405',800,{book:'X',center:'B'})],{
    setup:[{type:'finance_book',ref:'D'},{type:'finance_book',ref:'X'},
      {type:'cost_center',ref:'P',name:'P',isGroup:true},...['A','B'].map(ref=>({type:'cost_center',ref,name:ref,parentCenter:'P'}))],
    professional:[{kind:'dimension',code:'book',defaultRef:'D'}]});
  const f=run(state,{plGroup:'center',center:'P'});
  assert.deepEqual(find(f,'405').values,[100,0,0,0,300,0]);
  assert.equal(drill(state,f,'405',4).total.credit,300);
  assert(run(state,{book:'X'}).error);
  for (const [plFlags,total] of [['onlyBook',800],['noDefault',1100],['allBooks',1200]]) {
    const report=run(state,{book:'X',plFlags});
    assert.equal(report.series[2].total,total);
    assert.equal(drill(state,report,'405').total.credit,total);
  }
});

test('لا تتضاعف أنصاف وحدات العرض عند فتح فترة أو مركز منفرد من تقرير محوّل',()=>{
  const state=farm([entry(1,'405',1,{center:'A'}),entry(2,'405',1,{center:'B'}),
    entry(3,'406',1,{center:'B'})],{
    setup:['A','B'].map(ref=>({type:'cost_center',ref,name:ref})),
    fx:{accounts:[{currency:'USD',precision:2}],rates:[{currency:'USD',purpose:'market',fxRate:2,date:'2025-01-01'}]},
  });
  const f=run(state,{plCurrency:'USD',plGroup:'center'});
  assert.deepEqual(find(f,'405').values,[1,0,0,0,0,0]);
  assert.equal(find(f,'405').total,1);
  assert.equal(drill(state,f,'405',4).total.credit,0);
  assert.equal(drill(state,f,'405').total.credit,1);
  assert.equal(drill(state,f,'406',5).total.credit,1);
  const selected=run(state,{plCurrency:'USD',plGroup:'center',plMulti:JSON.stringify({center:['B']})});
  assert.deepEqual(find(selected,'405').values,[0,1,0]);
  assert.equal(drill(state,selected,'405',1).total.credit,1);
  assert.equal(drill(state,selected,'total-income',2).total.credit,0);
  const exclude=run({...state,setup:[...state.setup,{type:'finance_book',ref:'NO_DEFAULT'}],
    journal:[...state.journal,entry(2,'405',200,{book:'NO_DEFAULT'})]});
  assert.equal(exclude.series[0].total,3);
  assert.equal(drill(state,exclude,'405').total.credit,2);
  for (const value of [[],{first:'2025-01-01',key:'account',primary:'111',values:['111']},{first:'2025-04-31'}]) {
    const params=new URLSearchParams({glBasis:JSON.stringify(value)});
    assert.equal(farmRoute('/accounts/general-ledger?'+params).params.has('glBasis'),false);
  }
});

test('تحمل روابط المركز المالي والتدفقات تاريخي التقرير وفلتر المركز والعملة وتحسب الافتتاحي',()=>{
  const posting=(day,amount,center)=>({...entry(1,'405',amount),date:day,center});
  const state=farm([posting('2025-01-04',500,'A'),posting('2025-01-15',1000,'A'),
    posting('2025-01-15',100,'B'),posting('2025-02-15',5000,'A')],{
    setup:['A','B'].map(ref=>({type:'cost_center',ref,name:ref})),
    fx:{accounts:[{currency:'KWD',precision:3}],rates:[{currency:'KWD',purpose:'market',fxRate:10,date:'2025-01-01'}]},
  });
  state.chartOfAccounts[1].cash=true;
  const fields={plCurrency:'KWD',plFrom:'2025-01-15',plTo:'2025-02-14',plMulti:JSON.stringify({center:['A']})};
  const related=view=>exportAccountingReport(view,{...ctx(state),params:farmRoute(
    '/accounts/'+view+'?'+new URLSearchParams(fields)).params});
  assert.equal(run(state,fields).series[2].total,1000);
  const position=related('balance-sheet');
  assert.deepEqual(position.rows.at(-1).slice(1),[0.5,1,1.5]);
  const cash=related('cash-flow');
  assert.equal(cash.rows[0][3],0.5);
  assert.equal(cash.rows.at(-1)[3],1.5);
  assert.match(cash.name,/2025-01-15-2025-02-14-KWD/);
});
