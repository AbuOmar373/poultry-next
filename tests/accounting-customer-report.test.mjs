import test from 'node:test';
import assert from 'node:assert/strict';
import {compute} from '../lib/engine.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {customerReport} from '../app/accounts/_components/parties/customer-report.js';
import {customerDetail} from '../app/accounts/_components/parties/customer-detail.js';
import {renderCustomers} from '../app/accounts/_components/parties/customer-view.js';
import {submitCustomers} from '../app/accounts/_client/customers.js';
import {generalLedger} from '../app/accounts/_components/reports/gl-report.js';

const start='2025-01-01',glFrom='2025-01-10',glTo='2025-01-31';
const event=(type,ref,fields,date=start)=>({type,ref,date,...fields});
const goods={item:'F',location:'MAIN',qty:'1',price:'12'};
const purchase=event('purchase','P',{...goods,party:'Supplier',qty:'10'});
const sale=event('sale','OLD',{...goods,product:'item',party:'Alpha',dueDate:'2025-01-21'});
const second={...sale,ref:'S',date:'2025-01-11',dueDate:'2025-02-10',price:'33'};
const beta={...second,ref:'B',party:'Beta',price:'9'};
const receive=event('receive','R',{invoice:'OLD',amount:'2'},'2025-01-20');
const later=event('receive','LATER',{invoice:'OLD',amount:'10'},'2025-02-01');
const multi=values=>({csMulti:JSON.stringify(values)});
function farm(events,extra={}) {
  const data={start,events,mode:'live',barns:[],items:[{code:'F',group:'feed'}],locations:[{code:'MAIN'}],...extra};
  return {...data,...compute(data,'2025-03')};
}
const route=(query,view='customers')=>farmRoute('/accounts/'+view+'?'+new URLSearchParams(query));
function context(state,query={}) {
  return {state,today:()=>'2025-03-16',params:route(query).params,tr:String,view:'customers'};
}
function report(state,query={}) {
  const f=customerReport(context(state,{glFrom,glTo,...query}));
  assert.equal(f.error,'');
  return f;
}

test('تعود فلاتر كشوف العملاء من الرابط وتُرفض الاختيارات التالفة دون كشف بقية الأطراف',()=>{
  const selection={party:['أ، ب','ث','ث'],territory:['North'],center:['','C'],'dimension-AREA':['N']};
  const query={glFrom,glTo,csMode:'ledger',glCurrency:'KWD',desk:'professional',groupBy:'voucher',
    csFlags:'ageing,ignoreFx,unknown,remarks',arBasis:'posting',arRanges:'٠، ٧، ۳۰',...multi(selection)};
  const {url,params}=route(query);
  assert.equal(farmRoute(url).url,url);
  assert.deepEqual(JSON.parse(params.get('csMulti')),{...selection,party:['أ، ب','ث']});
  assert.equal(params.get('arRanges'),'0,7,30');
  assert.equal(params.get('csFlags'),'ignoreFx,remarks,ageing');
  for (const key of ['glFrom','glTo','csMode','glCurrency','desk','groupBy','arBasis'])
    assert.equal(params.get(key),query[key]);
  assert(!route(query,'suppliers').params.has('csMulti'));
  const state=farm([purchase,sale,beta]);
  for (const invalid of [
    {csMulti:'{'},{csMulti:'{"party":["Alpha"],"__proto__":["x"]}'},multi({supplierGroup:['A']}),
    multi({party:['Alpha','missing']}),multi({party:['']}),{party:'missing'},{party:'X'.repeat(161)},
    {glTo:'2025-02-30'},{glTo:'2025-05-01'},{glFrom:'2025-02-15',glTo},{arRanges:'30,30'},
    {account:'111'},{account:'bad'},{glCurrency:'BAD!'},{center:'A'.repeat(161)},{book:'missing'},
    {'dimension-DELETED':'old'},{'dimension-AREA':'!'},
  ]) {
    const f=customerReport(context(state,invalid));
    assert.ok(f.error,JSON.stringify(invalid));
    assert.deepEqual([f.rows,f.groups],[[],[]]);
  }
});

test('تستعيد روابط العميل القديمة كامل سجله ويقف الشهر الجاري عند تاريخ اليوم',()=>{
  const state=farm([purchase,sale,second,beta,receive,later]);
  const direct=customerReport(context(state,{party:'Alpha'}));
  assert.deepEqual([direct.mode,direct.from,direct.to,direct.totals.closing],['ledger',start,'2025-03-16',3300]);
  const month=customerReport(context(state,{party:'Alpha',period:'month',glTo:'2025-02-28'}));
  assert.equal(month.from,'2025-02-01');
  assert.deepEqual(month.rows[0].entries.map(line=>line.ref),['LATER']);
  assert.equal(month.totals.opening,4300);
  const current=customerReport(context(state));
  assert.deepEqual([current.mode,current.from,current.to],['summary','2025-02-16','2025-03-16']);
});

test('يشمل اختيار مجموعة رئيسية كل حركات العميل والافتتاحيات السابقة لأول فاتورة تحمل التصنيف',()=>{
  const term=event('payment_term','NET',{name:'Net 30',days:30});
  const futureSale={...second,ref:'NEXT',date:'2025-02-15',dueDate:'2025-03-01'};
  const state=farm([term,purchase,sale,{...second,termRef:'NET'},beta,receive,later,futureSale]);
  state.salesOrganization=[
    {ref:'S',customerGroup:'Retail/Stores',territory:'North / City',salesPerson:'Team / Salim',salesPartner:'Broker'},
    {ref:'B',customerGroup:'Retailers',territory:'Northeast',salesPerson:'Teams'},
    {ref:'NEXT',customerGroup:'Later',territory:'West'},
  ];
  state.taxDocuments={rows:[
    {ref:'OLD',status:'rejected',buyerTaxId:'OLD-TAX'},{ref:'S',status:'cleared',buyerTaxId:'ALPHA-TAX'},
    {ref:'B',status:'reported',buyerTaxId:'BETA-TAX'},{ref:'NEXT',status:'reported',buyerTaxId:'FUTURE-TAX'},
  ]};
  for (const [field,value] of Object.entries({customerGroup:'Retail',territory:'North',
    salesPerson:'Team',salesPartner:'Broker',termRef:'NET'})) {
    const f=report(state,multi({[field]:[value]}));
    assert(f.options[field].some(([key])=>key===value));
    assert.deepEqual(f.rows.map(row=>row.key),['Alpha']);
    const {opening,invoiced,paid,closing}=f.rows[0];
    assert.deepEqual([opening,invoiced,paid,closing],[1200,3300,200,4300]);
    assert.deepEqual([...f.records.get('Alpha').tax],['ALPHA-TAX']);
    assert.deepEqual(f.ar.rows.map(row=>row.ref),['OLD','S']);
    assert.equal(f.byParty.get('Alpha').total.outstanding,closing);
  }
  assert.deepEqual(report(state,multi({territory:['West']})).rows,[]);
  assert.deepEqual(report(state,multi({termRef:['']})).rows.map(row=>row.key),['Beta']);
});

test('لا تخفض المقبوضات اللاحقة رصيد تاريخ القطع وتحترم أعمار الذمم نطاق العميل',()=>{
  const state=farm([purchase,sale,second,beta,receive,later]);
  const query={party:'Alpha',csMode:'receivables',csFlags:'future',arRanges:'7,10,30'};
  const f=report(state,query);
  assert.equal(f.groups.length,1);
  const {items,total}=f.groups[0];
  assert.deepEqual(items.map(row=>row.ref),['OLD','S']);
  assert.deepEqual(items[0].futureRefs,['LATER']);
  assert.deepEqual([total.outstanding,total.future,total.remaining,total.notDue],[4300,1000,3300,3300]);
  assert.deepEqual(total.buckets,[0,1000,0,0]);
  assert.deepEqual(report(state,{...query,arBasis:'posting'}).groups[0].total.buckets,[0,0,4300,0]);
  const next=report(state,{...query,glTo:'2025-02-01'});
  assert.deepEqual(next.ar.rows.map(row=>row.ref),['S']);
});

test('يحتفظ ملف الملخص بفواتير العميل ودفعاته غير المطبقة وقت القطع حتى بعد فك ارتباطها',()=>{
  const state=farm([purchase,sale,second,beta,
    event('advance','A',{direction:'ar',party:'Alpha',amount:'15',cashAccount:'111'}),
    event('allocate_advance','M',{invoice:'OLD',transactionRef:'A',amount:'10'},'2025-01-20'),
    event('unlink_payment','U',{invoice:'OLD',transactionRef:'M',note:'Moved'},'2025-02-01'),
  ]);
  const csv=(file,heads,rows)=>rows.map(cells=>Object.fromEntries(heads.map((title,i)=>[title,cells[i]])));
  const ctx={...context(state,{glFrom,glTo}),csv,arMatches:new Set([0])};
  const data=renderCustomers(ctx,true);
  assert.equal(data.length,1);
  const [row]=data;
  assert.equal(row['العميل'],'Alpha');
  assert.equal(row['عدد الفواتير'],2);
  assert.equal(row['الدفعات غير المطبقة'],5);
  assert.equal(row['الباقي'],35);
  assert.equal(row['الرصيد الختامي'],30);
  const feb=report(state,{glTo:'2025-02-01'}).rows[0];
  assert.equal(feb.unapplied,1500);
  assert.equal(feb.remaining,4500);
  assert.equal(feb.closing,3000);
});

test('يحافظ تطبيق الفلاتر على تاريخ الكشف والمكتب الاحترافي عند جلب دفعات لاحقة ويستعيد الشهر عند الفشل',async t=>{
  const data=new FormData();
  for (const [key,value] of Object.entries({glFrom,glTo,csMode:'receivables',arBasis:'due',
    arRanges:'٣٠، ٦٠',csFlags:'future',party:'Alpha'})) data.set(key,value);
  t.mock.method(globalThis,'FormData',function(){return data;});
  const form={querySelectorAll:()=>[{dataset:{tbMulti:'party'}}]};
  const model={month:'2025-01',mode:'live',accountingPath:'/accounts/customers?desk=professional',
    state:{start,lastPostingMonth:'2025-03'}};
  const ui={model,format:{today:()=>'2025-03-16'},i18n:{tr:String},workspace:{refresh:async()=>{throw new Error('offline');}}};
  await assert.rejects(submitCustomers(ui,assert.fail,form),/offline/);
  assert.equal(model.month,'2025-01');
  ui.workspace.refresh=async()=>{};
  const {params}=await submitCustomers(ui,farmRoute,form);
  assert.equal(model.month,'2025-03');
  assert.equal(params.get('glTo'),glTo);
  assert.equal(params.get('arRanges'),'30,60');
  assert.equal(params.get('party'),'Alpha');
  assert.equal(params.get('desk'),'professional');
});

test('تجاهل إشعارات الفترة يحفظ الافتتاحية نفسها في الكشف والأعمار ورابط الأستاذ',()=>{
  const state=farm([purchase,sale,
    event('credit_note','EARLY',{invoice:'OLD',amount:'3',note:'Earlier'},'2025-01-03'),
    event('debit_note','NOW',{invoice:'OLD',amount:'4',note:'Now'},'2025-01-17'),receive]);
  assert.equal(report(state).totals.closing,1100);
  const f=report(state,{party:'Alpha',csFlags:'ignoreNotes,ageing'});
  assert.deepEqual([f.totals.opening,f.totals.closing],[900,700]);
  assert.equal(f.groups[0].total.outstanding,700);
  const {params}=route({...f.gl,partyType:'customer',glPartyKey:'Alpha'},'general-ledger');
  const gl=generalLedger({state,tr:String,params,ledgerDetails:true},'2025-01');
  assert.equal(gl.error,'');
  assert.deepEqual([gl.total.opening,gl.total.closing],[900,700]);
});

test('توزع شروط السداد المبلغ المقبوض والدفعة اللاحقة على الأقساط دون تكرار الفاتورة',()=>{
  const term=event('payment_term','SPLIT',{name:'Split',installments:[{days:'0',percent:'50'},{days:'36',percent:'50'}]});
  const state=farm([term,purchase,{...sale,termRef:'SPLIT',dueDate:'2025-02-06'},receive,later]);
  const f=report(state,{csMode:'receivables',csFlags:'terms,future',...multi({termRef:['SPLIT']})});
  const [{items,total}]=f.groups;
  assert.deepEqual(items.map(row=>[row.termIndex,row.paid,row.outstanding,row.future]),[[1,200,400,400],[2,0,600,600]]);
  assert.deepEqual([total.count,total.outstanding,total.notDue,total.remaining],[1,1000,600,0]);
});

test('تضبط الأبعاد ومركز التكلفة والدفتر نفس الحركات وتبقى عملة المعاملة مستقلة عن عملة العرض',()=>{
  const professional=[{kind:'custom-dimension',code:'AREA',name:'فرع',options:[{code:'N',name:'شمال'}]},
    {kind:'custom-dimension',code:'PROJECT',name:'مشروع',options:[{code:'SITE',name:'موقع'}]}];
  const state=farm([event('cost_center','CC',{name:'Center'}),event('finance_book','BK',{name:'Book'}),
    event('fx_account','FX',{currency:'KWD',precision:3,fxName:'دينار'}),
    event('fx_rate','Q',{currency:'KWD',purpose:'market',fxRate:'12.5'}),purchase,sale,
    {...second,price:'2.001',invoiceRateRef:'Q',center:'CC',book:'BK',dimensions:{AREA:'N',PROJECT:'SITE'}}],
    {professional});
  for (const params of [{book:'BK'},{center:'CC'},multi({center:['CC']}),{'dimension-AREA':'N'},
    multi({'dimension-AREA':['N']}),multi({project:['SITE']})]) {
    const f=report(state,params);
    assert.equal(f.totals.closing,2501);
    assert.deepEqual(f.ar.rows.map(row=>row.ref),['S']);
    assert.equal(f.ar.rows[0].outstanding,f.totals.closing);
  }
  const ar=report(state,{csMode:'receivables',csFlags:'currency'});
  assert.deepEqual(ar.groups.map(g=>[g.total.currency,g.total.outstanding]),[['KWD',2001],['SAR',1200]]);
  const foreign=report(state,{csMode:'ledger',glCurrency:'KWD',csFlags:'transaction'});
  assert.deepEqual([foreign.base,foreign.precision,foreign.totals.opening,foreign.totals.closing],['KWD',3,960,2961]);
  assert.equal(foreign.rows[0].entries[0].meta.transactionDebit,2001);
  assert.ok(customerReport(context(state,{csMode:'ledger',glCurrency:'XXX'})).error);
});

test('تحافظ روابط الأستاذ على مفتاح العميل عند تطابق أسماء العرض ثم تغيير اللغة',()=>{
  const state=farm([purchase,sale,{...beta,party:sale.party},receive]);
  for (const invoice of state.invoices) invoice.partyKey='K-'+invoice.ref;
  const all=report(state);
  assert.equal(all.rows.length,2);
  assert.notEqual(all.rows[0].name,all.rows[1].name);
  const f=report(state,{party:'K-OLD'});
  assert.equal(f.rows.length,1);
  const links=[];
  customerDetail({state,tr:String,E:String,F:String,table:()=>'',btn:()=>'',
    link:(view,label,fields)=>{links.push(route(fields,view));return label;}},f,f.rows[0]);
  const {params}=links.find(link=>link.params.get('account')==='112');
  assert.equal(params.get('glPartyKey'),'K-OLD');
  assert.equal(params.has('party'),false);
  for (const invoice of state.invoices) invoice.party='اسم مترجم';
  const gl=generalLedger({state,tr:String,params,ledgerDetails:true},'2025-01');
  assert.equal(gl.error,'');
  assert.deepEqual(gl.parties,['اسم مترجم · OLD']);
  assert.deepEqual(gl.items.filter(line=>!line.kind).map(line=>line.ref),['R']);
  assert.equal(gl.total.opening,1200);
  assert.equal(gl.total.closing,f.totals.closing);
});
