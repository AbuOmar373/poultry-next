import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, normalizeEvent } from '../lib/engine.mjs';
import { movementKey } from '../public/stock-trace.js';
import { stockAtDate } from '../public/periodic-inventory.js';

const month = '2025-01', start = month+'-01', date = month+'-03';
const trays = {item:'TRAY',location:'PACK',qty:'12'};
const carton = {item:'BOX',location:'MAIN',qty:'1'};
const eggs = {product:'eggs',flock:'A',eggItem:'EGG',eggUom:'كرتون',pack:'360',qty:'1',stockQty:'360',
  price:'100',taxRate:'15',postedPackaging:[trays,carton]};
const sale = {type:'sale',ref:'S',date,party:'عميل'};
const opening = [
  {type:'open_flock',ref:'F',date:start,barn:'B',code:'A',count:'100',producing:'yes',lastDay:'2025-12-31',amount:'0'},
  {type:'open_egg',ref:'O',date:start,flock:'A',qty:'720',amount:'72'},
  {type:'open_stock',ref:'T',date:start,...trays,qty:'24',amount:'6'},
  {type:'open_stock',ref:'C',date:start,...carton,qty:'2',amount:'4'},
  {type:'open_stock',ref:'P',date:start,item:'PRODUCT',location:'MAIN',qty:'8',amount:'32'},
];
const farm = (...events) => ({
  start,events:[...opening,...events],barns:[{code:'B'}],locations:[{code:'PACK'},{code:'MAIN'}],
  items:[{code:'TRAY',name:'طبق',group:'packing'},{code:'BOX',name:'كرتون',group:'packing'},
    {code:'PRODUCT',name:'منتج',group:'other'},{code:'EGG',name:'بيض',group:'other'}],
});
const stock = (state,code) => state.inventory.find(row=>row.code===code);

test('صرف مواد تعبئة البيض يخفض الربح والمخزون دون تغيير البيع أو ضريبته ويزول بإلغاء الفاتورة',()=>{
  const posted = {...sale,...eggs};
  const normalized = normalizeEvent(posted);
  assert.equal(Object.hasOwn(normalized,'postedPackaging'),false);
  const plain = compute(farm({...posted,postedPackaging:undefined}),month);
  const data = farm(posted);
  const state = compute(data,month);
  assert.deepEqual(state.invoices,plain.invoices);
  assert.equal(state.balances['213'],-1500);
  assert.equal(state.report.eggQty,360);
  assert.equal(state.report.cogs,3600);
  assert.equal(state.report.itemCogs,500);
  assert.equal(state.report.result,plain.report.result-500);
  assert.equal(state.report.stockValue,plain.report.stockValue-500);
  assert.equal(state.balances['518'],500);
  assert.equal(state.balances['123'],500);
  assert.equal(stock(state,'TRAY').locations.PACK,12000);
  assert.equal(stock(state,'BOX').locations.MAIN,1000);
  const moves = state.materialMoves.filter(m=>m.ref===sale.ref);
  assert.deepEqual(moves.map(m=>[m.item,m.qty,m.value,m.stockQty,m.type,m.flock]),[
    ['TRAY',-12000,-300,'12','consume','A'],['BOX',-1000,-200,'1','consume','A'],
  ]);
  const product = data.items.find(item=>item.code==='EGG');
  product.salePackaging = {trayItem:'OTHER',trayUnit:'طبق'};
  assert.deepEqual(compute(data,month).materialMoves,state.materialMoves);
  assert.deepEqual(compute({...data,events:[...opening,normalized]},month).materialMoves,plain.materialMoves);
  const voided = compute(farm({...posted,voided:true}),month);
  const initial = compute(farm(),month);
  assert.deepEqual(voided.inventory,initial.inventory);
  assert.deepEqual(voided.balances,initial.balances);
  assert.deepEqual(voided.materialMoves,initial.materialMoves);
});

test('بنود الفاتورة لها حركات تعبئة مستقلة ويرد المرتجع المنتج بتكلفته فقط',()=>{
  const product = {product:'item',item:'PRODUCT',location:'MAIN',qty:'2',uom:'عبوة',factor:'2',stockQty:'4',
    price:'20',postedPackaging:[{...trays,qty:'2'},carton]};
  const mixed = {...sale,lines:[eggs,product]};
  assert.ok(normalizeEvent(mixed).lines.every(line=>!Object.hasOwn(line,'postedPackaging')));
  const back = {type:'return_item',ref:'R',invoice:'S',lineNo:2,date:month+'-04',qty:'1',note:'مرتجع'};
  const state = compute(farm(mixed,back),month);
  const movements = state.materialMoves.filter(m=>m.ref==='S');
  assert.equal(new Set(movements.map(movementKey)).size,5);
  assert.deepEqual(movements.filter(m=>m.packaging).map(m=>[m.saleLineNo,m.qty]),[
    [1,-12000],[1,-1000],[2,-2000],[2,-1000],
  ]);
  assert.equal(stock(state,'PRODUCT').qty,6000);
  assert.equal(stock(state,'TRAY').qty,10000);
  assert.equal(stock(state,'BOX').qty,0);
  assert.equal(state.balances['518'],800+750);
  assert.equal(state.balances['125'],2400);
  assert.deepEqual(state.materialMoves.filter(m=>m.ref==='R').map(m=>[m.item,m.qty,m.value]),[['PRODUCT',2000,800]]);
  const full = compute(farm(mixed,back,{...back,ref:'R2'}),month);
  assert.equal(full.balances['518'],750);
  assert.equal(stock(full,'PRODUCT').qty,8000);
  assert.equal(stock(full,'TRAY').qty,10000);
  assert.equal(stock(full,'BOX').qty,0);
  assert.throws(()=>compute(farm(mixed,{...back,lineNo:1}),month),/للإرجاع/);
});

test('لا يتجاوز صرف العبوات رصيد مستودعها ولا يقبل أجزاء أو كميات صفرية',()=>{
  for (const [change,reason] of [
    [{location:'MAIN'},/غير كاف/],[{qty:'25'},/غير كاف/],[{qty:'1.5'},/عشرية/],[{qty:'0'},/الكمية/],
  ]) {
    const event = {...sale,...eggs,postedPackaging:[carton,{...trays,...change}]};
    assert.throws(()=>compute(farm(event),month),reason);
  }
  assert.throws(()=>compute(farm({...sale,lines:[eggs,{...eggs,postedPackaging:[{...trays,qty:'13'}]}]}),month),/غير كاف/);
});

test('تتبع تكلفة التغليف طبقات التقييم وتظهر في تسوية الجرد الدوري',()=>{
  const receipt = {type:'purchase',ref:'NEW',date:month+'-02',party:'مورد',...carton,qty:'2',price:'6'};
  const event = {...sale,...eggs,postedPackaging:[carton]};
  for (const [valuationMethod,cost] of [['FIFO',200],['LIFO',600],['Moving Average',400]]) {
    const data = {...farm(receipt,event),professional:[{kind:'company',valuationMethod}]};
    const state = compute(data,month);
    assert.equal(state.balances['518'],cost);
    assert.equal(stock(state,'BOX').value,1600-cost);
    const periodic = compute({...data,accountingSettings:{periodicFrom:date}},month);
    assert.equal(stockAtDate(periodic,date,'123')[0].difference,-cost);
    assert.equal(periodic.balances['518'],cost);
    assert.deepEqual(periodic.inventory,state.inventory);
  }
});
