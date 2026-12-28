import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {compute} from '../lib/engine.mjs';
import {ledgerPostings} from '../app/accounts/_components/reports/gl-report.js';
import {customerLedger,customerLedgerAccount} from '../app/accounts/_components/parties/customer-ledger.js';
import {customerReport} from '../app/accounts/_components/parties/customer-report.js';

const start='2025-01-01',cutoff='2025-01-31',next='2025-02-01';
const event=(type,ref,fields,date=start)=>({type,ref,date,...fields});
const purchase=event('purchase','P',{item:'F',location:'MAIN',qty:'5',price:'10',party:'Vendor'});
const cash=event('open_cash','CASH',{amount:'1000'});
function farm(events,extra={}) {
  const data={start,events,mode:'demo',barns:[],items:[{code:'F',group:'feed'}],locations:[{code:'MAIN'}],...extra};
  return {...data,...compute(data,'2025-03')};
}
function run(state,options={},filters={}) {
  const {from=start,to='2025-03-31'}=options;
  const params=new URLSearchParams({glFrom:from,glTo:to,glFlags:'allBooks',...filters});
  const ledger=ledgerPostings({state,tr:String,params},state.month);
  assert.equal(ledger.error,'');
  const result=customerLedger(state,ledger.postings,{payable:true,from,to,...options});
  for (const r of [...result.rows,result.totals]) {
    assert.equal(r.opening+r.credit-r.debit,r.closing);
    assert.equal(r.opening+r.invoiced-r.paid-r.returned-[...r.adjustments.values()].reduce((s,n)=>s+n,0),r.closing);
    if (r.entries) assert.equal(r.entries.at(-1)?.balance ?? r.opening,r.closing);
  }
  return result;
}
const amounts=r=>[r.opening,r.invoiced,r.paid,r.returned,r.closing];

test('تتحد بنود القيد اليدوي وعكسه مع فواتير المورد بمعرّفه الأصلي دون تغيير مستند القيد',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  let cookie='';
  async function request(path,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json','X-Farm-Language':'ar'},
    }));
    const value=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(value).slice(0,240));
    if (response.headers.has('set-cookie')) cookie=response.headers.get('set-cookie').split(';')[0];
    return value;
  }
  await request('register',{tenant:'supplierkeys',username:'owner',farmName:'Farm',name:'مالك',
    email:'supplierkeys@example.test',password:'Temporary-owner-123'},201);
  await request('settings',{start,name:'المزرعة'});
  await request('master',{kind:'account',value:{code:'260',name:'موردون',group:'liability',accountType:'Payable'}},201);
  await request('master',{kind:'account',value:{code:'261',name:'موردون آخرون',group:'liability',accountType:'Payable'}},201);
  await request('event',{event:{...purchase,item:'F01'}},201);
  const journal=event('journal','J',{note:'قيد',party:'Vendor',lines:[
    {account:'260',credit:'20'},{account:'261',credit:'5',party:'Other'},{account:'111',debit:'25'},
  ]});
  await request('accounting/journal-entry',{action:'submit',version:0,event:journal},201);
  await request('event',{event:event('reverse_journal','REV',{journalRef:'J',note:'تصحيح'},next)},201);
  const state=await request('state?month=2025-03');
  const key=state.invoices[0].partyKey;
  const header=state.journalEntries.find(row=>row.ref==='J');
  assert(key && key!=='Vendor');
  assert(!JSON.stringify([header,state.events]).includes(key));
  // Identical display names must neither merge unrelated parties nor split
  // a journal line off from its invoice when its translation changes.
  state.invoices[0].party='Translated';
  header.lines[1].party='Translated';
  const {rows}=run(state,{to:cutoff});
  assert.equal(rows.length,2);
  assert.equal(rows.find(r=>r.key===key).closing,7000);
  assert.equal(rows.find(r=>r.key!==key).closing,500);
  const f=customerReport({view:'suppliers',state,tr:String,params:new URLSearchParams({glFrom:start,glTo:cutoff})});
  assert.equal(f.error,'');
  assert.equal(new Set(f.rows.map(r=>r.name)).size,2);
  assert.equal(f.totals.closing,7500);
  assert.equal(run(state,{keys:new Set([key])}).totals.closing,5000);
});

test('يبقى رصيد المورد دائنًا بالفواتير ومدينًا بالسداد والخصومات مع عزل مبيعات الطرف نفسه',()=>{
  const state=farm([cash,purchase,{...purchase,type:'sale',ref:'S',qty:'1',product:'item'},
    event('open_due','O',{party:'Vendor',direction:'ap',amount:'25.01'}),
    event('debit_note','EXTRA',{invoice:'P',amount:'4',note:'Extra'},'2025-01-08'),
    event('credit_note','DISC',{invoice:'P',amount:'3',note:'Discount'},'2025-01-09'),
    event('pay','PAY',{invoice:'P',amount:'20',withholdingRate:'10'},'2025-01-10'),
    event('remit_tax','TAX',{transactionRef:'PAY',amount:'2',cashAccount:'111'},'2025-01-11'),
    event('pay','NEXT',{invoice:'P',amount:'31'},next),
  ]);
  const {rows,totals,accounts}=run(state,{to:cutoff});
  assert.equal(rows.length,1);
  assert.deepEqual(accounts,[]);
  assert.deepEqual(amounts(totals),[2501,5400,2000,300,5601]);
  assert.deepEqual([totals.debit,totals.credit],[2300,5400]);
  assert.deepEqual(rows[0].entries.map(r=>[r.ref,r.balance]),[['P',7501],['EXTRA',7901],['DISC',7601],['PAY',5601]]);
  assert.deepEqual(amounts(run(state,{to:cutoff,ignoreNotes:true}).totals),[2501,5000,2000,0,5501]);
  assert.deepEqual(amounts(run(state,{to:cutoff,showOpening:true}).totals),[0,7901,2000,300,5601]);
  assert.deepEqual(amounts(run(state,{from:next,ignoreNotes:true}).totals),[5601,0,3100,0,2501]);
  assert.deepEqual(run(state,{keys:new Set()}).rows,[]);
});

test('يظهر شطب الموردين وعكسه في حساب الإيراد الصحيح دون اعتباره سدادًا أو خلط الأسماء المترجمة',()=>{
  const state=farm([{...purchase,qty:'2'},{...purchase,ref:'B',qty:'3'},
    event('journal','WO',{note:'Relief',postedWriteOff:{side:'ap',refs:['P','B']},
      lines:[{account:'211',debit:'20'},{account:'211',debit:'30'},{account:'406',credit:'50'}]},'2025-01-15'),
    event('reverse_journal','UNDO',{journalRef:'WO',note:'Correction'},next),
  ]);
  for (const bill of state.invoices) bill.partyKey='K-'+bill.ref;
  const {accounts,totals,rows}=run(state,{to:cutoff});
  assert.deepEqual(accounts,['406']);
  assert.equal(totals.adjustments.get('406'),5000);
  assert.deepEqual(amounts(totals),[0,5000,0,0,0]);
  assert.notEqual(rows[0].party,rows[1].party);
  for (const [ref,value] of [['P',2000],['B',3000]]) {
    const keys=new Set(['K-'+ref]);
    const [supplier]=run(state,{keys,to:cutoff}).rows;
    assert.equal(supplier.adjustments.get('406'),value);
    assert.equal(supplier.entries.at(-1).meta.againstVoucher,ref);
    const undo=run(state,{keys,from:next}).totals;
    assert.equal(undo.adjustments.get('406'),-value);
    assert.deepEqual(amounts(undo),[0,0,0,0,value]);
  }
});

test('يحافظ كشف المورد على صافي الدفعات المقدمة عند المطابقة وفكها والاسترداد',()=>{
  const state=farm([cash,purchase,
    event('advance','A',{direction:'ap',party:'Vendor',amount:'30',cashAccount:'111'}),
    event('allocate_advance','M',{invoice:'P',transactionRef:'A',amount:'25'},'2025-01-20'),
    event('unlink_payment','U',{invoice:'P',transactionRef:'M',note:'Correction'},next),
    event('refund_advance','RF',{transactionRef:'A',amount:'15',cashAccount:'111'},'2025-02-02'),
  ]);
  assert.deepEqual(amounts(run(state,{to:cutoff}).totals),[0,5000,3000,0,2000]);
  assert.deepEqual(amounts(run(state,{to:cutoff,account:'211'}).totals),[0,5000,2500,0,2500]);
  assert.deepEqual(amounts(run(state,{to:cutoff,account:'AD1'}).totals),[0,0,500,0,-500]);
  const [row]=run(state,{from:next}).rows;
  assert.deepEqual(amounts(row),[2000,0,-1500,0,3500]);
  assert.equal(row.entries.filter(e=>e.ref==='U').length,2);
});

test('تظهر قيمة مرتجع المشتريات كاملة ولو أعاد المورد قيمته نقدًا',()=>{
  const state=farm([cash,purchase,event('pay','PAY',{invoice:'P',amount:'40'}),
    event('return_item','RET',{invoice:'P',qty:'2',refundAmount:'10',cashAccount:'111',note:'Defect'},next),
    event('return_item','RET2',{invoice:'P',qty:'1',refundAmount:'10',cashAccount:'111',note:'Defect'},'2025-03-01'),
  ]);
  const feb=run(state,{from:next,to:'2025-02-28'}).totals;
  assert.deepEqual(amounts(feb),[1000,0,-1000,2000,0]);
  assert.equal(feb.debit,1000);
  assert.deepEqual(amounts(run(state,{from:'2025-03-01'}).totals),[0,0,-1000,1000,0]);
  assert.deepEqual(amounts(run(state).totals),[0,5000,2000,3000,0]);
});

test('ينسب تعديل تكلفة الأصل إلى مورده يوم التعديل مع إبقاء الأجور في حسابها',()=>{
  const state=farm([cash,event('open_due','W',{party:'Vendor',direction:'wages',amount:'33'}),
    event('asset','E',{code:'A',name:'Pump',category:'equipment',amount:'610',lifeMonths:'5',readyNow:'yes',
      party:'Vendor',barn:'B'}),
    event('asset_edit','EDIT',{asset:'A',previousRef:'E',category:'equipment',amount:'626',lifeMonths:'5',
      residual:'0',allocationScope:'single',barn:'B'},'2025-01-21'),
    event('asset_edit','EDIT2',{asset:'A',previousRef:'EDIT',category:'equipment',amount:'604',lifeMonths:'5',
      residual:'0',allocationScope:'single',barn:'B'},'2025-02-02'),
    event('pay','WAGE',{invoice:'W',amount:'5'},'2025-01-22'),
    event('pay','PAY',{invoice:'E',amount:'100'},next),
  ],{barns:[{code:'B',name:'Barn'}]});
  assert.deepEqual(amounts(run(state,{to:start,account:'211'}).totals),[0,61000,0,0,61000]);
  const [asset]=run(state,{account:'211',from:next}).rows;
  assert.deepEqual(amounts(asset),[62600,-2200,10000,0,50400]);
  assert.equal(asset.entries.at(-1).meta.againstVoucher,'E');
  const [wages]=run(state,{account:'212'}).rows;
  assert.deepEqual(amounts(wages),[3300,0,500,0,2800]);
  assert.equal(wages.entries[0].meta.partyType,'other');
});

test('تُفصل أرباح الصرف المحققة عن سداد فاتورة بالدينار وتطابق الذمة قيمة الدفتر',()=>{
  const state=farm([cash,event('fx_account','W',{currency:'KWD',precision:3,fxName:'Wallet'}),
    event('fx_rate','Q',{currency:'KWD',purpose:'market',fxRate:'12.5'}),
    event('fx_rate','Q2',{currency:'KWD',purpose:'market',fxRate:'12'},next),
    {...purchase,invoiceRateRef:'Q',price:'2.001'},
    event('pay','PAY',{invoice:'P',amount:'4.005',settlementRateRef:'Q2'},next),
  ]);
  const [supplier]=run(state).rows;
  assert.equal(supplier.closing,state.invoices.find(r=>r.ref==='P').balance);
  assert.equal(supplier.paid,4806);
  assert.equal(supplier.adjustments.get('FX2'),200);
  assert.equal(supplier.entries.at(-1).meta.transactionDebit,4005);
});

test('تُراعى حسابات الذمم المخصصة والتسويات المتعددة والتقريب وإلغاء القيود والأبعاد',()=>{
  const state=farm([event('cost_center','N',{name:'North'}),event('cost_center','S',{name:'South'}),
    {...purchase,qty:'1',price:'1.111',center:'N'},{...purchase,ref:'B',qty:'1',price:'2.222',center:'S'},
  ],{baseCurrency:'KWD',basePrecision:3});
  state.cancelledLedger=[{...state.journal.find(l=>l.ref==='P'),cancelled:true}];
  assert.equal(run(state,{}, {glFlags:'cancelled',center:'N'}).totals.closing,1111);
  assert.equal(run(state).totals.closing,3333);
  const trial=['260','450','460','470'].map(account=>({account,name:account,group:account==='260'?'liability':'income'}));
  const chartOfAccounts=trial.map(a=>({...a,code:a.account,accountType:a.account==='260'?'Payable':
    a.account==='470'?'Round Off':'Income Account'}));
  const lines=[{account:'260',party:'Vendor',credit:0,debit:201},{account:'450',debit:0,credit:120},
    {account:'460',debit:0,credit:80},{account:'470',debit:0,credit:1}];
  const journal=[event('journal','J',{lines})];
  const custom={trial,chartOfAccounts,events:journal,start,month:'2025-03',journal};
  assert.deepEqual([...customerLedgerAccount(custom,true)],['211','212','AD1','260']);
  const {accounts,totals}=run(custom);
  assert.deepEqual(accounts,['450','460']);
  assert.deepEqual([...totals.adjustments.values()],[120,80]);
  assert.deepEqual(amounts(totals),[0,0,1,0,-201]);
});
