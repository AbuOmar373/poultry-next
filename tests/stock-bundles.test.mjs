import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { stockFixture, start, feed, date } from './fixtures/stock-api.mjs';
import { compute } from '../lib/engine.mjs';
import { stockTrace } from '../public/stock-trace.js';
import { analyticsView } from '../public/accounting-analytics.js';
import { unpackedStock } from '../app/stock/_components/tools.js';

const kit = {name:'مجموعة الأعلاف',lines:[{item:'F01',qty:'1.5'},{item:'M01',qty:'1'}]};
const sale = {type:'sale',product:'item',item:'KIT',location:'MAIN',qty:2,price:25,party:'عميل',ref:'SELL'};
const credit = {type:'return_item',invoice:'SELL',qty:1,note:'مرتجع حزمة',ref:'RET'};
const inventory = (state,code)=>state.inventory.find(i=>i.code===code);

async function fixture(name) {
  const farm=await stockFixture(name);
  await farm.command('stock-product','KIT',0,kit);
  await farm.post({type:'purchase',date:start,ref:'FEED',...feed,qty:6,price:10,party:'المورد'});
  return farm;
}

test('بيع حزم المنتجات والمرتجعات', async t=>{
  await isolate(t);
  await t.test('يراجع صلاحية المكوّنات ويخصمها في معاملة واحدة دون إنشاء رصيد للأب',async()=>{
    const {api,post,state,command}=await fixture('stock-kit');
    await command('stock-product','F01',0,kit,400);
    await api('items',{code:'KIT',name:'صنف',unit:'عبوة',group:'medicine'},400);
    await post(sale,400);
    assert.equal(inventory(await state(),'F01').qty,6000);
    await post({type:'open_stock',date:start,ref:'MED',item:'M01',location:'MAIN',qty:3,amount:6});
    for (const invalid of [
      {qty:1.5},{expectedBundleVersion:'3'},{uom:'كجم'},{location:'SILO'},
      {postedBundle:{lines:[]}},{packaging:{trayItem:'M01',location:'MAIN'}},
    ]) await post({...sale,...invalid},400);
    await post({...sale,expectedBundleVersion:'1'});
    assert.equal((await post(sale)).alreadySaved,true);
    const posted=await state();
    assert.equal(inventory(posted,'F01').qty,3000);
    assert.equal(inventory(posted,'M01').qty,1000);
    assert.equal(inventory(posted,'KIT'),undefined);
    assert.equal(posted.report.itemCogs,3400);
    assert.equal(posted.balances['518'],3400);
    assert.equal(posted.report.itemSales,5000);
    assert.equal(posted.invoices.find(r=>r.ref==='SELL').balance,5000);
    assert.deepEqual(posted.materialMoves.filter(m=>m.bundle).map(m=>[m.item,m.qty,m.lineNo,m.saleLineNo]),
      [['F01',-3000,151,1],['M01',-2000,152,1]]);
    await command('stock-product','KIT',1,{...kit,lines:[{item:'M01',qty:2}]});
    await command('stock-product','KIT',2,{disabled:true});
    await post({...sale,ref:'OTHER'},400);
    await post({...credit,qty:0.5},400);
    await post(credit);
    const returned=await state();
    assert.equal(returned.report.itemCogs,1700);
    assert.equal(returned.report.itemSales,2500);
    assert.equal(inventory(returned,'F01').qty,4500);
    assert.equal(inventory(returned,'M01').qty,2000);
    await post({...credit,ref:'REMAIN'});
    await post({...credit,ref:'EXCESS'},400);
    assert.equal((await state()).balances['518'],0);
    for (const ref of ['REMAIN','RET','SELL']) await api('void',{ref,reason:'تصحيح'});
    const after=await state();
    assert.equal(inventory(after,'F01').qty,6000);
    assert.equal(inventory(after,'M01').qty,3000);
    assert.equal(after.materialMoves.filter(m=>m.bundle).length,0);
  });
  await t.test('تُطابق الحزم في الفواتير المتعددة رقم البند والدفعة والتسلسل حتى عند إرجاع جزء',async()=>{
    const {api,post,state,command}=await fixture('stock-kit-serial');
    const medicine=(await state()).items.find(i=>i.code==='M01');
    await api('items',{...medicine,originalCode:'M01',hasBatchNo:true,hasSerialNo:true});
    await command('stock-batch','MED',0,{item:'M01',manufactured:start});
    const tracked=serials=>[{item:'M01',batch:'MED',serials}];
    await post({type:'open_stock',date:start,ref:'MED',item:'M01',location:'MAIN',qty:3,amount:6,tracking:tracked('A B C')});
    const line={item:'KIT',location:'MAIN',qty:1,price:25};
    const invoice={type:'sale',ref:'SELL',party:'عميل',lines:[
      {...line,tracking:tracked('A')},{...line,qty:2},{...feed,qty:1,price:15},
    ]};
    await post(invoice,400);
    invoice.lines[1].tracking=tracked('B C');
    await post(invoice);
    const result=await state();
    assert.deepEqual(result.materialMoves.filter(m=>m.ref==='SELL').map(m=>m.lineNo),[151,152,251,252,3]);
    assert.equal(result.balances['518'],6100);
    await post({...credit,lineNo:2,tracking:tracked('A')},400);
    await post({...credit,lineNo:2,tracking:tracked('C')});
    const after=await state();
    assert.equal(after.balances['518'],4400);
    const trace=stockTrace(after.stockRecords,after.materialMoves);
    assert.equal(trace.serials.get('C').location,'MAIN');
    assert.equal(trace.serials.get('A').location,'');
    assert.equal(trace.batches.get('MED').qty,1000);
  });
  await t.test('التعديل يعيد حساب الوصفة الأصلية وتكلفة الوصول والحجوزات تحمي المتاح',async()=>{
    const {api,post,state,command,request}=await fixture('stock-kit-edits');
    await post({type:'open_stock',date:start,ref:'MED',item:'M01',location:'MAIN',qty:3,amount:6});
    await request('LOCK',0,{date,purpose:'issue',action:'submit',lines:[{...feed,qty:'4'}]});
    await request('LOCK',1,{action:'reserve'});
    await post(sale,400);
    await post({...sale,qty:1});
    await command('stock-product','KIT',1,{...kit,lines:[{item:'F01',qty:1}]});
    const edit = async(qty,status)=>api('audit/edit',{ref:'SELL',reason:'التثبت من الكمية',changes:{qty},
      version:(await state()).documentEdits.SELL.version},status);
    await edit('2',400);
    await request('LOCK',2,{action:'release'});
    await edit('1.5',400);
    await edit('2');
    const revised=await state();
    assert.equal(revised.balances['518'],3400);
    assert.equal(revised.events.find(e=>e.ref==='SELL').postedBundle.version,1);
    await command('stock-landed-cost','LCV',0,{action:'submit',date,method:'value',account:'519',amount:6,
      lines:[{ref:'FEED'}]});
    assert.equal((await state()).balances['518'],3700);
    await post(credit);
    const returned=await state();
    assert.equal(returned.balances['518'],1850);
    assert.equal(inventory(returned,'F01').value,4950);
  });
  await t.test('الشحن يعالج مكونات الحزمة كسعر بيع واحد لكل بند في الفاتورة',async()=>{
    const {post,command}=await fixture('stock-kit-parcel');
    await post({type:'open_stock',date:start,ref:'MED',item:'M01',location:'MAIN',qty:3,amount:6});
    await post({type:'sale',party:'العميل',ref:'SELL',lines:[{...feed,qty:1,price:12},
      {item:'KIT',location:'MAIN',qty:2,price:25}]});
    await command('stock-packing','A',0,{ref:'SELL',lineNo:251,qty:3,packages:1});
    await command('stock-packing','B',0,{ref:'SELL',lineNo:252,qty:2,packages:1});
    await command('stock-shipping-rule','NET',0,{name:'حسب صافي المبلغ',basis:'net',
      bands:[{from:50,to:51,amount:'4.5'}]});
    const shipment=await command('stock-shipment','BOX',0,{action:'submit',date,carrier:'نقل',destination:'الرياض',
      refs:['A','B'],rule:'NET'});
    assert.equal(shipment.shipping.value,5000);
    assert.equal(shipment.shipping.amount,450);
    await post({...credit,lineNo:2});
    await command('stock-trip','ROUTE',0,{action:'submit',date,driver:'السائق',vehicle:'123',refs:['BOX']});
    await command('stock-trip','ROUTE',1,{action:'dispatch',date},400);
    await command('stock-trip','ROUTE',1,{action:'cancel',date,reason:'مرتجع'});
    await command('stock-shipment','BOX',1,{action:'cancel',date,reason:'مرتجع'});
    await command('stock-packing','A',1,{action:'cancel',reason:'مرتجع'});
    await command('stock-packing','C',0,{ref:'SELL',lineNo:251,qty:3,packages:1},400);
    await command('stock-packing','C',0,{ref:'SELL',lineNo:251,qty:'1.5',packages:1});
  });
  await t.test('ترفض المسودة تغيّر الوصفة ثم تطبّق قائمة الأسعار على الحزمة عند الاعتماد فقط',async()=>{
    const {api,state,command}=await fixture('stock-kit-draft');
    const route='accounting/sales-draft';
    const event={type:'sale',date,ref:'DRAFT',party:'عميل',lines:[
      {item:'KIT',location:'MAIN',qty:2,expectedBundleVersion:1},
    ]};
    await command('stock-price','R',0,{item:'KIT',list:'Retail',buying:false,from:start,rate:'24.5'});
    await api(route,{action:'save',event,version:0},201);
    const [draft]=(await state()).salesDrafts;
    assert.equal(draft.lines[0].expectedBundleVersion,'1');
    await command('stock-product','KIT',1,{...kit,lines:[{item:'F01',qty:2}]});
    const update={originalRef:draft.ref,version:draft.version};
    await api(route,{action:'submit',drafts:[update]},400);
    const before=await state();
    assert.equal(before.salesDrafts.length,1);
    assert.equal(inventory(before,'F01').qty,6000);
    event.lines[0].expectedBundleVersion=2;
    await api(route,{action:'submit',event,...update},201);
    const result=await state();
    const [line]=result.events.find(e=>e.ref===event.ref).lines;
    assert.equal(line.postedPrice.code,'R');
    assert.equal(line.postedBundle.version,2);
    assert.equal(inventory(result,'F01').qty,2000);
    assert.equal(result.report.itemSales,4900);
  });
});

test('تكلفة مكوّن الحزمة عند إعادة تقييم المخزون تتبع طريقة الشركة وتُرد كاملة بآخر وحدة',()=>{
  const recipe={name:'حزمة',version:1,lines:[{item:feed.item,qty:'1',unit:'kg'}]};
  const events=[{type:'open_stock',date:start,ref:'A',...feed,qty:3,amount:10},
    {type:'purchase',date:start,ref:'B',...feed,qty:3,price:7,party:'البائع'},
    {...sale,date,qty:3,postedBundle:recipe}];
  const data={mode:'live',start,barns:[],items:[{code:feed.item,name:'علف',group:'feed',unit:'kg'}],locations:[{code:'MAIN'}]};
  for (const [valuationMethod,cost] of [['FIFO',1000],['LIFO',2100],['Moving Average',1550]]) {
    const replay=more=>compute({...data,events:[...events,...more],professional:[{kind:'company',valuationMethod}]},'2025-01');
    assert.equal(replay([]).balances['518'],cost);
    const returns=[1,2,3].map(i=>({...credit,date,ref:'R'+i}));
    const full=replay(returns);
    assert.equal(full.balances['518'],0);
    assert.equal(full.inventory[0].value,3100);
    assert.equal(full.report.itemSales,0);
  }
});

test('يعرض تقرير المبيعات صافي عدد الحزم وتكاليف المكونات عند إرجاع جزء في شهر لاحق',()=>{
  const items=[{code:'F01',name:'علف',group:'feed',unit:'kg'},{code:'M01',name:'دواء',group:'medicine',unit:'ml'}];
  const line={item:'KIT',location:'MAIN',qty:3,price:25,taxRate:10,postedBundle:{...kit,version:1}};
  const events=[
    {type:'open_stock',date:start,ref:'A',...feed,qty:6,amount:60},
    {type:'open_stock',date:start,ref:'B',item:'M01',location:'MAIN',qty:3,amount:6},
    {type:'sale',ref:'SELL',date,party:'العميل',lines:[{...feed,qty:1,price:12},line]},
    {...credit,lineNo:2,date:'2025-02-01'},
  ];
  const ledger=compute({mode:'live',start,items,events,barns:[],locations:[{code:'MAIN'}]},'2025-02');
  const report=from=>analyticsView({
    view:'item-sales',state:{...ledger,events,items},tr:key=>key,params:new URLSearchParams({from}),
    csv:(_name,_heads,rows)=>rows,
  },true);
  const both=report('2025-01');
  assert.deepEqual(both[0],['KIT · '+kit.name,1,2,'حزمة',50,5,55,34,16]);
  assert.deepEqual(both[1],['F01 · علف',1,1,'kg',12,0,12,10,2]);
  assert.deepEqual(report('2025-02')[0],['KIT · '+kit.name,0,-1,'حزمة',-25,-2.5,-27.5,-17,-8]);
});

test('تحسب شاشة التعبئة المتبقي من مكونات كل بند بعد المرتجعات وقوائم التعبئة الفعالة',()=>{
  const sold=(ref,lineNo)=>({ref,lineNo,type:'sale',qty:-3000});
  const returned=(invoice,lineNo)=>({invoice,lineNo,type:'return_item',qty:1000});
  const moves=[sold('MULTI',151),sold('MULTI',152),sold('MULTI',251),sold('QUICK'),sold('FULL',1),
    returned('MULTI',151),returned('QUICK',1),returned('FULL',1)];
  const slip={kind:'stock-packing',ref:'MULTI',lineNo:151,qty:500};
  const records=[slip,{...slip,qty:1000,cancelled:true},{...slip,ref:'FULL',lineNo:1,qty:2000}];
  assert.deepEqual([...unpackedStock(records,moves)],[
    ['["MULTI",151]',1500],['["MULTI",152]',3000],['["MULTI",251]',3000],['["QUICK",0]',2000],
  ]);
});
