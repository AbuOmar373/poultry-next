import test from 'node:test';
import assert from 'node:assert/strict';
import {bankParams,bankStart,referencePeriod,reconciliationViews} from '../public/bank-filters.js';
import {farmRoute} from '../public/farm-routes.js';
import {bankRequest} from '../app/accounts/_api/banking.js';
import {defaultBank} from '../app/accounts/_components/banking/reconciliation.js';
import {rankCandidates,voucherIndex} from '../app/accounts/_components/banking/desk.js';

const path='/accounts/bank-reconciliation';
test('تثبيت روابط التسوية والفلاتر دون نقل الخيارات الخاصة بها إلى الخدمات المصرفية',()=>{
  const values={desk:'professional',fxAccount:'111',bfFrom:'2025-01-01',bfTo:'2025-03-20',
    brBasis:'reference',brFrom:'2024-12-30',brTo:'2025-02-05',brBook:'BANK',brInvoices:'1',brCleared:'1'};
  for (const bfView of reconciliationViews) {
    const url=path+'?'+new URLSearchParams({...values,bfView});
    const {params}=farmRoute(url);
    for (const [k,v] of Object.entries({...values,bfView})) assert.equal(params.get(k),v);
    assert.equal(bankStart(url),'all');
    assert.deepEqual(referencePeriod(params),{referenceFrom:values.brFrom,referenceTo:values.brTo});
    assert(!params.has('bfInvalid'));
  }
  for (const filter of ['brFrom=2025-01-01','brTo=2025-02-29','brFrom=2025-02-04&brTo=2025-02-03',
    'brCleared=bad','brBasis=foo','bfView=none','account=111&fxAccount=111','account=unknown','bfType=bad'])
    assert(farmRoute(path+'?'+filter).params.has('bfInvalid'),filter);
  const query=new URLSearchParams();
  bankParams(new URLSearchParams('brCleared=1&bfView=dates'),query);
  assert(query.has('bfInvalid'));
  assert(!query.has('brCleared'));
  assert.equal(bankStart('/accounts/bank-feed?bfFrom=2024-01-01'),'2024-01-01');
});

test('الحساب الافتراضي بالدينار لا يستبدل اختيار الصندوق ذي الرمز ذاته',()=>{
  const bank={isCompanyAccount:true,isDefault:true,fxAccount:'111',currency:'KWD',precision:3,date:'2025-01-05'};
  const state={mode:'live',bankDirectory:{accounts:[bank]},start:bank.date,month:'2025-01',
    chartOfAccounts:[{code:'111',name:'Local',cash:true}],fx:{accounts:[{...bank,ref:'111',fxName:'Wallet'}]}};
  const ctx={state,tr:String,month:state.month,params:new URLSearchParams(),today:()=>'2025-01-31'};
  defaultBank(ctx);
  assert.equal(ctx.params.get('fxAccount'),'111');
  assert.equal(ctx.params.get('bfFrom'),state.start);
  assert.equal(ctx.params.get('bfView'),'match');
  ctx.params=new URLSearchParams('account=111&status=partial');
  defaultBank(ctx);
  assert.equal(ctx.params.get('account'),'111');
  assert(!ctx.params.has('fxAccount'));
  assert.equal(ctx.params.get('bfView'),'manual');
});

test('تقييد اقتراح السند بحساب الطرف ونوع الفاتورة والمبلغ وتاريخ المرجع',()=>{
  const lookup=voucherIndex({events:[{ref:'S',type:'sale'},{ref:'AR',type:'receive',invoice:'S'},
    {ref:'AP',type:'pay',party:'Alpha'}],journal:[{ref:'AR'},{ref:'AP'}],
    invoices:[{ref:'S',party:'Alpha',side:'ar'}],paymentEntries:[{ref:'AR',type:'receive',referenceNo:'BANKREF'}]});
  const row={amount:2500,party:'Alpha',partyType:'customer',reference:'BANKREF',date:'2025-02-01'};
  const opts=['AR','AP'].map(ref=>({ref,remainingAmount:2500,date:row.date}));
  const filter=new URLSearchParams('brParty=1&bfType=sale&bfExact=1');
  const matches=rankCandidates(row,opts,lookup,filter);
  assert.equal(matches.length,1);
  assert.equal(matches[0].m.ref,'AR');
  assert.equal(matches[0].exact,true);
  assert.equal(rankCandidates({...row,amount:2510},opts,lookup,filter).length,0);
  const args={cashAccount:'111',from:'2025-01-01',to:'2025-02-02',referenceFrom:'2025-01-02',referenceTo:'2025-01-26'};
  assert.deepEqual(bankRequest({id:'acc-feed-auto',dataset:{manual:'1',reconcile:'1'}},args),
    ['accounting/bank-auto',{...args,manual:true,reconciliation:true}]);
});
