import test from 'node:test';
import assert from 'node:assert/strict';
import {compute,interpolate,TYPES} from '../lib/engine.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {journalPreferences,journalRegister,exportJournals} from '../app/accounts/_components/journals/register.js';
import {exportAccountingReport} from '../app/accounts/_components/reports/financial.js';

const start = '2026-04-01', month = '2026-04';
function context(filters={},view='journal-entry') {
  const events = [
    {type:'journal',ref:'OPEN',date:start,opening:true,note:'Opening',lines:[{account:'111',debit:'2'},{account:'301',credit:'2'}]},
    {type:'capital',ref:'CAP',date:start,amount:'10'},
    {type:'journal',date:'2026-04-02',ref:'J1',note:'Bank',lines:[
      {account:'111',debit:'3'},{account:'111',debit:'7'},{account:'301',credit:'10'}]},
    {type:'reverse_journal',date:'2026-04-03',ref:'R',journalRef:'J1',note:'Undo'},
  ];
  const seed = {events,start,name:'Farm',items:[],locations:[],barns:[]};
  const state = {...seed,...compute(seed,month),setup:[{type:'finance_book',ref:'STD',name:'Standard'}],
    professional:[{kind:'custom-dimension',code:'ZONE',name:'Zone',options:[{code:'X',name:'West'}]}],
    journalEntries:[{...events[0],voucherType:'opening'},{...events[2],voucherType:'bank',lines:[
      {...events[2].lines[0],debit:'1.00',fxRate:'3.000000',currency:'USD',rateRef:'Q',party:'Vendor',reference:'CAP'},
      ...events[2].lines.slice(1)]}],
    journalDrafts:[{...events[2],ref:'D'}],cancelledJournals:[{...events[2],ref:'C',voidReason:'Duplicate'}],
    clearances:[{transactionRef:'J1',cashAccount:'111',lineNo:2,allocatedAmount:200}]};
  for (const j of state.journal.filter(r=>['J1','R'].includes(r.ref)))
    Object.assign(j.lines[1],{book:'STD',dimensions:{ZONE:'X'}});
  const query = new URLSearchParams({desk:'professional',month,...filters});
  const {params} = farmRoute('/accounts/'+view+'?'+query);
  return {state,month,params,view,journals:journalPreferences(),TYPE:TYPES,tr:interpolate,
    csv:(_,heads,rows)=>rows.map(row=>Object.fromEntries(heads.map((key,i)=>[key,row[i]])))};
}

test('سجل اليومية يفصل المستندات غير المرحلة ويقيّد التصفية والتصدير بالبند نفسه',()=>{
  const ctx=context();
  const report=journalRegister(ctx);
  assert.deepEqual(report.totals,{count:4,drafts:1,debit:3200,credit:3200});
  assert.equal(report.rows.find(r=>r.ref==='OPEN').bank.length,0);
  const scoped=context({period:'year',status:'bank_cash',book:'STD','dimension-ZONE':'X',account:'111'});
  assert.equal(scoped.params.get('period'),'year');
  const data=journalRegister(scoped);
  assert.deepEqual(data.rows.map(r=>r.ref),['J1']);
  assert.deepEqual(data.totals,{count:1,drafts:0,debit:700,credit:0});
  assert.equal(data.rows[0].cleared,'partial');
  assert.equal(data.rows[0].included[0].bank.remainingAmount,500);
  assert.equal(data.all.find(r=>r.ref==='J1').credit,1000);
  const rows=exportJournals(scoped,data);
  assert.equal(rows.length,1);
  assert.equal(rows[0].Zone,'X');
  assert.equal(rows[0]['رقم البند'],2);
  assert.equal(rows[0]['دفتر مالي'],'STD');
  scoped.journals.currency='USD';
  assert.equal(journalRegister(scoped).rows.length,0);
});

test('تحتفظ القيود العكسية بجهة المبلغ الأجنبي والطرف والمرجع عند التصدير',()=>{
  const ctx=context({status:'reversal'});
  ctx.journals.currency='USD';
  const data=journalRegister(ctx);
  assert.deepEqual(data.rows.map(row=>[row.ref,row.debit,row.credit]),[['R',0,300]]);
  const [row]=exportJournals(ctx,data);
  assert.equal(row['دائن بعملة الحساب'],'1.00');
  assert.equal(row['المستند المرتبط'],'CAP');
  assert.equal(row['الطرف'],'Vendor');
  assert.equal(row['سعر الصرف'],'3.000000');
});

test('يتيح سجل استبعاد الأصل الإلغاء دون إنشاء قيد عكسي',()=>{
  const ctx=context();
  ctx.state.journalEntries[0].voucherType='asset_disposal';
  const row=journalRegister(ctx).rows.find(r=>r.ref==='OPEN');
  assert.equal(row.canReverse,false);
  assert.equal(row.canCancel,true);
});

test('تصفية الأستاذ بالمستند تعرض حركته فقط وتحتفظ برصيد ما قبلها وتفصل الافتتاحي',()=>{
  const gl=context({voucher:'J1',day:'2026-04-02',account:'111'},'general-ledger');
  const rows=exportAccountingReport(gl.view,gl);
  assert.deepEqual(rows.map(r=>r['مدين']),[3,7,10]);
  assert.deepEqual(rows.map(r=>r['الرصيد المدين']),[15,22,'']);
  const opening=context({voucher:'OPEN',day:start,account:'111'},'general-ledger');
  assert.equal(exportAccountingReport(opening.view,opening)[0]['مدين'],2);
  const trial=context({},'trial-balance');
  const totals=exportAccountingReport(trial.view,trial).at(-1);
  assert.equal(totals['أول المدة مدين'],2);
  assert.equal(totals['مدين'],30);
});
