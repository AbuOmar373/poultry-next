import test from 'node:test';
import assert from 'node:assert/strict';
import {compute} from '../lib/engine.mjs';
import {cards,olderTransactions,reconciliationReport,render} from '../app/accounts/_components/banking/reconciliation-reports.js';

const start='2025-09-01',from='2025-09-05',to='2025-09-08',next='2025-09-10';
const cash={cashAccount:'111',key:'111',label:'Main',currency:'KWD',precision:3};
const wallet={fxAccount:'111',key:'fx:111',label:'Wallet',currency:'USD',precision:2};
const frame=(view='reconciliation',selected=cash)=>({from,to,entries:[],view,selected});
function context(state,query='') {
  return {state,view:'bank-reconciliation',params:new URLSearchParams(query),E:String,tr:String,
    btn:(label,action,ref)=>[label,action,ref].join('/'),link:(view,title,params)=>view+'?'+new URLSearchParams(params),
    pill:String,table:(heads,rows)=>JSON.stringify(rows),panel:(name,sub,body)=>body,
    csv:(name,heads,rows)=>{
      assert.ok(rows.every(r=>r.length===heads.length));
      return {name,heads,rows};
    }};
}
const line=(debit,credit=0,book='')=>({account:'111',debit,credit,book});
const clearance=(ref,transactionRef,date)=>({ref,transactionRef,date,cashAccount:'111'});

test('يحسب رصيد التسوية بإشارة كل تخصيص سابق للترحيل ويضم البنود العامة إلى الدفتر المحدد',()=>{
  const state={chartOfAccounts:[{code:'111',cash:true}],events:[{type:'open_cash',ref:'O'}],
    journal:[{date:start,ref:'O',lines:[line(1000)]}],clearances:[]};
  for (const [i,book] of [null,'','MAIN','SECOND'].entries()) {
    state.journal.push({date:from,ref:'out'+i,lines:[line(0,10,book)]},
      {date:next,ref:'early'+i,lines:[line(0,5,book)]});
    state.clearances.push(clearance('C'+i,'early'+i,from));
  }
  const totals=(query,end=to)=>reconciliationReport(context(state,query),{...frame(),to:end});
  const shared=totals('brBook=shared');
  assert.deepEqual([shared.opening,shared.ledger,shared.receipts,shared.payments,shared.adjustment,shared.expected],
    [1000,980,0,20,-10,990]);
  const main=totals('brBook=MAIN');
  assert.deepEqual([main.payments,main.adjustment,main.expected],[30,-15,985]);
  assert.equal(totals('').expected,980);
  assert.equal(totals('',next).expected,980);
  assert.equal(totals('',next).adjustment,0);
  assert.equal(shared.statement,undefined);
  assert.equal(shared.difference,null);
  const invalid=render(context(state,'brBook=MAIN'),frame('invalid'),true);
  assert.equal(invalid.rows.length,3);
  assert.deepEqual(invalid.rows.map(r=>r[invalid.heads.indexOf('أثر التسوية')]),[-0.005,-0.005,-0.005]);
  assert.match(render(context(state,'brBook=MAIN'),frame(),false),/bfView=invalid.*brBook=MAIN/);
});

test('الرصيد الافتتاحي يشمل القيود غير المطابقة ويستقل كل سطر وتاريخ عن بقية القيد',()=>{
  const journal={date:start,type:'journal',ref:'SPLIT',note:'Deposit',lines:[
    {account:'111',debit:'1.005'},{account:'301',credit:'2.010'},{account:'111',debit:'1.005'}]};
  const part=(ref,date,lineNo,allocatedAmount)=>({...clearance(ref,'SPLIT',date),type:'clearance',lineNo,allocatedAmount});
  const events=[journal,part('C1',from,1,300),part('C2',to,3,1005),part('C3',next,1,705)];
  const input={start,events,mode:'demo',closedThrough:'',items:[],locations:[],barns:[],
    professional:[{kind:'company',currency:'KWD'}]};
  const state={...input,...compute(input,'2025-09'),bankFeed:{balances:[
    {...cash,date:from,amount:300},{...cash,date:to,amount:0}]}};
  const ctx=context(state),data=reconciliationReport(ctx,frame());
  assert.deepEqual([data.opening,data.ledger,data.receipts,data.expected,data.statement,data.difference],
    [2010,2010,705,1305,0,-1305]);
  assert.deepEqual(data.rows.map(r=>[r.ref,r.lineNo,r.status,r.left]),[['SPLIT',1,'partial',705]]);
  const csv=render(ctx,frame(),true);
  assert.equal(csv.rows.length,5);
  assert.equal(csv.rows[0][csv.heads.indexOf('مدين')],0.705);
  assert.equal(csv.rows.at(-1)[csv.heads.indexOf('مدين')],1.305);
  assert.match(cards(ctx,frame()),/acc-feed-drop-balance/);
  assert.doesNotMatch(cards(ctx,{...frame(),to:next}),/acc-feed-drop-balance/);
  assert.equal(reconciliationReport(ctx,{...frame(),to:next}).rows.length,0);
  assert.equal(reconciliationReport(ctx,frame('summary')).rows.length,0);
  assert.equal(reconciliationReport(ctx,{...frame('summary'),from:start}).rows.length,2);
});

test('ملخص السداد الأجنبي يحترم تاريخ مرجع الشيك ودقة المحفظة ولا يضاعف المبالغ',()=>{
  const partial=[{date:from,ref:'C1',allocatedAmount:65},{date:next,ref:'C2',allocatedAmount:85}];
  const state={fx:{movements:[
    {ref:'PE',date:start,fxAccount:'111',units:-1500,book:83200,allocations:partial},
    {ref:'REV',date:start,fxAccount:'111',units:0,book:30000},
    {ref:'ADD',date:from,fxAccount:'111',units:5000,book:83200,clearance:{date:from,ref:'C3'}},
    {ref:'OTHER',date:start,fxAccount:'OTHER',units:10000}]},
    paymentEntries:[{ref:'PE',type:'pay',party:'Vendor',referenceNo:'bank ref',referenceDate:start}],
    banking:{cheques:[{ref:'CH',paymentRef:'PE',chequeNo:'007',chequeDate:from,payee:'Supplier',allocations:partial}]},
    bankFeed:{balances:[{...cash,date:to,amount:0},{...wallet,date:to,amount:435}]}};
  const ctx=context(state,'brBasis=reference&brFrom='+from+'&brTo='+from);
  const model=reconciliationReport(ctx,frame('summary',wallet));
  assert.deepEqual([model.opening,model.ledger,model.payments,model.expected,model.difference],[-150,350,85,435,0]);
  assert.deepEqual(model.rows.map(r=>[r.ref,r.against,r.reference,r.amount,r.cleared]),[['PE','Supplier','007',-150,65]]);
  const result=render(ctx,frame('summary',wallet),true);
  assert.equal(result.rows[0][result.heads.indexOf('المبلغ')],-1.5);
  assert.equal(result.rows[0][result.heads.indexOf('المتبقي للمطابقة')],0.85);
  assert.equal(result.rows[0][result.heads.indexOf('رمز العملة')],'USD');
  assert.equal(reconciliationReport(context(state),frame('summary',wallet)).rows[0].ref,'ADD');
});

test('مبيعات نقدية فورية اختيارية ومطابقات أقدم للحساب المختار وحده',()=>{
  const state={chartOfAccounts:[{code:'111',cash:true}],events:[
    {ref:'INV',date:from,type:'sale'},{ref:'R',date:from,type:'receive',paymentMode:'C',invoice:'INV'},
    {ref:'R2',date:to,type:'receive',paymentMode:'C',invoice:'INV'}],
    setup:[{ref:'C',type:'payment_mode',modeType:'cash'}],
    journal:[{date:from,ref:'R',lines:[line(20)]},{date:to,ref:'R2',lines:[line(10)]}],
    bankFeed:{rows:[
      {...cash,date:'2025-09-02',amount:120,remainingAmount:50},
      {...cash,date:start,amount:120,clearanceRef:'Match'},{...wallet,date:start,amount:5},
      {...cash,date:from,amount:15}]}};
  assert.equal(reconciliationReport(context(state),frame()).receipts,10);
  assert.equal(reconciliationReport(context(state,'brInvoices=1'),frame()).receipts,30);
  assert.equal(reconciliationReport(context(state),frame('match')).receipts,30);
  assert.deepEqual(olderTransactions(state,cash,from),{count:1,oldest:'2025-09-02'});
  assert.match(cards(context(state),frame('match')),/bfState=pending&bfFrom=2025-09-02&bfTo=2025-09-04/);
  state.journal[1].lines[0].debit=Number.MAX_SAFE_INTEGER;
  assert.throws(()=>reconciliationReport(context(state),frame('match')),RangeError);
});
