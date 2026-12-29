import test from 'node:test';
import assert from 'node:assert/strict';
import {farmRoute} from '../public/farm-routes.js';
import {summaryDefaults,clearanceReport,renderClearance} from '../app/accounts/_components/banking/clearance-summary.js';
import {loadFarmState} from '../app/dashboard/_api/state.js';

const page='/accounts/bank-clearance-summary';
const day='2026-02-15';
function context(query='') {
  const month='2026-02',state={
    month,start:'2024-01-01',mode:'live',events:[],clearances:[],records:[],banking:{cheques:[]},
    professional:[{kind:'fiscal-year',from:'2025-04',to:'2026-03'}],
    bankDirectory:{accounts:[{isCompanyAccount:true,isDefault:true,fxAccount:'111',accountName:'Business',bank:'Bank'}]},
    chartOfAccounts:[{code:'111',cash:true,name:'Cash'},{code:'119',cash:true,isGroup:true,name:'Group'}],
    accounts:{111:['Cash'],301:['Capital']},
    journal:[{date:day,ref:'S',lines:[{account:'111',debit:100,credit:0},{account:'301',credit:100,debit:0}]}],
    fx:{accounts:[{ref:'111',currency:'KWD',precision:3,fxName:'Wallet'}],movements:[
      {ref:'X',date:'2025-12-01',fxAccount:'111',units:5015},
      {ref:'Y',date:day,fxAccount:'111',units:-2111},
    ]},
  };
  const {params}=farmRoute(page+'?desk=professional&'+query);
  const ctx={view:'bank-clearance-summary',state,month,params,tr:String,today:()=>day,
    csv:(name,headers,rows)=>rows.map(values=>Object.fromEntries(headers.map((h,i)=>[h,values[i]]))),
    toast:msg=>({error:msg})};
  ctx.clearance=summaryDefaults(ctx);
  return ctx;
}

test('يحترم الملخص بداية السنة وحساب الشركة الافتراضي ويفصل الحسابين المتشابهين',()=>{
  const ctx=context();
  assert.deepEqual([ctx.clearance.from,ctx.clearance.to,ctx.clearance.selected.key],['2025-04-01',day,'fx:111']);
  assert.equal(ctx.clearance.accounts.length,2);
  const exported=renderClearance(ctx,true);
  assert.deepEqual(exported.map(r=>[r['سند الدفع'],r['المبلغ'],r['رمز العملة']]),[['X',5.015,'KWD'],['Y',-2.111,'KWD']]);
  const byDay=context('account=111&bfFrom='+day+'&bfTo='+day);
  const [entry]=renderClearance(byDay,true);
  assert.equal(entry['المبلغ'],1);
  assert.equal(entry['الحساب المقابل'],'301 · Capital');
  assert.equal(entry['رمز العملة'],'SAR');
  ctx.params=new URLSearchParams();
  ctx.state.bankDirectory.accounts[0].disabled=true;
  ctx.state.start='2026-01-17';
  const fallback=summaryDefaults(ctx);
  assert.equal(fallback.from,ctx.state.start);
  assert.equal(fallback.selected.key,'111');
});

test('المرشحات تخص الصفحة وترفض الحساب المجهول والفترة المقلوبة والمبالغ غير الصالحة',()=>{
  const query='desk=professional&fxAccount=111&bfFrom=2025-04-01&bfTo=2026-02-15&bcView=entries&bcType=payment&bfTerm=abc&bfState=partial';
  const restored=farmRoute(page+'?'+query);
  for (const [k,v] of new URLSearchParams(query)) assert.equal(restored.params.get(k),v);
  assert.equal(farmRoute('/accounts/payments?bcType=payment&bcView=month&bfTerm=x').url,'/accounts/payments');
  for (const invalid of ['account=119','account=999','account=111&fxAccount=111','fxAccount=absent',
    'account=abc','bfTo=2026-02-29','bfTo=2026-02-16','bfFrom=2023-12-31','bfMin=10&bfMax=3',
    'bfFrom=2026-02-12&bfTo=2026-01-17','bcType=bad','bfState=bad','bcView=bad','bfMin=2.1111','bfTerm=%00'])
    assert.ok(renderClearance(context(invalid),true).error,invalid);
});

test('يطابق التصدير الفلاتر ويظهر تاريخ الاكتمال خارج الفترة دون تعديل أرصدة الشهر',()=>{
  const ctx=context('account=111&bfState=cleared&bfKind=receipt&bfMin=1&bfMax=1&bfTerm=match-٢');
  const future={ref:'MATCH-2',transactionRef:'S',cashAccount:'111',date:'2026-03-08'};
  ctx.state.bankClearance={clearances:[future],movements:[],cheques:[]};
  const report=clearanceReport(ctx,ctx.clearance);
  assert.equal(report.totals.cleared,1);
  assert.equal(report.totals.receipts,100);
  assert.deepEqual(ctx.state.clearances,[]);
  const [entry]=renderClearance(ctx,true);
  assert.equal(entry['تاريخ المطابقة'],future.date);
  assert.equal(entry['تاريخ الترحيل'],day);
  assert.equal(entry['المتبقي للمطابقة'],0);
  assert.equal(entry['مرجع المطابقة'],future.ref);
  ctx.params.set('bfKind','payment');
  assert.deepEqual(renderClearance(ctx,true),[]);
  const fx=context('bfOrder=small&bfMin=2.111');
  assert.deepEqual(renderClearance(fx,true).map(r=>r['سند الدفع']),['Y','X']);
  assert.equal(loadFarmState(url=>url,ctx.month,{},undefined,true),'state?month=2026-02&clearanceSummary=1');
  assert.equal(loadFarmState(url=>url,ctx.month,{}),'state?month=2026-02');
});
