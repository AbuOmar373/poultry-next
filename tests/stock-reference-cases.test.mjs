import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { runMigrations } from '../lib/database.mjs';
import { stockFixture,feed,start } from './fixtures/stock-api.mjs';

// Numerical cases from the local ERPNext stock/doctype/item_standard_cost
// tests. Dates are fixed, amounts in the assertion table are major units.
// These run against the same tenant store as the NestJS HTTP contracts.
test('مطابقة القيم المرجعية لتقييم الاستلام وتغيير المعيار وعكسه وإعادة ترتيب الحركات',async t=>{
  await isolate(t);
  const {api,post,command,state}=await stockFixture('stock-reference-cases');
  await api('accounting/professional',{kind:'company',code:'company',version:0,
    values:{name:'المزرعة',abbr:'STD',valuationMethod:'Standard Cost'}});
  const kind='stock-standard-cost';
  const cost=(id,rate,date)=>command(kind,id,0,{date,action:'submit',item:feed.item,rate});
  const receive=(ref,date,qty,price)=>post({type:'stock_receipt',ref,date,...feed,qty,amount:qty*price});
  const balances=async()=>(await state()).materialMoves.map(m=>[m.balance/1000,m.balanceValue/100]);
  await cost('INITIAL',100,start);
  await t.test('test_receipt_valued_at_standard',async()=>{
    await receive('IN','2025-01-06',10,150);
    const [move]=(await state()).materialMoves;
    assert.equal(move.standardRate/100,100);
    assert.equal(move.acquisitionValue/100,1500);
    assert.deepEqual(await balances(),[[10,1000]]);
  });
  await t.test('test_rate_change_revalues_on_hand_stock',async()=>{
    await cost('NEW',130,'2025-01-11');
    assert.deepEqual(await balances(),[[10,1000],[10,1300]]);
  });
  await t.test('test_cancel_reverses_revaluation',async()=>{
    await command(kind,'NEW',1,{action:'cancel',reason:'تصحيح'});
    assert.deepEqual(await balances(),[[10,1000]]);
  });
  await t.test('test_backdated_entry_fast_qty_repost',async()=>{
    await receive('SECOND','2025-01-09',5,100);
    await receive('EARLY','2025-01-04',20,100);
    assert.deepEqual(await balances(),[[20,2000],[30,3000],[35,3500]]);
  });
});

// manufacturing/doctype/bom/test_bom.py and stock/doctype/stock_entry/test_stock_entry.py
test('test_exploded_items_cover_sub_assembly_process_loss',async t=>{
  await isolate(t);
  await runMigrations();
  const {post,command,state}=await stockFixture('exploded-process-loss');
  const [part,item]=(await state()).inventory.filter(i=>i.code!==feed.item).map(i=>i.code);
  await post({...feed,date:start,type:'stock_receipt',ref:'RAW',qty:2,amount:200});
  const bom={action:'submit',date:start,qty:1};
  await command('stock-bom','CHILD',0,{...bom,item:part,lossPercent:20,lines:[{item:feed.item,qty:1}]});
  await command('stock-bom','PARENT',0,{...bom,item,lines:[{item:part,qty:1,child:'CHILD'}]});
  const plan={action:'submit',date:start,qty:1,source:'MAIN',target:'SILO',skipTransfer:true,
    bom:'PARENT',multiLevel:true,reserve:true};
  const order=await command('stock-work-order','WO',0,plan);
  assert.deepEqual(order.lines.map(l=>[l.item,l.qty]),[[feed.item,'1.25']]);
  await command('stock-work-order','WO',1,{action:'receive',date:start,qty:1});
  const after=await state();
  assert.equal(after.inventory.find(i=>i.code===feed.item).qty,750);
  assert.equal(after.inventory.find(i=>i.code===item).value,12500);
});

test('test_manufacture_entry_with_manual_secondary_item',async t=>{
  await isolate(t);
  await runMigrations();
  const {post,command,state}=await stockFixture('manual-secondary-price');
  const [item,other]=(await state()).inventory.filter(i=>i.code!==feed.item).map(i=>i.code);
  await post({...feed,date:start,type:'stock_receipt',ref:'RAW',qty:10,amount:1000});
  await command('stock-bom','B',0,{action:'submit',date:start,qty:1,item,lines:[{item:feed.item,qty:10}],
    secondary:[{type:'by-product',item:other,qty:2,valuation:'manual',rate:60}]});
  const order=(version,values,status)=>command('stock-work-order','WO',version,values,status);
  await order(0,{action:'submit',date:start,qty:1,bom:'B',source:'MAIN',target:'SILO',skipTransfer:true});
  const receive={action:'receive',date:start,qty:1};
  const values=async()=>{
    const {inventory}=await state();
    return [item,other].map(id=>inventory.find(i=>i.code===id).value/100);
  };
  const original=await order(1,receive);
  assert.deepEqual(await values(),[880,120]);
  await order(2,{action:'reverse',ref:original.operations[0].ref,reason:'تعديل السعر'});
  await order(3,{...receive,secondary:[{item:other,rate:600}]},400);
  assert.deepEqual(await values(),[0,0]);
  const changed=await order(3,{...receive,secondary:[{item:other,rate:100}]});
  assert.equal(changed.operations.at(-1).secondary[0].rate,'100');
  assert.deepEqual(await values(),[800,200]);
});
