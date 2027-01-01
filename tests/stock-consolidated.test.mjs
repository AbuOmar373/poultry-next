import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {runMigrations} from '../lib/database.mjs';
import {stockFixture,feed,date,start} from './fixtures/stock-api.mjs';

const receipt='stock-purchase-receipt',delivery='stock-delivery-note';
const issue=(qty,price,party='الشركة')=>({action:'submit',date,party,lines:[{...feed,qty,price}]});
const bill=(ref,lines,additional,day=date)=>({action:'bill',date:day,ref,lines,additional});
const line=(qty,index=0,fields)=>({index,qty,...fields});
const source=(code,version,lines)=>({code,version,lines});
const cancel=(ref,additional)=>({action:'cancel-bill',reason:'إعادة الإصدار',ref,additional});
const returned=qty=>({action:'return',ref:'RT',date,lines:[line(qty)]});
async function setup(t,tenant,kind=receipt) {
  await isolate(t);
  await runMigrations();
  const api=await stockFixture(tenant);
  const command=(...args)=>api.command(kind,...args);
  const record=(state,code)=>state.stockRecords.find(r=>r.kind===kind && r.code===code);
  return {...api,command,record};
}

test('فاتورة مورّد واحدة تجمع عدة إشعارات مع ضرائب وأسعار وكميات مستقلة وتحمي الإلغاء الجماعي',async t=>{
  const {api,state,command,record,staff}=await setup(t,'group-receipts');
  const first=issue(5,7);
  first.lines.push({...feed,qty:1,price:9,location:'SILO'});
  const a=await command('A',0,first);
  const b=await command('B',0,issue(4,6));
  await command('C',0,issue(1,3));
  await command('B',1,returned(1));
  const before=await state();
  const purchase={...bill('PI1',[line(1,1,{taxRate:15}),line(2)],[source('B',2,[line(3,0,{price:8})])]),
    supplierBill:'SUP1',dueDate:'2025-02-20'};
  await staff('warehouse');
  await command('A',1,purchase,403,'warehouse');
  await command('A',1,purchase);
  const combined=await state();
  assert.equal(combined.invoices.length,1);
  const invoice=combined.invoices[0];
  assert.equal(invoice.total,4835);
  assert.equal(invoice.tax,135);
  assert.equal(invoice.dueDate,purchase.dueDate);
  assert.equal(combined.balances.PN1-before.balances.PN1,600);
  assert.equal(combined.balances.GRNI,-2400);
  assert.deepEqual(combined.materialMoves,before.materialMoves);
  const mapping=combined.events.find(e=>e.ref==='PI1').postedStockBilling;
  assert.deepEqual(mapping.sourceCodes,['A','A','B']);
  assert.deepEqual(mapping.sources,[a.lines[1].ref,a.lines[0].ref,b.lines[0].ref]);
  const partial=record(combined,'A'),complete=record(combined,'B');
  assert.equal(partial.status,'partial');
  assert.equal(complete.status,'billed');
  assert.deepEqual(partial.lines.map(l=>l.billed),['2','1']);
  assert.equal(complete.invoices[0].lines[0].lineNo,3);
  assert.deepEqual(complete.invoices[0].notes,['A','B']);
  assert.equal(complete.invoices[0].supplierBill,purchase.supplierBill);
  await api('void',{ref:'PI1',reason:'إلغاء'},400);
  await command('A',2,cancel('PI1'),400);
  await command('A',2,cancel('PI1',[source('C',1)]),400);
  await command('B',3,cancel('PI1',[source('A',1)]),409);
  await command('A',2,bill('PI2',[line(3)]));
  await command('B',3,cancel('PI1',[source('A',2)]),409);
  await command('B',3,cancel('PI1',[source('A',3)]));
  const result=await state();
  assert.deepEqual(result.invoices.map(r=>r.ref),['PI2']);
  assert.deepEqual(record(result,'A').lines.map(l=>l.billed),['3','0']);
  assert.equal(record(result,'B').lines[0].billed,'0');
  assert.equal(record(result,'B').lines[0].returned,'1');
  assert.equal(record(result,'C').version,1);
  assert.deepEqual(result.materialMoves,before.materialMoves);
  assert.equal(result.balances.GRNI,before.balances.GRNI+2100);
  for (const id of ['A','B']) assert.equal(record(result,id).invoices[0].cancelled,true);
});

test('تمنع الفوترة المشتركة خلط الأطراف والأنواع والتواريخ وتكرار المصدر وتراجع صلاحية سطر واحد كامل العملية',async t=>{
  const {state,command,record}=await setup(t,'group-guards');
  await command('A',0,{...issue(2,5),date:start});
  await command('B',0,issue(2,5));
  await command('C',0,issue(2,5,'شركة ثانية'));
  await command('D',0,{...issue(2,5),action:'draft'});
  await command('E',0,issue(2,5));
  await command('E',1,{action:'cancel',reason:'خطأ'});
  const b=source('B',1,[line(1)]);
  for (const extra of [[],[source('A',1,[line(1)])],[source('C',1,[line(1)])],[{...b,kind:delivery}],
    [source('D',1,[line(1)])],[source('E',2,[line(1)])],[b,b],[{...b,lines:[]}],[{...b,lines:[line(1),line(1)]}],
    [source('B',1,[line(3)])],[source('B',1,[line(1,1)])],[source('B',1,[line(1,0,{rejected:true})])]]) {
    await command('A',1,bill('PI',[line(2)],extra),400);
  }
  await command('A',1,bill('PI',[line(2)],[b],start),400);
  await command('A',1,bill('PI',[line(2)],[{...b,version:3}]),409);
  await command('A',1,{...returned(1),additional:[b]},400);
  const clean=await state();
  assert.equal(clean.invoices.length,0);
  assert.equal(record(clean,'A').version,1);
  assert.equal(record(clean,'B').version,1);
  await command('A',1,bill('PI',[line(2)],[b],'2025-02-01'));
  const jan=await state();
  for (const id of ['A','B']) {
    assert.equal(record(jan,id).futureActivity,true);
    assert.equal(record(jan,id).version,0);
    assert.equal(record(jan,id).invoices.length,0);
    assert.equal(record(jan,id).status,'unbilled');
  }
});

test('إرجاع سطر فاتورة تسليم مجمّعة يخضع لتتبع وتكلفة إشارته الأصلية ثم يمنع إلغاء الفاتورة',async t=>{
  const {api,state,command,record,post}=await setup(t,'group-sales',delivery);
  const item=(await state()).items.find(i=>i.code===feed.item);
  await api('items',{...item,originalCode:feed.item,hasSerialNo:true});
  const tracked=(qty,price,serials)=>({...feed,qty,price,tracking:[{serials}]});
  await post({date:start,ref:'IN',type:'purchase',party:'مصنع',...tracked(5,3,'A B C D E')});
  const a=await command('A',0,{...issue(2,8),lines:[tracked(2,8,'A B')]});
  const b=await command('B',0,{...issue(3,9),lines:[tracked(3,9,'C D E')]});
  const before=await state();
  await command('A',1,bill('SI',[line(1)],[source('B',1,[line(2,0,{taxRate:15})])]));
  const combined=await state();
  assert.equal(combined.invoices.find(i=>i.ref==='SI').total,2870);
  assert.equal(combined.balances['518'],before.balances['518']);
  assert.deepEqual(combined.materialMoves,before.materialMoves);
  const credit={type:'return_item',lineNo:2,ref:'CN',invoice:'SI',qty:1,note:'تالف'};
  await post({...credit,tracking:[{serials:'A'}]},400);
  await post({...credit,tracking:[{serials:'E'}]});
  await command('A',2,cancel('SI',[source('B',2)]),400);
  const final=await state();
  assert.equal(final.materialMoves.at(-1).originNote,b.lines[0].ref);
  assert.notEqual(final.materialMoves.at(-1).originNote,a.lines[0].ref);
  assert.equal(final.balances['518'],1200);
  for (const id of ['A','B']) assert.equal(record(final,id).version,2);
});

test('لا تُفوَّتر شحنة قيد الفحص مع استلام مقبول وتُحمى نتائج الفحص لكل مصدر',async t=>{
  const {api,state,command}=await setup(t,'group-inspection');
  const item=(await state()).items.find(i=>i.code===feed.item);
  await api('items',{...item,originalCode:feed.item,inspectionBeforePurchase:true});
  const inspect=(id,ref)=>api('inventory/document',{kind:'stock-quality',code:id,version:0,
    values:{ref,qty:2,result:'accepted',inspection:'مقبول'}});
  const a=await command('A',0,issue(2,5));
  const b=await command('B',0,issue(2,5));
  await inspect('Q1',a.lines[0].ref);
  const purchase=bill('PI',[line(2)],[source('B',1,[line(2)])]);
  await command('A',1,purchase,400);
  assert.equal((await state()).invoices.length,0);
  await inspect('Q2',b.lines[0].ref);
  await command('B',1,bill('PI',[line(2)],[source('A',1,[line(2)])]));
  for (const code of ['Q1','Q2']) await api('inventory/document',{kind:'stock-quality',code,version:1,
    values:{action:'cancel',reason:'تغيير'}},400);
});
