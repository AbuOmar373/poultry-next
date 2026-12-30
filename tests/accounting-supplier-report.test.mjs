import assert from 'node:assert/strict';
import test from 'node:test';
import {compute} from '../lib/engine.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {customerReport} from '../app/accounts/_components/parties/customer-report.js';
import {renderCustomers} from '../app/accounts/_components/parties/customer-view.js';
import {customerDetail} from '../app/accounts/_components/parties/customer-detail.js';
import {submitCustomers} from '../app/accounts/_client/customers.js';
import {generalLedger} from '../app/accounts/_components/reports/gl-report.js';
import {paymentRegister,paymentPreferences} from '../app/accounts/_components/payments/register.js';

const start='2025-01-01',glFrom='2025-01-10',glTo='2025-01-31';
const event=(type,ref,fields,date=start)=>({type,ref,date,...fields});
const goods={item:'F',location:'MAIN',qty:'1'};
const old=event('purchase','OLD',{...goods,party:'Alpha',price:'80',
  supplierBill:'SUP-1',billDate:'2024-12-29',dueDate:'2025-01-20'});
const bill=event('purchase','BILL',{...goods,party:'Alpha',price:'20',dueDate:'2025-02-20'},'2025-01-11');
const beta={...bill,ref:'B',party:'Beta',price:'9'};
const payment=event('pay','PART',{invoice:'OLD',amount:'20'},'2025-01-12');
const later=event('pay','REST',{invoice:'OLD',amount:'60'},'2025-02-05');
const multi=values=>({csMulti:JSON.stringify(values)});
const route=(query,view='suppliers')=>farmRoute('/accounts/'+view+'?'+new URLSearchParams(query));
function farm(events,extra={}) {
  const data={mode:'live',start,events:[event('open_cash','CAP',{amount:'1000'}),...events],
    barns:[],items:[{code:'F',group:'feed'}],locations:[{code:'MAIN'}],...extra};
  return {...data,...compute(data,'2025-03')};
}
const context=(state,query={})=>({state,tr:String,today:()=>'2025-03-15',
  view:'suppliers',params:route(query).params});
function report(state,query={}) {
  const f=customerReport(context(state,{glFrom,glTo,...query}));
  assert.equal(f.error,'');
  return f;
}

test('يستعيد رابط المورد خيارات الذمم الدائنة ولا تتحول فلاتر تالفة إلى كشف جماعي',()=>{
  const selection={party:['أ، ب','ث'],supplierGroup:['','Feed'],center:['C'],'dimension-AREA':['N']};
  const query={glFrom,glTo,csMode:'payables',desk:'professional',csFlags:'ageing,future',
    arBasis:'bill',arRanges:'٠، ٧، ۳۰',...multi(selection)};
  const {url,params}=route(query);
  assert.equal(farmRoute(url).url,url);
  assert.deepEqual(JSON.parse(params.get('csMulti')),selection);
  assert.equal(params.get('arRanges'),'0,7,30');
  for (const key of ['glFrom','glTo','csMode','desk','arBasis']) assert.equal(params.get(key),query[key]);
  assert(!route(query,'customers').params.has('csMulti'));
  const state=farm([old,bill,beta]);
  for (const invalid of [
    {csMulti:'{'},multi({customerGroup:['Retail']}),multi({territory:['East']}),
    multi({party:['Alpha','missing']}),multi({party:['']}),{party:'missing'},{party:'X'.repeat(161)},
    {glTo:'2025-02-30'},{glTo:'2025-05-01'},{glFrom:'2025-02-15',glTo},{arRanges:'30,30'},
    {account:'112'},{book:'missing'},{'dimension-DELETED':'x'},{'dimension-AREA':'!'},
  ]) {
    const f=customerReport(context(state,invalid));
    assert.ok(f.error,JSON.stringify(invalid));
    assert.deepEqual([f.rows,f.groups],[[],[]]);
  }
});

test('تقيّد مجموعات الموردين وشروط الدفع المورد كاملًا وتجمع القيم الفارغة والفروع المحددة',()=>{
  const state=farm([event('payment_term','NET',{name:'Net 30',days:30}),
    event('payment_term','FAST',{name:'Net 7',days:7}),old,{...bill,termRef:'NET',dueDate:'2025-02-10'},
    {...beta,termRef:'FAST',dueDate:'2025-01-18'},{...beta,ref:'C',party:'Gamma'},payment,later,
    {...bill,ref:'NEXT',date:'2025-02-12'}]);
  state.purchaseOrganization=[
    {ref:'BILL',supplierGroup:'Feed / Import / X',supplierTaxId:'310000000000003'},
    {ref:'B',supplierGroup:'Feedstock',supplierTaxId:'320000000000003'},
    {ref:'NEXT',supplierGroup:'Future',supplierTaxId:'330000000000003'},
  ];
  const names=filters=>report(state,multi(filters)).rows.map(row=>row.key);
  assert.deepEqual(names({supplierGroup:['Feed']}),['Alpha']);
  assert.deepEqual(names({supplierGroup:['']}),['Gamma']);
  assert.deepEqual(names({supplierGroup:['Feed / Import','']}),['Alpha','Gamma']);
  assert.deepEqual(names({supplierGroup:['Feed','Feedstock']}),['Alpha','Beta']);
  assert.deepEqual(names({termRef:['']}),['Gamma']);
  assert.deepEqual(names({termRef:['NET','FAST']}),['Alpha','Beta']);
  assert.deepEqual(names({termRef:['','FAST']}),['Beta','Gamma']);
  assert.deepEqual(names({supplierGroup:['Feed'],termRef:['FAST']}),[]);
  const f=report(state,multi({supplierGroup:['Feed'],termRef:['NET']}));
  assert(f.options.supplierGroup.some(([id])=>id==='Feed / Import'));
  assert.deepEqual([...f.records.get('Alpha').tax],['310000000000003']);
  assert.deepEqual(f.ar.rows.map(r=>r.ref),['OLD','BILL']);
  const {opening,invoiced,paid,closing}=f.rows[0];
  assert.deepEqual([opening,invoiced,paid,closing],[8000,2000,2000,8000]);
});

test('يختار مركز التكلفة الرئيسي فروعه ويقبل الجمع مع البنود غير المسندة والدفتر والمشروع',()=>{
  const professional=[{kind:'custom-dimension',code:'AREA',name:'فرع',options:[{code:'N',name:'شمال'}]},
    {kind:'custom-dimension',code:'PROJECT',name:'مشروع',options:[{code:'SITE',name:'موقع'}]}];
  const state=farm([event('cost_center','ROOT',{name:'Parent',isGroup:true}),
    event('cost_center','CC',{name:'Child',parentCenter:'ROOT'}),event('finance_book','BK',{name:'Book'}),
    {...bill,center:'CC',book:'BK',dimensions:{AREA:'N',PROJECT:'SITE'}},beta],{professional});
  for (const query of [{book:'BK'},multi({center:['ROOT']}),multi({center:['CC']}),
    multi({project:['SITE']}),multi({'dimension-AREA':['N']})]) {
    const f=report(state,query);
    assert.equal(f.totals.invoiced,2000);
    assert.deepEqual(f.ar.rows.map(r=>r.ref),['BILL']);
  }
  assert.equal(report(state,multi({center:['']})).totals.invoiced,900);
  assert.equal(report(state,multi({center:['','ROOT']})).totals.invoiced,2900);
});

test('يفصل كشف المورد سلف الموظفين والأجور ومبيعات الطرف نفسه ويطابق رصيد الذمم الدائنة',()=>{
  const state=farm([old,event('sale','SALE',{...goods,party:'Alpha',price:'90',product:'item'}),
    event('open_due','W',{direction:'wages',party:'Alpha',amount:'99'}),
    event('advance','STAFF',{direction:'ap',party:'Alpha',amount:'30',cashAccount:'111'}),
    event('advance','VENDOR',{direction:'ap',party:'Alpha',amount:'10',cashAccount:'111'}),
    event('allocate_advance','MATCH',{transactionRef:'STAFF',invoice:'W',amount:'20'},'2025-01-10')]);
  for (const [type,closing,refs] of [['supplier',7000,['OLD','VENDOR']],['other',6900,['STAFF','W']]]) {
    const query=type==='supplier'?{}:{csType:'other'};
    const f=report(state,query);
    assert.equal(f.partyType,type);
    assert.equal(f.rows.length,1);
    assert.deepEqual([f.rows[0].closing,f.rows[0].unapplied],[closing,1000]);
    const {items,total}=report(state,{...query,csMode:'payables'}).groups[0];
    assert.deepEqual(items.map(r=>r.ref).sort(),refs);
    assert.equal(total.outstanding,closing);
  }
  assert.equal(report(state,{account:'211'}).totals.closing,8000);
  assert.equal(report(state,{account:'212',csType:'other'}).totals.closing,7900);
  // A later wage allocation must not reclassify an advance in an earlier snapshot.
  const before=report(state,{glFrom:start,glTo:'2025-01-09'});
  assert.equal(before.totals.closing,4000);
  assert.equal(before.groups[0].total.outstanding,4000);
  assert.equal(report(state,{glFrom:start,glTo:'2025-01-09',csType:'other'}).totals.closing,9900);
});

test('يحصر رابط السندات الدفعات والمبالغ المردودة بحسب الطرف عند تطابق اسم الموظف والمورد',()=>{
  const state=farm([old,event('open_due','W',{direction:'wages',party:'Alpha',amount:'65'}),
    event('advance','STAFF',{direction:'ap',party:'Alpha',amount:'30',cashAccount:'111'}),
    event('advance','VENDOR',{direction:'ap',party:'Alpha',amount:'15',cashAccount:'111'}),
    event('allocate_advance','MATCH',{transactionRef:'STAFF',invoice:'W',amount:'20'},'2025-01-10'),
    event('refund_advance','REFUND',{transactionRef:'VENDOR',amount:'5',cashAccount:'111'},'2025-01-10'),
    event('pay','WAGE',{invoice:'W',amount:'5',cashAccount:'111'},'2025-01-13'),payment]);
  for (const [partyType,refs] of [['supplier',['PART','REFUND','VENDOR']],['other',['STAFF','WAGE']]]) {
    const {params}=route({party:'Alpha',partyType,period:'all'},'payments');
    const result=paymentRegister({...context(state),params,month:state.month,payments:paymentPreferences()});
    assert.deepEqual(result.rows.map(r=>r.ref).sort(),refs);
  }
});

test('يحفظ رابط الطرف القديم تاريخ المستحقات عند انفراد الموظف بالاسم',()=>{
  const state=farm([old,event('open_due','WAGES',{direction:'wages',party:'Staff',amount:'25'})]);
  const linked=customerReport(context(state,{party:'Staff'}));
  assert.equal(linked.error,'');
  assert.deepEqual([linked.mode,linked.from,linked.partyType,linked.totals.closing],['ledger',start,'other',2500]);
  assert.equal(linked.rows.length,1);
  assert.equal(linked.rows[0].key,'Staff');
  assert.deepEqual(report(state).rows.map(r=>r.key),['Alpha']);
});

test('يحفظ تاريخ فاتورة المورد وعمرها والسداد اللاحق دون تخفيض رصيد تاريخ التقرير',()=>{
  const state=farm([old,bill,beta,payment,later]);
  const query={csMode:'payables',party:'Alpha',csFlags:'future,ageing',arRanges:'7,30'};
  const f=report(state,{...query,arBasis:'bill'});
  assert.equal(f.groups.length,1);
  const [{items,total}]=f.groups;
  assert.deepEqual(items.map(r=>[r.ref,r.age,r.future,r.remaining]),[['OLD',33,6000,0],['BILL',20,0,2000]]);
  assert.deepEqual([items[0].billNo,items[0].billDate],['SUP-1','2024-12-29']);
  assert.deepEqual([total.outstanding,total.future,total.remaining],[8000,6000,2000]);
  assert.deepEqual(total.buckets,[0,2000,6000]);
  assert.deepEqual(report(state,{...query,arBasis:'posting'}).ar.rows.map(r=>r.age),[30,20]);
  assert.deepEqual(report(state,{...query,arBasis:'due'}).ar.rows.map(r=>r.age),[11,-20]);
  assert.deepEqual(report(state,{...query,glTo:'2025-02-05'}).ar.rows.map(r=>r.ref),['BILL']);
});

test('يحتفظ تصدير الملخص بإشارة الرصيد مع تمييز الرصيد الدائن عن الدفعات الزائدة المدينة',()=>{
  const state=farm([bill,event('advance','ADV',{direction:'ap',party:'Beta',amount:'10',cashAccount:'111'},'2025-01-15')]);
  const csv=(file,heads,rows)=>rows.map(cells=>Object.fromEntries(heads.map((title,i)=>[title,cells[i]])));
  const ctx={...context(state,{glFrom,glTo}),csv};
  const rows=renderCustomers(ctx,true);
  assert.deepEqual(rows.map(r=>[r['الرصيد الختامي'],r['مدين / دائن']]),[[20,'دائن'],[-10,'مدين']]);
  const [filtered]=renderCustomers({...ctx,arMatches:new Set([1])},true);
  assert.equal(filtered['الدفعات غير المطبقة'],10);
  assert.equal(filtered['الرصيد الختامي'],-10);
});

test('يثبت رابط الأستاذ هوية المورد عند تطابق الأسماء وتغيير اللغة ويحافظ على الرصيد الدائن',()=>{
  const state=farm([old,{...beta,party:'Alpha'},payment]);
  for (const invoice of state.invoices) invoice.partyKey='K-'+invoice.ref;
  const all=report(state);
  assert.equal(all.rows.length,2);
  assert.notEqual(all.rows[0].name,all.rows[1].name);
  const f=report(state,{party:'K-OLD'});
  const links=[];
  customerDetail({state,tr:String,E:String,F:String,table:()=>'',btn:()=>'',
    link:(view,label,fields)=>{links.push(route(fields,view));return label;}},f,f.rows[0]);
  const {params}=links.find(link=>link.params.get('account')==='211');
  assert.equal(params.get('glPartyKey'),'K-OLD');
  assert.equal(params.get('partyType'),'supplier');
  for (const invoice of state.invoices) invoice.party='اسم مترجم';
  const gl=generalLedger({state,tr:String,params,ledgerDetails:true},'2025-01');
  assert.equal(gl.error,'');
  assert.deepEqual(gl.items.filter(line=>!line.kind).map(line=>line.ref),['PART']);
  assert.equal(gl.total.opening,-8000);
  assert.equal(gl.total.closing,-f.totals.closing);
});

test('يستعيد نموذج كشف المورد الفترة عند فشل جلب دفعات لاحقة ويحافظ على رابط النظام الاحترافي',async t=>{
  const data=new FormData();
  for (const [key,value] of Object.entries({glFrom,glTo,csMode:'payables',arBasis:'bill',
    arRanges:'٣٠، ٦٠',csFlags:'future',party:'Alpha',supplierGroup:'Feed'})) data.set(key,value);
  t.mock.method(globalThis,'FormData',function(){return data;});
  const form={querySelectorAll:()=>['party','supplierGroup'].map(tbMulti=>({dataset:{tbMulti}}))};
  const model={month:'2025-01',mode:'live',accountingPath:'/accounts/suppliers?desk=professional',
    state:{start,lastPostingMonth:'2025-03'}};
  const ui={model,format:{today:()=>'2025-03-15'},i18n:{tr:String},workspace:{refresh:async()=>{throw new Error('offline');}}};
  await assert.rejects(submitCustomers(ui,assert.fail,form),/offline/);
  assert.equal(model.month,'2025-01');
  ui.workspace.refresh=async()=>{};
  const {url,params}=await submitCustomers(ui,farmRoute,form);
  assert.equal(url.split('?')[0],'/accounts/suppliers');
  assert.equal(model.month,'2025-03');
  for (const [key,value] of Object.entries({glTo,arRanges:'30,60',arBasis:'bill',party:'Alpha',desk:'professional'}))
    assert.equal(params.get(key),value);
  assert.deepEqual(JSON.parse(params.get('csMulti')),{supplierGroup:['Feed']});
});
