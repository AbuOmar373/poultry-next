import test from 'node:test';
import assert from 'node:assert/strict';
import { stockShippingRecord } from '../lib/stock-shipping.mjs';

const date='2025-01-10';
function shipment(extra={},net=1000) {
  const slip={kind:'stock-packing',date,ref:'SO',qty:1000,packages:1};
  const data={start:date,events:[{type:'sale',ref:'SO',party:'عميل'}],professional:[
    {...slip,code:'A',lineNo:151},{...slip,code:'B',lineNo:151},{...slip,code:'C',lineNo:152},
  ]};
  const move={type:'sale',date,ref:'SO',saleLineNo:1,bundle:'KIT'};
  const ledger=()=>({invoices:[{ref:'SO',lines:[{net}]}],materialMoves:[
    {...move,lineNo:151,qty:-2000,value:-300},{...move,lineNo:152,qty:-1000,value:-100},
  ]});
  return stockShippingRecord({kind:'stock-shipment',values:{date,action:'submit',carrier:'شركة',destination:'الرياض',
    refs:['A','B','C'],...extra}},data,null,ledger);
}

test('تُحفظ بيانات الشحنة الاختيارية وتُحسب قيمة البضائع من نصيب مكونات الحزمة',()=>{
  const details={pickupType:'pickup',shipmentType:'goods',incoterm:'DPU',pallets:true,contentDescription:'أعلاف'};
  const full=shipment({...details,valueOfGoods:99999});
  for (const [key,value] of Object.entries(details)) assert.equal(full[key],value);
  assert.equal(full.valueOfGoods,1000);
  assert.equal(shipment({refs:['A','B']}).valueOfGoods,750);
  assert.equal(shipment({refs:['A']}).valueOfGoods,375);
  assert.equal(shipment({},0).valueOfGoods,0);
  assert.equal(shipment({},null).valueOfGoods,undefined);
  assert.equal(shipment().shipmentType,undefined);
  assert.equal(shipment({pickupType:'self',shipmentType:'documents',pallets:false}).pallets,false);
});

test('تُرفض خيارات الشحن غير الصالحة والجمع بين التسليم بالفرع وموعد الاستلام',()=>{
  for (const extra of [{pickupType:'branch'},{shipmentType:'unknown'},{pallets:'yes'},{incoterm:'DAT'},
    {contentDescription:'a'.repeat(256)},{pickupType:'self',pickupDate:'2099-01-01',pickupFrom:'10:00',pickupTo:'13:00'}])
    assert.throws(()=>shipment(extra));
});
