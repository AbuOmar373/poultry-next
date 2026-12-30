import assert from 'node:assert/strict';
import test from 'node:test';
import {compute,previewDisposal} from '../lib/engine.mjs';
import {buildMonthlyReport} from '../lib/monthly-report.mjs';
import {render} from '../app/accounts/_components/reports/audit.js';
import {analyticsView} from '../app/accounts/_components/reports/analytics.js';
import {createAssets} from '../app/assets/_components/assets.js';
import {createAllocation} from '../app/assets/_components/allocation.js';

const start = '2024-06-01', date = '2024-07-15';
const barns = [{code:'A',name:'الحظيرة الأولى'},{code:'B',name:'الحظيرة الثانية'}];
const events = [
  {type:'open_asset',ref:'OPEN',date:start,code:'PUMP',name:'مضخة',category:'equipment',amount:'670',
    accumulated:'60',residual:'0',lifeMonths:'2',allocationScope:'multiple',
    allocations:[{barn:'A',weight:6000},{barn:'B',weight:4000}]},
  {type:'asset',ref:'BUY',date:'2024-07-01',code:'LAND',name:'أرض',category:'land',amount:'90',
    barn:'A',readyNow:'yes',party:'مالك',residual:'90',lifeMonths:'0'},
];
const data = {name:'المزرعة',start,events,barns,items:[],locations:[]};
for (const asset of ['PUMP','LAND']) {
  const lossAccount = '519';
  const {versionRef,lines} = previewDisposal(data,{asset,lossAccount,date});
  events.push({type:'journal',ref:'OUT-'+asset,date,note:'استبعاد',postedDisposal:{asset,lossAccount,versionRef},
    lines:lines.map(([account,dr,cr])=>({account,debit:(dr/100).toFixed(2),credit:(cr/100).toFixed(2)}))});
}
const snapshot = month=>({...data,...compute(data,month)});
const july = snapshot('2024-07');
const august = snapshot('2024-08');
const csv = (_view,heads,rows)=>rows.map(r=>{
  assert.equal(heads.length,r.length);
  return Object.fromEntries(heads.map((h,i)=>[h,r[i]]));
});
const audit = (state,params={},view='asset-depreciations-and-balances')=>
  render({state,params:new URLSearchParams(params),tr:String,view,csv},true);

test('استبعاد أصل افتتاحي مشترك وأرض مشتراة في الشهر ذاته يخرج التكلفة والمجمع مرة واحدة',()=>{
  const before = audit(snapshot('2024-06')).at(-1);
  assert.equal(before['صافي القيمة الدفترية'],310);
  const rows = audit(july);
  const totals = rows.at(-1);
  const grouped = audit(july,{groupBy:'account'}).at(-1);
  for (const [key,amount] of Object.entries({'تكلفة أول المدة':670,'حركة التكلفة':-670,'تكلفة آخر المدة':0,
    'مجمع أول المدة':360,'إهلاك الشهر':150,'مجمع الإهلاك':0,'التكلفة المستبعدة':760,
    'مجمع الإهلاك المستبعد':510,'صافي القيمة الدفترية':0})) {
    assert.equal(totals[key],amount,key);
    assert.equal(grouped[key],amount,key);
  }
  assert.equal(rows[0]['تاريخ استبعاد الأصل'],date);
  assert.equal(rows[0]['مرجع استبعاد الأصل'],'OUT-PUMP');
  const ledger = audit(july,{asset:'PUMP'},'asset-depreciation-ledger');
  assert.equal(ledger.length,4);
  assert.equal(ledger.at(-2)['صافي القيمة الدفترية'],0);
  assert.equal(ledger.at(-2)['مرجع استبعاد الأصل'],'OUT-PUMP');
  assert.equal(ledger.at(-1)['حصة الإهلاك'],150);
  assert.equal(ledger.at(-1)['مجمع الإهلاك المستبعد'],510);
  assert.equal(audit(july,{barn:'B'},'asset-depreciation-ledger').at(-1)['حصة الإهلاك'],60);
  assert.equal(audit(august).at(-1)['تكلفة أول المدة'],0);
  assert.equal(audit(august).at(-1)['مجمع أول المدة'],0);
  assert.deepEqual(audit(august,{},'asset-depreciation-ledger'),[]);
});

test('تظهر في تقرير الإقفال خسارة الاستبعاد بأصولها ولا تتكرر في الشهر اللاحق',()=>{
  for (const state of [july,august]) {
    const checks = analyticsView({state,params:new URLSearchParams(),tr:String,view:'ledger-health',csv},true);
    assert.equal(checks.find(r=>r['البند']==='صافي الأصول الثابتة والإنشاءات')['الفرق'],0);
    const report = buildMonthlyReport(data,state.month,state);
    const fixed = report.sections.find(s=>s.title==='الأصول الثابتة والمشروعات');
    assert(report.assets.every(a=>!a.net && !a.cost && !a.accumulated));
    if (state===july) {
      assert.equal(report.assets[0].depreciation,15000);
      assert.equal(report.assets[0].disposalLoss,16000);
      assert.deepEqual(fixed.tables[1].total,['الإجمالي','','','760.00','510.00','','250.00']);
      assert.equal(fixed.tables[1].rows[0][2],'OUT-PUMP');
    } else {
      assert.equal(report.assets[0].depreciation,0);
      assert.equal(fixed.tables.length,1);
    }
    assert.equal(state.assets[0].cost,67000);
    assert.equal(state.assets[0].accumulated,51000);
  }
});

test('يبقى الأصل المستبعد مع تاريخ ومرجع الاستبعاد بلا خيار تعديل ولا يدخل في أرصدة الشهر',()=>{
  let details;
  const ui = {model:{state:july,month:july.month},i18n:{tr:String,locale:()=> 'en'},
    permissions:{finance:()=>true},fields:{dialog:(_title,_heading,body)=>{details=body;}},
    format:{F:String,E:String,I:String,M:String,SR:String,N:String,monthName:String,today:()=> '2024-07-31',endMonth:()=> '2024-07-31'},
    recordDialogs:{editTextButton:()=>''},events:{eventDialog:()=>assert.fail('disposed asset was editable')},
    widgets:{header:()=>'',refText:String,barnName:String,btn:String,eventBtn:()=>'',list:JSON.stringify,
      metrics:rows=>{assert.deepEqual(rows.map(r=>r[1]),['0','0','0','150']);return '';},
      panel:(_title,_heading,body)=>body,table:(_headers,rows)=>JSON.stringify(rows),pill:String}};
  ui.assets = createAssets(ui);
  const html = ui.assets.render();
  assert(!html.includes('edit-asset'));
  assert(html.includes(date) && html.includes('OUT-PUMP'));
  createAllocation(ui).assetEditDialog('PUMP');
  ui.assets.assetAllocationDialog('PUMP');
  assert(details.includes('OUT-PUMP') && details.includes('16000'));
});
