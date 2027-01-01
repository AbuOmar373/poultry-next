import test from 'node:test';
import assert from 'node:assert/strict';
import { stockReport, landedCosts } from '../public/stock-reports.js';
import { productRows, splitCandidates, traceRows } from '../public/stock-products.js';
import { stockAtDate } from '../public/periodic-inventory.js';
import { compute } from '../lib/engine.mjs';
import { buildMonthlyReport } from '../lib/monthly-report.mjs';
import { stockDiagnostics } from '../public/stock-diagnostics.js';
import { ageRanges } from '../public/stock-ageing.js';
import { stockReportData } from '../app/stock/_components/report-data.js';
import { stockCounts } from '../app/stock/_components/movements.js';
import { createStockReports } from '../app/stock/_components/reports.js';
import { createFulfilments } from '../app/stock/_components/fulfilments.js';
import { createExtendedReports } from '../app/stock/_components/extended-reports.js';
import { stockMenu } from '../app/stock/_components/menu.js';
import { createFields } from '../app/_components/fields.js';
import { createFormat } from '../app/_components/format.js';
import { createWidgets } from '../app/_components/controls.js';
import { stockURL } from '../public/stock-routes.js';

const item='F', month='2025-02', start='2025-01-01', second='2025-02-01', to='2025-02-28';
const range={from:start,to};
const receipt=(ref,date,qty,value,location='W')=>({ref,date,qty,value,item,type:'purchase',location});
function farm(moves,stockRecords=[],valuationMethod='FIFO') {
  const inventory=[{code:item,name:'Feed',unit:'kg'}];
  let balance=0,balanceValue=0;
  const materialMoves=moves.map(m=>{
    if (m.type!=='transfer') balance+=m.qty;
    balanceValue+=m.value;
    return {...m,balance,balanceValue};
  });
  return {start,month,inventory,items:inventory,materialMoves,stockRecords,valuationMethod,itemGroups:[],
    baseCurrency:'SAR',moneyScale:100,events:[],locations:[{code:'W',name:'West'},{code:'E',name:'East'}]};
}
function desk(state,financial=true) {
  const ui={model:{state,month,TYPE:{}},permissions:{finance:()=>financial},routing:{navURL:id=>'/'+id},
    i18n:{locale:()=>'en',tr:(label,args)=>label.replace('{range}',args?.range ?? '')},
    stock:{sections:()=>stockMenu(String,financial),active:()=>'',link:(view,name,params)=>stockURL(view,params)+' '+name}};
  ui.format=createFormat(ui);
  ui.fields=createFields(ui);
  ui.widgets=createWidgets(ui);
  return ui;
}
const bundle=(ref,date,batch,serials=[],qty=1000)=>({kind:'stock-bundle',code:'T-'+ref+batch,ref,item,date,batch,serials,qty});

test('تسوية قيمة الجرد تعيد تسعير المتبقي بكل طبقة مع بقاء ترتيب الصرف والعمر وهوية الاستلام',()=>{
  for (const method of ['FIFO','LIFO']) {
    const state=farm([
      receipt('A',start,3000,300),
      {...receipt('S',start,-1000,-100),type:'sale'},
      receipt('B',second,1000,600),
      {...receipt('J',second,0,-300),type:'adjust',valuationReset:true,resetValue:500},
      {...receipt('F',to,-2000,method==='FIFO'?-333:-334),type:'stock_issue'},
    ],[],method);
    const filters={...range,to:second,age:true};
    const [bin]=stockReport(state,filters).bins;
    assert.deepEqual([bin.qty,bin.value,bin.incomingValue,bin.outgoingValue,bin.revaluation],[3000,500,900,100,-300]);
    assert.deepEqual([bin.oldest,bin.newest],[31,0]);
    if (method==='FIFO') assert.deepEqual(bin.bucketValues,[167,333,0,0]);
    const audit=()=>stockDiagnostics('stock-valuation-comparison',state,{...range,financial:true}).rows;
    assert(audit().every(r=>r.status==='matched'));
    assert.equal(stockReportData(desk(state),'stock-ledger',filters).rows.at(-1).operation,'جرد المخزون · فرق التقييم');
    state.materialMoves[3].value++;
    assert.equal(audit()[3].expectedValue,-300);
    assert.equal(audit()[3].status,'mismatch');
    assert.equal(audit()[4].expectedValue,method==='FIFO'?-333:-334);
  }
});

test('تسوية المتوسط تعيد توزيع فرق القيمة دون صرف أو إعادة استلام الأرقام التسلسلية',()=>{
  const state=farm([receipt('A',start,3000,300),
    {...receipt('T',start,1000,0),type:'transfer',to:'E'},
    {...receipt('J',second,0,300,'E'),type:'adjust',valuationReset:true,resetValue:600},
    {...receipt('S',to,-1000,-200,'E'),type:'sale'}],
    [bundle('A',start,'',['1','2','3'],3000),bundle('T',start,'',['1']),bundle('S',to,'',['1'])],'Moving Average');
  const options={from:second,to,age:true,ledger:true,financial:true};
  state.events.push({ref:'J',date:second,item,location:'E',type:'adjust',qty:1});
  const [count]=stockCounts(state);
  assert.deepEqual([count.location,count.before,count.count,count.qty,count.value],['E',1000,1000,0,300]);
  const {rows,bins}=stockReport(state,options);
  assert.deepEqual(rows.map(r=>[r.location,r.qty,r.value,r.warehouseValue]),[['E',0,100,200],['W',0,200,400],['E',-1000,-200,0]]);
  assert.deepEqual(bins.map(b=>[b.revaluation,b.poolAdjustment]),[[100,0],[200,0]]);
  assert.equal(bins[1].oldest,58);
  assert.deepEqual(stockDiagnostics('ledger-invariants',state,options).rows,[]);
  assert.deepEqual(stockDiagnostics('serial-valuation',state,options).rows,[]);
  assert.equal(stockReport(state,{...options,location:'W'}).rows[0].value,200);
  assert(stockReportData(desk(state),'stock-balance',options).columns.some(c=>c[0]==='revaluation'));
});

test('تظهر قيود استلام وصرف المواد والتحويل في الدفتر والتقرير الشهري دون شراء أو بيع أو تكلفة قطيع',()=>{
  const conversion={purpose:'repack',voucher:'PACK'};
  const data={name:'Farm',start,barns:[],locations:[{code:'W',name:'West'},{code:'E',name:'East'}],
    items:[{code:item,name:'Feed',unit:'kg',group:'feed'},{code:'P',name:'Bag',unit:'bag',group:'packing'}],
    events:[
      {type:'stock_receipt',date:second,ref:'IN',item,location:'W',qty:10,amount:25},
      {type:'stock_issue',date:second,ref:'OUT',item,location:'W',qty:1},
      {type:'stock_issue',date:to,ref:'RAW',seq:3,item,location:'W',qty:6,conversion},
      {type:'stock_receipt',date:to,ref:'BAGS',seq:4,item:'P',location:'E',qty:2,conversion:{...conversion,share:100000}},
    ]};
  const result=compute(data,month);
  const state={...data,...result,stockRecords:[],itemGroups:[]};
  const ui=desk(state), report=(view,filters={})=>stockReportData(ui,view,{...range,...filters}).rows;
  const ledger=report('stock-ledger',{ref:'PACK'});
  assert.deepEqual(ledger.map(r=>[r.operation,r.qty,r.value]),[
    ['صرف مواد · إعادة تعبئة · PACK',-6000,-1500],['استلام مواد · إعادة تعبئة · PACK',2000,1500]]);
  for (const view of ['purchase-trends','delivery-trends','cogs-by-group'])
    assert.deepEqual(report(view),[],view);
  assert.deepEqual(report('landed-cost').map(r=>[r.ref,r.value,r.landedCost]),
    [['IN',2500,0],['BAGS',1500,0]]);
  assert.deepEqual(report('consumption').map(r=>[r.item,r.qty,r.value]),[[item,7000,1750]]);
  assert.deepEqual(report('stock-ledger',{type:'consumption'}).map(r=>r.ref),['OUT','RAW']);
  assert.deepEqual(productRows('recommended-reorder',state,range).map(r=>r.demand),[7000,0]);
  assert.ok(stockAtDate(state,to).every(r=>r.difference===0));
  const monthly=buildMonthlyReport(data,month,result);
  assert.deepEqual(monthly.materials.map(i=>[i.code,i.opening,i.purchased,i.consumed,i.received,i.issued??0,i.qty,i.value]),
    [[item,0,0,0,10000,7000,3000,750],['P',0,0,0,2000,0,2000,1500]]);
  const tables=monthly.sections.find(s=>s.title==='مخزون المواد').tables;
  assert.deepEqual(tables[0].rows.map(r=>r[5]),['3','2']);
  assert.deepEqual(tables[1].headers.slice(-2),['استلام مواد','صرف مواد']);
  assert.deepEqual(tables[1].rows.map(r=>r.slice(-2)),[['10','7'],['2','0']]);
});

test('يفصل الاستهلاك عن صافي المسلّم ويتتبع صرف الدفعة المفككة دون إظهار قيمها لغير المالي',()=>{
  const conversion={purpose:'disassemble',voucher:'UNPACK'};
  const state=farm([
    {...receipt('A',start,5000,500),type:'stock_receipt'},
    {...receipt('D',second,-1000,-100),type:'stock_issue',conversion},
    {...receipt('S',second,-2000,-200),type:'sale'},
    {...receipt('R',to,1000,100),type:'return_item',invoice:'S'},
    {...receipt('J',to,-1000,-100),type:'adjust'}],
    [{kind:'stock-batch',code:'LOT',item},bundle('A',start,'LOT',[],5000),bundle('D',second,'LOT')]);
  const ui=desk(state);
  const [row]=stockReportData(ui,'consumption',range).rows;
  assert.deepEqual([row.qty,row.value,row.delivered,row.deliveryValue,row.totalQty,row.totalValue],
    [1000,100,1000,100,2000,200]);
  assert.deepEqual(splitCandidates(state.stockRecords,state.materialMoves).map(m=>m.ref),['A']);
  const trace=traceRows('serial-batch-summary',state,range);
  assert.deepEqual(trace.rows.at(-1).conversion,conversion);
  const html=createStockReports(desk(state,false)).render('consumption',new URLSearchParams(range));
  assert.doesNotMatch(html,/تكلفة التسليم|إجمالي التكلفة|تكلفة الاستهلاك/);
  assert.match(html,/type=consumption/);
});

test('شرائح العمر تستوعب الأرقام المحلية وتطابق الكميات والقيمة بعد صرف متكرر متناهي الصغر',()=>{
  assert.deepEqual(ageRanges('٣٠، ٧, ९०'),[7,30,90]);
  assert.deepEqual(ageRanges('۰,۲'),[0,2]);
  for (const input of ['-1','1.5','1,,4','2,02','abc','1,2,3,4,5,6,7,8,9,10,11,12,13'])
    assert.equal(ageRanges(input),null);
  const state=farm([receipt('A',start,3000,1000),receipt('B',second,2000,800),
    {...receipt('S1',second,-1000,-333),type:'sale'},{...receipt('S2',second,-1000,-334),type:'sale'}]);
  const [row]=stockReport(state,{age:true,ageRanges:'27,57,58'}).bins;
  assert.deepEqual(row.buckets,[2000,0,1000,0]);
  assert.deepEqual(row.bucketValues,[800,0,333,0]);
  assert.equal(row.bucketValues.reduce((s,v)=>s+v),row.value);
  const ui=desk(state);
  const report=createStockReports(ui);
  assert.match(report.render('stock-ageing',new URLSearchParams({ageRanges:'1,1'})),/دون تكرار/);
  assert.match(report.render('stock-ageing',new URLSearchParams({ageRanges:'27,57'})),/28–57/);
  assert.match(stockURL('stock-ageing',{ageRanges:'27,57'}),/ageRanges=27%2C57/);
});

test('ينقل المستودع الرقم التسلسلي المقصود ويحتفظ بتاريخ أول استلام عند المرتجع دون عدّ الدفعة مرة أخرى',()=>{
  const state=farm([receipt('A',start,1000,100),receipt('B',second,1000,100),
    {...receipt('T',second,1000,0),type:'transfer',to:'E',transferValue:100},
    {...receipt('S',second,-1000,-100),type:'sale'},
    {...receipt('R',to,1000,100),type:'return_item',invoice:'S'}],
  [bundle('A',start,'BA',['A1']),bundle('B',second,'BB',['B1']),bundle('T',second,'BB',['B1']),
    bundle('S',second,'BA',['A1']),bundle('R',to,'BA',['A1'])]);
  const [east,west]=stockReport(state,{age:true}).bins;
  assert.deepEqual([east.oldest,west.oldest],[27,58]);
  assert.deepEqual(west.buckets,[0,1000,0,0]);
  const filtered=stockReportData(desk(state),'stock-ledger',{...range,serial:'B1'});
  assert.deepEqual(filtered.rows.map(r=>r.ref),['B','T','T']);
  assert.equal(filtered.rows.at(-1).warehouseValue,100);
  assert.equal(filtered.rows.at(-1).valuationRate,100);
});

test('يراعي الصرف الدفعة المحددة ولا يُجمَع رقم من دفعة أخرى في نفس بند الشراء',()=>{
  const state=farm([receipt('A',start,1000,100),receipt('B',second,2000,200),
    {...receipt('S',to,-1000,-100),type:'sale'}],
  [bundle('A',start,'OLD'),bundle('B',second,'NEW'),bundle('B',second,'OTHER',['S1']),bundle('S',to,'NEW')]);
  const [row]=stockReport(state,{age:true}).bins;
  assert.deepEqual(row.buckets,[1000,1000,0,0]);
  const ledger=filters=>stockReportData(desk(state),'stock-ledger',{...range,...filters}).rows;
  assert.deepEqual(ledger({batch:'NEW'}).map(r=>r.ref),['B','S']);
  assert.equal(ledger({batch:'NEW',serial:'S1'}).length,0);
  assert.equal(ledger({batch:'OTHER',serial:'S1'}).length,1);
});

test('رصيد المستودع المتحرك وقيمة وارد الفترة وصادرها يتطابقان مع الإقفال حتى عند تصفية أحد طرفي النقل',()=>{
  const state=farm([receipt('A',start,3000,100),receipt('B',second,2000,400,'E'),
    {...receipt('T',to,1000,0),type:'transfer',to:'E'}],[],'Moving Average');
  const report=stockReport(state,{from:second,age:true,ledger:true});
  const [east,west]=report.bins;
  assert.deepEqual([east.value,west.value,east.poolAdjustment,west.poolAdjustment],[300,200,-200,200]);
  assert.deepEqual([west.openingValue,east.incomingValue,west.outgoingValue],[100,500,100]);
  for (const b of report.bins) {
    assert.equal(b.openingValue+b.incomingValue-b.outgoingValue+b.poolAdjustment,b.value);
    assert.equal(b.bucketValues.reduce((s,v)=>s+v),b.value);
    const filtered=stockReport(state,{ref:'T',location:b.location,ledger:true});
    assert.equal(filtered.rows[0].warehouseValue,b.value);
  }
  const ui=desk(state,false);
  const renderer=createStockReports(ui);
  let headers;
  ui.widgets.csv=(_name,h)=>{ headers=h; };
  for (const view of ['stock-ledger','stock-balance','stock-ageing']) {
    const text=renderer.render(view,new URLSearchParams(range));
    assert.doesNotMatch(text,/معدل التقييم|قيمة الوارد|تكلفة وحدة الحركة|أثر متوسط المزرعة/);
  }
  const exporter=createStockReports(ui);
  exporter.render('stock-ledger',new URLSearchParams(range));
  exporter.action('stock-report-export');
  assert(!headers.includes('معدل التقييم'));
});

test('فروق التقييم تفصل أول انحراف بكل مستودع وتستبعد الحركات المطابقة',()=>{
  const state=farm([receipt('A',start,1000,200),receipt('B',second,1000,300),
    receipt('C',second,1000,100),receipt('D',to,1000,200,'E')]);
  for (const row of state.materialMoves.slice(1)) row.balanceValue++;
  const ui=desk(state);
  const html=createExtendedReports(ui).render('stock-valuation-comparison',new URLSearchParams({...range,status:'first'}));
  assert.match(html,/ref=B/);
  assert.match(html,/ref=D/);
  assert.doesNotMatch(html,/ref=A|ref=C/);
});

test('إعادة التقييم المعياري توزّع فرق القيمة على المستودعات قبل التصفية دون تغيير الأرصدة والأعمار',()=>{
  const state=farm([
    {...receipt('P',start,3000,600),standardRate:200,acquisitionValue:840,landedCost:90},
    {...receipt('T',start,1000,0),type:'transfer',to:'E',transferValue:200,standardRate:200},
    {...receipt('R',second,0,300),type:'adjust',revaluation:true,standardRate:300},
    {...receipt('S',second,-1000,-300,'E'),type:'sale',standardRate:300},
    {...receipt('D',to,0,-100),type:'adjust',revaluation:true,standardRate:250},
  ],[
    bundle('P',start,'B',['1','2','3'],3000),bundle('T',start,'B',['1']),bundle('S',second,'B',['1']),
    {kind:'stock-batch',item,code:'B'},
  ],'Standard Cost');
  state.invoices=[{ref:'P'}];
  const filters={from:second,to,age:true,ledger:true,financial:true};
  const {bins:[east,west],rows}=stockReport(state,filters);
  assert.deepEqual([east.opening,east.openingValue,east.revaluation,east.outgoingValue,east.value],[1000,200,100,300,0]);
  assert.deepEqual([west.opening,west.qty,west.openingValue,west.revaluation,west.value],[2000,2000,400,100,500]);
  assert.deepEqual([west.oldest,west.newest,west.standardRate,west.openingRate],[58,58,250,200]);
  assert.deepEqual(rows.filter(r=>r.ref==='R').map(r=>[r.location,r.qty,r.value,r.warehouseValue]),
    [['E',0,100,300],['W',0,200,600]]);
  assert.deepEqual(stockReport(state,{...filters,location:'E'}).rows.map(r=>r.value),[100,-300]);
  const posted=stockReportData(desk(state),'stock-ledger',{...filters,location:'W'}).rows;
  assert.deepEqual(posted.map(r=>r.valuationRate),[200,300,250]);
  assert.equal(posted[1].operation,'التكلفة المعيارية للصنف');
  const costs=landedCosts(state,state.materialMoves);
  assert.deepEqual([costs[0].subtotal,costs[0].landedCost,costs[0].value],[750,90,840]);
  const audit=view=>stockDiagnostics(view,state,{...filters,from:start}).rows;
  assert.deepEqual(audit('ledger-invariants'),[]);
  assert.deepEqual(audit('serial-valuation'),[]);
  assert(audit('stock-valuation-comparison').every(r=>r.status==='matched'));
  assert(audit('fifo-comparison').every(r=>r.difference===0));
  state.materialMoves[2].value+=1;
  assert.equal(audit('stock-valuation-comparison')[2].expectedValue,300);
  assert.equal(audit('stock-valuation-comparison')[2].status,'mismatch');
});

test('تقريب التكلفة المعيارية يخصم الفرق من القيمة المجمّعة ولا يعيد تقريب حصة المستودع',()=>{
  const state=farm([
    {...receipt('P1',start,300,0,'E'),standardRate:1},
    {...receipt('P2',start,250,1),standardRate:1},
    {...receipt('S',second,-100,-1),type:'sale',standardRate:1},
    {...receipt('S2',second,-150,0),type:'sale',standardRate:1},
  ],[],'Standard Cost');
  const {bins,rows}=stockReport(state,{...range,to:start,ledger:true});
  assert.deepEqual(bins.map(r=>r.value),[0,1]);
  assert.deepEqual(rows.map(r=>r.warehouseValue),[0,1]);
  const filters={...range,financial:true};
  const check=()=>stockDiagnostics('stock-valuation-comparison',state,filters).rows;
  assert.deepEqual(check().map(r=>r.expectedValue),[0,1,-1,0]);
  assert(check().every(r=>r.status==='matched'));
  assert.deepEqual(stockDiagnostics('ledger-invariants',state,filters).rows,[]);
  delete state.materialMoves[1].standardRate;
  assert.equal(check()[1].status,'mismatch');
});

test('تظهر الاستلامات والتسليمات بتاريخ الحركة وتستبعد المرفوضات وتقيس المتبقي عند تاريخ القطع',()=>{
  const received={kind:'stock-purchase-receipt',phase:'receipt',code:'PR'};
  const delivered={kind:'stock-delivery-note',phase:'delivery',code:'DN'};
  const state=farm([
    {...receipt('R',start,10000,1000),stockNote:received},
    {...receipt('RJ',start,2000,0,'E'),rejected:true,type:'stock_receipt',stockNote:{...received,phase:'rejected'}},
    {...receipt('DR',second,-4000,-400),type:'sale',stockNote:delivered},
    {...receipt('RJ-RET',to,-2000,0,'E'),rejected:true,type:'return_item',stockNote:{...received,phase:'rejected-return'}},
    {...receipt('DN-RET',to,1000,100),type:'return_item',stockNote:{...delivered,phase:'delivery-return'}},
  ],[
    {...received,date:start,party:'Supplier A',lines:[{ref:'R',item,qty:'10'}],
      invoices:[{date:second,lines:[{index:0,qty:'3'}]},{date:to,lines:[{index:0,qty:'7'}]}],
      returns:[{date:to,lines:[{index:0,qty:'2',rejected:true}]}]},
    {...delivered,date:second,party:'Customer',lines:[{ref:'DR',item,qty:'4'}],
      invoices:[{date:second,lines:[{index:0,qty:'1'}]},{date:second,cancelled:true,lines:[{index:0,qty:'2'}]}],
      returns:[{date:to,lines:[{index:0,qty:'1'}]}]},
  ]);
  const report=(name,filters={},financial=true)=>stockReportData(desk(state,financial),name,{...range,...filters});
  const purchase=report('purchase-trends').rows;
  assert.deepEqual(purchase.map(r=>[r.month,r.qty,r.count,r.unbilled]),[['2025-01',10000,1,0]]);
  assert.equal(report('purchase-trends',{to:second}).rows[0].unbilled,7000);
  assert.equal(report('delivery-trends',{to:second}).rows[0].unbilled,3000);
  assert.deepEqual(report('delivery-trends').rows.map(r=>[r.month,r.qty,r.unbilled]),[['2025-02',3000,2000]]);
  assert.equal(report('delivery-trends',{},false).columns.some(c=>c[0]==='unbilled'),false);
  assert.deepEqual(report('stock-ledger',{ref:'PR'}).rows.map(r=>r.ref),['R','RJ','RJ-RET']);
  assert.match(report('stock-ledger',{ref:'DR'}).rows[0].operation,/إشعار التسليم · DN/);
});

test('مرشح موردي الصنف يفضل الاستلام المعتمد ويشمل مشتريات المخزون المباشرة ولا يكشف المورد لغير المالي',()=>{
  const doc={kind:'stock-purchase-receipt',date:start,lines:[{ref:'RECEIPT',item,qty:'5'}]};
  const state=farm([
    receipt('DIRECT',start,2000,200),
    {...receipt('RECEIPT',start,5000,500),stockNote:doc},
    {...receipt('USE',second,-2000,-200),type:'stock_issue'},
  ],[{...doc,party:'Alpha'},{...doc,party:'Beta'}, {...doc,party:'Cancelled',cancelled:true},
    {...doc,party:'Draft',status:'draft'}]);
  state.events=[{type:'purchase',ref:'DIRECT',party:'Cash'}];
  const report=(supplier,financial=true)=>stockReportData(desk(state,financial),'consumption',{...range,from:second,supplier});
  const selected=report('Alpha').rows;
  assert.deepEqual(selected.map(r=>[r.qty,r.value,r.suppliers]),[[2000,200,'Alpha، Beta']]);
  assert.deepEqual(report('Beta').rows,selected);
  for (const supplier of ['Cancelled','Cash','Draft']) assert.deepEqual(report(supplier).rows,[]);
  const address=stockURL('consumption',{supplier:'Alpha'});
  assert.equal(address,'/stock/consumption?supplier=Alpha');
  const params=new URLSearchParams({from:second,to,supplier:'Alpha'});
  const ui=desk(state);
  let exported;
  ui.widgets.csv=(_title,_heads,rows)=>{exported=rows;};
  const reports=createStockReports(ui);
  assert.match(reports.render('consumption',params),/value="Alpha" selected/);
  reports.action('stock-report-export');
  assert.equal(exported[0].at(-1),'Alpha، Beta');
  assert.doesNotMatch(createStockReports(desk(state,false)).render('consumption',params),/Alpha|Beta|supplier/);
  assert.equal('suppliers' in report('Cash',false).rows[0],false);
  state.stockRecords=[];
  assert.equal(report('Cash').rows[0].suppliers,'Cash');
});

test('يتطلب زر الفوترة فحصًا مقبولًا كاملًا عندما يطلب الصنف ذلك',()=>{
  const note={kind:'stock-delivery-note',code:'DN',date:start,status:'unbilled',party:'Party',
    lines:[{ref:'MOVE',item,location:'W',qty:'3'}]};
  const check={kind:'stock-quality',code:'QC',ref:'MOVE',lineNo:0,result:'accepted',qty:2000};
  const state=farm([],[note,check]);
  state.items[0].inspectionBeforeDelivery=true;
  const report=createFulfilments(desk(state));
  const html=()=>report.register(false,new URLSearchParams());
  assert.match(html(),/stock-tool-inspect/);
  assert.doesNotMatch(html(),/stock-fulfil-bill/);
  check.qty=3000;
  assert.match(html(),/stock-fulfil-bill/);
  state.stockRecords.push({...check,code:'QC2',result:'rejected'});
  assert.doesNotMatch(html(),/stock-fulfil-bill/);
  state.stockRecords.at(-1).cancelled=true;
  assert.match(html(),/stock-fulfil-bill/);
});
