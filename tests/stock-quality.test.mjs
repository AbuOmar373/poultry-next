import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectionFormula, qualityDecision, qualityValues, readingNumber } from '../public/stock-quality.js';
import { stockFixture, feed, start } from './fixtures/stock-api.mjs';
import { isolate } from './fixtures/isolate.mjs';

test('صيغ فحص الجودة تحسب المتوسط وتفصل القيم النصية عن العددية دون تنفيذ شيفرة',()=>{
  const evaluate=(formula,input)=>qualityDecision({formula},qualityValues({formula},input));
  assert.deepEqual(evaluate('mean == 0.15','٠٫١، 0.2'),{samples:[.1,.2],mean:.15,accepted:true});
  assert.equal(evaluate('0.35 < reading_1 < 0.50 and mean < 0.9','.40,1').accepted,true);
  assert.equal(evaluate('not (reading_1 > 0.35 and reading_1 < 0.50) or mean >= 1.0','.40').accepted,false);
  assert.equal(evaluate('reading_10 + reading_1 * 2 == 12','1,2,3,4,5,6,7,8,9,10').accepted,true);
  assert.equal(evaluate('(reading_1 + reading_2) / 2 <= (3 + 2)','6,5').accepted,false);
  assert.equal(evaluate("reading_value in ('Grade A', 'Grade B', 'Grade C')",'Grade A').accepted,true);
  assert.equal(evaluate("reading_value not in ('A','B')",'B').accepted,false);
  assert.equal(evaluate("reading_value == 'صاف، جيد'",'صاف، جيد').accepted,true);
  for(const source of ['mean','reading_11 < 5','alert(0)','mean.__proto__','mean < 2 or true',
    'mean < 1; doSomething()','1==1','mean < reading_value','reading_1 ==','not '.repeat(110)+'mean > 1'])
    assert.throws(()=>inspectionFormula(source),RangeError);
  for(const value of ['',null,NaN,'1e10','0x10','.','-.','1,2']) assert.throws(()=>readingNumber(value));
  assert.throws(()=>evaluate('reading_1 / reading_2 > 0','5,0'));
  assert.throws(()=>evaluate('mean < 1','1,,0'));
  assert.throws(()=>qualityDecision({manual:true},['OK']));
  assert.equal(qualityDecision({manual:true},['Checked'],'rejected').accepted,false);
});

test('عينة الفحص مرتبطة ببند الحركة وحزمته وقرارات المعايير وتفويض الفاحص',async t=>{
  await isolate(t);
  const {command,staff,post,state}=await stockFixture('stock-quality-sample');
  await staff('warehouse');
  const add=(type,code,values,status=200,as)=>command('stock-'+type,code,0,values,status,as);
  const cancel=(type,code,status=200)=>command('stock-'+type,code,1,{action:'cancel',reason:'تصحيح'},status);
  for (const name of ['TEMP','COLOR','PACK']) await add('quality-inspection-parameter',name,{name});
  const template={name:'قبول',item:'F01',criteria:[
    {parameter:'TEMP',formula:'mean >= 1 and reading_1 <= 5'},
    {parameter:'COLOR',formula:"reading_value in ('A', 'B')"},
    {parameter:'PACK',manual:true},
  ]};
  for (const criterion of [{manual:true,min:'0'},{formula:'mean > 0',expected:'A'},
    {manual:true,formula:'mean > 0'},{formula:'reading_20 == 0'},{manual:'yes'}])
    await add('quality-inspection-template','TMP',{...template,criteria:[{parameter:'TEMP',...criterion}]},400);
  await add('quality-inspection-template','TMP',template);
  await post({type:'purchase',ref:'PO',party:'مورد',...feed,qty:5,price:10});
  await post({type:'purchase',ref:'PO2',party:'مورد',...feed,qty:1,price:10});
  await add('batch','LOT',{item:'F01',manufactured:start});
  await add('bundle','B1',{ref:'PO',batch:'LOT',qty:2,serials:'S1 S2'});
  await add('bundle','B2',{ref:'PO2',batch:'LOT',qty:1,serials:'S3'});
  const readings=[{parameter:'TEMP',values:['1','3']},{parameter:'COLOR',value:'A'},
    {parameter:'PACK',value:'مغلق',decision:'accepted'}];
  const sample={qty:1,sampleSize:1,sampleBundle:'B1',serial:'S1',ref:'PO',template:'TMP',
    templateVersion:1,readings,result:'accepted',inspectedBy:'not-the-user',inspectionType:'outgoing'};
  for (const patch of [{sampleSize:0},{sampleSize:2},{sampleSize:.5},{sampleBundle:'B2',serial:'S3'},{serial:'S3'},
    {sampleBundle:''},{qty:3},{readings:[...readings.slice(0,2),{parameter:'PACK',value:'سليم'}]}])
    await add('quality','Q1',{...sample,...patch},400,'warehouse');
  const rejected=await add('quality','REJ',{...sample,readings:[
    {...readings[0],values:['6','3'],decision:'accepted'},...readings.slice(1)]});
  assert.equal(rejected.result,'rejected');
  await cancel('quality','REJ');
  const checked=await add('quality','Q1',sample,200,'warehouse');
  assert.equal(checked.inspectedBy,'warehouse');
  assert.equal(checked.inspectionType,'incoming');
  assert.equal(checked.result,'accepted');
  assert.equal(checked.sampleSize,1000);
  assert.equal(checked.batch,'LOT');
  assert.equal(checked.serial,'S1');
  assert.equal(checked.readings[0].mean,2);
  assert.equal(checked.readings[2].manual,true);
  await add('quality','Q2',sample,400);
  await add('quality','Q2',{...sample,qty:2,serial:'S2'},400);
  await add('quality','Q2',{...sample,serial:'S2'});
  await cancel('bundle','B1',400);
  const records=(await state('warehouse')).stockRecords;
  assert.equal(records.find(r=>r.code==='Q1').inspectedBy,'warehouse');
  await cancel('quality','Q1');
  await cancel('quality','Q2');
  await cancel('bundle','B1');
});
