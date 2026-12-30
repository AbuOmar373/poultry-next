import assert from 'node:assert/strict';
import test from 'node:test';
import { chart, FarmError } from '../lib/engine.mjs';
import { normalizeWithholdingCategory } from '../lib/withholding-categories.mjs';
import { categoryForParty, withholdingAccounts, withholdingQuote, withholdingRate } from '../public/withholding-categories.js';
import { applyPaymentCategory } from '../app/accounts/_components/payments/withholding.js';
import { paymentPayload } from '../app/accounts/_components/payments/editor.js';

const kind='tax-withholding-category';
const date='2026-06-01';
const rate={fromDate:'2026-01-01',toDate:'2026-12-31',rate:'10'};
const values={name:'استقطاع الموردين',account:'WH1',rates:[rate]};
const category=(fields={},data={})=>({kind,code:'W',...normalizeWithholdingCategory(
  {kind,code:'W',values:{...values,...fields}},{professional:[],...data})});
const quote=(record,fields={})=>withholdingQuote(record,{date,net:10000,gross:11500,...fields});

test('حساب الاستقطاع من دليل الشركة ويستبعد النقدية والمجموعات والحسابات المحمية والمجمّدة',()=>{
  const customAccounts=[{code:'700',group:'liability',isGroup:true,frozen:true},
    {code:'701',group:'liability',parent:'700'},{code:'702',group:'asset'},{code:'703',group:'liability'}];
  const accounts=withholdingAccounts(chart(customAccounts)).map(a=>a.code);
  for (const account of ['WH1','702','703']) {
    assert(accounts.includes(account));
    assert.equal(category({account},{customAccounts}).account,account);
  }
  for (const account of ['700','701','111','211','519','301','404','999']) {
    assert(!accounts.includes(account));
    assert.throws(()=>category({account},{customAccounts}),FarmError);
  }
  for (const fields of [{company:'مزرعة أخرى'},{accounts:[]},{basis:'wrong'},{disabled:'yes'},
    {roundOff:1},{rates:[]},{rates:[{...rate,rate:'100'}]},{rates:[{...rate,singleThreshold:'5.011'}]},
    {rates:[{...rate,singleThreshold:'5',cumulativeThreshold:'4'}]},
    {disableCumulativeThreshold:true,disableTransactionThreshold:true}])
    assert.throws(()=>category(fields),FarmError);
});

test('تطابق المجموعة والفترة حتى اليوم المشترك حسب ترتيب السطور وتمنع التداخل',()=>{
  const group='موردون';
  const record=category({rates:[{...rate,fromDate:date,rate:'5'},{...rate,toDate:date},{...rate,group,rate:'2'}]});
  assert.equal(withholdingRate(record,date,null).rate,'5');
  assert.equal(quote(record,{group}).tax,200);
  assert.equal(quote(record,{group:'غير متاح'}),undefined);
  assert.equal(quote(record,{date:'2026-02-31'}),undefined);
  assert.equal(quote(record,{date:'2027-01-01'}),undefined);
  assert.equal(quote({...record,disabled:true}),undefined);
  for (const rates of [[rate,rate],[{...rate,toDate:rate.fromDate}],[{...rate,group},{...rate,group:' '+group}],[{...rate,id:1}]])
    assert.throws(()=>category({rates}),FarmError);
});

test('يفصل الاستقطاع بين حد المعاملة والحد التراكمي ويعوّض الأساس السابق عند أول تجاوز',()=>{
  const rates=[{...rate,singleThreshold:'150',cumulativeThreshold:'200'}];
  const combined=category({rates});
  assert.equal(quote(combined).tax,0);
  assert.equal(quote(combined,{net:15000}).tax,1500);
  assert.equal(quote(combined,{prior:10000}).tax,2000);
  assert.equal(quote(combined,{prior:15000,priorTax:1500}).tax,1000);
  assert.equal(quote(combined,{ignoreThreshold:true}).tax,1000);
  const single=category({rates,disableCumulativeThreshold:true});
  assert.equal(single.rates[0].cumulativeThreshold,'0');
  assert.equal(quote(single,{prior:25000,priorTax:2500}).tax,0);
  const cumulative=category({rates,disableTransactionThreshold:true});
  assert.equal(cumulative.rates[0].singleThreshold,'0');
  assert.equal(quote(cumulative,{net:15000}).tax,0);
  assert.equal(quote(cumulative,{prior:10000}).tax,2000);
});

test('يستقطع من الزيادة فقط ويراعي الإجمالي والتقريب ودقة عملة الشركة',()=>{
  const record=category({rates:[{...rate,cumulativeThreshold:'30000'}],taxOnExcess:true,roundOff:true});
  assert.equal(quote(record,{net:3555500}).tax,55600);
  assert.equal(quote(record,{prior:2999900}).taxable,9900);
  assert.equal(quote(record,{prior:3100000}).tax,1000);
  assert.equal(quote(category({basis:'gross'})).tax,1150);
  const kwd=category({taxOnExcess:true,rates:[{...rate,cumulativeThreshold:'1.001'}]},{baseCurrency:'KWD'});
  assert.equal(quote(kwd,{net:1016,digits:3}).tax,2);
  assert.equal(quote(kwd,{net:1016,digits:2}),undefined);
});

test('ربط الطرف الافتراضي منفصل حسب الجهة ويُمنع حذف الاستقطاع المستخدم في المسودات أو الترحيل',()=>{
  const supplier={party:'مزارع',side:'supplier',group:'محلي'};
  const fields={rates:[{...rate,group:'محلي'}],associations:[supplier]};
  const record=category(fields);
  const state={professional:[record]};
  assert.equal(categoryForParty(state,'supplier','مزارع').category,record);
  assert.equal(categoryForParty(state,'customer','مزارع'),undefined);
  assert.throws(()=>category({associations:[supplier]}),FarmError);
  assert.throws(()=>category({...fields,associations:[supplier,supplier]}),FarmError);
  assert.throws(()=>category(fields,{professional:[{...record,code:'OTHER'}]}),FarmError);
  const remove=data=>normalizeWithholdingCategory({kind,code:'W',values:{deleted:true}},{...state,...data});
  assert(remove().deleted);
  for (const links of [{paymentDrafts:[{withholdingCategory:'W'}]},{journalDrafts:[{withholding:{category:'W'}}]},
    {events:[{postedWithholding:{category:'W'},voided:true}]},{events:[{withholdingCategory:'W'}]}])
    assert.throws(()=>remove(links),FarmError);
});

test('تراكم وعاء سداد المورد بالعملة الأساسية وتوزيع الضريبة على عملة الحساب دون استقطاع مكرر',()=>{
  const bill={account:'211',side:'ap',net:10000,tax:1500};
  const selection={category:category({rates:[{...rate,cumulativeThreshold:'150'}],taxOnExcess:true}),
    context:{date,prior:0,priorTax:0,digits:2}};
  const gross={paymentAmount:2500,value:11500};
  assert.equal(applyPaymentCategory(selection,bill,gross).paymentTax,0);
  const payment=applyPaymentCategory(selection,bill,gross);
  assert.equal(payment.tax,500);
  assert.equal(payment.paymentTax,109);
  assert.equal(payment.paymentNet,2391);
  assert.equal(selection.context.prior,20000);
  assert.equal(applyPaymentCategory(selection,{...bill,withholding:{tax:0}},gross),undefined);
  assert.equal(applyPaymentCategory(selection,{...bill,account:'212'},gross),undefined);
  const form={dataset:{savingDraft:'yes'},paymentAllocations:()=>[{invoice:'A',amount:'30'}]};
  const [,body]=paymentPayload(form,{type:'pay',ref:'R',date,amount:'30',withholdingCategory:'W',
    withholdingGroup:'محلي',withholdingRate:'5',taxTemplate:'T'});
  assert.equal(body.event.withholdingCategory,'W');
  assert.equal(body.event.withholdingGroup,'محلي');
  assert.equal(body.event.withholdingRate,undefined);
  assert.equal(body.event.taxTemplate,undefined);
});
