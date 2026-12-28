import assert from 'node:assert/strict';
import test from 'node:test';
import {paymentAccounts,partyBank,paymentBankHints} from '../app/accounts/_components/payments/bank-defaults.js';

const day='2025-01-16';
const company={isCompanyAccount:true,isDefault:true,cashAccount:'119',date:'2025-01-01'};
const data=()=>({
  accountingSettings:{version:0,cashAccount:'111'},
  chartOfAccounts:[{code:'111',cash:true},{code:'119',cash:true}],
  invoices:[{ref:'SAL',account:'212'}],bankDirectory:{accounts:[company]},
});
test('لا تتجاوز أولوية حساب الشركة اختيارات السند وطريقة الدفع وإعدادات المزرعة',()=>{
  const state=data();
  const cash=(source={},method={},action='new')=>paymentAccounts(state,'pay',source,method,action,day).cashAccount;
  assert.equal(cash(),'119');
  assert.equal(cash({cashAccount:'111'}),'111');
  assert.equal(cash({},{modeType:'bank',defaultAccount:'111'}),'111');
  assert.equal(cash({},{modeType:'cash'}),'111');
  for (const action of ['draft','amend','copy']) assert.equal(cash({},undefined,action),'111');
  state.accountingSettings.version=1;
  assert.equal(cash(),'111');
  state.accountingSettings.version=0;
  state.bankDirectory.accounts=[{...company,disabled:true}];
  assert.equal(cash(),'111');
  state.bankDirectory.accounts=[{...company,date:'2025-02-01'}];
  assert.equal(cash(),'111');
  state.bankDirectory.accounts=[company];
  state.chartOfAccounts[1].frozen=true;
  assert.equal(cash(),'111');
});

test('يتبع حساب العملة الافتراضي سعر السداد المناسب ولا يغير التحويل المحلي',()=>{
  const state=data();
  state.bankDirectory.accounts=[{...company,cashAccount:undefined,fxAccount:'USD'}];
  state.fx={accounts:[{date:company.date,ref:'USD',currency:'USD'}],rates:[
    {date:day,currency:'USD',purpose:'buy',ref:'BUY'},
    {date:day,currency:'USD',purpose:'sell',ref:'SELL'},
    {date:'2025-01-17',currency:'USD',purpose:'market',ref:'FUTURE'},
  ]};
  const choice=type=>paymentAccounts(state,type,{},null,'new',day);
  assert.equal(choice('pay').fxAccount,'USD');
  assert.equal(choice('pay').paymentRateRef,'BUY');
  assert.equal(choice('receive').paymentRateRef,'SELL');
  assert.equal(choice('transfer').fxAccount,undefined);
});

test('يعتمد البنك المقترح على هوية الطرف ونوعه ويعرض النهايات فقط',()=>{
  const state=data();
  const vendor={ref:'SUP',bank:'Bank',partyKey:'P1',party:'Vendor',accountTail:'1234',ibanTail:'2222',
    accountName:'A',partyType:'supplier',isDefault:true,date:company.date,accountNumber:'not-visible'};
  state.bankDirectory.accounts=[{...company,disabled:true},vendor,{...vendor,partyType:'customer',ref:'CU'},
    {...vendor,partyType:'employee',ref:'EM'}];
  const party={key:'P1',ref:'INV'};
  assert.equal(partyBank(state,'pay',party,'Translated',day).ref,'SUP');
  assert.equal(partyBank(state,'receive',party,'Translated',day).ref,'CU');
  assert.equal(partyBank(state,'pay',{...party,ref:'SAL'},'Translated',day).ref,'EM');
  assert.equal(partyBank(state,'pay',{key:'P2'},'Vendor',day),undefined);
  assert.equal(partyBank(state,'transfer',party,'Vendor',day),undefined);
  const hint={replaceChildren(){this.innerHTML='';}};
  const option={value:'119',selected:true};
  const form={elements:{type:{value:'pay'},party:{value:'Translated'},date:{value:day},
    cashAccount:{value:'119',options:[option]},toAccount:{value:'',options:[]}},querySelector:()=>hint};
  const render=paymentBankHints({state,tr:String,E:String,url:(view,q)=>view+'?'+new URLSearchParams(q)},form,'new');
  render({modeType:'bank'},party);
  assert.equal(option.disabled,true);
  assert.equal(form.elements.cashAccount.value,'');
  assert.match(hint.innerHTML,/baRef=SUP/);
  assert.match(hint.innerHTML,/1234.*2222/);
  assert(!hint.innerHTML.includes(vendor.accountNumber));
  render({modeType:'cash'},{key:'P2'});
  assert.equal(option.disabled,false);
  assert.equal(hint.innerHTML,'');
});
