import assert from 'node:assert/strict';
import test from 'node:test';
import {compute} from '../lib/engine.mjs';
import {ledgerPostings} from '../app/accounts/_components/reports/gl-report.js';
import {customerLedger,customerLedgerAccount} from '../app/accounts/_components/parties/customer-ledger.js';

const start='2025-01-01',end='2025-03-31';
const e=(type,ref,fields,date=start)=>({type,ref,date,...fields});
const purchase=e('purchase','P',{item:'F',location:'MAIN',qty:'5',price:'10',party:'Client'});
const sale={...purchase,type:'sale',ref:'S',product:'item'};
function farm(events,extra={}) {
  const data={start,events,mode:'live',barns:[],items:[{code:'F',group:'feed'}],locations:[{code:'MAIN'}],...extra};
  return {...data,...compute(data,'2025-03')};
}
function run(state,options={},params={}) {
  const {from=start,to=end}=options;
  const ctx={state,tr:String,params:new URLSearchParams({glFrom:from,glTo:to,glFlags:'allBooks',...params})};
  const ledger=ledgerPostings(ctx,state.month);
  assert.equal(ledger.error,'');
  const result=customerLedger(state,ledger.postings,{from,to,...options});
  for (const r of [...result.rows,result.totals]) {
    assert.equal(r.opening+r.debit-r.credit,r.closing);
    assert.equal(r.opening+r.invoiced-r.paid-r.returned-[...r.adjustments.values()].reduce((s,n)=>s+n,0),r.closing);
    if (r.entries) assert.equal(r.entries.at(-1)?.balance ?? r.opening,r.closing);
  }
  return result;
}
const amounts=r=>[r.opening,r.invoiced,r.paid,r.returned,r.closing];

test('يفصل افتتاح الدفتر عن المبيعات والقبض والإشعارات مع بقاء المورد المطابق خارج كشف العملاء',()=>{
  const state=farm([purchase,sale,
    e('open_due','O',{direction:'ar',party:'Client',amount:'12.34'}),
    e('debit_note','D',{invoice:'S',amount:'5',note:'Fees'},'2025-01-11'),
    e('credit_note','C',{invoice:'S',amount:'3',note:'Discount'},'2025-01-13'),
    e('receive','R',{invoice:'S',amount:'30'},'2025-01-30'),
    e('receive','LATER',{invoice:'S',amount:'22'},'2025-02-01'),
  ]);
  const to='2025-01-31';
  const {rows,accounts}=run(state,{to});
  assert.equal(rows.length,1);
  assert.deepEqual(accounts,[]);
  const [row]=rows;
  assert.deepEqual(amounts(row),[1234,5500,3000,300,3434]);
  assert.deepEqual(row.openingEntries.map(r=>r.ref),['O']);
  assert.deepEqual(row.entries.map(r=>[r.ref,r.balance]),[['S',6234],['D',6734],['C',6434],['R',3434]]);
  assert.deepEqual(amounts(run(state,{to,showOpening:true}).totals),[0,6734,3000,300,3434]);
  assert.deepEqual(amounts(run(state,{to,ignoreNotes:true}).totals),[1234,5000,3000,0,3234]);
  const next=run(state,{from:'2025-02-01',ignoreNotes:true});
  assert.deepEqual(amounts(next.totals),[3434,0,2200,0,1234]);
  assert.deepEqual(run(state,{keys:new Set()}).rows,[]);
});

test('يتوزع شطب عدة عملاء على أصحاب الفواتير فقط حتى بعد التصفية وعكس القيد',()=>{
  const state=farm([purchase,{...sale,qty:'2'},{...sale,ref:'B',qty:'3'},
    e('journal','WO',{note:'Write-off',postedWriteOff:{side:'ar',refs:['S','B']},
      lines:[{account:'112',credit:'20'},{account:'112',credit:'30'},{account:'519',debit:'50'}]},'2025-01-15'),
    e('reverse_journal','REV',{journalRef:'WO',note:'Correction'},'2025-02-01'),
  ]);
  for (const bill of state.invoices) bill.partyKey='K-'+bill.ref;
  const to='2025-01-31';
  const {rows,totals,accounts}=run(state,{to});
  assert.deepEqual(accounts,['519']);
  assert.deepEqual(amounts(totals),[0,5000,0,0,0]);
  assert.equal(totals.adjustments.get('519'),5000);
  assert.notEqual(rows[0].party,rows[1].party);
  for (const [ref,value] of [['S',2000],['B',3000]]) {
    const keys=new Set(['K-'+ref]);
    const selected=run(state,{keys,to}).rows;
    assert.equal(selected.length,1);
    assert.equal(selected[0].adjustments.get('519'),value);
    assert.equal(selected[0].entries.at(-1).meta.againstVoucher,ref);
    const undo=run(state,{keys,from:'2025-02-01'}).totals;
    assert.equal(undo.adjustments.get('519'),-value);
    assert.deepEqual(amounts(undo),[0,0,0,0,value]);
  }
});

test('تُعرض مطابقة السلفة وفك ارتباطها مرة في كل حساب دون تضخيم الفواتير والتحصيل',()=>{
  const state=farm([purchase,sale,
    e('advance','A',{direction:'ar',party:'Client',amount:'30',cashAccount:'111'}),
    e('allocate_advance','M',{invoice:'S',transactionRef:'A',amount:'25'},'2025-01-20'),
    e('unlink_payment','U',{invoice:'S',transactionRef:'M',note:'Correction'},'2025-02-01'),
    e('refund_advance','RF',{transactionRef:'A',amount:'15',cashAccount:'111'},'2025-02-02'),
  ]);
  const to='2025-01-31';
  assert.deepEqual(amounts(run(state,{to}).totals),[0,5000,3000,0,2000]);
  assert.deepEqual(amounts(run(state,{to,account:'112'}).totals),[0,5000,2500,0,2500]);
  assert.deepEqual(amounts(run(state,{to,account:'AD2'}).totals),[0,0,500,0,-500]);
  const [row]=run(state,{from:'2025-02-01'}).rows;
  assert.deepEqual(amounts(row),[2000,0,-1500,0,3500]);
  assert.deepEqual(row.entries.map(l=>[l.ref,l.balance]),[['U',4500],['U',2000],['RF',3500]]);
});

test('تظهر قيمة المرتجع ورد النقد كاملين ويظل رصيد العميل مطابقاً لقيود الذمم',()=>{
  const state=farm([purchase,sale,e('receive','R',{invoice:'S',amount:'40'}),
    e('return_item','RET',{invoice:'S',qty:'2',refundAmount:'10',cashAccount:'111',note:'Defect'},'2025-02-01'),
    e('return_item','RT2',{invoice:'S',qty:'1',refundAmount:'10',cashAccount:'111',note:'Defect'},'2025-03-01'),
  ]);
  const feb=run(state,{from:'2025-02-01',to:'2025-02-28'});
  assert.deepEqual(amounts(feb.totals),[1000,0,-1000,2000,0]);
  assert.equal(feb.totals.credit,1000);
  assert.deepEqual(amounts(run(state,{from:'2025-03-01'}).totals),[0,0,-1000,1000,0]);
  assert.deepEqual(amounts(run(state).totals),[0,5000,2000,3000,0]);
});

test('يصنف السداد المقابل لمرتجع سابق تحصيلاً سالباً ويحفظ فروق الصرف بدقة العملة',()=>{
  const state=farm([
    e('fx_account','W',{currency:'KWD',precision:3,fxName:'Wallet'}),
    e('fx_rate','Q',{currency:'KWD',purpose:'market',fxRate:'12.5'}),
    e('fx_rate','Q2',{currency:'KWD',purpose:'market',fxRate:'12'},'2025-02-01'),
    purchase,{...sale,invoiceRateRef:'Q',price:'2.001'},
    e('receive','R',{invoice:'S',amount:'4.005',settlementRateRef:'Q2'},'2025-02-01'),
  ]);
  const [customer]=run(state).rows;
  assert.equal(customer.closing,state.invoices.find(r=>r.ref==='S').balance);
  assert.equal(customer.paid,4806);
  assert.equal(customer.adjustments.get('FX3'),200);
  assert.equal(customer.entries.at(-1).meta.transactionCredit,4005);

  const meta={voucherCode:'journal',partyType:'customer',party:'Client',againstVoucher:'CN'};
  const legs=[{date:'2025-02-05',ref:'PAY',account:'112',debit:2000,credit:0,meta}];
  const report=customerLedger({returns:[{ref:'CN',side:'ar',date:start}]},legs,{from:'2025-02-01',to:end});
  assert.deepEqual(amounts(report.totals),[0,0,-2000,0,2000]);
});

test('يحترم دفتر العميل الأبعاد والحسابات المخصصة والعملة بثلاث منازل ولا يتضمن القيود الملغاة',()=>{
  const state=farm([e('cost_center','A',{name:'East'}),e('cost_center','B',{name:'West'}),
    purchase,{...sale,qty:'1',price:'1.111',center:'A'},{...sale,ref:'X',qty:'1',price:'2.222',center:'B'},
  ],{baseCurrency:'KWD',basePrecision:3});
  const source=state.journal.find(l=>l.ref==='S');
  state.cancelledLedger=[{...source,cancelled:true}];
  assert.equal(run(state,{}, {glFlags:'cancelled',center:'A'}).totals.closing,1111);
  assert.equal(run(state).totals.closing,3333);
  const trial=['160','550','560','570'].map(account=>({account,name:account,group:account==='160'?'asset':'expense'}));
  const chartOfAccounts=trial.map(a=>({...a,code:a.account,accountType:a.account==='160'?'Receivable':
    a.account==='570'?'Round Off':'Expense Account'}));
  const lines=[{account:'160',party:'Alice',credit:201,debit:0},{account:'550',debit:120,credit:0},
    {account:'560',debit:80,credit:0},{account:'570',debit:1,credit:0}];
  const journal=[e('journal','J',{lines})];
  const custom={trial,chartOfAccounts,events:journal,start,month:'2025-03',journal};
  assert.deepEqual([...customerLedgerAccount(custom)],['112','AD2','160']);
  const {accounts,totals}=run(custom);
  assert.deepEqual(accounts,['550','560']);
  assert.deepEqual([...totals.adjustments.values()],[120,80]);
  assert.deepEqual(amounts(totals),[0,0,1,0,-201]);
});
