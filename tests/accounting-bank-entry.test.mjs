import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';

const start='2025-01-01',date='2025-01-07',later='2025-01-15';
const base={cashAccount:'111',currency:'SAR',precision:2};
const wallet={fxAccount:'USD',currency:'USD',precision:2};
const row=(reference,amount,day=date)=>({reference,date:day,amount});
const copy=r=>({id:r.id,date:r.date,amount:r.amount,remainingAmount:r.remainingAmount ?? Math.abs(r.amount)});

test('إنشاء مستند من حركة البنك ومطابقة جميع أطرافه ضمن عملية واحدة',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  const api=async (cookie,path,body,status=200)=>{
    const response=await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify(body),
    }));
    const result=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(result).slice(0,150));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  };
  const tenant='bank-entries',password='Temporary-owner-123';
  const owner=await api('','register',{tenant,username:'owner',name:'مالك',farmName:'Farm',
    email:'bank-entry@example.test',password},201);
  await api(owner,'users',{username:'worker',role:'worker',name:'عامل',password},201);
  const worker=await api('','login',{tenant,username:'worker',password});
  const post=(path,data,status=201)=>api(owner,path+'?mode=live',data,status);
  const state=()=>api(owner,'state?mode=live&month=2025-01');
  const send=(body,status=201,cookie=owner)=>api(cookie,'accounting/bank-entry?mode=live',body,status);
  await post('settings',{name:'Farm',start},200);
  await post('master',{kind:'account',value:{code:'119',group:'asset',cash:true,name:'بنك آخر'}});
  for (const event of [
    {type:'capital',ref:'CAP',amount:'450'},
    {type:'open_due',direction:'ap',party:'Supplier',ref:'AP',amount:'20'},
    {type:'open_due',direction:'ap',party:'Supplier',ref:'AP2',amount:'17'},
    {type:'open_due',direction:'wages',party:'Supplier',ref:'WAGE',amount:'42'},
    {type:'open_due',direction:'ar',party:'Customer',ref:'AR',amount:'7.50'},
    {type:'fx_account',ref:'USD',currency:'USD',precision:2,fxName:'Wallet'},
    {type:'fx_rate',ref:'US',currency:'USD',purpose:'market',fxRate:'3.75'},
  ]) await post('event',{event:{date:start,...event}});
  await post('accounting/bank-statement',{...base,rows:[
    row('IN',3200),row('FEE',-250),row('A',-2700),row('B',-1500,later),row('MOVE',-2515),
    row('PEER-OUT',-1120,'2025-01-09'),
  ]});
  await post('accounting/bank-statement',{...base,cashAccount:'119',rows:[row('PEER-IN',1120)]});
  await post('accounting/bank-statement',{...wallet,rows:[row('BUY',1000),row('FX-ADV',-315,later),
    row('FX-RECEIPT',200,later)]});
  const rows=(await state()).bankFeed.rows;
  const request=(kind,ref,names,fields={},account=base)=>({
    ...account,manual:true,kind,ref,rows:names.map(name=>copy(rows.find(r=>r.description===name))),...fields,
  });
  await t.test('مقارنة المبالغ المصدرية وعزل المزرعة والحساب والاتجاه والصلاحية',async()=>{
    const q=request('journal','INV',['IN'],{lines:[{account:'406',credit:'32'}]});
    await send(q,403,worker);
    await api(owner,'accounting/bank-entry?mode=demo',q,400);
    for (const change of [{cashAccount:'119'},{currency:'KWD'},{precision:3},{rows:[]},
      {rows:q.rows.concat(q.rows)}, {rows:[{...q.rows[0],remainingAmount:3100}]},
      {lines:[{account:'111',credit:'32'}]}, {lines:[{account:'406',credit:'33'}]}])
      await send({...q,...change},400);
    await send(request('journal','INV',['FEE','IN'],{lines:q.lines}),400);
    assert(!(await state()).events.some(e=>e.ref==='INV'));
    for (const bad of [later,'2024-12-31','2025-02-30','',null]) {
      await send({...q,postingDate:bad},400);
      await send({...q,referenceDate:bad},400);
    }
    await send({...q,postingDate:'2025-01-03',referenceDate:'2025-01-04'});
    await send({...q,ref:'INV2'},400);
    const s=await state();
    assert.equal(s.journalEntries.find(e=>e.ref==='INV').referenceNo,'IN');
    assert.equal(s.journalEntries.find(e=>e.ref==='INV').date,'2025-01-03');
    assert.equal(s.journalEntries.find(e=>e.ref==='INV').referenceDate,'2025-01-04');
    assert.equal(s.bankFeed.rows.find(r=>r.description==='IN').allocations[0].date,date);
    assert.equal(s.bankFeed.rows.find(r=>r.description==='IN').remainingAmount,0);
    assert(!s.events.some(e=>e.ref==='INV2'));
  });
  await t.test('دفعة لذمتين وسلفة من حركتين مع التراجع عند اختلاف المبلغ المتوقع',async()=>{
    const q=request('payment','P',['B','A'],{partyRef:'AP',entries:[
      {invoice:'AP',amount:'20'},{invoice:'AP2',amount:'17'},
    ],advanceAmount:500});
    await send({...q,entries:[{invoice:'WAGE',amount:'42'}],advanceAmount:0},400);
    await send({...q,partyRef:'WAGE',entries:[{invoice:'WAGE',amount:'37'}]},400);
    await send({...q,advanceAmount:499},400);
    await send({...q,postingDate:later},400);
    await send({...q,referenceDate:later},400);
    assert(!(await state()).events.some(e=>e.ref==='P'));
    const saved=await send(q);
    assert.deepEqual(saved.refs,['P','P-2','P-3']);
    const s=await state();
    assert.equal(s.paymentEntries.find(e=>e.ref==='P').date,date);
    assert.equal(s.collections.advances.find(a=>a.ref==='P-3').balance,500);
    const shares=name=>s.bankFeed.rows.find(r=>r.description===name).allocations.map(a=>a.allocatedAmount);
    assert.deepEqual(shares('A'),[2000,700]);
    assert.deepEqual(shares('B'),[1000,500]);
  });
  await t.test('تأكيد التحويل يطابق كشفين بسند واحد بتاريخ الحركة الأسبق دون رسوم',async()=>{
    const peer={...copy(rows.find(r=>r.description==='PEER-IN')),manual:true,cashAccount:'119'};
    const q=request('transfer','DUAL',['PEER-OUT'],{account:'119',peer});
    for (const change of [{cashAccount:'111'},{manual:undefined},{amount:-1120},{date:later},
      {remainingAmount:1119},{id:q.rows[0].id}]) await send({...q,peer:{...peer,...change}},400);
    await send({...q,fee:'0.01',feeAccount:'519'},400);
    await send({...q,referenceDate:'2025-01-09'},400);
    await send({...q,rows:q.rows.concat(request('transfer','X',['MOVE']).rows)},400);
    const other={...base,cashAccount:'119'};
    await post('accounting/bank-statement',{...other,rows:[row('NEW-IN',1120),row('LATE-IN',1120,later)]});
    await send(q,400);
    const incoming=(await state()).bankFeed.rows;
    const removeId=incoming.find(r=>r.description==='NEW-IN').id;
    await post('accounting/bank-statement',{...other,removeId,reason:'تصحيح'});
    await send({...q,peer:{...peer,...copy(incoming.find(r=>r.description==='LATE-IN'))}},400);
    assert(!(await state()).events.some(e=>e.ref==='DUAL'));
    assert.equal((await send(q)).count,2);
    const s=await state();
    assert.equal(s.paymentEntries.find(e=>e.ref==='DUAL').date,date);
    const matched=s.bankFeed.rows.filter(r=>r.description.startsWith('PEER-'));
    assert.equal(matched.length,2);
    for (const r of matched) {
      assert.equal(r.remainingAmount,0);
      assert.equal(r.allocations[0].date,r.date);
      assert.equal(r.allocations[0].transactionRef,'DUAL');
    }
    await send({...q,ref:'DUAL-2'},400);
  });
  await t.test('التحويل مع الرسوم يطابق البنك المحدد فقط ويفك ارتباطه دون إلغاء القيد',async()=>{
    await send(request('transfer','TR',['MOVE'],{account:'119',fee:'0.15',feeAccount:'519'}));
    const s=await state();
    assert.equal(s.paymentEntries.find(e=>e.ref==='TR').receivedAmount,'25.00');
    const matches=s.clearances.filter(c=>c.transactionRef==='TR');
    assert.equal(matches.length,1);
    assert.equal(matches[0].cashAccount,'111');
    await post('void',{ref:matches[0].ref,reason:'تصحيح'},200);
    const next=await state();
    assert(!next.bankFeed.rows.find(r=>r.description==='MOVE').clearanceRef);
    assert(next.journal.some(j=>j.ref==='TR'));
  });
  await t.test('الجزء غير المطابق وبنود المصروفات ورفض النسخة المتقادمة',async()=>{
    const whole=request('journal','F',['FEE'],{lines:[{account:'519',debit:'2.50'}]});
    await post('accounting/bank-match',{cashAccount:'111',manual:true,allocations:[
      {ref:'PART',id:whole.rows[0].id,transactionRef:'TR',allocatedAmount:100},
    ]});
    await send(whole,400);
    const fee=(await state()).bankFeed.rows.find(r=>r.description==='FEE');
    await send({...whole,rows:[copy(fee)],lines:[{account:'519',debit:'1.20'},{account:'513',debit:'0.30'}]});
    const s=await state();
    assert.equal(s.bankFeed.rows.find(r=>r.description==='FEE').remainingAmount,0);
    assert.equal(s.journal.find(j=>j.ref==='F').lines[0].credit,150);
  });
  await t.test('شراء العملة ودفعة مقدمة وقبض فاتورة بعملة مختلفة عن كشف المحفظة',async()=>{
    const buy=request('transfer','EXCHANGE',['BUY'],{account:'111',paymentRateRef:'US'},wallet);
    await send({...buy,paymentRateRef:'INVALID'},400);
    await post('event',{event:{type:'fx_rate',ref:'NEXT-US',currency:'USD',purpose:'market',fxRate:'3.74',date}});
    await send({...buy,paymentRateRef:'NEXT-US',postingDate:'2025-01-04'},400);
    await send(buy);
    await send(request('payment','P-USD',['FX-ADV'],{paymentRateRef:'US',party:'Supplier',
      entries:[],advanceAmount:315},wallet));
    await send(request('payment','R-USD',['FX-RECEIPT'],{paymentRateRef:'US',partyRef:'AR',
      entries:[{invoice:'AR',amount:'7.50'}],advanceAmount:0},wallet));
    const s=await state();
    assert.equal(s.fx.accounts.find(a=>a.ref==='USD').units,8850);
    assert.equal(s.invoices.find(i=>i.ref==='AR').balance,0);
    assert(s.bankFeed.rows.filter(r=>r.fxAccount==='USD').every(r=>r.clearanceRef));
  });
});
