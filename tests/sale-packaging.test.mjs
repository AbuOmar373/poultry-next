import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { stockFixture, start } from './fixtures/stock-api.mjs';
import { traysPerCarton } from '../public/packaging-rules.js';

const tray = {trayItem:'P01', location:'SILO'};
const box = {...tray, cartonItem:'BOX'};
const stock = (result, code) => result.inventory.find(i => i.code === code).locations.SILO / 1000;
const rule = {trayItem:'P01', trayUnit:'حزمة صغيرة', cartonItem:'BOX', cartonUnit:'صندوق كبير'};

async function setup(id) {
  const farm = await stockFixture(id);
  const {api, post} = farm;
  await api('items',{code:'BOX',name:'كرتون فارغ',unit:'كرتون',group:'packing'},201);
  const open = (item, qty) => post({type:'open_stock', ref:'O-'+item, date:start, item, location:'SILO',
    qty:String(qty), amount:String(qty)});
  return {...farm, open};
}

test('تعبئة فواتير البيع', async t => {
  await isolate(t);
  await t.test('البيع يرفض نقص الكرتون أو الطبق ويحفظ البيض ومواد التعبئة في معاملة واحدة', async () => {
    const {api, post, state, open} = await setup('pack-rollback');
    await post({type:'open_flock',date:start,ref:'F',code:'A',barn:'H01',count:'100',
      amount:'0',producing:'yes',lastDay:'2025-05-01'});
    await post({type:'open_egg',date:start,ref:'E',flock:'A',qty:'2000',amount:'200'});
    const sale = {type:'sale',ref:'SALE',party:'عميل',product:'eggs',eggItem:'POULTRY-EGGS',
      flock:'A',eggUom:'كرتون',qty:'1',price:'150'};
    await post(sale,400);
    await post({...sale,packaging:box},400);
    await open('P01',24);
    await post({...sale,packaging:box},400);
    assert.equal(stock(await state(),'P01'),24);
    await open('BOX',3);
    for (const packaging of [undefined,tray,{...box,trayItem:'F01'},{...box,cartonItem:'P01'},
      {...box,location:'MAIN'},{...box,location:'UNKNOWN'},{...box,qty:1}])
      await post({...sale,packaging},400);
    await post({...sale,packaging:box,qty:'0.5'},400);
    await post({...sale,packaging:box,qty:'3'},400);
    const before = await state();
    assert.equal(before.report.eggQty,2000);
    assert.equal(stock(before,'P01'),24);
    assert.equal(stock(before,'BOX'),3);
    assert(!before.events.some(e => e.ref === sale.ref));
    const request = {...sale,packaging:box,postedPackaging:[{item:'F01',qty:'1',location:'MAIN'}]};
    await post(request);
    assert.equal((await post(request)).alreadySaved,true);
    await post({...request,packaging:{...box,location:'MAIN'}},400);
    const sold = await state();
    assert.deepEqual([sold.report.eggQty,stock(sold,'P01'),stock(sold,'BOX')],[1640,12,2]);
    const event = sold.events.find(e => e.ref === 'SALE');
    assert.deepEqual(event.postedPackaging,[
      {item:'P01',location:'SILO',qty:'12'}, {item:'BOX',location:'SILO',qty:'1'},
    ]);
    assert.equal(sold.invoices.find(i=>i.ref==='SALE').total,15000);
    await api('void',{ref:'SALE',reason:'إلغاء البيع'});
    const restored = await state();
    assert.deepEqual([restored.report.eggQty,stock(restored,'P01'),stock(restored,'BOX')],[2000,24,3]);
  });

  await t.test('تعريف منتج آخر يحسب الأطباق من معاملاته ويحتفظ بنسب الفاتورة عند التصحيح',async () =>{
    const {api,post,state,open} = await setup('custom-packing');
    const item = {code:'OTHER',name:'منتج معبأ',unit:'حبة',group:'other',
      uoms:[{unit:rule.trayUnit,factor:'6'},{unit:rule.cartonUnit,factor:'48'}],salePackaging:rule};
    for (const bad of [
      {salePackaging:{...rule,trayItem:'OTHER'}}, {salePackaging:{...rule,cartonItem:'F01'}},
      {salePackaging:{...rule,cartonUnit:'طبق'}}, {salePackaging:{...rule,trayItem:'BOX'}},
      {uoms:[item.uoms[0],{unit:rule.cartonUnit,factor:'47'}]},
    ]) await api('items',{...item,...bad},400);
    await api('items',item,201);
    await open(item.code,300);
    await open('P01',20);
    await open('BOX',4);
    const sale = {type:'sale',ref:'B',party:'عميل',item:item.code,product:'item',location:'SILO',
      qty:'1',price:'40',uom:rule.cartonUnit,packaging:box};
    await post(sale);
    const changed = {...item,originalCode:item.code,uoms:[item.uoms[0],{unit:rule.cartonUnit,factor:'60'}]};
    await api('items',changed);
    await post({...sale,ref:'C',uom:'حبة',packaging:tray},400);
    const sold = await state();
    assert.deepEqual(['OTHER','P01','BOX'].map(code=>stock(sold,code)),[252,12,3]);
    const edit = {ref:'B',version:sold.documentEdits.B.version,reason:'تصحيح عدد الكراتين'};
    await api('audit/edit',{...edit,changes:{qty:'3'}},400);
    await api('audit/edit',{...edit,changes:{qty:'2'}});
    const revised = await state();
    assert.deepEqual(['OTHER','P01','BOX'].map(code=>stock(revised,code)),[204,4,2]);
    assert.equal(revised.events.find(e=>e.ref==='B').postedPackaging[0].qty,'16');
    await post({...sale,ref:'NEXT',qty:'1'},400);
  });
});

test('لا يُقرّب عدد الأطباق عند حساب النسبة بين وحدتي البيع',()=>{
  assert.equal(traysPerCarton({factor:'0.5'},{factor:'6'}),12);
  assert.equal(traysPerCarton({factor:'3'},{factor:'12',ratio:'119999999999/10000000000'}),undefined);
  assert.equal(traysPerCarton({factor:'6'},{factor:'6'}),undefined);
});
