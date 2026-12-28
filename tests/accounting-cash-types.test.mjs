import assert from 'node:assert/strict';
import test from 'node:test';
import {chart} from '../lib/engine.mjs';
import {cashTypes} from '../app/accounts/_components/reports/cash-types.js';

function classify(custom=[]) {
  const chartOfAccounts=chart(custom);
  const trial=chartOfAccounts.filter(a=>!a.isGroup).map(({code,group})=>({account:code,group}));
  return cashTypes({chartOfAccounts,trial});
}

test('يُصنّف دليل بيّاض الدفتري دون تكرار أرصدة المحافظ أو مجاميع الإهلاك',()=>{
  const types=classify();
  const expected={
    cash:['111','FX1'],
    receivable:['112'],payable:['211','212'],
    stock:['121','122','123','124','125'],
    fixed:['130','131','132','133','134','135','141','142'],
    equity:['301','302','303','SH1'],
    depreciation:['516'],
    income:['401','FX2','FX4'],expense:['514','FX3','FX5','LN2'],
    other:['139','149','501','113','213','AD1','AD2','BG1','LN1','WH1'],
  };
  for (const [type,codes] of Object.entries(expected))
    for (const code of codes) assert.equal(types.get(code),type,code);
});

test('يتبع التقرير نوع الحساب الفرعي ورمز الترحيل الثابت عند النقل وإعادة الترقيم والتعطيل',()=>{
  const types=classify([
    {code:'700',isGroup:true,group:'asset',accountType:'Stock'},
    {code:'701',group:'asset',parent:'700',cash:true,disabled:true},
    {code:'702',group:'asset',accountType:'Bank'},
    {code:'703',group:'asset',accountType:'Cash'},
    {code:'704',group:'asset',accountType:'Fixed Asset'},
    {code:'705',group:'asset',accountType:'Accumulated Depreciation'},
    {code:'706',group:'expense',accountType:'Depreciation'},
    {code:'707',group:'asset',accountType:'Receivable'},
    {code:'708',group:'liability',accountType:'Payable'},
    {code:'709',group:'asset',accountType:'Stock'},
    {code:'710',group:'equity'},
    {code:'711',group:'asset',number:'121',parent:'700'},
    {code:'121',number:'9121',parent:'700'},
    {code:'130',accountType:'Capital Work in Progress'},
  ]);
  assert.equal(types.has('700'),false);
  assert.deepEqual(Array.from({length:11},(_,i)=>types.get(String(i+701))),
    ['cash','cash','cash','fixed','other','depreciation','receivable','payable','stock','equity','other']);
  assert.equal(types.get('121'),'stock');
  assert.equal(types.get('130'),'other');
});
