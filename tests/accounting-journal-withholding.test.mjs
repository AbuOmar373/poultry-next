import test from 'node:test';
import assert from 'node:assert/strict';
import {isolate} from './fixtures/isolate.mjs';
import {compute} from '../lib/engine.mjs';
import {bankMovements} from '../public/bank-fx.js';
import {journalRows,exportJournals} from '../app/accounts/_components/journals/register.js';
import {render as creditSummary} from '../app/accounts/_components/parties/credit.js';
import {journalWithholding} from '../public/journal-withholding.js';
import {withholdingOptions,withholdingTotals} from '../app/accounts/_components/journals/withholding.js';

const date = '2025-01-10';
const party = 'المورد';
const gross = [{account:'519',debit:'100'},{account:'113',debit:'15'},{account:'111',credit:'115',party}];
const options = {side:'supplier',template:'TAX'};
const journal = (ref,withholding=options,lines=gross)=>({ref,type:'journal',date,voucherType:'cash',note:'اختبار',lines,withholding});

test('الاستقطاع في معاينة القيد بدقة ثلاثية واختيار سطر من بنود غير متتالية',()=>{
  const raw = {voucherType:'journal',jeTaxLine:'7',jeTaxRate:'5',jeTaxSide:'customer'};
  const withholding = withholdingOptions(raw,['3','7']);
  assert.equal(withholding.line,2);
  const event = journal('KWD',withholding,[{account:'406'},{account:'111',party}]);
  const rows = [{debit:0,credit:11230},{debit:11230,credit:0}];
  const w = journalWithholding(event,rows,3);
  assert.equal(w.tax,562);
  const preview = withholdingTotals({debit:11230,credit:11230,rows},w);
  assert.equal(preview.debit,11792);
  assert.equal(preview.credit,11792);
  assert.equal(preview.rows[1].debit,11792);
  assert.equal(preview.rows[2].account,'WH1');
  assert.equal(rows[1].debit,11230);
});

async function session(tenant) {
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  let cookie = '';
  async function api(path,data,status=200) {
    const url = new URL(origin+'/api/'+path);
    const response = await handle(new Request(url,{method:data?'POST':'GET',body:JSON.stringify(data),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json','X-Farm-Language':'ar'}}));
    const value = await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(value).slice(0,270));
    cookie ||= response.headers.get('set-cookie')?.split(';')[0] ?? '';
    return value;
  }
  const command = (body,status)=>api('accounting/journal-entry',body,status);
  const submit = (event,status=201)=>command({action:'submit',version:0,event},status);
  const cancel = (ref,status)=>command({action:'cancel',refs:[ref],reason:'تصحيح'},status);
  const post = (event,status=201)=>api('event',{event:{date,...event}},status);
  const state = ()=>api('state?month=2025-02');
  const monthly = (state,month)=>creditSummary({state,month,view:'supplier-withholding-summary',
    tr:s=>s,csv:(_view,_heads,rows)=>rows},true);
  await api('register',{tenant,username:'owner',farmName:'مزرعة',name:'المالك',
    email:tenant+'@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{start:'2025-01-01',name:'المزرعة'});
  await post({type:'capital',ref:'START',amount:'500',cashAccount:'111'});
  return {api,command,submit,cancel,post,state,monthly};
}

test('الاستقطاع في دفتر اليومية',async t=>{
  await isolate(t);
  await t.test('قيد الاستقطاع يرحل الصافي ويطابق الحساب الرقابي والتوريدات عبر الإلغاء والعكس',domestic);
  await t.test('تكرار قيد عملة أجنبية يعيد حساب الاستقطاع على الإجمالي ويصدّر صافي العملتين',recurring);
});

async function domestic() {
  const {api,command,submit,cancel,post,state,monthly} = await session('journalwh-domestic');
  const category = {type:'tax_template',ref:'TAX',name:'استقطاع',appliesTo:'pay',percent:'5',journalThreshold:'100'};
  await post(category);
  await post({...category,ref:'LATER',date:'2025-01-11'});
  await post({...category,ref:'INVALID',appliesTo:'sale'},400);
  await submit(journal('X',{...options,template:'LATER'}),400);
  await submit(journal('X',{...options,rate:'1'}),400);
  await submit(journal('X',{...options,line:1}),400);
  await submit(journal('X',{...options,override:'1'}),400);
  await submit({...journal('X'),party:'مورد ثانٍ'},400);
  await submit({...journal('X'),voucherType:'write_off'},400);
  await post(journal('X'),400);
  await post({...journal('X',null),postedWithholding:{line:3,tax:500}},400);
  await post({...journal('X'),lines:[{account:'519',debit:'100'},{account:'WH1',credit:'100'}]},400);
  const draft = await command({action:'save',version:0,event:journal('JE')},201);
  assert.equal((await state()).balances.WH1,0);
  await command({action:'submit',originalRef:'JE',version:draft.version},201);
  const posted = await state();
  const bill = posted.collections.withheld[0];
  assert.deepEqual([bill.party,bill.taxable,bill.tax,bill.net,bill.balance],[party,10000,500,11000,500]);
  assert.equal(posted.balances.WH1,-500);
  assert.equal(posted.balances['111'],39000);
  assert.equal(bankMovements(posted).find(m=>m.ref==='JE').credit,11000);
  const movements = s=>s.journal.find(j=>j.ref==='JE').lines.map(l=>[l.account,l.debit,l.credit]);
  assert.deepEqual(movements(posted),[['519',10000,0],['113',1500,0],['111',0,11000],['WH1',0,500]]);
  assert.deepEqual(movements(compute((await api('backup')).dataset,'2025-02')),movements(posted));
  await api('void',{ref:'TAX',reason:'تعديل'},400);
  await post({type:'remit_tax',ref:'REMIT',transactionRef:'JE',amount:'2',cashAccount:'111'});
  const remitted = await state();
  assert.equal(remitted.collections.withheld[0].balance,300);
  assert.equal(remitted.balances.WH1,-300);
  assert.deepEqual(monthly(remitted,'2025-01')[0],[party,0,100,5,2,3]);
  const row = journalRows({state:remitted,tr:s=>s,TYPE:{}}).find(r=>r.ref==='JE');
  assert(!row.canReverse && !row.canCancel);
  assert.equal(row.lines.find(l=>l.account==='111').source.credit,'110.00');
  const undo = {type:'reverse_journal',ref:'R',journalRef:'JE',note:'عكس',date:'2025-02-01'};
  await post(undo,400);
  await cancel('JE',400);
  await api('void',{ref:'REMIT',reason:'تصحيح'});
  await post(undo);
  const reversed = await state();
  assert.equal(reversed.balances.WH1,0);
  assert.equal(reversed.balances['111'],50000);
  assert.deepEqual(reversed.collections.withheld,[]);
  assert.equal(reversed.collections.reversedWithholding[0].reversedBy,'R');
  assert.deepEqual(monthly(reversed,'2025-02')[0],[party,5,-100,-5,0,0]);
  await cancel('R');
  assert.equal((await state()).balances.WH1,-500);
  await cancel('JE');
  const cancelled = await state();
  assert.equal(cancelled.balances.WH1,0);
  const history = journalRows({state:cancelled,tr:s=>s,TYPE:{}});
  for (const [ref,side] of [['JE','credit'],['R','debit']]) {
    const cancelledLines = history.find(r=>r.ref===ref).lines;
    assert.equal(cancelledLines.find(l=>l.account==='WH1')[side],500);
    assert.equal(cancelledLines.find(l=>l.account==='111')[side],11000);
  }
  const small = [{account:'519',debit:'50'},{account:'111',credit:'50',party}];
  await submit(journal('S',options,small));
  assert.equal((await state()).balances.WH1,0);
  await submit(journal('OVERRIDE',{...options,ignoreThreshold:true,override:'1.20',reason:'مراجعة'},small));
  await submit(journal('CUSTOMER',{side:'customer',rate:'7.5'},[{account:'111',debit:'20',party},{account:'406',credit:'20'}]));
  const final = await state();
  assert.equal(final.balances.WH1,-270);
  assert.equal(final.balances['111'],42270);
  assert.deepEqual(final.collections.withheld.map(r=>[r.ref,r.tax,r.net]),[['OVERRIDE',120,4880],['CUSTOMER',150,2150]]);
}

async function recurring(t) {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2025-02-01T23:59:00+03:00')});
  const {post,submit,command,state,cancel} = await session('journalwh-recurring');
  const {runJournalSchedules} = await import('../lib/store.mjs');
  await post({type:'fx_account',ref:'WALLET',fxName:'دينار',currency:'KWD',precision:3});
  await post({type:'fx_rate',ref:'RATE',purpose:'market',currency:'KWD',fxRate:'12.5'});
  await submit(journal('FX',{side:'supplier',rate:'5'},[
    {account:'519',debit:'125.00'},{account:'111',credit:'10.000',party,rateRef:'RATE'},
  ]));
  const rule = await command({action:'repeat',operation:'configure',version:0,originalRef:'FX',frequency:'monthly',
    output:'submit',start:'2025-02-01',end:'2025-02-01'});
  await runJournalSchedules(undefined,new Date());
  const repeat = rule.prefix+'-2025-02-01';
  const posted = await state();
  assert.equal(posted.balances.WH1,-1250);
  assert.equal(posted.balances['111'],26250);
  const rows = journalRows({state:posted,tr:s=>s,TYPE:{}});
  for (const ref of ['FX',repeat]) {
    const row = rows.find(r=>r.ref===ref);
    assert.equal(row.event.lines[1].credit,'10.000');
    assert.equal(row.lines[1].source.credit,'9.500');
    const [cash] = exportJournals({state:posted,tr:s=>s,csv:(_name,heads,lines)=>
      lines.map(l=>Object.fromEntries(heads.map((h,i)=>[h,l[i]])))},
      {selected:[{...row,included:[row.lines[1]]}],custom:{heads:[],cells:()=>[]}});
    assert.equal(cash['دائن بعملة الحساب'],'9.500');
    assert.equal(cash['دائن · SAR'],118.75);
  }
  t.mock.timers.tick(60000);
  await post({type:'reverse_journal',date:'2025-02-02',journalRef:repeat,ref:'REV',note:'إلغاء'});
  const reversed = journalRows({state:await state(),tr:s=>s,TYPE:{}}).find(r=>r.ref==='REV');
  assert.equal(reversed.lines[1].source.debit,'9.500');
  await cancel('REV');
  await cancel(repeat);
  assert.equal((await state()).balances.WH1,-625);
}
