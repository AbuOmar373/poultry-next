import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { compute } from '../lib/engine.mjs';
import { buildMonthlyReport } from '../lib/monthly-report.mjs';
import { bankMovements } from '../public/bank-fx.js';
import { trialBalance } from '../app/accounts/_components/reports/trial-report.js';
import { generalLedger } from '../app/accounts/_components/reports/gl-report.js';
import { exportAccountingReport } from '../app/accounts/_components/reports/financial.js';

const date = '2025-01-01';
const path = 'accounting/journal-entry';
const identity = row=>({originalRef:row.ref,version:row.version});
const entry = (ref,amount='13.50',extra={})=>({ref,date,type:'journal',note:'قيد اختبار',
  lines:[{account:'111',debit:amount},{account:'301',credit:amount}],...extra});

async function session(tenant) {
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const password = 'Temporary-owner-123';
  async function api(cookie,url,body,status=200) {
    const response = await handle(new Request(origin+'/api/'+url,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json','X-Farm-Language':'ar'},
    }));
    const value = await response.json();
    assert.equal(response.status,status,url+' '+JSON.stringify(value).slice(0,270));
    return response.headers.get('set-cookie')?.split(';')[0] ?? value;
  }
  const owner = await api('','register',{tenant,username:'owner',farmName:tenant,name:'مالك',
    email:tenant+'@example.test',password},201);
  const request = (url,body,status)=>api(owner,url,body,status);
  await request('settings',{start:date,name:'المزرعة'});
  const state = (cookie=owner,month='2025-01')=>api(cookie,'state?month='+month);
  const post = (event,status=201)=>request('event',{event:{date,...event}},status);
  const command = (body,status)=>request(path,body,status);
  const submit = (event,status=201)=>command({action:'submit',version:0,event},status);
  const save = (event,status=201)=>command({action:'save',version:0,event},status);
  const cancel = (refs,status)=>command({action:'cancel',refs,reason:'تصحيح'},status);
  return {password,api,request,state,post,command,submit,save,cancel};
}

test('سجل القيود اليومية',async t=>{
  await isolate(t);
  await t.test('صلاحية المسودات وحجز الأرقام والإصدارات والتكليف واعتماد مجموعة كاملة أو التراجع عنها',async()=>{
    const tenant='journalcommands';
    const {request,state,api,password,save,command,post} = await session(tenant);
    await request('users',{role:'warehouse',username:'store',name:'المخزن',password},201);
    const worker = await api('','login',{tenant,username:'store',password});
    const first = await save({type:'journal',ref:'D1',date,author:'intruder',version:78,total:'12',lines:[{baseDebit:'99'}]});
    assert(!first.total && first.author==='owner' && first.version!==78 && !first.lines[0].baseDebit);
    await api(worker,path,{action:'delete',...identity(first)},403);
    const limited = await state(worker);
    for (const key of ['journalDrafts','journalEntries','journalOrganization','cancelledJournals'])
      assert(!Object.hasOwn(limited,key));
    const separateFarm = await session('journal-isolated');
    assert.deepEqual((await separateFarm.state()).journalDrafts,[]);
    assert.equal((await request('backup')).dataset.journalDrafts[0].ref,'D1');
    for (const [url,type] of [['sales-draft','sale'],['purchase-draft','purchase'],['payment-entry','receive']])
      await request('accounting/'+url,{action:'save',version:0,event:{type,date,ref:'D1'}},400);
    await post(entry('D1'),400);
    await command({action:'submit',...identity(first)},400);
    const organize={action:'organize',entries:[{ref:'D1',version:0}],tags:'مرابطة',assignee:'owner'};
    await command(organize);
    await command(organize,409);
    const good = await command({action:'save',...identity(first),event:entry('D2')});
    const bad = await save(entry('D3',undefined,{lines:[{account:'111',debit:'9'},{account:'301',credit:'8'}]}));
    await command({action:'delete',drafts:[identity(good),identity(first)]},409);
    await command({action:'submit',drafts:[identity(good),identity(bad)]},400);
    const rollback = await state();
    assert.equal(rollback.journalDrafts.length,2);
    assert.equal(rollback.journalEntries.length,0);
    assert.equal(rollback.journalOrganization[0].ref,'D2');
    assert.equal(rollback.balances['111'],0);
    const fixed = await command({action:'save',...identity(bad),event:entry('D3','8.11')});
    await command({action:'submit',drafts:[identity(good),identity(fixed)]});
    const saved = await state();
    assert.equal(saved.balances['111'],2161);
    assert.equal(saved.journalEntries.length,2);
    assert.deepEqual(saved.journalDrafts,[]);
    assert.equal(saved.journalOrganization[0].assignee,'owner');
    await command({action:'submit',...identity(good)},409);
    const other = await save(entry('DEL'));
    await command({action:'delete',...identity(other)});
    await post({type:'capital',ref:'DEL',amount:'1'});
  });
  await t.test('التحقق من الأنواع والتواريخ والحسابات والربط بالمستندات وعزل التحويلات',async()=>{
    const {request,post,state,submit,cancel,command} = await session('journalvalidation');
    await post({type:'capital',ref:'OPEN',amount:'5'});
    await submit({...entry('BAD'),type:'capital'},400);
    await submit(entry('BAD',undefined,{transfer:true}),400);
    await submit(entry('BAD',undefined,{voucherType:'invalid'}),400);
    await submit(entry('BAD',undefined,{lines:[{account:'112',debit:'1'},{account:'301',credit:'1'}]}),400);
    await submit(entry('BAD',undefined,{billDate:date}),400);
    await submit(entry('BAD',undefined,{billDate:date,billNo:'B1',dueDate:'2024-12-31'}),400);
    await submit(entry('BAD',undefined,{voucherType:'opening',date:'2025-01-02'}),400);
    await submit(entry('BAD',undefined,{voucherType:'opening',lines:[{account:'519',debit:'3'},{account:'213',credit:'3'}]}),400);
    await submit(entry('OPENING','8.10',{voucherType:'opening',
      lines:[{account:'111',debit:'7'},{account:'111',debit:'1.10'},{account:'301',credit:'8.10'}]}));
    const opening = (await request('backup')).dataset;
    const totals = compute(opening,'2025-01');
    assert.equal(totals.report.cash,1310);
    assert.equal(totals.report.cashChange,500);
    assert.equal(buildMonthlyReport(opening,'2025-01',totals).cash.opening,810);
    assert.deepEqual(bankMovements(totals).map(row=>row.ref),['OPEN']);
    await post({type:'clearance',ref:'BAD',cashAccount:'111',transactionRef:'OPENING',lineNo:2},400);
    await post({type:'payment_mode',ref:'MODE',modeType:'bank',name:'تحويل'});
    await submit(entry('BAD',undefined,{paymentMode:'MODE'}),400);
    await submit(entry('BAD',undefined,{voucherType:'bank',referenceNo:'AB-99'}),400);
    await submit(entry('BAD',undefined,{voucherType:'cash',lines:[{account:'519',debit:'1'},{account:'213',credit:'1'}]}),400);
    await submit(entry('BAD',undefined,{voucherType:'contra'}),400);
    await request('master',{kind:'account',value:{code:'119',group:'asset',cash:true,name:'بنك'}},201);
    await submit(entry('CONTRA',undefined,{voucherType:'contra',lines:[{account:'119',debit:'2'},{account:'111',credit:'2'}]}));
    const bank = entry('BANK',undefined,{voucherType:'bank',referenceNo:'AB-99',referenceDate:date,
      billDate:date,billNo:'INV-9',dueDate:'2025-02-01',note:'',party:'شركة'});
    bank.lines[0].reference = 'MISSING';
    await submit(bank,400);
    Object.assign(bank.lines[0],{reference:'OPEN',remark:'تمويل مصرفي',party:'مصرف'});
    const results = await Promise.all([submit(bank),submit(bank)]);
    assert.equal(results.filter(r=>r.alreadySaved).length,1);
    await submit({...bank,referenceNo:'OTHER'},400);
    await request('void',{ref:'OPEN',reason:'تعديل'},400);
    const row = (await state()).journalEntries.find(r=>r.ref==='BANK');
    assert.equal(row.note,bank.lines[0].remark);
    assert.equal(row.lines[0].party,'مصرف');
    assert.equal(row.referenceNo,'AB-99');
    assert(!Object.hasOwn(row,'signature'));
    await request('accounting/payment-entry',{action:'submit',version:0,event:{
      ref:'TRANSFER',type:'transfer',date,cashAccount:'111',toAccount:'119',amount:'1.11'}},201);
    await cancel(['TRANSFER'],400);
    await command({action:'organize',entries:[{ref:'TRANSFER',version:0}],tags:'ورقة'},400);
    await cancel(['BANK']);
    await request('void',{ref:'OPEN',reason:'تعديل'});
  });
  await t.test('تثبيت سعر الصرف والمبالغ بالدقة الصحيحة في الدفتر دون التأثير على وحدات المحفظة',async()=>{
    const {request,state,post,submit,cancel} = await session('journalquotes');
    await post({type:'fx_account',ref:'KWD',fxName:'دينار',currency:'KWD',precision:'3'});
    await post({type:'fx_rate',ref:'R',currency:'KWD',fxRate:'12.5',purpose:'market',date:'2025-01-03'});
    const lines = [{account:'519',debit:'1.203',rateRef:'R',baseDebit:'888',fxRate:'1234',precision:0},
      {account:'213',credit:'15.04'}];
    const event = entry('FX',undefined,{lines});
    await submit(event,400);
    event.date='2025-01-04';
    await submit({...event,lines:[{...lines[0],debit:'1.2034'},lines[1]]},400);
    await submit({...event,lines:[{...lines[0],rateRef:'KWD'},lines[1]]},400);
    await submit({...event,lines:[{...lines[0],debit:'1.201'},lines[1]]},400);
    await submit(event);
    await post({type:'fx_rate',ref:'NEW',currency:'KWD',fxRate:'13',purpose:'market',date:event.date});
    const saved = await state();
    const line = saved.journalEntries[0].lines[0];
    assert.deepEqual([line.debit,line.baseDebit,line.currency,line.precision,line.fxRate],['1.203','15.04','KWD',3,'12.5']);
    assert.equal(saved.journal.find(r=>r.ref==='FX').lines[0].debit,1504);
    assert.equal(saved.fx.accounts[0].units,0);
    assert.equal(compute((await request('backup')).dataset,'2025-01').balances['519'],1504);
    await request('void',{ref:'R',reason:'تعديل'},400);
    await request('accounting/professional',{kind:'policy',code:'policy',version:0,values:{enforceFreshRates:true,staleDays:'0'}});
    await submit({...event,ref:'STALE'},400);
    await cancel(['FX']);
    await request('void',{ref:'R',reason:'تعديل'});
    assert.equal((await state()).cancelledJournals[0].lines[0].fxRate,'12.5');
  });
  await t.test('شطب المتبقي من فواتير البيع والشراء وعكسه دون تغيير السداد والضريبة',async()=>{
    const {state,request,post,save,command,submit,cancel} = await session('journalwriteoff');
    const purchase = {type:'purchase',ref:'PO',item:'F01',location:'MAIN',qty:'5',price:'10',party:'المورد'};
    const sale = {...purchase,type:'sale',product:'item',ref:'A',qty:'1',price:'20',party:'العميل',taxRate:'15'};
    await post(purchase);
    await post(sale);
    await post({...sale,ref:'B'});
    const payment = {type:'receive',invoice:'A',ref:'R',amount:'3',cashAccount:'111'};
    await post(payment);
    const write = (ref,side,lines)=>entry(ref,undefined,{voucherType:'write_off',writeOffSide:side,lines});
    const first = {account:'112',reference:'A',party:'طرف خاطئ',credit:'20'};
    const second = {...first,reference:'B',credit:'23'};
    const debit = {account:'519',debit:'20'};
    const ar = write('WO','ar',[first,second,{...debit,debit:'43'}]);
    await post({...ar,postedWriteOff:{side:'ar',refs:['A','B']}},400);
    await submit({...ar,writeOffSide:undefined},400);
    await submit({...ar,voucherType:'journal'},400);
    await submit(write('BAD','ar',[first,first,{...debit,debit:'40'}]),400);
    await submit(write('BAD','ar',[first,{...debit,account:'301'}]),400);
    await submit(write('BAD','ar',[{...first,credit:'19'},{...debit,debit:'19'}]),400);
    await submit(write('BAD','ar',[{...first,account:'211'},debit]),400);
    const draft = await save(ar);
    assert.equal(draft.writeOffSide,'ar');
    await command({action:'submit',...identity(draft)},201);
    const posted = await state();
    const a = posted.invoices.find(i=>i.ref==='A');
    assert.deepEqual([a.total,a.tax,a.paid,a.balance,a.writtenOff,a.writeOffRef],[2300,300,300,0,2000,'WO']);
    assert.deepEqual(['112','213','519','111'].map(code=>posted.balances[code]),[0,-600,4300,300]);
    assert.equal(posted.journalEntries[0].lines[0].party,'العميل');
    assert.equal(compute((await request('backup')).dataset,'2025-01').balances['112'],0);
    await request('void',{ref:'A',reason:'تعديل'},400);
    await request('void',{ref:'R',reason:'تعديل'},400);
    await post({...payment,ref:'R2'},400);
    for (const type of ['debit_note','credit_note','return_item'])
      await post({type,invoice:'A',ref:'CHANGE',amount:'1',qty:'1',note:'تعديل'},400);
    await post({type:'reverse_journal',ref:'UNDO',journalRef:'WO',note:'عكس'});
    assert.equal((await state()).invoices.find(i=>i.ref==='A').balance,2000);
    await post({...payment,ref:'R2'});
    await cancel(['UNDO'],400);
    await request('void',{ref:'R2',reason:'تعديل'});
    await cancel(['UNDO']);
    assert.equal((await state()).balances['112'],0);
    await cancel(['WO']);
    assert.equal((await state()).balances['112'],4300);
    const ap = write('AP','ap',[{account:'211',reference:'PO',debit:'50'},{account:'406',credit:'50'}]);
    await request('accounting/purchase-hold',{invoices:['PO'],action:'hold'});
    await submit(ap,400);
    await request('accounting/purchase-hold',{invoices:['PO'],action:'release'});
    await post({type:'pay',ref:'PAY',invoice:'PO',cashAccount:'111',amount:'1'});
    ap.lines[0].debit=ap.lines[1].credit='49';
    await submit(ap);
    const ledger = await state();
    assert.equal(ledger.invoices.find(i=>i.ref==='PO').writtenOff,4900);
    assert.equal(ledger.balances['211'],0);
    assert.equal(ledger.balances['406'],-4900);
    await post({type:'invoice_finance',ref:'LOAN',date:'2025-01-02',bank:'Bank',invoice:'A',
      cashAccount:'111',amount:'10',fee:'0.5',dueDate:'2025-02-01'});
    await submit(write('NO','ar',[first,debit]),400);
    await submit({...write('NO','ar',[first,debit]),date:'2025-01-02'},400);
    await post({...payment,ref:'LATER',date:'2025-01-03',invoice:'B'});
    await submit(write('NO','ar',[second,{...debit,debit:'23'}]),400);
    await post({type:'fx_account',ref:'KWD',fxName:'دينار',currency:'KWD',precision:'3'});
    await post({type:'fx_rate',ref:'KR',currency:'KWD',fxRate:'12.5',purpose:'market'});
    await post({...purchase,ref:'FOREIGN',invoiceRateRef:'KR'});
    // A base amount alone cannot identify the accepted foreign residual.
    await submit(write('NO','ap',[{account:'211',reference:'FOREIGN',debit:'625'},{account:'406',credit:'625'}]),400);
    await submit(write('AP-KWD','ap',[{account:'211',reference:'FOREIGN',debit:'625',invoiceAmount:'50.000'},
      {account:'406',credit:'625'}]));
    assert.equal((await state()).invoices.find(i=>i.ref==='FOREIGN').foreign.writtenOff,50000);
  });
  await t.test('شطب العملات الأجنبية يحفظ الرصيدين دون تغير الضريبة أو النقدية حتى بعد سداد جزئي',async()=>{
    const {state,request,post,save,command,submit,cancel} = await session('journalforeign');
    const purchase = {type:'purchase',ref:'PO',item:'F01',location:'MAIN',qty:'5',price:'1.203',party:'المورد',
      invoiceRateRef:'Q',taxRate:'15'};
    const sale = {...purchase,type:'sale',ref:'SI',product:'item',party:'العميل',qty:'1',price:'2.107'};
    await post({type:'fx_account',ref:'KWD',currency:'KWD',precision:'3',fxName:'دينار'});
    await post({type:'fx_rate',ref:'Q',currency:'KWD',purpose:'market',fxRate:'12.5'});
    await post(purchase);
    await post(sale);
    await post({...sale,ref:'BASE',invoiceRateRef:undefined,price:'1',taxRate:'0'});
    const date='2025-01-02';
    await post({type:'fx_rate',date,ref:'P',currency:'KWD',purpose:'market',fxRate:'13'});
    await post({type:'receive',date,ref:'R',invoice:'SI',amount:'1.001',settlementRateRef:'P',cashAccount:'111'});
    await post({type:'pay',date,ref:'C',invoice:'PO',amount:'0.501',settlementRateRef:'P',cashAccount:'111'});
    const before = await state();
    const write = (ref,side,lines)=>entry(ref,undefined,{date,voucherType:'write_off',writeOffSide:side,lines});
    const ap = write('WO-AP','ap',[{account:'211',reference:'PO',debit:'80.21',invoiceAmount:'6.416'},
      {account:'406',credit:'80.21'}]);
    const ar = write('WO-AR','ar',[{account:'112',reference:'SI',credit:'17.78',invoiceAmount:'1.422'},
      {account:'112',reference:'BASE',credit:'1'},{account:'519',debit:'18.78'}]);
    // 6.416 × 12.5 rounds to 80.20, but the invoice has a book residual of 80.21.
    await submit(write('BAD','ap',[{...ap.lines[0],debit:'80.20'},{account:'406',credit:'80.20'}]),400);
    await save(write('BAD','ap',[{...ap.lines[0],invoiceAmount:'6.415'},ap.lines[1]]),400);
    await save(write('BAD','ap',[ap.lines[0],{...ap.lines[1],credit:'80.20'}]),400);
    await submit(write('BAD','ap',[{...ap.lines[0],rateRef:'P'},ap.lines[1]]),400);
    await submit(write('BAD','ap',[{...ap.lines[0],invoiceAmount:'6.4161'},ap.lines[1]]),400);
    const stale = await save({...ar,ref:'STALE'});
    const draft = await save(ap);
    assert.equal(draft.lines[0].currency,'KWD');
    await command({action:'submit',...identity(draft)},201);
    await submit(ar);
    await command({action:'submit',...identity(stale)},400);
    const posted = await state();
    const pair = rows=>rows.filter(i=>i.foreign).map(b=>[b.balance,b.foreign.balance,b.writtenOff,b.foreign.writtenOff,
      b.paid,b.foreign.paid]);
    assert.deepEqual(pair(posted.invoices),[[0,0,8021,6416,626,501],[0,0,1778,1422,1251,1001]]);
    assert.equal(posted.balances['112'],0);
    assert.equal(posted.balances['211'],0);
    for (const key of ['111','113','213','FX1','FX2','FX3']) assert.equal(posted.balances[key],before.balances[key]);
    assert.deepEqual(posted.fx,before.fx);
    const source = posted.journalEntries.find(j=>j.ref==='WO-AP').lines[0];
    assert.deepEqual([source.baseDebit,source.invoiceAmount,source.currency,source.fxRate],['80.21','6.416','KWD','12.5']);
    const backup = (await request('backup')).dataset;
    assert.deepEqual(pair(compute(backup,'2025-01').invoices),pair(posted.invoices));
    backup.events.find(e=>e.ref==='WO-AP').postedWriteOff.foreign[0].amount++;
    assert.throws(()=>compute(backup,'2025-01'));
    await request('void',{ref:'R',reason:'تصحيح'},400);
    await post({type:'reverse_journal',date,ref:'UNDO',journalRef:'WO-AR',note:'عكس'});
    assert.equal((await state()).invoices.find(i=>i.ref==='SI').foreign.balance,1422);
    await cancel(['UNDO']);
    await cancel(['WO-AR','WO-AP']);
    assert.deepEqual(pair((await state()).invoices),pair(before.invoices));
  });
  await t.test('قيد إقفال الفترة وعكسه ينقلان الرصيد دون تغيير نتيجة التشغيل أو التقارير المقفلة',async()=>{
    const {request,state,submit,post,save,command,cancel} = await session('journalclosing');
    const january = '2025-01', february = '2025-02';
    await post({type:'capital',ref:'CAPITAL',amount:'20'});
    await submit(entry('REVENUE',null,{date:'2025-01-04',lines:[{account:'111',debit:'13.57'},{account:'406',credit:'13.57'}]}));
    await submit(entry('EXPENSE',null,{date:'2025-01-06',lines:[{account:'519',debit:'2.17'},{account:'111',credit:'2.17'}]}));
    const before = await state();
    const close = entry('CLOSE',null,{voucherType:'period_closing',date:'2025-01-31',
      lines:[{account:'406',debit:'13.57'},{account:'519',credit:'2.17'},{account:'301',credit:'11.40'}]});
    await post(close,400);
    await post({...close,voucherType:'journal',postedClosing:true},400);
    for (const extra of [{opening:true},{party:'طرف'},{billNo:'INV',billDate:date},
      {lines:[{account:'111',debit:'11'},{account:'301',credit:'11'}]},
      {lines:[{account:'406',debit:'5'},{account:'519',credit:'5'}]},
      {lines:[{account:'406',debit:'5',reference:'REVENUE'},{account:'301',credit:'5'}]},
      {lines:[{account:'406',debit:'13.58'},{account:'301',credit:'13.58'}]},
      {lines:[{account:'406',credit:'1'},{account:'301',debit:'1'}]}]) await submit({...close,...extra},400);
    const draft = await save(close);
    await command({action:'submit',...identity(draft)},201);
    const closed = await state();
    assert.equal(closed.journalEntries.find(e=>e.ref==='CLOSE').voucherType,'period_closing');
    assert.deepEqual(closed.journal.filter(e=>e.periodClosing).map(e=>e.ref),['CLOSE']);
    assert.deepEqual(closed.report,before.report);
    assert.equal(closed.report.result,1140);
    assert.equal(closed.earnings,0);
    assert.equal(closed.equity,before.equity);
    assert.equal(closed.balances['301'],-3140);
    assert.equal(closed.balances['406'],0);
    assert.equal(closed.balances['519'],0);
    await submit({...close,ref:'DUPLICATE'},400);
    await cancel(['REVENUE'],400);
    const backup = (await request('backup')).dataset;
    const report = buildMonthlyReport(backup,january);
    assert.deepEqual(report.incomeRows.map(row=>[row.account,row.amount]),[['406',1357],['519',217]]);
    await request('close',{month:january,confirmed:true});
    await cancel(['CLOSE'],403);
    await post({date:'2025-02-02',type:'reverse_journal',ref:'UNDO-CLOSE',journalRef:'CLOSE',note:'عكس الإقفال'});
    const reversed = await state(undefined,february);
    assert.deepEqual(reversed.journal.filter(e=>e.periodClosing).map(e=>e.ref),['CLOSE','UNDO-CLOSE']);
    assert.equal(reversed.report.result,0);
    assert.deepEqual(reversed.balances,before.balances);
    assert.equal(reversed.equity,before.equity);
    assert.equal(reversed.earnings,before.earnings);
    for (const [tbFlags,opening,debit,ending] of [
      ['',3140,1140,2000],['noPriorClosing',2000,1140,860],
      ['noCurrentClosing',3140,0,3140],['noPriorClosing,noCurrentClosing',2000,0,2000],
    ]) {
      const params = new URLSearchParams({tbFrom:february+'-01',tbFlags});
      const trial = trialBalance({state:reversed,tr:String,params},february);
      assert.deepEqual(trial.rows.find(r=>r.code==='301').values,[0,opening,debit,0,0,ending]);
      const drill = new URLSearchParams({...trial.gl,account:'301'});
      const ledger = generalLedger({state:reversed,tr:String,params:drill},february);
      assert.deepEqual([ledger.total.opening,ledger.total.debit,ledger.total.closing],[-opening,debit,-ending]);
    }
    for (const [snapshot,result] of [[closed,11.4],[reversed,0]]) {
      const ctx={state:snapshot,params:new URLSearchParams(),tr:String,csv:(_,heads,rows)=>rows};
      assert.deepEqual(exportAccountingReport('profit-and-loss',ctx).at(-1).slice(1),[result,11.4]);
      const balance=exportAccountingReport('balance-sheet',ctx);
      assert.deepEqual(balance.find(r=>r[0]==='إجمالي الأصول').slice(1),balance.at(-1).slice(1));
    }
    const restored = (await request('backup')).dataset;
    assert.deepEqual(buildMonthlyReport(restored,january).incomeRows,report.incomeRows);
    assert.deepEqual(buildMonthlyReport(restored,february).incomeRows,[]);
    assert.deepEqual((await state()).balances,closed.balances);
    await cancel(['UNDO-CLOSE']);
    assert.deepEqual((await state(undefined,february)).balances,closed.balances);
  });
  await t.test('الإلغاء والتعديل والعكس والقيود القديمة والإقفال وحماية أرصدة البنك',async()=>{
    const {state,request,post,save,command,submit,cancel} = await session('journalreverse');
    await request('accounting/professional',{kind:'company',code:'company',version:0,values:{name:'بياض',abbr:'HQ',currency:'KWD'}});
    await post(entry('LEGACY','2.123'));
    await submit(entry('FIRST','3.125'));
    await post({ref:'CLEAR',type:'clearance',cashAccount:'111',transactionRef:'FIRST',allocatedAmount:1001});
    await cancel(['LEGACY','FIRST'],400);
    assert.equal((await state()).balances['111'],5248);
    await request('void',{ref:'CLEAR',reason:'إلغاء'});
    await post({type:'reverse_journal',ref:'UNDO',journalRef:'FIRST',note:'عكس'});
    await cancel(['FIRST'],400);
    await request('void',{ref:'FIRST',reason:'إلغاء'},400);
    await cancel(['UNDO']);
    assert.equal((await state()).cancelledJournals[0].lines[0].baseCredit,'3.125');
    await save(entry('BAD','1',{amendedFrom:'UNDO'}),400);
    await cancel(['LEGACY','FIRST']);
    assert.equal((await state()).balances['111'],0);
    const removed = (await state()).cancelledJournals;
    assert.equal(removed.length,3);
    assert.equal(removed.find(r=>r.ref==='UNDO').lines[1].baseDebit,'3.125');
    assert(removed.every(r=>r.cancelledBy==='owner' && r.voidReason==='تصحيح'));
    const draft = await save(entry('AMEND','1.234',{amendedFrom:'FIRST'}));
    await save(entry('SECOND','1.234',{amendedFrom:'FIRST'}),400);
    await command({action:'submit',...identity(draft)},201);
    await submit(entry('SECOND','1.234',{amendedFrom:'FIRST'}),400);
    await request('close',{month:'2025-01',confirmed:true});
    await submit(entry('LOCKED'),400);
    await cancel(['AMEND'],403);
    const ledger = await state();
    assert.equal(ledger.balances['111'],1234);
    assert.equal(ledger.journalEntries[0].amendedFrom,'FIRST');
  });
});
