import test from 'node:test';
import assert from 'node:assert/strict';
import {journalTotals,balancingLine} from '../app/accounts/_components/journals/amounts.js';
import {journalPayload} from '../app/accounts/_components/journals/editor.js';
import {writeOffInvoices,writeOffLines} from '../app/accounts/_components/journals/write-off.js';
import {attachDisposal,disposalPanel} from '../app/accounts/_components/journals/disposal.js';

const state = {baseCurrency:'KWD',fx:{
  accounts:[{currency:'USD',precision:2},{currency:'JPY',precision:0}],
  rates:[{ref:'USD1',currency:'USD',fxRate:'0.333333',date:'2025-01-02'},
    {ref:'JPY1',currency:'JPY',fxRate:'0.001530',date:'2025-01-01'}],
}};

test('تُحتسب المبالغ بالعملة الأساسية بعد تقريب كل بند بسعره ودقة عملته',()=>{
  const summary = journalTotals(state,[
    {account:'111',debit:'2.10',rateRef:'USD1'},
    {account:'119',debit:'2',rateRef:'JPY1'},
    {account:'301',credit:'0.703'},
  ],'2025-01-02');
  assert(summary.valid);
  assert.equal(summary.debit,703);
  assert.equal(summary.credit,703);
  assert.equal(summary.difference,0);
  assert.deepEqual(summary.rows.map(r=>[r.currency,r.precision,r.debit]),[['USD',2,700],['JPY',0,3],['KWD',3,0]]);
  assert.equal(balancingLine(summary,3),undefined);
});

test('تملأ الموازنة آخر سطر فارغ أو تضيف سطرًا جديدًا دون تعديل المبالغ القائمة',()=>{
  const a = {account:'111',debit:'3.001'};
  const b = {account:'301',credit:'9.998'};
  assert.deepEqual(balancingLine(journalTotals(state,[{},a,{credit:'0.000'}]),3),{index:2,side:'credit',amount:'3.001'});
  assert.deepEqual(balancingLine(journalTotals(state,[a,b]),3),{index:2,side:'debit',amount:'6.997'});
  assert.deepEqual(balancingLine(journalTotals(state,[{account:'519',credit:'0.001'},{}]),3),
    {index:1,side:'debit',amount:'0.001'});
  assert.equal(balancingLine(journalTotals(state,Array(100).fill(a)),3),undefined);
});

test('تتوقف الموازنة عند وجود سعر مفقود أو لاحق للقيد أو تعارض في مبالغ السطر',()=>{
  for (const line of [{debit:'1.234',rateRef:'JPY1'},{debit:'9.55',rateRef:'UNKNOWN'},
    {debit:'0.12',rateRef:'USD1'},{debit:'1',credit:'2'},{debit:'4.0001'},{credit:'-50'}]) {
    const result = journalTotals(state,[{account:'111',...line},{account:'301',credit:'12'}],'2025-01-01');
    assert.equal(result.valid,false);
    assert.equal(result.rows[0].invalid,true);
    assert.equal(balancingLine(result,3),undefined);
  }
});

test('تحفظ المسودة ترتيب السطور بعد الحذف والأبعاد وسعر الصرف، دون إرسال أرصدة الواجهة',()=>{
  const form = {dataset:{originalRef:'JE',version:'4',amendedFrom:'OLD',savingDraft:'yes'},
    querySelectorAll:()=>[0,2].map(line=>({dataset:{line}}))};
  const raw = {ref:'JE',date:'2025-02-03',note:'بيان',voucherType:'bank',book:'B1','dimension-SITE':'FARM',
    account0:'111',debit0:'55',reference0:'A',referenceNo:'CH',referenceDate:'2025-02-01',account1:'IGNORED',
    account2:'301',credit2:'4.50',rateRef2:'USD1',party2:'اسم',remark2:'تسوية','row-2-center':'C2',
    'row-2-dimension-SITE':'MAIN',baseCredit2:'9999',balance:'10000'};
  const [path,body] = journalPayload(form,raw);
  assert.equal(path,'accounting/journal-entry');
  assert.equal(body.version,4);
  assert.equal(body.action,'save');
  assert.equal(body.event.amendedFrom,'OLD');
  assert.equal(body.event.dimensions.SITE,'FARM');
  assert.deepEqual(body.event.lines,[{account:'111',debit:'55',reference:'A'},
    {account:'301',credit:'4.50',rateRef:'USD1',party:'اسم',remark:'تسوية',center:'C2',dimensions:{SITE:'MAIN'}}]);
  assert(!Object.hasOwn(body.event,'balance'));
  delete form.dataset.savingDraft;
  assert.equal(journalPayload(form,raw)[1].action,'submit');
});

test('يراعي جلب فواتير الشطب حد المتبقي والطرف والتعليق والتمويل وتاريخ السداد',()=>{
  const date = '2025-03-31';
  const refs = ['A','B','C','D','E','F','G','H','I'];
  const invoices = refs.map(ref=>({ref,side:'ar',party:'أحمد',balance:1001,date}));
  invoices[1].balance = 1002;
  invoices[2].party = 'سالم';
  invoices[3].foreign = {currency:'USD'};
  invoices[4].date = '2025-04-02';
  invoices[5].balance = 0;
  const events = refs.map(ref=>({ref,type:'sale',date}));
  events[6].type = 'open_due';
  events.push({type:'receive',invoice:'H',date:'2025-04-01'});
  const example = {...state,events,invoices,collections:{loans:[{invoice:'I',balance:3}]}};
  const eligible = writeOffInvoices(example,'ar',date,'1.001','احمد');
  assert.deepEqual(eligible.map(b=>b.ref),['A']);
  assert.deepEqual(writeOffInvoices(example,'ar',date,'1.0001'),[]);
  assert.deepEqual(writeOffInvoices(example,'ar',date,'0').map(b=>b.ref),['A','B','C']);
  const purchase = {events:[{ref:'PI',type:'purchase',date}],invoices:[{ref:'PI',side:'ap',date,balance:555}],
    purchaseHolds:[{invoice:'PI',releaseDate:'2025-04-01'}]};
  assert.equal(writeOffInvoices(purchase,'ap',date).length,0);
  assert.equal(writeOffInvoices(purchase,'ap','2025-04-01').length,1);
});

test('يُشطب كامل المتبقي لكل فاتورة ويُنشأ بند مقابل واحد مع حفظ أساس الشطب',()=>{
  const bills = [{ref:'A',party:'أحمد',balance:901},{ref:'B',party:'سالم',balance:110}];
  const ar = writeOffLines(bills,'ar','519',3);
  assert.deepEqual(ar,[{reference:'A',party:'أحمد',account:'112',credit:'0.901'},
    {reference:'B',party:'سالم',account:'112',credit:'0.110'},{account:'519',debit:'1.011'}]);
  const ap = writeOffLines(bills,'ap','406',2);
  assert.equal(ap[0].account,'211');
  assert.equal(ap[0].debit,'9.01');
  assert.deepEqual(ap[2],{account:'406',credit:'10.11'});
  assert.equal(writeOffLines(Array(99).fill(bills[0]),'ar','519',3).length,100);
  assert.equal(writeOffLines(Array(100).fill(bills[0]),'ar','519',3).length,0);
  const form = {dataset:{writeOffSide:'ar',savingDraft:'yes'},
    querySelectorAll:()=>ar.map((_,line)=>({dataset:{line}}))};
  const raw = {ref:'WO',date:'2025-03-31',voucherType:'write_off',jeParty:'أحمد',jeThreshold:'1'};
  ar.forEach((line,i)=>Object.entries(line).forEach(([key,value])=>{raw[key+i]=value;}));
  const [,body] = journalPayload(form,raw);
  assert.equal(body.event.writeOffSide,'ar');
  assert.deepEqual(body.event.lines,ar);
  assert.equal(body.event.jeParty,undefined);
  assert.equal(body.event.jeThreshold,undefined);
});

test('يطلب محرر الاستبعاد بنود الأصل الجاهز فقط ويرفض استجابة تاريخ أو نسخة قديمة',async()=>{
  const assets = [{code:'A',name:'معدة',ready:'2025-01-01',versionRef:'V1'},
    {code:'B',name:'منشأ',ready:''},{code:'C',name:'آلة',ready:'2024-01-01',disposed:{ref:'OLD'}}];
  const inputs = {};
  const calls = [];
  const ctx = {tr:s=>s,E:s=>s,state:{assets},offsets:{ar:[['519','خسارة']]},
    sf:(name,label,choices,value)=>{inputs[name]={choices,value};},field:()=>'',
    isCurrent:()=>true,api:(path,request)=>{
      const deferred = Promise.withResolvers();
      calls.push({...deferred,path,...request});
      return deferred.promise;
    }};
  disposalPanel(ctx,{});
  assert.deepEqual(inputs.asset.choices,[['A','A · معدة']]);
  assert.equal(inputs.lossAccount.value,'519');
  const button = ()=>({addEventListener(name,listener){this[name]=listener;}});
  const fetch = button(), clear = button(), draft = {}, preview = {};
  const info = {classList:{toggle(){}}};
  const panel = {querySelector:key=>key==='[data-je-disposal]'?fetch:key==='[data-je-reset-disposal]'?clear:info};
  const controls = {voucherType:{value:'asset_disposal',options:[{value:'journal'},{value:'asset_disposal'}]},
    date:{value:'2025-02-03',reportValidity:()=>true},asset:{value:'A',setCustomValidity(m){this.error=m;}},
    lossAccount:{value:'519'}};
  const form = {dataset:{},elements:controls,classList:{toggle(){}},closest:()=>({open:true}),
    querySelector:key=>key==='.je-disposal'?panel:key==='.je-preview'?preview:draft,
    querySelectorAll:()=>[0,1].map(line=>({dataset:{line}}))};
  let applied;
  const update = attachDisposal(ctx,form,null,rows=>{applied=rows;update();});
  update();
  assert(draft.disabled);
  const first = fetch.click();
  assert.equal(calls[0].path,'accounting/journal-entry');
  assert.equal(calls[0].method,'POST');
  assert.deepEqual(calls[0].body,{action:'disposal',asset:'A',date:'2025-02-03',lossAccount:'519'});
  controls.date.value='2025-03-01';
  update('date');
  assert(calls[0].signal.aborted);
  const lines = [{account:'519',debit:'25.321'},{account:'133',credit:'25.321'}];
  calls[0].resolve({...calls[0].body,versionRef:'V1',lines});
  await first;
  assert.equal(applied,undefined);
  const stale = fetch.click();
  calls[1].resolve({...calls[1].body,versionRef:'V0',lines});
  await stale;
  assert(controls.asset.error);
  assert.equal(applied,undefined);
  const latest = fetch.click();
  calls[2].resolve({...calls[2].body,versionRef:'V1',lines});
  await latest;
  assert.deepEqual(applied,lines);
  assert(!draft.disabled && preview.open && !controls.asset.error);
  assert(controls.voucherType.options[0].disabled);
  const raw = {...calls[2].body,ref:'JE',voucherType:'asset_disposal',assetVersion:'spoof',
    account0:'519',debit0:'25.321',account1:'133',credit1:'25.321'};
  const [,body] = journalPayload(form,raw);
  assert.equal(body.event.asset,'A');
  assert.equal(body.event.lossAccount,'519');
  assert.equal(body.event.assetVersion,'V1');
  assert.deepEqual(body.event.lines,lines);
  controls.lossAccount.value='513';
  update('lossAccount');
  assert(draft.disabled && controls.asset.error);
  clear.click();
  assert.deepEqual(applied,[{},{}]);
  assert(!controls.voucherType.options[0].disabled);
});
