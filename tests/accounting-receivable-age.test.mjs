import assert from 'node:assert/strict';
import test from 'node:test';
import {normalizeEvent} from '../lib/engine.mjs';
import {ageReceivable,receivableTerms} from '../app/accounts/_components/parties/receivable-age.js';

const date='2024-02-28';
const term=(ref,percentages)=>normalizeEvent({
  type:'payment_term',ref,date,name:'Plan '+ref,
  installments:percentages.map((percent,i)=>({days:i*15,percent})),
});
const state={setup:[term('A',[30,50,20]),term('B',[33.33,33.33,33.34]),term('C',[50,50]),
  normalizeEvent({type:'payment_term',ref:'NET',date,name:'Net 30',days:30})]};
const sale={ref:'SALE',event:{type:'sale',termRef:'A'},date,due:'2024-03-29',currency:'SAR',precision:2,
  invoiced:10000,paid:0,credit:0,outstanding:10000,future:0,futureRefs:[],futurePayments:[]};
const sum=(rows,key)=>rows.reduce((total,row)=>total+row[key],0);

test('يحدد يوم الاستحقاق وأول وآخر يوم في كل شريحة دون إسقاط أرصدة سالبة',()=>{
  for (const [days,bucket] of [[-1,-1],[0,0],[30,0],[31,1],[60,1],[61,2],[90,2],[91,3],[120,3],[121,4]]) {
    const asOf=new Date(Date.parse(sale.due)+days*86400000).toISOString().slice(0,10);
    const row=ageReceivable({...sale,outstanding:-7},{asOf});
    assert.equal(row.age,days);
    assert.equal(row.notDue,days<0?-7:0);
    assert.equal(row.totalDue,days<0?0:-7);
    assert.equal(row.buckets.length,5);
    assert.equal(row.buckets.indexOf(-7),bucket);
    assert.equal(row.notDue+row.buckets.reduce((a,b)=>a+b),-7);
  }
});

test('تستخدم الأعمار تاريخ الترحيل عند غياب الاستحقاق وتحترم النطاق المخصص والسنة الكبيسة',()=>{
  const opts={asOf:'2024-03-01',ranges:[0,1,7]};
  const posting=ageReceivable(sale,{...opts,basis:'posting'});
  assert.equal(posting.age,2);
  assert.deepEqual(posting.buckets,[0,0,10000,0]);
  assert.deepEqual(ageReceivable({...sale,due:''},opts).buckets,posting.buckets);
  const due=ageReceivable(sale,opts);
  assert.equal(due.age,-28);
  assert.equal(due.notDue,10000);
  assert.equal(due.totalDue,0);
});

test('تتبع الأقساط أقدم استحقاق بالسداد والإشعار حتى التاريخ المختار فقط',()=>{
  const invoice={...sale,event:{type:'sale',termRef:'C'},paid:2000,credit:300,outstanding:7700,
    invoice:{paid:7000,balance:2700,dueDate:'2024-03-14'}};
  const before=structuredClone(invoice);
  const rows=receivableTerms(invoice,state);
  assert.deepEqual(rows.map(r=>[r.termIndex,r.due,r.invoiced,r.paid,r.credit,r.outstanding]),[
    [1,'2024-02-28',5000,2000,300,2700],[2,'2024-03-14',5000,0,0,5000],
  ]);
  assert(rows.every(r=>r.invoiceGrandTotal===10000 && r.term==='Plan C'));
  assert.deepEqual(invoice,before);
  assert.deepEqual(receivableTerms({...sale,invoice:{balance:0,paid:10000}},state)
    .map(r=>r.outstanding),[3000,5000,2000]);
});

test('يتوزع سند لاحق على قسطين ويحتفظ كل قسط بمراجع السداد الفعلية وبالرصيد التاريخي',()=>{
  const invoice={...sale,future:3500,futureRefs:['P1','P2'],futurePayments:[
    {ref:'P1',date:'2024-03-04',amount:2000},{ref:'P2',date:'2024-03-05',amount:1500},
  ]};
  const before=structuredClone(invoice);
  const rows=receivableTerms(invoice,state);
  assert.deepEqual(rows.map(r=>[r.future,r.remaining,r.outstanding,r.futureRefs]),[
    [3000,0,3000,['P1','P2']],[500,4500,5000,['P2']],[0,2000,2000,[]],
  ]);
  assert.deepEqual(rows.map(r=>r.futurePayments.map(p=>p.amount)),[[2000,1000],[500],[]]);
  assert.deepEqual(invoice,before);
  assert.equal(sum(rows,'outstanding'),10000);
  assert.equal(sum(rows,'future'),3500);
});

test('تبقى فروق التقريب والسداد بالعملة الأجنبية حتى آخر وحدة عند توزيع الأقساط',()=>{
  const invoice={...sale,event:{type:'sale',termRef:'B'},currency:'KWD',precision:3,invoiced:1001,
    paid:640,credit:360,outstanding:1,future:500,futurePayments:[{ref:'P',date:'2024-04-01',amount:500}]};
  const rows=receivableTerms(invoice,state);
  assert.deepEqual(rows.map(r=>[r.invoiced,r.paid,r.credit,r.outstanding,r.future]),[
    [334,334,0,0,0],[333,306,27,0,0],[334,0,333,1,1],
  ]);
  for (const key of ['invoiced','paid','credit','outstanding']) assert.equal(sum(rows,key),invoice[key]);
  assert.equal(sum(rows,'remaining'),0);
});

test('يحفظ فائض التسوية في صف مستقل ولا ينشئ أقساطًا للمستندات غير المجدولة',()=>{
  const invoice={...sale,paid:9000,credit:2000,outstanding:-1000};
  const rows=receivableTerms(invoice,state);
  assert.equal(rows.length,4);
  assert.deepEqual(rows.map(r=>r.outstanding),[0,0,0,-1000]);
  for (const key of ['invoiced','paid','credit','outstanding']) assert.equal(sum(rows,key),invoice[key]);
  for (const event of [{type:'journal'},{type:'sale',termRef:'NET'},{type:'sale',termRef:'MISSING'}]) {
    const unsplit=receivableTerms({...sale,event},state);
    assert.equal(unsplit.length,1);
    assert.equal(unsplit[0].outstanding,10000);
    assert.equal(unsplit[0].due,sale.due);
  }
});
