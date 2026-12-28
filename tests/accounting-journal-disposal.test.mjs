import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';

const origin='http://localhost:3000';
const start='2025-01-01', date='2025-02-15';
const purchase={type:'asset',ref:'BUY',date:start,code:'A',category:'equipment',name:'مضخة',
  amount:'590',residual:'0',lifeMonths:'2',readyNow:'yes',party:'مورد المعدات',barn:'H01'};
const preview={action:'disposal',asset:'A',lossAccount:'519',date};

async function farm() {
  const {handle}=await import('../lib/server.mjs');
  let cookie='';
  async function api(path,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+path+(path.includes('?')?'&':'?')+'mode=demo',{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json','X-Farm-Language':'ar'},
    }));
    const result=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(result).slice(0,300));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  cookie=await api('register',{tenant:'journaldisposal',username:'owner',password:'Journal-Owner123',
    email:'disposal@example.test',name:'المالك',farmName:'مزرعة الاختبار'},201);
  await api('settings',{start,name:'مزرعة الاختبار'});
  const command=(body,status)=>api('accounting/journal-entry',body,status);
  const state=(month='2025-02')=>api('state?month='+month);
  const post=(event,status=201)=>api('event',{event},status);
  const submit=(event,status=201)=>command({action:'submit',version:0,event},status);
  await post(purchase);
  return {command,state,post,submit};
}

function voucher({asset,date,lossAccount,versionRef,lines}) {
  return {type:'journal',voucherType:'asset_disposal',ref:'SCRAP',note:'استبعاد المضخة',
    asset,date,lossAccount,assetVersion:versionRef,lines};
}

// January and February have 59 days in 2025. At 10 per day the inclusive
// disposal on February 15 leaves a carrying value of 130, with no proceeds.
test('استبعاد أصل في منتصف الشهر يوقف الإهلاك يوم الاستبعاد ويستعيده عند الإلغاء',async t=>{
  await isolate(t);
  const {command,state,post,submit}=await farm();
  const january=await state('2025-01');
  const before=await state();
  assert.equal(january.assets[0].accumulated,31000);
  assert.equal(before.assets[0].accumulated,59000);
  const plan=await command(preview);
  assert.partialDeepStrictEqual(plan,{asset:'A',date,lossAccount:'519',versionRef:'BUY'});
  assert.equal(plan.lines.length,3);
  for (const line of plan.lines) assert.equal(typeof (line.debit || line.credit),'string');
  assert.deepEqual(Object.fromEntries(plan.lines.map(l=>[l.account,Number(l.debit || 0)-Number(l.credit || 0)])),
    {'133':-590,'139':460,'519':130});
  const simulation=await state();
  assert.deepEqual(simulation.assets,before.assets);
  assert.deepEqual(simulation.journal,before.journal);
  assert.equal(simulation.journalDrafts.length,0);
  await command({...preview,asset:'UNKNOWN'},400);
  await command({...preview,lossAccount:'111'},400);
  const event=voucher(plan);
  const wrongAccount=event.lines.map(l=>l.account==='519'?{...l,account:'513'}:l);
  const wrongAmounts=event.lines.map(l=>l.account==='519'?{...l,debit:'131'}:
    l.account==='139'?{...l,debit:'459'}:l);
  await submit({...event,lines:wrongAccount},400);
  await submit({...event,lines:wrongAmounts},400);
  await submit({...event,assetVersion:'STALE'},400);
  await post({...event,postedDisposal:plan},400);
  const draft=await command({action:'save',version:0,event},201);
  const pending=await state();
  assert.deepEqual(pending.assets,before.assets);
  assert.deepEqual(pending.balances,before.balances);
  assert.partialDeepStrictEqual(pending.journalDrafts[0],{asset:'A',lossAccount:'519',assetVersion:'BUY'});
  await command({action:'submit',version:draft.version,originalRef:draft.ref},201);
  const after=await state();
  assert.equal(after.journalDrafts.length,0);
  assert.equal(after.journal.filter(j=>j.ref==='SCRAP').length,1);
  assert.deepEqual(after.assets[0].disposed,{date,ref:'SCRAP',lossAccount:'519'});
  assert.deepEqual([after.assets[0].cost,after.assets[0].accumulated,after.assets[0].allocations[0].periodDepreciation],
    [59000,46000,15000]);
  assert.deepEqual(['133','139','516','519','211','111'].map(code=>after.balances[code]),
    [0,0,46000,13000,-59000,0]);
  assert.deepEqual(after.invoices,before.invoices);
  assert.deepEqual((await state('2025-01')).assets,january.assets);
  const march=await state('2025-03');
  assert.equal(march.assets[0].accumulated,46000);
  assert.equal(march.assets[0].allocations[0].periodDepreciation,0);
  assert.deepEqual(march.balances,after.balances);
  await command(preview,400);
  await submit({...event,ref:'SECOND'},400);
  await post({type:'reverse_journal',ref:'REVERSE',journalRef:'SCRAP',date,note:'عكس'},400);
  await command({action:'repeat',originalRef:'SCRAP',version:0,operation:'configure',
    frequency:'monthly',output:'submit',start:'2025-03-15'},400);
  await command({action:'cancel',originalRef:'SCRAP',reason:'استمرار استخدام الأصل'});
  const restored=await state();
  assert.deepEqual(restored.assets,before.assets);
  assert.deepEqual(restored.balances,before.balances);
  assert.deepEqual(restored.journal,before.journal);
  assert.equal(restored.cancelledJournals[0].ref,'SCRAP');
  assert.deepEqual((await command(preview)).lines,plan.lines);
});
