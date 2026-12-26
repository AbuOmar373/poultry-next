import test from 'node:test';
import assert from 'node:assert/strict';
import { farmRoute } from '../public/farm-routes.js';
import { timeline, fiscalSeries } from '../app/accounts/_components/reports/dashboard-periods.js';
import { chartBody } from '../app/accounts/_components/reports/dashboard-charts.js';

const ctx = options=>({tr:String,state:{start:'2023-01-02'},params:new URLSearchParams(options)});
const data = {cutoff:'2024-03-31',daily:[
  {date:'2023-06-15',sales:3000,bank:1000},
  {date:'2024-02-28',sales:1600,bank:2900},
  {date:'2024-02-29',sales:1800,bank:4700},
  {date:'2024-03-01',sales:-400,bank:4300},
]};

test('الفترات الزمنية تشمل نهاية فبراير الكبيس وتحمل آخر رصيد حتى نهاية الفترة',()=>{
  const sales = timeline(ctx({salesRange:'month'}),data,'sales');
  assert.equal(sales.start,'2024-02-29');
  assert.deepEqual(sales.rows.map(r=>r.values[0]),[1800,-400]);
  const year = timeline(ctx({}),data,'bank');
  assert.equal(year.rows.length,13);
  assert.equal(year.rows[0].values[0],0);
  assert.equal(year.rows[4].values[0],1000);
  assert.equal(year.rows.at(-1).values[0],4300);
  const opts = ctx({bankRange:'custom',bankStart:'2024-02-28',bankEnd:'2024-03-02',bankInterval:'daily'});
  assert.deepEqual(timeline(opts,data,'bank').rows.map(r=>r.values[0]),[2900,4700,4300,4300]);
  assert.equal(timeline(opts,data,'sales').rows.length,13);
  const split = timeline(ctx({bankInterval:'weekly',bankRange:'week'}),data,'bank');
  assert.equal(split.rows.at(-1).end,data.cutoff);
  assert.ok(split.rows.every(r=>r.values[0]===4300));
});

test('تجميع الأرباح والمصروفات بحسب ربع السنة المالية يحترم بدايتها الفعلية',()=>{
  const periods = {...data,from:'2023-11',fy:{name:'FY'},fiscalMonths:[
    {month:'2023-12',income:300,expense:210},{month:'2024-01',income:-25,expense:30},
    {month:'2024-02',income:500,expense:10},
  ]};
  const keys=['income','expense'];
  const quarters=fiscalSeries(ctx({profitInterval:'quarterly'}),periods,'profit',keys);
  assert.deepEqual(quarters.rows.map(r=>[r.label,...r.values]),[['Q1',275,240],['Q2',500,10]]);
  assert.deepEqual(fiscalSeries(ctx({}),periods,'profit',keys).rows[0].values,[775,250]);
});

test('مرشحات اللوحة مستقلة عن بقية المسارات ولا تقبل تواريخ غير موجودة',()=>{
  const path = '/accounts/dashboard';
  const opts = {salesRange:'custom',salesStart:'2024-02-29',salesEnd:'2024-03-31',salesInterval:'weekly',
    account:'fx:USD-1',budgetInterval:'quarterly',mode:'demo',month:'2024-03'};
  const query = new URLSearchParams(opts);
  assert.deepEqual(Object.fromEntries(farmRoute(path+'?'+query).params),opts);
  assert.equal(farmRoute(path+'?salesRange=active&salesStart=2025-02-29&bankEnd=secret&profitInterval=daily').url,path);
  const other='/accounts/bank-reconciliation';
  assert.equal(farmRoute(other+'?salesRange=week&account=fx:USD-1&period=year').url,other);
});

test('الرسم ذو الأرصدة السالبة أو الصغيرة ينتج إحداثيات محدودة ونصوصًا آمنة',()=>{
  const c={...ctx({}),M:String,F:String,E:v=>String(v).replaceAll('<','&lt;')};
  const rows=[-1500,0,1,1602].map(n=>({label:'<alert>',start:'2024-01',end:'2024-03',values:[n]}));
  for (const id of ['sales','bank']) {
    const html=chartBody(c,{id,rows,labels:['<label>']});
    assert.doesNotMatch(html,/NaN|Infinity|undefined|<alert>|<label>/);
    assert.match(html,/&lt;alert>/);
    assert.match(html,id==='bank'?/polyline/:/dash-bar/);
  }
});
