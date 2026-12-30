import test from 'node:test';
import assert from 'node:assert/strict';
import {compute} from '../lib/engine.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {ageingRanges,receivableSelections} from '../public/receivable-filters.js';
import {receivableReport} from '../app/accounts/_components/parties/receivable-report.js';
import {renderReceivables} from '../app/accounts/_components/parties/receivable-view.js';
import {submitReceivables} from '../app/accounts/_client/receivables.js';

const start='2025-01-01',cutoff='2025-01-31';
const event=(type,ref,fields={},date=start)=>({type,ref,date,...fields});
const goods={item:'F',location:'MAIN',qty:'1',price:'12'};
const stock=event('purchase','P',{...goods,party:'Store',qty:'8'});
const sale=event('sale','A',{...goods,party:'Alpha',product:'item',dueDate:'2025-01-21',
  customerOrder:'ORDER',contactName:'Rami',contactPhone:'011',note:'Order A'});
const second={...sale,ref:'B',dueDate:'2025-02-10',price:'33'};
const receive=event('receive','R',{invoice:'A',amount:'2'},'2025-01-20');
const future=event('receive','LATER',{invoice:'A',amount:'10'},'2025-02-01');
const sales={ref:'A',salesPartner:'Partner',salesPerson:'Sale',territory:'North',customerGroup:'Retail'};
function farm(events,extra={}) {
  const data={start,events,mode:'live',barns:[],items:[{code:'F',group:'feed'}],locations:[{code:'MAIN'}],...extra};
  return {...data,...compute(data,'2025-03')};
}
function context(state,params={},summary=false) {
  return {state,today:()=>'2025-04-01',params:new URLSearchParams({arDate:cutoff,...params}),tr:String,
    view:summary?'receivables-summary':'receivables',csv:(file,heads,rows)=>({file,heads,rows})};
}
function report(...args) {
  const f=receivableReport(context(...args));
  assert.equal(f.error,'');
  return f;
}
const refs=f=>f.rows.map(row=>row.ref);

test('تُحفظ الحدود العربية واختيارات الطرف والأبعاد في رابط التقرير وملخصه فقط',()=>{
  const multi={party:['أ، ب','ث','ث'],center:['','C1'],'dimension-AREA':['N'],salesPerson:['شركة']};
  const params=new URLSearchParams({arDate:cutoff,arOn:'today',arRanges:'٠، ٧، ۳۰',arType:'customer',account:'112',
    arFlags:'group,ignore,terms,future,glBalance',arMulti:JSON.stringify(multi),status:'credit'});
  for (const path of ['receivables','receivables-summary']) {
    const route=farmRoute('/accounts/'+path+'?'+params);
    assert.equal(route.params.get('arFlags'),'group,terms,future,glBalance');
    assert.equal(route.params.get('arRanges'),'0,7,30');
    assert.deepEqual(JSON.parse(route.params.get('arMulti')),{...multi,party:['أ، ب','ث']});
    assert.equal(route.params.get('status'),'credit');
  }
  assert(!farmRoute('/accounts/payables?'+params).params.has('arDate'));
  for (const value of ['-1,8','1,2,2','4,3','1,,3','a','1.5','3,','1,2,3,4,5,6,7,8,9,10,11,12,13'])
    assert.equal(ageingRanges(value),undefined);
  assert.deepEqual(receivableSelections('{"party":["a"],"__proto__":["b"]}'),{});
  assert.deepEqual(receivableSelections('{"party":["a"],"dimension-X":["!"]}'),{});
});

test('تطبق المبيعات والتسليم على الفاتورة الصحيحة حتى تاريخ التقرير وتُصدّر الصفوف الظاهرة وحدها',()=>{
  const state=farm([stock,sale,second,receive,future]);
  state.salesOrganization=[sales,{ref:'DRAFT',territory:'South'}];
  state.salesDeliveries=[{ref:'OUT',invoices:['A'],date:cutoff},{ref:'OLD',invoices:['A'],date:start,cancelled:true},
    {ref:'NEXT',invoices:['A'],date:'2025-02-01'}];
  const arFlags='delivery,sales,remarks,future,group';
  for (const [key,id] of Object.entries(sales).slice(1)) {
    const filtered=report(state,{arFlags,arMulti:JSON.stringify({[key]:[id]})});
    assert.deepEqual(refs(filtered),['A']);
    const [a]=filtered.rows;
    assert.equal(a.contact,'Rami · 011');
    assert.equal(a.order,'ORDER');
    assert.deepEqual(a.delivery,['OUT']);
    assert.equal(a.outstanding,1000);
    assert.equal(a.future,1000);
  }
  assert.deepEqual(refs(report(state,{arMulti:'{"territory":[""]}'})),['B']);
  assert.deepEqual(refs(report(state,{arMulti:'{"territory":["South"]}'})),[]);
  const ctx=context(state,{arFlags});
  const csv=renderReceivables({...ctx,arMatches:new Set([0])},true);
  assert.equal(csv.rows.length,1);
  const cell=label=>csv.rows[0][csv.heads.indexOf(label)];
  assert.equal(cell('المبلغ المتبقي'),10);
  assert.equal(cell('إشعارات التسليم'),'OUT');
  assert.equal(cell('مندوب المبيعات'),'Sale');
  assert.match(cell('مراجع الدفعات اللاحقة'),/LATER/);
});

test('يحافظ عمر اليوم على رصيد التاريخ ويفصل غير المستحق ويقارن ملخص الطرف بكامل رصيده في الأستاذ',()=>{
  const state=farm([stock,sale,second,receive,future]);
  state.salesOrganization=[sales,{ref:'B',territory:'South'}];
  const arFlags='future,glBalance';
  const f=report(state,{arFlags,arRanges:'7,10,30'},true);
  assert.equal(f.groups.length,1);
  const {total}=f.groups[0];
  assert.equal(total.glBalance,4300);
  assert.equal(total.difference,0);
  assert.equal(total.territory,'North، South');
  assert.equal(total.future,1000);
  assert.equal(total.notDue,3300);
  assert.deepEqual(total.buckets,[0,1000,0,0]);
  const partial=report(state,{arFlags,status:'partial'},true);
  assert.equal(partial.groups[0].total.difference,-3300);
  assert.equal(partial.totals[0].difference,-3300);
  assert.deepEqual(refs(report(state,{status:'overdue'})),['A']);
  assert.deepEqual(refs(report(state,{status:'overdue',arOn:'today'})),['A','B']);
  assert.equal(report(state,{arOn:'today'}).totals[0].outstanding,4300);
  assert.deepEqual(refs(report(state,{arDate:'2025-02-01'})),['B']);
  assert.deepEqual(refs(report(state,{arType:'supplier'})),[]);
  for (const params of [{arDate:'2025-02-30'},{arDate:'2025-04-01'},{arRanges:'10,5'},{account:'111'},{book:'NONE'}])
    assert.ok(receivableReport(context(state,params)).error);
});

test('يفصل ملخص الذمم الدفعة المقدمة عن المدفوع من الفاتورة ويراعي الحساب المختار',()=>{
  const advance=event('advance','ADV',{direction:'ar',party:'Alpha',amount:'4',cashAccount:'111'});
  const state=farm([stock,sale,receive,advance]);
  const arFlags='advances,glBalance';
  const [total]=report(state,{arFlags},true).totals;
  assert.deepEqual([total.advanceAmount,total.paid,total.outstanding,total.glBalance,total.difference],[400,200,600,600,0]);
  assert.equal(report(state,{arFlags,account:'112'},true).totals[0].outstanding,1000);
  assert.deepEqual(refs(report(state,{arFlags,status:'credit'})),['ADV']);
});

test('يبقى ملخص عملات الطرف منفصلًا ويحترم الحساب والدفتر والمركز والبعد المخصص',()=>{
  const area={kind:'custom-dimension',code:'AREA',name:'الفرع',options:[{code:'N',name:'شمال'}]};
  const state=farm([event('cost_center','CC',{name:'Center'}),event('finance_book','BK',{name:'Book'}),
    event('fx_account','FX',{currency:'KWD',precision:3,fxName:'دينار'}),
    event('fx_rate','Q',{currency:'KWD',purpose:'market',fxRate:'12.5'}),stock,second,
    {...sale,price:'2.001',invoiceRateRef:'Q',center:'CC',book:'BK',dimensions:{AREA:'N'}}],{professional:[area]});
  const arFlags='currency,glBalance';
  const f=report(state,{arFlags},true);
  assert.equal(f.groups.length,2);
  assert.deepEqual(f.totals.map(t=>[t.currency,t.outstanding,t.difference]),[['KWD',2001,0],['SAR',3300,0]]);
  for (const params of [{book:'BK'},{arMulti:'{"center":["CC"]}'},{'dimension-AREA':'N'},
    {arMulti:'{"dimension-AREA":["N"]}'}])
    assert.deepEqual(refs(report(state,{arFlags,...params})),['A']);
  assert.deepEqual(refs(report(state,{arMulti:'{"center":[""]}'})),['B']);
});

test('يحمّل خيار الدفعات اللاحقة آخر شهر مرحل ويحافظ على تاريخ القطع ويستعيد الشهر عند تعذّر التحديث',async t=>{
  const calls=[];
  const model={mode:'live',month:'2025-01',accountingPath:'/accounts/receivables?desk=professional&status=credit',
    state:{start,lastPostingMonth:'2025-03'}};
  const ui={model,format:{today:()=>'2025-04-01'},i18n:{tr:String},workspace:{refresh:async()=>calls.push(model.month)}};
  const data=new FormData();
  data.set('arDate',cutoff);
  data.set('arFlags','future');
  t.mock.method(globalThis,'FormData',function(){return data;});
  const form={querySelectorAll:()=>[]};
  await submitReceivables(ui,path=>calls.push(path),form);
  assert.equal(calls[0],'2025-03');
  const params=farmRoute(calls[1]).params;
  assert.equal(params.get('desk'),'professional');
  assert.equal(params.get('arDate'),cutoff);
  assert.equal(params.has('status'),false);
  model.month='2025-01';
  ui.workspace.refresh=async()=>{throw new Error('offline');};
  await assert.rejects(()=>submitReceivables(ui,()=>assert.fail(),form),/offline/);
  assert.equal(model.month,'2025-01');
});
