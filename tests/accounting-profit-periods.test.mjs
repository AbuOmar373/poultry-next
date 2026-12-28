import test from 'node:test';
import assert from 'node:assert/strict';
import {profitParams,profitPeriod} from '../public/profit-filters.js';

const state={start:'2024-02-15',month:'2025-06',mode:'demo'};
function dates(filters={},custom={},from) {
  return profitPeriod({state:{...state,...custom},params:new URLSearchParams(filters),
    tr:String,today:()=>'2025-06-14'},from);
}
const spans=report=>report.periods.map(p=>[p.first,p.last]);

test('تبدأ الأرباح والخسائر بالسنة المالية النشطة وتراعي يوم التسجيل وحدود الشهر المحمّل',()=>{
  const report=dates();
  assert.equal(report.frequency,'yearly');
  assert.equal(report.range,false);
  assert.deepEqual(report.periods,[{first:'2025-01-01',last:'2025-06-30',label:'2025'}]);
  assert.equal(dates({},{mode:'live'}).last,'2025-06-14');
  const periods=dates({plStart:'2024-01',plEnd:'2025-01',plFreq:'half'});
  assert.deepEqual(spans(periods),[
    ['2024-02-15','2024-06-30'],['2024-07-01','2024-12-31'],['2025-01-01','2025-06-30'],
  ]);
  const legacy=dates({from:'2024-01'},{},'2024-02');
  assert.equal(legacy.range,true);
  assert.equal(legacy.first,'2024-02-15');
  assert.equal(dates({from:'2024-03',plStart:'2025-01'}).range,false);
});

test('تحافظ الفترات على حدود السنوات القصيرة والسنوات التي تعبر يناير وبداية الربع المالي',()=>{
  const professional=[
    {kind:'fiscal-year',from:'2024-01',to:'2024-04',name:'قصيرة'},
    {kind:'fiscal-year',from:'2024-05',to:'2025-04',name:'موسم',disabled:true},
  ];
  const short=dates({plStart:'2024-01',plEnd:'2024-01',plFreq:'quarterly'},{professional});
  assert.deepEqual(spans(short),[['2024-02-15','2024-03-31'],['2024-04-01','2024-04-30']]);
  assert.equal(short.startYear.name,'قصيرة');
  const season=dates({plStart:'2024-05',plEnd:'2024-05'},{professional});
  assert.deepEqual(season.periods,[{first:'2024-05-01',last:'2025-04-30',label:'2024 – 2025'}]);
  assert.equal(season.endYear.name,'موسم');
  assert.equal(dates({},{professional}).first,'2025-05-01');
});

test('تتصل الفترات الجزئية دون تداخل أو إسقاط يوم كبيس وتحتفظ دورة الربع بيوم الانطلاق',()=>{
  const fields={plFrom:'2024-02-24',plTo:'2024-04-08',plFreq:'monthly'};
  const monthly=dates(fields);
  assert.equal(monthly.range,true);
  assert.deepEqual(spans(monthly),[
    ['2024-02-24','2024-02-29'],['2024-03-01','2024-03-31'],['2024-04-01','2024-04-08'],
  ]);
  assert.deepEqual(spans(dates({...fields,plFreq:'quarterly',plTo:'2024-06-12'})),
    [['2024-02-24','2024-05-23'],['2024-05-24','2024-06-12']]);
  assert.deepEqual(spans(dates({plFrom:'2024-11-30',plTo:'2025-03-10',plFreq:'quarterly'})),
    [['2024-11-30','2025-02-27'],['2025-02-28','2025-03-10']]);
  assert.deepEqual(spans(dates({plFrom:'2024-02-29',plTo:'2024-02-29'})),[['2024-02-29','2024-02-29']]);
});

test('لا تعرض الفترات المعكوسة أو السنوات المفقودة أو الأيام خارج الدفتر أرقامًا جزئية',()=>{
  for (const filters of [
    {plStart:'2025-01',plEnd:'2024-01'}, {plEnd:'2024-02'}, {plStart:'2023-01'},
    {plFrom:'2025-01-31',plTo:'2025-01-30'}, {plFrom:'2025-02-29'},
    {plFrom:'2024-02-14'}, {plTo:'2025-07-01'},
  ]) {
    const report=dates(filters);
    assert(report.error);
    assert.deepEqual(report.periods,[]);
  }
  assert(dates({plTo:'2025-06-15'},{mode:'live'}).error);
  assert(dates({from:'2025-07'},{},'2025-01').error);
});

test('تحفظ روابط الفترات والتجميع المخصص وتمنع تسرب حسابات وأطراف الأستاذ إلى فلاتر الأرباح والخسائر',()=>{
  function route(fields) {
    const result=new URLSearchParams();
    profitParams(new URLSearchParams(fields),result);
    return Object.fromEntries(result);
  }
  const good={plStart:'2024-01',plEnd:'2025-01',plFrom:'2024-02-29',plTo:'2025-05-01',plCurrency:'KWD',
    plFreq:'quarterly',plView:'growth',plGroup:'dimension-دورة',plTemplate:'نموذج ١',
    plMulti:JSON.stringify({center:['A',''],project:['X,Y'],'dimension-دورة':['ب']})};
  assert.deepEqual(route({...good,plFlags:'details,accumulate,zeros,extra,zeros'}),
    {...good,plFlags:'zeros,accumulate,details'});
  assert.deepEqual(route({plStart:'2024-13',plEnd:'2023',plFrom:'2025-02-29',plTo:'x',plCurrency:'usd',
    plFreq:'constructor',plGroup:'dimension-__proto__',plTemplate:'A\nB',plMulti:'{"account":["111"]}',
    plView:'invalid',plFlags:'unknown'}),{});
  assert.deepEqual(route({plMulti:'{"party":["client"]}',plTemplate:'T'.repeat(81)}),{});
});
