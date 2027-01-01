import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { stockFixture,date,feed } from './fixtures/stock-api.mjs';

test('تقييد قواعد الشحن بدول الوجهة مع حفظ تقدير الشحنات السابقة',async t=>{
  await isolate(t);
  const {command,post,state}=await stockFixture('stock-country-rules');
  const rule=(...args)=>command('stock-shipping-rule',...args);
  const fixed={name:'خليجي',basis:'fixed',amount:9};
  for (const countries of [null,'SA',['ZZ'],['SA','SA'],['SA',''],['SA',{}]])
    await rule('GULF',0,{...fixed,countries},400);
  const saved=await rule('GULF',0,{...fixed,countries:['SA','AE']});
  assert.deepEqual(saved.countries,['AE','SA']);
  assert.deepEqual((await rule('GULF',1,fixed)).countries,saved.countries);
  await rule('US',0,{name:'أمريكا',basis:'net',bands:[{from:0,amount:12}],countries:['US']});
  await rule('ALL',0,{...fixed,name:'عام'});
  await command('stock-delivery-settings','settings',0,{carrier:'النقل',rule:'GULF'});
  await post({type:'purchase',ref:'BUY',party:'المورد',...feed,qty:5,price:10});
  await post({type:'sale',ref:'SO',product:'item',party:'العميل',...feed,qty:5,price:15});
  for (let i=1;i<=4;i++) await command('stock-packing','P'+i,0,{ref:'SO',qty:1,packages:1});
  const ship=(i,fields,status)=>command('stock-shipment','S'+i,0,
    {action:'submit',date,refs:['P'+i],destination:'المستودع',...fields},status);
  for (const destinationCountry of [undefined,'','ZZ','US',null,['SA']]) await ship(1,{destinationCountry},400);
  const first=await ship(1,{destinationCountry:'SA'});
  assert.equal(first.destinationCountry,'SA');
  assert.equal(first.shipping.amount,900);
  assert.equal(first.shipping.version,2);
  await ship(2,{rule:'US',destinationCountry:'AE'},400);
  assert.equal((await ship(2,{rule:'US',destinationCountry:'US'})).shipping.amount,1200);
  await ship(3,{rule:'ALL',destinationCountry:'ZZ'},400);
  assert.equal((await ship(3,{rule:'ALL'})).destinationCountry,undefined);
  const unrestricted=await rule('GULF',2,{...fixed,amount:7,countries:[]});
  assert.equal(unrestricted.countries,undefined);
  assert.equal((await ship(4,{})).shipping.amount,700);
  const original=(await state()).stockRecords.find(r=>r.kind==='stock-shipment' && r.code==='S1');
  assert.equal(original.destinationCountry,'SA');
  assert.deepEqual(original.shipping,first.shipping);
});
