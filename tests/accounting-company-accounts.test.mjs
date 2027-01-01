import assert from 'node:assert/strict';
import test from 'node:test';
import { chart, compute, FarmError } from '../lib/engine.mjs';
import { companyAccountOptions } from '../public/company-accounts.js';
import { normalizeCompanyAccounts, snapshotCompanyAccounts, companyCashDefault } from '../lib/company-accounts.mjs';
import { accountChange } from '../lib/chart-of-accounts.mjs';
import { writeOffLines } from '../app/accounts/_components/journals/write-off.js';
import { snapshot,readSnapshot } from '../app/accounts/_components/reports/consolidation.js';
import { isolate } from './fixtures/isolate.mjs';

const month='2025-01',date=month+'-01';
const types=[
  ['171','asset','Receivable'],['271','liability','Payable'],['172','asset','Payable'],
  ['272','liability','Receivable'],['173','asset','Accumulated Depreciation'],['570','expense','Depreciation'],
  ['174','asset','Capital Work in Progress'],['571','expense','Stock Adjustment'],
  ['175','asset','Current Asset'],['104','asset','Cash'],
];
const customAccounts=types.map(([code,group,accountType])=>({code,name:code,group,accountType,cash:accountType==='Cash'}));
const config={kind:'company',code:'company',name:'مزرعة',abbr:'HQ',defaultReceivableAccount:'171',
  defaultPayableAccount:'271',defaultIncomeAccount:'406',defaultExpenseAccount:'519',defaultCashAccount:'104',
  defaultAdvanceReceivedAccount:'272',defaultAdvancePaidAccount:'172',bookAdvancePaymentsInSeparatePartyAccount:true,
  stockAdjustmentAccount:'571',depreciationExpenseAccount:'570',accumulatedDepreciationAccount:'173',
  capitalWorkInProgressAccount:'174',defaultDeferredExpenseAccount:'175',seriesForDepreciationEntry:'EST'};
const farm=()=>({name:'بياض',mode:'live',start:date,barns:[{code:'A',name:'أ'}],customAccounts,events:[],professional:[config],
  items:[{code:'F01',group:'feed',name:'علف',unit:'كجم'}],locations:[{code:'MAIN',name:'مستودع'}]});
const item={item:'F01',qty:'1',location:'MAIN',price:'10'};
const add=(data,type,ref,fields,day=1)=>{
  const event={type,ref,date:month+'-'+String(day).padStart(2,'0'),...fields};
  snapshotCompanyAccounts(event,data);
  data.events.push(event);
};
test('تطابق فلاتر حسابات الشركة تحقق الخادم وتحمي الحسابات المرتبطة وفروع الشجرة المجمدة',()=>{
  const data=farm();
  const state={chartOfAccounts:chart(customAccounts)};
  const codes=key=>companyAccountOptions(state,key).map(([code])=>code);
  assert.deepEqual(codes('defaultReceivableAccount'),['112','171']);
  assert.deepEqual(codes('defaultPayableAccount'),['211','271']);
  assert.deepEqual(codes('defaultAdvancePaidAccount'),['AD1','172']);
  assert.deepEqual(codes('defaultCashAccount'),['104']);
  assert.equal(normalizeCompanyAccounts({},data).defaultIncomeAccount,'406');
  assert.equal(normalizeCompanyAccounts({defaultIncomeAccount:''},data).defaultIncomeAccount,undefined);
  for(const change of [{defaultIncomeAccount:'519'},{defaultBankAccount:'104'},{defaultPayableAccount:'212'},
    {defaultAdvancePaidAccount:'171'},{defaultPayableAccount:'unknown'},{defaultCashAccount:104}])
    assert.throws(()=>normalizeCompanyAccounts(change,data),FarmError);
  const parent={code:'900',isGroup:true,frozen:true,group:'asset'};
  const blocked={...data,customAccounts:[parent,...customAccounts.map(r=>r.code==='171'?{...r,parent:parent.code}:r)]};
  assert.throws(()=>normalizeCompanyAccounts({},blocked),FarmError);
  assert.throws(()=>normalizeCompanyAccounts({defaultDeferredExpenseAccount:'171'},data),FarmError);
  const used={...data,events:[{type:'journal',lines:[{account:'171',debit:'2'}]}]};
  assert.throws(()=>normalizeCompanyAccounts({},used),FarmError);
  assert.throws(()=>accountChange({...data,accountingSettings:{cashAccount:'111'}},{version:0,frozen:true},'171'),FarmError);
  assert.equal(companyCashDefault({type:'receive'},data).cashAccount,'104');
  assert.equal(companyCashDefault({type:'receive',cashAccount:'111'},data).cashAccount,'111');
});

test('تحافظ الفواتير والإشعارات والمردودات والسلف وفك الارتباط على حسابات تاريخ المستند',()=>{
  const data=farm();
  add(data,'purchase','B',{...item,qty:'6',party:'مورد'});
  add(data,'sale','S',{party:'عميل',lines:[{...item,product:'item'},{...item,price:'20',product:'item'}]});
  add(data,'advance','ADV',{direction:'ar',amount:'8',cashAccount:'111',party:'عميل'},2);
  add(data,'waste','W',{...item,qty:'1',note:'تلف'},2);
  data.professional=[];
  add(data,'return_item','R',{invoice:'S',lineNo:1,qty:'1',note:'مردود'},3);
  add(data,'credit_note','N',{invoice:'S',lineNo:2,amount:'1',note:'تسوية'},4);
  add(data,'allocate_advance','M',{transactionRef:'ADV',invoice:'S',amount:'5'},5);
  add(data,'unlink_payment','U',{transactionRef:'M',invoice:'S',note:'فك'},6);
  add(data,'pay','P',{cashAccount:'111',invoice:'B',amount:'2'},7);
  add(data,'sale','S2',{...item,party:'عميل',product:'item'},8);
  const state={...data,...compute(data,month)};
  const bill=state.invoices.find(i=>i.ref==='S');
  assert.equal(bill.account,'171');
  assert.equal(writeOffLines([bill],'ar','519',2)[0].account,'171');
  assert.equal(state.balances['171'],1900);
  assert.equal(state.balances['271'],-5800);
  assert.equal(state.balances['406'],-1900);
  assert.equal(state.balances['112'],1000);
  assert.equal(state.balances['405'],-1000);
  assert.equal(state.balances['571'],1000);
  assert.equal(state.balances['272'],-800);
  assert.equal(state.balances.AD2,0);
  assert.equal(state.report.receivables,2900);
  assert.equal(state.report.payables,5800);
  const ctx={state,tenant:'farm',month,tr:String,today:()=>month+'-31',params:new URLSearchParams()};
  const exported=snapshot(ctx);
  assert.equal(readSnapshot(JSON.stringify(exported),ctx).aging.ar.count,2);
});

test('تتبع قيود إهلاك الأصل ورأس المال تحت التنفيذ والعقود المؤجلة إعداداتها وقت التسجيل',()=>{
  const data=farm();
  add(data,'asset','A1',{code:'EQ',name:'آلة',category:'equipment',barn:'A',amount:'310',lifeMonths:'1',readyNow:'no',party:'مورد'});
  add(data,'capital','C',{amount:'100'});
  add(data,'deferred_contract','D',{name:'تأمين',flow:'expense',party:'مورد',amount:'80',cashAccount:'111',
    serviceStart:date,serviceEnd:'2025-02-28',basis:'months'});
  data.professional=[];
  add(data,'asset_ready','READY',{asset:'EQ'},2);
  const state=compute(data,month);
  assert.equal(state.balances['174'],0);
  assert.equal(state.balances['175'],4000);
  assert.equal(state.balances.AC1,0);
  assert.equal(state.balances['570'],30000);
  assert.equal(state.balances['173'],-30000);
  assert(state.journal.some(e=>e.ref.startsWith('DEP-EST-')));
  assert.equal(compute(data,'2025-02').balances['175'],0);
});

test('يحفظ الخادم الحسابات الفعلية ويتجاهل اللقطة المرسلة من العميل ويحمي إعادة إرسال المستند',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  let cookie='';
  async function api(path,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'}}));
    const result=await response.json();
    assert.equal(response.status,status,path+' '+(result.error ?? ''));
    cookie ||= response.headers.get('set-cookie')?.split(';')[0] ?? '';
    return result;
  }
  await api('register',{tenant:'company-accounts',username:'owner',name:'المالك',farmName:'المزرعة',
    password:'Temporary-owner-123',email:'company-accounts@example.test'},201);
  await api('settings',{name:'المزرعة',start:'2024-12-01'});
  await api('master',{kind:'account',value:{name:'ذمة',group:'liability',accountType:'Payable',code:'271'}},201);
  const company=(version,values,status)=>api('accounting/professional',
    {kind:'company',version,code:'company',values:{name:'بياض',abbr:'BY',...values}},status);
  await company(0,{defaultPayableAccount:'112'},400);
  await company(0,{defaultPayableAccount:'271'});
  const buy={...item,type:'purchase',ref:'B',date,party:'مورد',postedCompanyAccounts:{defaultPayableAccount:'301'}};
  await api('event',{event:buy},201);
  await company(1,{defaultPayableAccount:'211'});
  await api('event',{event:buy},201);
  await api('event',{event:{...buy,ref:'B2'}},201);
  const state=await api('state?month='+month);
  assert.equal(state.balances['211'],-1000);
  assert.equal(state.balances['271'],-1000);
  assert.equal(state.report.payables,2000);
  const account=state.chartOfAccounts.find(a=>a.code==='271');
  await api('master',{kind:'account',originalCode:account.code,value:{version:account.version,remove:true}},400);
});

test('تثبت فروق الصرف المحققة وغير المحققة بحسابات الشركة وتنعكس التقييمات على حسابها الأصلي',()=>{
  const data=farm();
  data.professional=[{...config,exchangeGainAccount:'406',exchangeLossAccount:'519',unrealizedExchangeGainLossAccount:'513'}];
  add(data,'fx_account','USD',{currency:'USD',fxName:'بنك'});
  const rate=(ref,fxRate,d)=>add(data,'fx_rate',ref,{currency:'USD',purpose:'market',fxRate},d);
  const wallet={fxAccount:'USD',cashAccount:'111'};
  add(data,'capital','C',{amount:'500'});
  rate('Q1','3.75',1);
  add(data,'fx_buy','BUY',{...wallet,rateRef:'Q1',units:'100'});
  rate('Q2','4',2);
  add(data,'fx_revalue','V',{fxAccount:'USD',rateRef:'Q2'},2);
  rate('Q3','4.25',3);
  add(data,'fx_sell','S',{...wallet,rateRef:'Q3',units:'40'},3);
  const part=compute(data,month);
  assert.equal(part.balances['406'],-2000);
  assert.equal(part.balances['513'],-1500);
  assert.equal(part.balances.FX2,0);
  data.professional=[{...config,exchangeGainLossAccount:'519'}];
  rate('Q4','3.5',4);
  add(data,'fx_revalue','V2',{fxAccount:'USD',rateRef:'Q4'},4);
  add(data,'fx_sell','S2',{...wallet,rateRef:'Q4',units:'60'},5);
  data.professional=[];
  const final=compute(data,month);
  assert.equal(final.balances['513'],0);
  assert.equal(final.balances['519'],1500);
  assert.equal(final.balances.FX5,0);
  assert.equal(final.report.result,500);
});
