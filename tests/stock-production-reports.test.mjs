import assert from 'node:assert/strict';
import test from 'node:test';
import { stockReport } from '../public/stock-reports.js';
import { productionPlan,splitQuantity } from '../public/stock-production.js';
import { productRows,traceRows } from '../public/stock-products.js';
import { trackingHolds,suggestTracking } from '../public/stock-tracking-suggest.js';
import { stockOperation } from '../app/stock/_components/report-data.js';
import { expandBom } from '../public/stock-bom-parts.js';

const start='2025-01-01',sent='2025-01-02',end='2025-01-03';
const order={kind:'stock-work-order',code:'W',date:start,status:'in_progress',
  source:'MAIN',wip:'WIP',target:'DONE',qty:'4',item:'F',reserve:true,produced:'1',
  lines:[{item:'R',qty:'8',transferred:'6',returned:'0',consumed:'2'}],
  operations:[{date:sent,action:'transfer',qty:'3',lines:[{qty:'6'}]},
    {date:end,action:'receive',qty:'1',lines:[{qty:'2'}]}]};
const state={start,month:'2025-01',inventory:[{code:'F'},{code:'R'}],stockRecords:[order],
  materialMoves:[
    {item:'R',date:start,location:'MAIN',type:'open_stock',qty:9000},
    {item:'R',date:sent,location:'MAIN',type:'transfer',to:'WIP',qty:6000,transferValue:0},
    {item:'R',date:end,location:'WIP',type:'stock_issue',qty:-2000},
    {item:'F',date:end,location:'DONE',type:'stock_receipt',qty:1000},
  ]};

test('التوقع يخصم المواد المحجوزة مرة واحدة ويضيف المتبقي من الإنتاج فقط في تاريخ التقرير',()=>{
  for (const [to,held,wip,planned] of [[start,8000,0,4000],[sent,2000,6000,4000],[end,2000,4000,3000]]) {
    const {bins}=stockReport(state,{to,plan:true});
    const at=code=>bins.find(b=>b.location===code);
    assert.equal(at('MAIN').reserved,held);
    assert.equal(at('MAIN').available,1000);
    assert.equal(at('MAIN').projected,1000);
    assert.equal(at('WIP')?.reserved ?? 0,wip);
    assert.equal(at('WIP')?.available ?? 0,0);
    assert.equal(at('DONE').plannedOutput,planned);
    assert.equal(at('DONE').projected,4000);
    assert.equal(productRows('reserved-stock',state,{to}).reduce((n,r)=>n+r.remaining,0),held+wip);
  }
  assert.equal(productRows('item-where-used',state,{from:start})[0].source,'work-order');
  const stopped={...order,kind:'stock-production-hold',status:'stopped',code:undefined};
  assert.deepEqual(productionPlan(stopped,end),{inputs:[{item:'R',location:'WIP',required:4000,reserved:4000}],output:0});
  assert.equal(productionPlan({...order,reserve:false},end).inputs[0].reserved,0);
  for (const status of ['draft','closed','completed','cancelled'])
    assert.equal(productionPlan({...order,status},end),undefined);
});

test('حجز التتبّع يمنع أخذ دفعات وأرقام أمر آخر ويحصر اقتراح الصرف في مواد الأمر الحالي',()=>{
  const row=(kind,serial)=>({...order,kind,lines:[{item:'R',tracking:[{qty:'1',batch:'B',serials:[serial]}]}]});
  const first=row('stock-work-order','A'),second=row('stock-subcontract-order','B');
  const holds=trackingHolds([first,second],'R','WIP',undefined,undefined,first);
  const trace={history:[],batches:new Map([['B',{code:'B',item:'R',bins:new Map([['WIP',3000]])}]]),
    serials:new Map(['A','B','C'].map(code=>[code,{code,item:'R',location:'WIP',batch:'B'}]))};
  const suggest=(holds,qty=1000)=>suggestTracking(trace,{holds,product:{code:'R',hasBatchNo:true,hasSerialNo:true},
    day:end,type:'stock_issue',location:'WIP',method:'FIFO',qty});
  assert.deepEqual(suggest(holds).rows[0].serials,['A']);
  assert.equal(suggest(holds,2000).error,'shortage');
  const outside=trackingHolds([first,{...second,kind:'stock-production-hold',status:'stopped'}],'R','WIP');
  assert.equal(outside.batches.get('B'),2000);
  assert.deepEqual(suggest(outside).rows[0].serials,['C']);
});

test('تقريب الأثلاث يحفظ كامل المواد ويصف دفتر المخزون التصنيع والتعاقد',()=>{
  const share=(produced,action='receive')=>splitQuantity({qty:'3',produced,transferred:produced,returned:0},
    {qty:'2'},action,1000);
  assert.deepEqual([share(0),share(1),share(2)],[667,666,667]);
  assert.equal(share(2,'return'),666);
  const operation=purpose=>stockOperation({type:'stock_receipt',conversion:{purpose,voucher:'W'}},{},s=>s);
  assert.match(operation('manufacture'),/تصنيع/);
  assert.match(operation('subcontract'),/تعاقد/);
});

test('التصنيع المباشر يحجز المتبقي من المكونات الأولية المجمعة دون حجز مستودع وسيط',()=>{
  const parent={code:'P',item:'P',qty:'2',lines:[{item:'A',qty:'1',child:'C'},{item:'R',qty:'1'}]};
  const child={code:'C',item:'A',qty:'2',lines:[{item:'R',qty:'6'}]};
  assert.deepEqual(expandBom([parent,child],parent,4000),[{item:'R',qty:8000}]);
  const direct={...order,skipTransfer:true,wip:'',lines:[{...order.lines[0],transferred:'0'}],
    operations:order.operations.slice(1)};
  assert.deepEqual(productionPlan(direct,end),{inputs:[{item:'R',location:'MAIN',required:6000,reserved:6000}],output:3000});
  assert.deepEqual(productionPlan(direct,start),{inputs:[{item:'R',location:'MAIN',required:8000,reserved:8000}],output:4000});
  assert.deepEqual(productionPlan({...direct,status:'stopped'},end),{inputs:[],output:0});
});

test('الدفعات والأرقام المتاحة تستبعد ما كان محجوزًا للتصنيع يوم التقرير حتى بعد الإتمام',()=>{
  const item='R',location='WIP',tracking=[{qty:'1',batch:'B',serials:['A']}];
  const record={...order,kind:'stock-production-hold',status:'completed',operations:[
    {action:'transfer',date:sent,lines:[{tracking}]},{action:'receive',date:end,lines:[{tracking}]}]};
  const data={items:[{code:item}],stockRecords:[
    {kind:'stock-batch',item,code:'B',manufactured:start},
    {kind:'stock-bundle',item,code:'RECEIPT',ref:'IN',date:start,qty:2000,batch:'B',serials:['A','B']},
    record],materialMoves:[{item,location,date:start,type:'purchase',ref:'IN',qty:2000}]};
  const report=view=>traceRows(view,data,{from:start,to:sent}).rows;
  assert.equal(report('available-batches')[0].qty,1000);
  assert.deepEqual(report('available-serials').map(row=>row.serial),['B']);
  assert.equal(report('serial-status').find(row=>row.serial==='A').status,'reserved');
});
