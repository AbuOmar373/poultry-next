import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { date,feed,start,stockFixture } from './fixtures/stock-api.mjs';
import { stockPriceLists,stockPriceQuote } from '../public/stock-pricing.js';

const purchase={type:'purchase',party:'المورد',ref:'IN',...feed,qty:40};
const sale={type:'sale',product:'item',party:'العميل',ref:'OUT',...feed,qty:1};
const rate={item:feed.item,list:'Retail',buying:false,rate:'10.25',from:start,to:date};
const buy={...rate,buying:true,rate:'7.5'};
const row=(r,code='A')=>({unit:'kg',currency:'SAR',...r,code,version:1,kind:'stock-price'});
const at=(state,patch)=>stockPriceQuote(state,{...sale,date,...patch});

test('الاقتباس حسب الاتجاه والتاريخ والطرف والقائمة المحددة قبل اختيار السعر',()=>{
  const data={items:[{code:feed.item,unit:'kg'}],stockRecords:[
    row(rate),row({...rate,list:'Club',rate:'9'},'B'),row({...rate,party:'Local',rate:'9.25'},'C'),
    row({...rate,party:'Other',rate:'8'},'D'),row(buy,'E'),row({...rate,list:'Old',disabled:true},'F'),
    row({...rate,currency:'KWD',list:'KWD'},'G'),
  ]};
  assert.deepEqual(stockPriceLists(data,'sale'),['Club','Retail']);
  assert.deepEqual(stockPriceLists(data,'purchase'),['Retail']);
  assert.equal(at(data),undefined);
  assert.equal(at(data,{priceList:' retail '}).rate,'10.25');
  assert.equal(at(data,{party:'Local'}).code,'C');
  assert.equal(at(data,{party:'Local',priceList:'Club'}).code,'B');
  assert.equal(at(data,{type:'purchase'}).rate,'7.5');
  data.items[0].itemDefaults=[{company:'company',priceList:'Club'}];
  assert.equal(at(data).code,'B');
  assert.equal(at(data,{party:'Local'}).code,'C');
  assert.equal(at(data,{date:'2025-01-11'}),undefined);
  assert.equal(at(data,{date:'2024-12-31'}),undefined);
  assert.equal(at(data,{date:start}).code,'B');
});

test('تحويل سعر القائمة بمعامل دقيق أو معادلة كمية ثم بسعر عملة الفاتورة',()=>{
  const data={items:[{code:feed.item,unit:'kg',uoms:[
    {unit:'oz',ratio:'1/3',factor:'0.333333333'},{unit:'Box',factor:'12'},
  ]}],stockRecords:[row(rate)],fx:{rates:[
    {date,ref:'USD',currency:'USD',purpose:'sell',fxRate:'3.75'},
    {date,ref:'BUY',currency:'USD',purpose:'buy',fxRate:'3.75'},
  ]}};
  assert.equal(at(data,{uom:'oz'}).rate,'3.4167');
  assert.equal(at(data,{uom:'Box'}).rate,'123');
  assert.equal(at(data,{uom:'oz',invoiceRateRef:'USD'}).rate,'0.9111');
  assert.equal(at(data,{uom:'Box',invoiceRateRef:'USD'}).currency,'USD');
  assert.equal(at(data,{uom:'unknown'}),undefined);
  assert.equal(at(data,{invoiceRateRef:'BUY'}),undefined);
  assert.equal(at(data,{date:start,invoiceRateRef:'USD'}),undefined);
  const thermal={items:[{code:feed.item,unit:'K'}],stockRecords:[row({...rate,unit:'kelvin',rate:'1'})],
    units:['kelvin','celsius'].map((code,i)=>({code,name:i?'C':'K',categoryCode:'temperature',enabled:true}))};
  assert.equal(at(thermal,{uom:'C',qty:100}).rate,'3.7315');
});

test('الترحيل الآلي للأسعار على مستوى المزرعة والفاتورة والبند',async t=>{
  await isolate(t);
  await t.test('سعر بيع البيض حسب العبوة مع بقاء الصرف من القطيع',async()=>{
    const {post,command,state}=await stockFixture('flock-selling-price');
    await post({type:'open_flock',date:start,ref:'F',code:'A',barn:'H01',count:'100',
      amount:'0',producing:'yes',lastDay:'2025-05-01'});
    await post({type:'open_egg',date:start,ref:'E',flock:'A',qty:'200',amount:'20'});
    const item='POULTRY-EGGS';
    await command('stock-price','EGG',0,{...rate,item,rate:'0.50'});
    await command('stock-price','PUR',0,{...buy,item},400);
    await command('stock-product','KIT',0,{name:'حزمة',lines:[{item,qty:1}]},400);
    await post({type:'open_stock',date:start,ref:'TRAYS',item:'P01',location:'MAIN',qty:'2',amount:'2'});
    await post({type:'sale',ref:'TRAY',party:'عميل',product:'eggs',eggItem:item,flock:'A',eggUom:'طبق',
      qty:'2',priceList:rate.list,packaging:{trayItem:'P01',location:'MAIN'}});
    const data=await state();
    assert.equal(data.events.find(e=>e.ref==='TRAY').postedPrice.rate,'15');
    assert.equal(data.invoices.find(e=>e.ref==='TRAY').total,3000);
    assert.equal(data.report.eggQty,140);
  });
  await t.test('فرض المراجعة والتثبيت وتطبيق الخصم دون تغيير الأسعار اليدوية',applyLists);
  await t.test('العملات وسعر حزمة افتراضية وتعارض سعر المسودة عند الاعتماد المجمع',applyDrafts);
});

async function applyLists(){
  const {command,post,api,state,staff}=await stockFixture('auto-pricing');
  const save=(id,values,version=0,status=200)=>command('stock-price',id,version,values,status);
  const find=async ref=>(await state()).events.find(e=>e.ref===ref);
  const master=(await state()).items.find(i=>i.code===feed.item);
  await api('items',{...master,originalCode:master.code,uoms:[{unit:'كيس',factor:'2.5'}],
    itemDefaults:[{company:'company',priceList:'Retail'}]});
  await save('BUY',buy);
  await save('BASE',rate);
  await save('NEGOTIATED',{...rate,party:'العميل الخاص',rate:'8'});
  await save('DUPLICATE',{...rate,party:'العميل الخاص',rate:'7'},0,400);
  await save('OTHER',{...rate,list:'Special',rate:'12'});
  const preview=await state();
  const p=at(preview,{uom:'كيس'});
  assert.equal(p.rate,'25.625');
  // Ignore unrelated egg fields on a purchase. Only the posted item and
  // its actual UOM may influence the quotation.
  await post({...purchase,ref:'BAD-UNIT',eggUom:'كيس',priceList:'Retail',price:'18.75'},400);
  await post(purchase);
  const receipt=await find(purchase.ref);
  assert.equal(receipt.price,buy.rate);
  assert.equal(receipt.postedPrice.code,'BUY');
  const sold={...sale,uom:'كيس',price:p.rate,priceRevision:p.revision};
  await post(sold);
  assert.deepEqual((await find(sale.ref)).postedPrice,p);
  await post({...sale,ref:'WRONG',uom:'كيس',price:30,priceRevision:p.revision},400);
  await post({...sale,ref:'STALE',priceRevision:'bad'},400);
  await post({...sale,ref:'SPOOF',postedPrice:p},400);
  await post({...sale,ref:'MISSING',priceList:'Missing',price:3},400);
  await post({...sale,ref:'NEG',party:'العميل الخاص'});
  assert.equal((await find('NEG')).price,'8');
  await post({...sale,ref:'OVERRIDE',priceList:'Retail',price:9,priceRevision:'manual'});
  assert.equal((await find('OVERRIDE')).price,'9');
  const {documentEdits}=await state();
  assert(!documentEdits.OUT.fields.includes('date'));
  assert(!documentEdits.OUT.fields.includes('price'));
  assert(documentEdits.OUT.fields.includes('qty'));
  assert(documentEdits.OVERRIDE.fields.includes('price'));
  await api('audit/edit',{ref:'OUT',version:documentEdits.OUT.version,reason:'تصحيح',changes:{price:'6'}},400);
  await post({...sale,ref:'LEGACY',price:11});
  assert.equal((await find('LEGACY')).price,'11');
  const invoice={type:'sale',ref:'MIXED',party:'العميل',priceList:'Special',lines:[
    {...feed,qty:1,discountRate:'10'}, {...feed,qty:2,priceList:'Retail'},
  ]};
  await post(invoice);
  const lines=(await find('MIXED')).lines;
  assert.deepEqual(lines.map(r=>r.postedPrice.code),['OTHER','BASE']);
  assert.deepEqual(lines.map(r=>r.price),['10.8','10.25']);
  assert.equal(lines[0].listRate,'12');
  await post({...invoice,ref:'BLOCKED',lines:[invoice.lines[0],{...invoice.lines[1],priceRevision:'bad'}]},400);
  assert.equal(await find('BLOCKED'),undefined);
  await save('BASE',{...rate,rate:'11'},1);
  await post({...sold,ref:'STALE-ROW'},400);
  assert.equal((await post(sold)).alreadySaved,true);
  assert.equal((await post(invoice)).alreadySaved,true);
  assert.equal((await find(sale.ref)).price,'25.625');
  await save('BUY',{disabled:true},1);
  assert.equal((await post(purchase)).alreadySaved,true);
  await post({...purchase,ref:'NO-BUY'},400);
  await staff('warehouse');
  const wh=await state('warehouse');
  assert(!wh.stockRecords.some(r=>r.kind==='stock-price'));
  assert.equal(wh.events.find(e=>e.ref===purchase.ref).postedPrice,undefined);
  await post({...purchase,ref:'PRIVATE',priceList:'Retail'},403,'warehouse');
}

async function applyDrafts(){
  const {command,post,api,state}=await stockFixture('price-drafts');
  await post({...purchase,price:5});
  await post({type:'fx_account',date:start,ref:'USD',currency:'USD',precision:2,fxName:'Dollar'});
  await post({type:'fx_rate',date:start,ref:'FX',currency:'USD',purpose:'market',fxRate:'3.75'});
  await command('stock-price','R',0,rate);
  await command('stock-product','BOX',0,{name:'مجموعة',lines:[{item:feed.item,qty:2}]});
  await command('stock-price','BOX-IN',0,{...buy,item:'BOX'},400);
  await command('stock-price','BOX-OUT',0,{...rate,item:'BOX',rate:50});
  const before=await state();
  assert.equal(at(before,{item:'BOX'}).rate,'50');
  const fx=at(before,{invoiceRateRef:'FX'});
  assert.equal(fx.rate,'2.7333');
  await post({...sale,invoiceRateRef:'FX',priceRevision:fx.revision});
  assert.equal((await state()).events.find(e=>e.ref===sale.ref).postedPrice.currency,'USD');
  const event={type:'sale',ref:'D1',date,party:'العميل',priceList:'Retail',
    lines:[{...feed,qty:1,price:rate.rate,priceRevision:at(before).revision}]};
  const route='accounting/sales-draft';
  await api(route,{action:'save',version:0,event},201);
  const draft=(await state()).salesDrafts.find(r=>r.ref===event.ref);
  assert.equal(draft.lines[0].priceRevision,at(before).revision);
  await api(route,{action:'save',version:0,event:{...event,ref:'D2'}},201);
  const valid=(await state()).salesDrafts.find(r=>r.ref==='D2');
  await api(route,{action:'submit',drafts:[{originalRef:valid.ref,version:valid.version}]});
  assert.equal((await state()).events.find(e=>e.ref==='D2').lines[0].postedPrice.code,'R');
  await command('stock-price','R',1,{...rate,rate:'15'});
  await api(route,{action:'submit',drafts:[{originalRef:draft.ref,version:draft.version}]},400);
  assert((await state()).salesDrafts.some(r=>r.ref===event.ref));
}
