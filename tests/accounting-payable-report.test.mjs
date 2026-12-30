import assert from 'node:assert/strict';
import test from 'node:test';
import {compute} from '../lib/engine.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {receivableReport} from '../app/accounts/_components/parties/receivable-report.js';
import {renderReceivables} from '../app/accounts/_components/parties/receivable-view.js';
import {isolate} from './fixtures/isolate.mjs';

const start='2025-01-01',cutoff='2025-01-31';
const event=(type,ref,fields,date=start)=>({type,ref,date,...fields});
const cash=event('open_cash','CAP',{amount:'1000'});
const a=event('purchase','A',{item:'F',location:'MAIN',party:'Farm',qty:'1',price:'80',
  supplierBill:'SUP-1',billDate:'2024-12-29',dueDate:'2025-01-20',contactName:'مدير',purchaseOrder:'O1'});
const b=event('purchase','B',{item:'F',location:'MAIN',party:'Farm',qty:'1',price:'20',
  dueDate:'2025-02-20'},'2025-01-04');
function farm(events,extra={}) {
  const data={mode:'live',start,events:[cash,...events],barns:[],items:[{code:'F',group:'feed'}],locations:[{code:'MAIN'}],...extra};
  return {...data,...compute(data,'2025-03')};
}
const context=(state,params={},summary=false)=>({state,tr:String,today:()=>'2025-03-15',
  view:summary?'payables-summary':'payables',params:new URLSearchParams({apDate:cutoff,...params}),
  csv:(name,heads,rows)=>({name,heads,rows})});
function report(...args) {
  const f=receivableReport(context(...args));
  assert.equal(f.error,'');
  return f;
}
const refs=f=>f.rows.map(row=>row.ref);

test('تتبادل تفاصيل الذمم الدائنة والملخص خيارات المورد ولا تتسرب الخيارات إلى ذمم العملاء',()=>{
  const args=new URLSearchParams({apDate:cutoff,apOn:'today',apBasis:'bill',apType:'supplier',apRanges:'١٠، ٢٠',
    apFlags:'group,employees,sales,glBalance,terms',apMulti:'{"supplierGroup":["أعلاف",""],"termRef":["","T"],"customerGroup":["R"]}',
    status:'debit',account:'211',arDate:start,'dimension-FARM':'A'});
  for (const view of ['payables','payables-summary']) {
    const {params}=farmRoute('/accounts/'+view+'?'+args);
    assert.equal(params.get('apBasis'),'bill');
    assert.equal(params.get('apRanges'),'10,20');
    assert.equal(params.get('dimension-FARM'),'A');
    assert.equal(params.get('status'),'debit');
    assert(!params.has('arDate'));
    assert.deepEqual(new Set(params.get('apFlags').split(',')),new Set(['employees','group','glBalance','terms']));
    assert.deepEqual(JSON.parse(params.get('apMulti')),{supplierGroup:['أعلاف',''],termRef:['','T']});
  }
  assert(!farmRoute('/accounts/receivables?'+args).params.has('apMulti'));
});

test('يفرق تقرير المورد بين تاريخ الترحيل وفاتورة المورد والاستحقاق ويتعامل مع الفاتورة دون تاريخ',()=>{
  const state=farm([a,b,event('pay','PART',{invoice:'A',amount:'20'},'2025-01-12'),
    event('pay','REST',{invoice:'A',amount:'60'},'2025-02-05')],{accountingSettings:{ageingRange:'7, 30'}});
  const f=report(state,{apBasis:'bill',apFlags:'future'});
  assert.deepEqual(f.rows.map(r=>[r.ref,r.age,r.future,r.remaining]),[['A',33,6000,0],['B',27,0,2000]]);
  assert.deepEqual(f.totals[0].buckets,[0,2000,6000]);
  assert.deepEqual(report(state,{apBasis:'posting'}).rows.map(r=>r.age),[30,27]);
  assert.deepEqual(report(state).rows.map(r=>r.age),[11,-20]);
  assert.deepEqual(report(state,{apOn:'today',apBasis:'bill'}).rows.map(r=>r.age),[76,70]);
  assert.equal(report(state).totals[0].notDue,2000);
  assert.deepEqual(refs(report(state,{status:'overdue'})),['A']);
  assert.deepEqual(refs(report(state,{apDate:'2025-02-05'})),['B']);
  assert.ok(receivableReport(context(state,{account:'112'})).error);
  assert.ok(receivableReport(context(state,{apRanges:'0,0'})).error);
});

test('تُحصر فروع مجموعات الموردين في مسارها وتحترم التعليق والاستلام والتصنيف غير المحدد',()=>{
  const state=farm([a,b,{...b,ref:'C'}]);
  state.purchaseHolds=[{invoice:'A',reason:'تحقق',releaseDate:'2025-02-15'}];
  state.purchaseOrganization=[{ref:'A',supplierGroup:'Feed / Import / X'},{ref:'B',supplierGroup:'Feedstock'}];
  state.purchaseReceipts=[{ref:'RECEIPT',invoices:['A'],date:cutoff},{ref:'NEXT',invoices:['A'],date:'2025-02-03'},
    {ref:'CANCEL',invoices:['A'],date:start,cancelled:true}];
  const filter=(...supplierGroup)=>report(state,{apType:'supplier',apMulti:JSON.stringify({supplierGroup})});
  assert.deepEqual(refs(filter('Feed')),['A']);
  assert.deepEqual(refs(filter('Feed / Import','')),['A','C']);
  assert.deepEqual(refs(filter('')),['C']);
  assert.deepEqual(refs(report(state,{status:'hold'})),['A']);
  assert.equal(report(state,{apDate:'2025-02-15',status:'hold'}).rows.length,0);
  const f=report(state,{apFlags:'glBalance',apMulti:'{"supplierGroup":["Feed"]}'},true);
  assert.equal(f.groups[0].total.difference,-4000);
  const data=renderReceivables({...context(state,{apFlags:'delivery,remarks'}),arMatches:new Set([0])},true);
  const value=key=>data.rows[0][data.heads.indexOf(key)];
  assert.equal(data.rows.length,1);
  assert.equal(value('مجموعة الموردين'),'Feed / Import / X');
  assert.equal(value('رقم فاتورة المورد'),'SUP-1');
  assert.equal(value('تاريخ فاتورة المورد'),'2024-12-29');
  assert.equal(value('جهة اتصال المورد'),'مدير');
  assert.equal(value('أمر الشراء'),'O1');
  assert.equal(value('إشعارات الاستلام'),'RECEIPT');
  assert.match(value('إيقاف السداد'),/تحقق/);
});

test('يستبعد الأستاذ المبيعات المطابقة لاسم المورد ويفصل الأجور وسلف الموظفين عن دفعات المورد',()=>{
  const state=farm([a,event('sale','S',{party:'Farm',product:'item',item:'F',location:'MAIN',qty:'1',price:'90'}),
    event('open_due','W',{direction:'wages',party:'Farm',amount:'99'}),
    event('advance','STAFF',{direction:'ap',party:'Farm',amount:'30',cashAccount:'111'}),
    event('advance','VENDOR',{direction:'ap',party:'Farm',amount:'10',cashAccount:'111'}),
    event('allocate_advance','MATCH',{transactionRef:'STAFF',invoice:'W',amount:'20'},'2025-01-10')]);
  const apFlags='glBalance,employees,advances';
  const f=report(state,{apFlags},true);
  assert.deepEqual(f.groups.map(g=>[g.total.partyType,g.total.paid,g.total.advanceAmount,g.total.outstanding,
    g.total.difference]).sort(),[['other',2000,1000,6900,0],['supplier',0,1000,7000,0]]);
  assert.deepEqual(refs(report(state,{apFlags,apType:'other',status:'debit'})),['STAFF']);
  assert.equal(report(state,{apFlags,account:'212'},true).totals[0].outstanding,7900);
  assert.equal(report(state,{apFlags,account:'211'},true).totals[0].glBalance,8000);
  assert.equal(report(state,{apFlags:'employees,glBalance'},true).totals[0].difference,0);
});

test('يحافظ الملخص على دقة الدينار ويطابق السداد اللاحق بالأقساط ويحترم الدفتر والأبعاد',()=>{
  const state=farm([event('cost_center','CC',{name:'Center'}),event('finance_book','BK',{name:'Book'}),
    event('fx_account','FX',{currency:'KWD',precision:3,fxName:'دينار'}),
    event('fx_rate','Q',{currency:'KWD',purpose:'market',fxRate:'12.5'}),
    event('payment_term','T',{name:'Split',installments:[{days:'0',percent:'50'},{days:'36',percent:'50'}]}),
    {...a,price:'10.001',invoiceRateRef:'Q',termRef:'T',dueDate:'2025-02-03',center:'CC',book:'BK',dimensions:{AREA:'N'}},b,
    event('pay','PAY',{invoice:'A',settlementRateRef:'Q',amount:'6'},'2025-02-10')],
    {professional:[{kind:'custom-dimension',code:'AREA',name:'المنطقة',options:[{code:'N',name:'شمال'}]}]});
  const apFlags='currency,glBalance,terms,future';
  const f=report(state,{apFlags},true);
  assert.deepEqual(f.totals.map(t=>[t.currency,t.outstanding,t.future,t.difference]),
    [['KWD',10001,6000,0],['SAR',2000,0,0]]);
  assert.deepEqual(f.rows.filter(r=>r.ref==='A').map(r=>[r.due,r.outstanding,r.future]),
    [['2024-12-29',5001,5001],['2025-02-03',5000,999]]);
  for (const filter of [{book:'BK'},{'dimension-AREA':'N'},{apMulti:'{"center":["CC"]}'},{apMulti:'{"termRef":["T"]}'}])
    assert.deepEqual(refs(report(state,filter)),['A']);
  assert.deepEqual(refs(report(state,{apMulti:'{"termRef":[""]}'})),['B']);
  assert.deepEqual(refs(report(state,{apMulti:'{"termRef":["T",""]}'})),['A','B']);
});

test('تُحفظ حدود الأعمار للمزرعة وتُرفض القيم المتراجعة وطلبات التدريب القديمة',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  let cookie='';
  async function request(url,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+url,{method:body?'POST':'GET',
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}));
    const data=await response.json();
    assert.equal(response.status,status,JSON.stringify(data).slice(0,100));
    cookie=response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return data;
  }
  await request('register',{tenant:'ap-age',username:'owner',name:'مدير',farmName:'مزرعة',password:'Temporary-owner-123',
    email:'age@example.test'},201);
  const defaults=(await request('state')).accountingSettings;
  const save=(patch,status)=>request('accounting/settings',{...defaults,...patch},status);
  await save({ageingRange:'20,10'},400);
  assert.equal((await save({ageingRange:'٧، ١٥، ٣٠'})).ageingRange,'7, 15, 30');
  await request('accounting/settings?mode=demo',{...defaults,version:1,ageingRange:'1,2'},400);
  assert.equal((await request('state?mode=live')).accountingSettings.ageingRange,'7, 15, 30');
  assert.equal((await save({version:1})).ageingRange,'7, 15, 30');
  assert.equal((await save({version:2,ageingRange:''})).ageingRange,undefined);
});
