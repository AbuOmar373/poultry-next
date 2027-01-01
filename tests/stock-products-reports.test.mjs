import test from 'node:test';
import assert from 'node:assert/strict';
import { createFields } from '../app/_components/fields.js';
import { createFormat } from '../app/_components/format.js';
import { createWidgets } from '../app/_components/controls.js';
import { createExtendedReports } from '../app/stock/_components/extended-reports.js';
import { stockMenu } from '../app/stock/_components/menu.js';
import { extraStockViews,stockURL } from '../public/stock-routes.js';
import { productRows,stockPeriod,traceRows } from '../public/stock-products.js';
import { stockDiagnostics } from '../public/stock-diagnostics.js';

const from='2025-01-01', to='2025-01-31', date='2025-01-10', range={from,to,financial:true};
const item='A', location='W';
const part={code:item,name:'<script>A</script>',unit:'U',safetyStock:'1.5',leadTimeDays:'4',warrantyPeriod:'15'};
const data={
  month:'2025-01',start:from,moneyScale:100,baseCurrency:'SAR',items:[part],inventory:[part],
  locations:[{code:'W',name:'West'},{code:'E',name:'East'}],
  materialMoves:[
    {item,location,date:from,type:'purchase',ref:'REC',qty:3000,value:1000,balance:3000,balanceValue:1000},
    {item,location,date,type:'transfer',ref:'TR',to:'E',qty:1000,value:0,balance:3000,balanceValue:1000},
    {item,location,date:to,type:'sale',ref:'SALE',qty:-1000,value:-333,balance:2000,balanceValue:667},
  ],
  stockRecords:[
    {kind:'stock-batch',item,code:'B',manufactured:from,expiry:to},
    {kind:'stock-bundle',item,code:'R1',ref:'REC',date:from,qty:3000,batch:'B',serials:['1','2','3']},
    {kind:'stock-bundle',item,code:'R2',ref:'TR',date,qty:1000,batch:'B',serials:['1']},
    {kind:'stock-bundle',item,code:'R3',ref:'SALE',date:to,qty:1000,batch:'B',serials:['3']},
    {kind:'stock-product',code:'KIT',name:'<b>Test</b>',lines:[{item,qty:'1'}]},
    {kind:'stock-price',code:'P',list:'Summer',from,rate:'19',currency:'SAR',item,buying:false},
    {kind:'stock-request',code:'MR',status:'completed',purpose:'transfer',date:from,requiredBy:'2025-01-02',
      lines:[{item,location,to:'E',qty:'1',fulfilled:'1',links:[{ref:'TR',date,qty:'1'}]}]},
  ],
};
function desk(financial) {
  const ui={
    model:{month:data.month,state:data,stockPath:'/stock/stock-summary'}, i18n:{tr:String,locale:()=>'en'},
    permissions:{finance:()=>financial},routing:{navURL:id=>'/'+id},
    stock:{active:()=>'',sections:()=>stockMenu(String,financial),link:(view,label,params)=>
      '<a href="'+stockURL(view,params)+'">'+ui.format.E(label)+'</a>'},
  };
  ui.format=createFormat(ui);
  ui.fields=createFields(ui);
  ui.widgets=createWidgets(ui);
  const report=createExtendedReports(ui);
  return (view,params)=>report.render(view,new URLSearchParams(params));
}

test('تعرض مسارات التقارير والجداول حقولها المصرح بها فقط',()=>{
  const owner=desk(true), warehouse=desk(false);
  const allowed=new Set(stockMenu(String,false).flatMap(s=>s.links.map(l=>l.view)));
  for (const view of extraStockViews) {
    assert.match(owner(view),/stock-filters/,view);
    assert.doesNotMatch(owner(view),/<script>|<b>Test|undefined|NaN/,view);
    if (allowed.has(view)) assert.match(warehouse(view),/stock-filters/,view);
    else assert.equal(warehouse(view),'',view);
  }
  assert.match(owner('product-bundle'),/&lt;b&gt;Test/);
  assert.match(owner('serial-status'),/stock-extra-coverage/);
  assert.doesNotMatch(warehouse('serial-status'),/stock-extra-coverage/);
  assert.doesNotMatch(warehouse('warehouse-item-age'),/القيمة/);
  assert.match(owner('warehouse-item-age'),/القيمة/);
  assert.match(owner('item-price-stock'),/Summer/);
  assert.doesNotMatch(warehouse('product-bundle'),/stock-extra-product/);
  assert.match(owner('product-bundle-balance'),/KIT/);
  assert.match(owner('batch-history',{location:'E',batch:'B'}),/East/);
});

test('الفترة تحفظ الافتتاح وتستبعد الحركات اللاحقة من التتبع والطلبات',()=>{
  const before=stockPeriod(data,'2025-01-09');
  assert.equal(productRows('transfer-requests',before,range)[0].remaining,1000);
  assert.equal(productRows('delayed-items',before,range)[0].request,'MR');
  assert.deepEqual(productRows('transfer-requests',data,range),[]);
  assert.equal(traceRows('available-serials',before,range).rows.length,3);
  assert.equal(traceRows('available-serials',data,range).rows.length,2);
  assert.equal(traceRows('serial-warranty',data,range).rows[0].warranty,'2025-01-16');
  assert.deepEqual(traceRows('serial-service',data,range).rows,[]);
  assert.equal(traceRows('available-batches',data,{...range,to:'2025-02-01'}).rows.length,0);
  const bins=traceRows('batch-history',data,{...range,from:date}).rows;
  assert.deepEqual(bins.map(b=>[b.location,b.opening,b.incoming,b.outgoing,b.qty]),
    [['W',3000,0,2000,1000],['E',0,1000,0,1000]]);
  assert.equal(productRows('recommended-reorder',data,range).find(b=>b.location==='W').suggested,1630);
  assert.equal(productRows('total-stock-summary',data,range)[0].qty,2000);
  assert.equal(productRows('stock-summary',data,range).reduce((sum,b)=>sum+b.value,0),667);
  assert.deepEqual(productRows('item-price-stock',data,{...range,financial:false}),[]);
  assert.equal(data.stockRecords.at(-1).status,'completed');
});

test('تمييز انحرافات الدفتر والحركات الملغاة والتغطية الجزئية والأرصدة السالبة',()=>{
  const report=(view,state=data)=>stockDiagnostics(view,state,range).rows;
  for (const view of ['ledger-invariants','ledger-variance','balance-errors','value-errors','cancelled-vouchers',
    'negative-batches','bundle-errors','serial-valuation']) assert.deepEqual(report(view),[],view);
  for (const view of ['fifo-comparison','batch-comparison','serial-comparison'])
    assert(report(view).every(row=>row.difference===0),view);
  const bad=structuredClone(data);
  bad.events=[{ref:'SALE',voided:true}];
  bad.materialMoves[2].balance+=10;
  bad.materialMoves[2].balanceValue+=5;
  assert.equal(report('balance-errors',bad)[0].difference,10);
  assert.equal(report('value-errors',bad)[0].variance,5);
  assert.equal(report('ledger-invariants',bad)[0].status,'cancelled');
  assert.equal(report('cancelled-vouchers',bad)[0].ref,'SALE');
  assert.equal(report('ledger-variance',bad)[0].ref,'SALE');
  bad.stockRecords[3].qty=3000;
  assert.equal(report('negative-batches',bad)[0].balance,-1000);
  assert.equal(report('bundle-errors',bad)[0].difference,-2000);
  assert.deepEqual(stockDiagnostics('ledger-variance',bad,{...range,financial:false}).rows,[]);
});

test('تحقيق التقييم يراجع تكلفة الصرف وفق طريقة الشركة وحركة الطبقات بين المستودعات',()=>{
  const ledger=structuredClone(data);
  const [receipt,transfer,sale]=ledger.materialMoves;
  transfer.transferValue=333;
  const second={...receipt,ref:'REC2',qty:1000,value:500,balance:4000,balanceValue:1500};
  Object.assign(transfer,{balance:4000,balanceValue:1500});
  Object.assign(sale,{balance:3000,balanceValue:1166,value:-334});
  ledger.materialMoves=[receipt,second,transfer,sale];
  ledger.valuationMethod='FIFO';
  const check=()=>stockDiagnostics('stock-valuation-comparison',ledger,range).rows;
  assert(check().every(row=>row.status==='matched'));
  ledger.valuationMethod='LIFO';
  assert.equal(check()[2].expectedValue,500);
  assert.equal(check()[2].status,'mismatch');
  transfer.transferValue=500;
  Object.assign(sale,{balanceValue:1167,value:-333});
  assert(check().every(row=>row.status==='matched'));
});
