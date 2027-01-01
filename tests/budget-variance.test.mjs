import test from 'node:test';
import assert from 'node:assert/strict';
import {compute,normalizeEvent} from '../lib/engine.mjs';
import {budgetVariance,matchingActuals} from '../public/budget-variance.js';

const year={from:'2025-01',to:'2025-12',name:'2025',code:'FY25'};
const filters={years:[year],period:'yearly',against:'center',targets:[]};
const centers=[['ALL'],['GROUP','ALL'],['A','GROUP'],['B','GROUP'],['C','ALL']]
  .map(([ref,parentCenter])=>({type:'cost_center',ref,parentCenter}));
const row=(target,amount,extra={})=>({kind:'budget-document',code:'BD-'+target,status:'submitted',
  target,account:'513',against:'center',from:year.from,to:year.to,
  periods:[{from:year.from,to:year.to,amount}],...extra});
const journal=(ref,debit,extra={})=>({date:'2025-02-01',center:'A',ref,
  lines:[{debit,credit:0,account:'513'},{debit:0,credit:debit,account:'111'}],...extra});
const farm=(professional,journal=[])=>({setup:centers,journal,professional});
const options=patch=>({...filters,...patch});
const report=(state,patch={})=>budgetVariance(state,options(patch));
const triple=(budget,actual)=>({budget,actual,variance:budget-actual});

test('الميزانيات المعتمدة وحدها تنتج صفوفًا مع الصفر عند غياب المصروف',()=>{
  const active=row('A',120000);
  const state=farm([active,row('B',10,{status:'cancelled'}),row('B',20,{status:'draft'}),row('A',40,{deleted:true}),
    row('C',1000,{kind:'annual-budget'}),row('B',20,{against:'project'})]);
  const initial=report(state);
  assert.deepEqual(initial.periods,[{year,from:year.from,to:year.to}]);
  assert.deepEqual(initial.rows,[{account:'513',target:'A',docs:[active],values:[triple(120000,0)],total:triple(120000,0)}]);
  state.journal.push(journal('PO',50000),journal('OTHER',50000,{center:'B'}));
  assert.deepEqual(report(state).rows[0].values,[triple(120000,50000)]);
  const empty=report(state,{targets:['C']});
  assert.deepEqual(empty.rows,[]);
  assert.deepEqual(empty.chart,[]);
  assert.deepEqual(report(state,{years:[]}),{rows:[],chart:[],periods:[]});
});

test('يحترم الجدول والرسم والتفاصيل المراكز المختارة وفروعها وحدود الإتاحة',()=>{
  const state=farm([row('GROUP',1000),row('A',600),row('B',400),row('C',500)],
    [journal('A-1',200),journal('B-1',300,{center:'B'}),journal('C-1',700,{center:'C'})]);
  const group=report(state,{targets:['GROUP','A']});
  assert.deepEqual(group.rows.map(r=>r.target),['A','B','GROUP']);
  assert.deepEqual(group.rows.find(r=>r.target==='GROUP').total,triple(1000,500));
  assert.deepEqual(group.chart,[triple(2000,1000)]);
  const selected=options({targets:['A','GROUP','C'],permittedTargets:new Set(['A','C'])});
  const filtered=report(state,selected);
  assert.deepEqual(filtered.rows.map(r=>r.target),['A','C']);
  assert.deepEqual(filtered.chart,[triple(1100,900)]);
  assert.deepEqual(matchingActuals(state,selected,'B','513',year.from,year.to),[]);
  assert.deepEqual(report(state,{permittedTargets:[]}).rows,[]);
  assert.deepEqual(report(state,{permittedTargets:['GROUP','A']}).chart,[triple(1600,400)]);
});

test('تستبعد حركات الإقفال والإلغاء والدفاتر الأخرى مع احترام دفتر كل سطر',()=>{
  const book={kind:'dimension',code:'book',defaultRef:'MAIN'};
  const state=farm([row('A',1000),book],[journal('X',2000,{periodClosing:true}),journal('VOID',2000,{voided:true}),
    journal('CANCELLED',2000,{cancelled:true}),journal('OTHER',2000,{book:'Other'}),journal('BLANK',345),
    journal('MIX',0,{book:'Other',center:'B',lines:[
      {account:'513',debit:100,book:'MAIN',center:'A'},
      {account:'513',debit:999,center:'A'},{account:'513',debit:444,book:'MAIN'},
      {account:'513',credit:5,book:'MAIN',center:'A'},
    ]})]);
  assert.deepEqual(report(state).chart,[triple(1000,440)]);
  assert.deepEqual(matchingActuals(state,filters,'A','513','2025-02','2025-02'),[
    {date:'2025-02-01',ref:'BLANK',center:'A',book:'',amount:345},
    {date:'2025-02-01',ref:'MIX',center:'A',book:'MAIN',amount:95},
  ]);
  book.disabled=true;
  assert.deepEqual(report(state).chart,[triple(1000,345)]);
});

test('تتبع الحصص مراكز الترحيل النهائية وتطابق حسابات المرتجعات والجانب الدائن',()=>{
  const centerAllocation=[{center:'A',ppm:50000000},{center:'B',ppm:50000000}];
  const state=farm([row('C',1000),row('A',800),row('B',300),row('B',50,{account:'406'})],
    [journal('JV',1001,{center:'C',centerAllocation}),journal('NOTE',0,{center:'B',
      lines:[{account:'513',credit:20},{account:'406',credit:450}]})]);
  state.accounts={'406':['إيرادات','income']};
  const {rows}=report(state);
  assert.deepEqual(rows.map(r=>[r.target,r.account,r.total]),[
    ['A','513',triple(800,501)],['B','406',triple(50,-450)],['B','513',triple(300,480)],['C','513',triple(1000,0)],
  ]);
  const details=matchingActuals(state,filters,'B','513',year.from,year.to);
  assert.deepEqual(details.map(r=>[r.ref,r.amount]),[['JV',500],['NOTE',-20]]);
});

test('يفصل المشاريع والأبعاد المخصصة حتى عند تشابه القيم ويتبع قيم البنود',()=>{
  const state=farm([row('P1',2400,{against:'project'}),row('P2',1200,{against:'project'}),
    row('P1',500,{against:'dimension',dimension:'BRANCH'}),row('P1',1234,{against:'dimension',dimension:'TEAM'})],
    [journal('BILL',0,{project:'P1',dimensions:{TEAM:'P1',BRANCH:'Z'},lines:[
      {account:'513',debit:50},{account:'513',project:'P2',debit:901,dimensions:{BRANCH:'P1',TEAM:'P2'}},
    ]}),journal('JV',12,{dimensions:{PROJECT:'P1'}})]);
  assert.deepEqual(report(state,{against:'project'}).rows.map(r=>r.total),[triple(2400,62),triple(1200,901)]);
  const branch=options({against:'dimension',dimension:'BRANCH',targets:['P1']});
  assert.deepEqual(report(state,branch).chart,[triple(500,901)]);
  assert.equal(matchingActuals(state,branch,'P1','513',year.from,year.to)[0].amount,901);
  assert.deepEqual(report(state,{against:'dimension',dimension:'TEAM'}).chart,[triple(1234,50)]);
  assert.deepEqual(report(state,{against:'dimension'}).rows,[]);
});

test('تطابق المجاميع عبر الدورات وترحيل التراكم بين السنوات المالية القصيرة وغير الميلادية',()=>{
  const first={name:'أولى',code:'FY',from:'2024-11',to:'2025-03'};
  const second={name:'ثانية',code:'FY2',from:'2025-04',to:'2026-03'};
  const years=[first,second];
  const a=row('A',1001,{from:first.from,to:first.to,periods:[{from:first.from,to:'2025-01',amount:1001},
    {from:'2025-02',to:first.to,amount:0}]});
  const b=row('A',2401,{from:second.from,to:second.to,periods:[{from:second.from,to:second.to,amount:2401}]});
  const state=farm([a,b],[journal('START',25,{date:'2024-11-20'}),journal('FEB',50),
    journal('DEC',150,{date:'2025-12-01'}),journal('END',20,{date:'2026-03-31'})]);
  for (const [period,count] of [['monthly',17],['quarterly',6],['half-yearly',3],['yearly',2]]) {
    for (const cumulative of [false,true]) {
      const {rows,chart,periods}=report(state,{years,period,cumulative});
      assert.equal(periods.length,count);
      assert.equal(rows.length,1);
      assert.deepEqual(rows[0].docs,[a,b]);
      assert.deepEqual(rows[0].total,triple(3402,245));
      assert.deepEqual(chart,rows[0].values);
      if (period==='yearly') assert.deepEqual(chart,[triple(1001,75),triple(2401,170)]);
      else if (cumulative) assert.deepEqual(chart.at(-1),rows[0].total);
    }
  }
  const monthly=report(state,{years,period:'monthly'});
  assert.deepEqual(monthly.rows[0].values.slice(0,4),[triple(334,25),triple(334,0),triple(333,0),triple(0,50)]);
  const selected=options({years,period:'quarterly',cumulative:true});
  assert.deepEqual(report(state,selected).chart.slice(0,3),[triple(1001,25),triple(1001,75),triple(1602,75)]);
  assert.deepEqual(matchingActuals(state,selected,'A','513','2024-11','2025-06').map(r=>r.ref),['START','FEB']);
});

test('توزع المخصصات قبل اقتصاص فترة التقرير ولا تدخل قيود الأشهر غير المشمولة',()=>{
  const doc=row('A',1000,{from:'2024-10',periods:[{from:'2024-10',to:'2025-03',amount:1000}]});
  const state=farm([doc],[journal('B',12),journal('D',99,{date:'2025-04-01'})]);
  assert.deepEqual(report(state).chart,[triple(499,12)]);
  assert.deepEqual(matchingActuals(state,filters,'A','513',year.from,year.to).map(r=>r.ref),['B']);
});

test('تطابق تفاصيل القيد وعكسه في شهرين منفصلين بدقة عملة الشركة الثلاثية',()=>{
  const values=options({period:'monthly',against:'project',targets:['P2']});
  const events=[
    {date:'2025-01-01',type:'journal',ref:'JV',note:'تحليل',project:'P1',lines:[
      {account:'111',debit:'4.002'},{account:'406',credit:'2.001'},{account:'406',credit:'2.001',project:'P2'}]},
    {date:'2025-02-02',type:'reverse_journal',ref:'REV',journalRef:'JV',note:'عكس'},
  ].map(e=>normalizeEvent(e,'KWD'));
  const data={mode:'live',start:'2025-01-01',baseCurrency:'KWD',items:[],locations:[],barns:[],events,
    professional:[row('P2',12000,{against:'project',account:'406'})]};
  const state={...data,...compute(data,'2025-02')};
  const {rows}=budgetVariance(state,values);
  assert.deepEqual(rows[0].values.slice(0,2),[triple(1000,-2001),triple(1000,2001)]);
  assert.deepEqual(rows[0].total,triple(12000,0));
  const actuals=matchingActuals(state,values,'P2','406',year.from,year.to);
  assert.deepEqual(actuals.map(r=>[r.ref,r.amount]),[['JV',-2001],['REV',2001]]);
});
