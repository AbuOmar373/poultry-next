import test from 'node:test';
import assert from 'node:assert/strict';
import {farmRoute} from '../public/farm-routes.js';
import {varianceData,varianceReport} from '../app/accounts/_components/reports/budget-variance.js';

const path='/accounts/budget?section=budget-variance';
const month='2026-04';
const year={kind:'fiscal-year',from:'2025-10',to:'2026-09',name:'موسم الإنتاج',code:'SEASON'};
const budget={kind:'budget-document',code:'B1',status:'submitted',against:'center',account:'513',
  from:year.from,to:year.to,target:'A',periods:[{from:year.from,to:year.to,amount:120000}]};
const state={start:'2025-10-01',month,accounts:{'513':['تكلفة','expense']},baseCurrency:'KWD',
  setup:[{type:'cost_center',ref:'A',name:'التشغيل'},{type:'cost_center',ref:'NONE',name:'بلا ميزانية'}],
  professional:[year,budget,{kind:'custom-dimension',code:'TEAM',name:'الفريق',options:[{code:'ONE',name:'الأول'}]},
    {...budget,code:'B2',against:'project',target:'مشروع أ، ب'},
    {...budget,code:'B3',against:'dimension',dimension:'TEAM',target:'ONE'}],
  journal:[{ref:'X',center:'A',date:'2025-10-12',lines:[{account:'513',debit:10001}]}]};
const context=(query='',extra={})=>({tr:String,monthName:String,params:farmRoute(path+query).params,month,state,...extra});

test('لا تتسرب فلاتر الانحراف إلى بقية صفحات الميزانية وتحتفظ الروابط بأسماء المشاريع',()=>{
  const scope='&bvPeriod=half-yearly&bvFrom=2025-10&bvTo=2026-09&bvAgainst=project&bvCumulative=1&bvTargets='+
    encodeURIComponent(JSON.stringify(['مشروع أ، ب']));
  const {url,params}=farmRoute(path+scope);
  assert.equal(params.get('desk'),'professional');
  assert.equal(farmRoute(url).url,url);
  const report=varianceData(context(scope));
  assert.equal(report.rows.length,1);
  assert.equal(report.rows[0].target,'مشروع أ، ب');
  assert.deepEqual(report.rows[0].values.map(row=>row.budget),[60000,120000]);
  assert.deepEqual(report.columns,['2025-10 – 2026-03','2026-04 – 2026-09','الإجمالي']);
  const other=farmRoute('/accounts/budget?desk=professional&section=monthly-distribution'+scope);
  assert(![...other.params.keys()].some(k=>k.startsWith('bv')));
  assert.equal(varianceData(context('&bvAgainst=dimension-TEAM')).rows[0].target,'ONE');
});

test('لا تعرض روابط غير صالحة أو أبعاد بلا ميزانيات مخططًا أو أرصدة من نطاق آخر',()=>{
  for (const query of ['&bvFrom=2025-11','&bvFrom=2025-15','&bvPeriod=X','&bvAgainst=dimension-NONE',
    '&bvTargets=bad','&bvAgainst=center&bvAgainst=project','&bvTargets=["other"]','&bvFrom=2027-01&bvTo=2026-09']) {
    const result=varianceData(context(query));
    assert(result.error,query);
    assert.deepEqual(result.rows,[]);
    assert.deepEqual(result.chart,[]);
  }
  const empty=varianceData(context('&bvTargets=["NONE"]'));
  assert(!empty.error);
  assert.equal(empty.docs.length,0);
  assert.deepEqual(empty.rows,[]);
  assert.deepEqual(empty.chart,[]);
});

test('تصدير الانحراف يحتفظ بدقة العملة ويحسب إجمالي الفترة مرة واحدة فقط في الوضع التراكمي',()=>{
  const csv=(name,heads,rows)=>({name,heads,rows});
  const result=varianceReport(context('&bvPeriod=quarterly&bvCumulative=1',{csv}),true);
  assert.equal(result.name,'budget-variance');
  assert.equal(result.heads.length,17);
  assert.equal(result.rows.length,1);
  assert.equal(result.rows[0].length,17);
  assert.deepEqual(result.rows[0].slice(2,8),[30,10.001,19.999,60,10.001,49.999]);
  assert.deepEqual(result.rows[0].slice(-3),[120,10.001,109.999]);
  const annual=varianceReport(context('&bvCumulative=1',{csv}),true);
  assert.equal(annual.heads.length,5);
  assert.deepEqual(annual.rows[0].slice(-3),[120,10.001,109.999]);
});
