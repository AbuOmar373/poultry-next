import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, TYPES } from '../lib/engine.mjs';
import { accountingPayload } from '../app/accounts/_api/ledger.js';
import { bookView } from '../public/accounting-books.js';
import * as banking from '../public/accounting-banking.js';
import * as fx from '../public/accounting-fx.js';
import { openStatement, previewStatement, statementPayload } from '../public/accounting-statement.js';

const date = '2026-01-01', feb = '2026-02-01';
const event = (type,ref,data) => ({ type, ref, date, ...data });
const journal = event('journal', 'JV', {note:'متكرر',lines:[
  { account:'111', debit:'1.005' }, { account:'301', credit:'2.010' }, { account:'111', debit:'1.005' },
]});
const part = event('clearance','C1',{transactionRef:'JV',cashAccount:'111',lineNo:3,allocatedAmount:701});
const finish = {...part,ref:'C2',date:feb,allocatedAmount:304};
function context(events, view='bank-reconciliation', month='2026-02') {
  const data = { start:date, mode:'live', items:[], locations:[], barns:[], baseCurrency:'KWD', events };
  const field = (name,label,value) => ({name,label,value});
  const ctx = {
    state:{...data,...compute(data,month),closedThrough:'2026-01-31'},
    month,view,params:new URLSearchParams(),TYPE:TYPES,tr:String,E:String,F:(n,d)=>n.toFixed(d),M:String,
    table:(heads,rows,{total}={})=>{
      for (const row of rows) assert.equal(row.length,heads.length);
      if (total) assert.equal(total.length,heads.length);
      return rows.flat().join(' ');
    },
    btn:(_,action,value)=>action+'/'+value,link:String,refText:String,pill:String,panel:(_,hint,body)=>body,
    field:String,list:JSON.stringify,df:field,tf:field,nf:field,noteField:()=>field('note','note'),
    today:()=>'2026-02-28',defaultDate:()=>feb,newRef:()=> 'MATCH',
    csv:(_,heads,rows)=>rows.map(row=>{
      assert.equal(heads.length,row.length);
      return Object.fromEntries(heads.map((h,i)=>[h,row[i]]));
    }),
    dialog:(_,hint,form)=>{ ctx.form=form; },
    formHTML:(id,fields,body,attrs)=>({id,fields,body,attrs}),
  };
  return ctx;
}

test('التسوية تعرض الرصيد المتبقي فقط وتحسب المقبوضات بتاريخ كل دفعة', () => {
  const before = context([journal,part,finish],'bank-reconciliation','2026-01');
  assert.deepEqual(banking.clearanceSummary(before.state)[0],{
    code:'111',cleared:0,partial:1,received:701,paid:0,pending:2,pendingAmount:1309,balance:2010,
  });
  const ctx = context([journal,part]);
  ctx.params.set('status','partial');
  const table = bookView(ctx);
  assert.match(table,/data-acc-difference="701"/);
  assert.match(table,/detail\/C1/);
  assert.doesNotMatch(table,/void\/C1/);
  assert.match(table,/acc-clear\/\["111","JV",3\]/);
  const [row] = bookView(ctx,true);
  assert.equal(row['المبلغ المطابق'],0.701);
  assert.equal(row['المتبقي للمطابقة'],0.304);
  const after = context([journal,part,finish]);
  assert.deepEqual(banking.clearanceSummary(after.state)[0],{
    code:'111',cleared:1,received:304,paid:0,pending:1,pendingAmount:1005,balance:2010,
  });
  const complete = bookView(after);
  assert.match(complete,/data-acc-difference="1005"/);
  assert.match(complete,/void\/C2/);
  assert.doesNotMatch(complete,/void\/C1|acc-clear\/\["111","JV",3\]/);
});

test('النماذج تحفظ الأجزاء بوحدات صحيحة وتحتفظ بالطلب القديم للمبلغ الكامل', () => {
  const form = {id:'acc-clear',dataset:{value:'["111","JV",3]',matchPrecision:'3',matchTotal:'1005'}};
  const save = allocatedAmount=>accountingPayload(form,{ref:'C1',date,allocatedAmount})[1].event;
  assert.equal(save('0.701').allocatedAmount,701);
  assert.equal(save('0.001').allocatedAmount,1);
  assert.equal(save('0.0001').allocatedAmount,null);
  assert(!Object.hasOwn(save('1.005'),'allocatedAmount'));
  assert.equal(save('0.304').lineNo,3);
});

const fxEvents = [
  event('capital','CAP',{amount:'100'}),
  event('fx_account','USD',{currency:'USD',precision:2,fxName:'US'}),
  event('fx_rate','R',{currency:'USD',fxRate:'0.315',purpose:'market'}),
  event('fx_buy','DEPOSIT',{fxAccount:'USD',rateRef:'R',cashAccount:'111',units:'20.12'}),
  event('fx_clearance','FC1',{fxAccount:'USD',transactionRef:'DEPOSIT',allocatedAmount:1010}),
];
test('يفتح حساب التسوية ودفتر العملة كشف الحساب المحدد لإضافة حركات أو مراجعتها', () => {
  const link = (view,label,filters)=>view+'/'+JSON.stringify(filters);
  const cash = bookView({...context([journal]),link});
  assert.match(cash,/acc-feed-statement\/111/);
  assert.match(cash,/bank-feed\/\{"account":"111"\}/);
  const ctx = context(fxEvents,'currency-ledger');
  ctx.params.set('fxAccount','USD');
  const wallet = fx.render({...ctx,link,panel:(_,hint,body,tools)=>body+tools});
  assert.match(wallet,/acc-feed-statement\/fx:USD/);
  assert.match(wallet,/bank-feed\/\{"fxAccount":"USD"\}/);
});
test('يميز دفتر العملات بين دقة المحفظة وأجزاء الألف ويتيح مطابقة المتبقي', () => {
  const ctx = context(fxEvents,'currency-ledger');
  const [row] = banking.walletClearanceSummary(ctx.state);
  assert.deepEqual([row.balance,row.pendingAmount,row.partial],[20120,10020,1]);
  assert.match(fx.render(ctx), /acc-fx-clear\/DEPOSIT/);
  const [csv] = fx.render(ctx,true);
  assert.equal(csv['المبلغ المطابق'],10.1);
  assert.equal(csv['المتبقي للمطابقة'],10.02);
  fx.open(ctx,'acc-fx-clear','DEPOSIT');
  assert.match(ctx.form.attrs,/data-match-precision="2"/);
  assert.equal(ctx.form.fields.find(f=>f.name==='allocatedAmount').max,'10.02');
  const form = {...ctx.form,dataset:{matchPrecision:'2',matchTotal:'2012'}};
  const raw = {fxAccount:'USD',transactionRef:'DEPOSIT',ref:'FC2',date:feb,allocatedAmount:'10.02'};
  const saved = fx.payload(form,raw)[1].event;
  assert.equal(saved.allocatedAmount,1002);
  const done = context([...fxEvents,saved],'currency-ledger');
  assert.doesNotMatch(fx.render(done),/acc-fx-clear\/DEPOSIT|void\/FC1/);
  assert.match(fx.render(done),/void\/FC2/);
  const [final] = banking.walletClearanceSummary(done.state);
  assert.deepEqual([final.received,final.pendingAmount,final.cleared],[10020,0,1]);
  const [summary] = banking.render({...ctx,view:'bank-clearance-summary'},true).filter(row=>row['الحساب'].includes('USD'));
  assert.equal(summary['الرصيد المتوقع في كشف البنك'],10.1);
});

test('سجل الشيكات ودفتر العملة يعرضان التخصيص نفسه دون تكرار مطابقة سند الصرف', () => {
  const events = [...fxEvents,
    event('bank_profile','BANK',{fxAccount:'USD',name:'Bank',accountTail:'0017',accountType:'Current'}),
    event('cheque_template','PRINT',{name:'Cheque',width:175,height:80,dateLeft:10,dateTop:10,
      payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27}),
    event('open_due','INV',{direction:'ap',amount:'5',party:'Seller'}),
    event('pay','PAID',{invoice:'INV',fxAccount:'USD',amount:'3.15',paymentRateRef:'R'}),
    event('cheque_issue','CH',{paymentRef:'PAID',templateRef:'PRINT',payee:'Seller',chequeNo:'007',chequeDate:feb}),
    event('cheque_clearance','CLR',{transactionRef:'CH',allocatedAmount:352,date:feb}),
  ];
  const ctx = context(events,'cheque-register');
  const [cheque] = banking.render(ctx,true);
  assert.equal(cheque['المتبقي للمطابقة'],6.48);
  assert.match(banking.render(ctx),/void\/CLR/);
  const wallet = fx.render({...ctx,view:'currency-ledger'});
  assert.match(wallet,/acc-banking-clear\/CH/);
  assert.doesNotMatch(wallet,/acc-fx-clear\/PAID/);
  banking.open(ctx,'acc-banking-clear','CH');
  assert.equal(ctx.form.fields.find(f=>f.name==='allocatedAmount').max,'6.48');
  const form = {...ctx.form,dataset:{matchPrecision:'2',matchTotal:'1000'}};
  const raw = {transactionRef:'CH',ref:'CLR2',date:feb,allocatedAmount:'6.48'};
  const saved = banking.payload(form,raw)[1].event;
  const done = context([...events,saved],'cheque-register');
  const html = banking.render(done);
  assert.doesNotMatch(html,/acc-banking-clear/);
  assert.match(html,/void\/CLR.*void\/CLR2/);
  assert.equal(banking.walletClearanceSummary(done.state)[0].paid,10000);
});

test('يتطلب الكشف إذنًا صريحًا لكل جزء ويرفض التجاوز والتكرار غير المقصود', () => {
  const ctx = context([journal,part]);
  const rows = (...values)=>previewStatement('date,transactionRef,amount,lineNo,partial\n'+
    values.map(v=>feb+',JV,'+v).join('\n'),ctx,'111');
  assert.deepEqual(rows('0.004,3,1','0.300,3,1','1.005,1,').map(r=>[r.allocatedAmount,r.error]),
    [[4,''],[300,''],[undefined,'']]);
  assert(rows('0.005,3,1','0.300,3,1').every(r=>r.error));
  assert(rows('1.005,1,','0.300,1,1').every(r=>r.error));
  for (const value of ['1.005,3,','0.304,3,','-0.304,3,1','0.001,,1','0.305,3,1','0,3,1'])
    assert(rows(value)[0].error,value);
  assert.throws(()=>rows('0.304,3,yes'));
  const fxCtx = context(fxEvents);
  const wallet = remaining=>previewStatement('date,transactionRef,amount,partial\n'+feb+',DEPOSIT,'+remaining+',1',fxCtx,'fx:USD')[0];
  assert.equal(wallet('10.02').allocatedAmount,1002);
  assert.equal(wallet('10.02').error,'');
  for (const raw of ['10.03','0.001','-10.02']) assert(wallet(raw).error);
});

test('استيراد دفعات من الكشف يرسل المبالغ والسطور المحددة دون المبالغ المتبقية المحلية', async t => {
  const ctx = context([journal,part]);
  const previous = globalThis.document;
  t.after(()=>{ if (previous) globalThis.document=previous; else delete globalThis.document; });
  const source = 'date,transactionRef,amount,lineNo,partial\n'+feb+',JV,0.004,3,1\n'+feb+',JV,0.300,3,1';
  const file = {files:[{size:source.length,text:async()=>source}]};
  const previews = {querySelectorAll:()=>[0,1].map(line=>({dataset:{line},checked:line===1}))};
  const controls = {'input[type=file]':file,'[data-preview]':previews,'button[type=submit]':{},'.form-error':{},
    '[data-template]':{},'[data-template-partial]':{}};
  const form = {isConnected:true,querySelector:key=>controls[key]};
  globalThis.document={getElementById:()=>form};
  openStatement(ctx,'111');
  await file.onchange();
  assert.deepEqual(statementPayload(form),{cashAccount:'111',entries:[
    {date:feb,ref:'MATCH-1',transactionRef:'JV',lineNo:3,amount:300,allocatedAmount:300},
  ]});
});
