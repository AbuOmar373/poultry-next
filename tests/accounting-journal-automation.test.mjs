import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isolate} from './fixtures/isolate.mjs';
import {occurrence} from '../lib/journal-repeat.mjs';

const start='2025-01-01', origin='http://localhost:3000';
const password='Journal-test-Owner123';
async function farm(tenant) {
  const {handle}=await import('../lib/server.mjs');
  let cookie='';
  async function api(url,body,status=200,session=cookie) {
    const res=await handle(new Request(origin+'/api/'+url,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:session,Origin:origin,'Content-Type':'application/json','X-Farm-Language':'ar'},
    }));
    const value=await res.json();
    assert.equal(res.status,status,url+' '+JSON.stringify(value).slice(0,220));
    return res.headers.get('set-cookie')?.split(';')[0] ?? value;
  }
  cookie=await api('register',{tenant,username:'owner',password,email:tenant+'@example.test',name:'المالك',farmName:tenant},201);
  await api('settings',{name:tenant,start});
  const state=(session)=>api('state?month=2025-12',undefined,200,session);
  const cmd=(body,status,session)=>api('accounting/journal-entry',body,status,session);
  const submit=(ref,params={},status=201)=>cmd({action:'submit',version:0,event:{ref,date:start,type:'journal',
    note:'تمويل',lines:[{account:'111',debit:'12.34'},{account:'301',credit:'12.34'}],...params}},status);
  const cancel=(ref,status=200)=>cmd({action:'cancel',originalRef:ref,reason:'تصحيح'},status);
  return {api,state,cmd,submit,cancel};
}

test('تكرار نهاية الشهر لا ينزلق عند عبور فبراير أو السنة الكبيسة',()=>{
  const rule={start:'2024-01-31',frequency:'monthly'};
  assert.deepEqual([0,1,2].map(i=>occurrence(rule,i)),['2024-01-31','2024-02-29','2024-03-31']);
  assert.equal(occurrence({...rule,start:'2025-02-02',lastDay:true},0),'2025-02-28');
  assert.equal(occurrence({...rule,frequency:'quarterly'},1),'2024-04-30');
  assert.equal(occurrence({...rule,frequency:'fortnightly'},2),'2024-02-28');
  assert.equal(occurrence({...rule,end:'2024-02-29'},2),null);
});

test('عزل تفويض القيود بين الشركات والجدولة في معاملة المزرعة',async t=>{
  const setupTime=Date.parse('2025-01-10T10:00:00Z');
  t.mock.timers.enable({apis:['Date'],now:setupTime});
  await isolate(t);
  const a=await farm('journalalpha'), b=await farm('journalbeta'), c=await farm('journalother');
  const {runJournalSchedules}=await import('../lib/store.mjs');
  // Run the worker on its posting date. The owner's session and schedule
  // configuration remain on the original day between worker runs.
  async function run(day,workers=1) {
    const now=new Date(day.includes('T') ? day : day+'T10:00:00Z');
    t.mock.timers.setTime(+now);
    try {
      await Promise.all(Array.from({length:workers},()=>runJournalSchedules(undefined,now)));
    } finally {
      t.mock.timers.setTime(setupTime);
    }
  }
  const grant={action:'grant',sender:'journalalpha',version:0,enabled:true,limit:'20',debit:'519',credit:'301',expires:'2099-01-01'};
  const target={target:'journalbeta',grantVersion:1,voucherType:'intercompany'};
  await t.test('لا يسمح بالتفويض إلا للمالك ولا تظهر للشركة الأخرى حسابات المستلم أو أرصدته',async()=>{
    await b.api('users',{role:'accountant',username:'other',name:'محاسب',password},201);
    const accountant=await b.api('login',{tenant:'journalbeta',username:'other',password});
    await b.cmd(grant,403,accountant);
    await b.cmd({...grant,sender:'journalbeta'},400);
    await b.cmd({...grant,sender:'unregistered-farm'},400);
    await a.submit('NOAUTH',target,400);
    assert.equal((await a.state()).journal.length,0);
    const rule=await b.cmd(grant);
    target.grantVersion=rule.version;
    const state=await a.state();
    assert.deepEqual(state.journalAutomation.targets,[{id:target.target,label:rule.label,currency:'SAR',version:rule.version}]);
    assert.deepEqual((await c.state()).journalAutomation.targets,[]);
    assert.equal((await b.state(accountant)).journalAutomation.grants,undefined);
    await c.submit('FORGED',target,400);
    await b.cmd(grant,409);
  });
  await t.test('الترحيل المزدوج غير قابل للتكرار ويُرفض الطرفان إذا تجاوز المصدر الحد أو تغير التفويض',async()=>{
    await a.submit('ONE',target);
    const [source,dest]=await Promise.all([a.state(),b.state()]);
    const pair=source.journalAutomation.pairs[0], reverse=dest.journalAutomation.pairs[0];
    assert.equal(pair.otherRef,reverse.ref);
    assert.equal(reverse.otherRef,'ONE');
    assert.equal(dest.balances['519'],1234);
    assert.equal(dest.balances['301'],-1234);
    assert.equal(source.balances['111'],1234);
    await a.submit('ONE',target);
    await a.submit('OVER',target,400);
    assert.equal((await a.state()).journal.length,1);
    assert.equal((await b.state()).journal.length,1);
    await a.cancel('ONE',400);
    await a.api('event',{event:{ref:'REV',type:'reverse_journal',journalRef:'ONE',date:start,note:'العكس'}},400);
    await b.cancel(reverse.ref);
    assert.equal((await a.state()).journalAutomation.pairs.length,0);
    await a.cancel('ONE');
    await a.submit('LATER',{voucherType:'intercompany'});
    await a.cmd({action:'pair',originalRef:'LATER',target:target.target,grantVersion:target.grantVersion});
    const peer=(await b.state()).journalAutomation.pairs[0];
    await b.cancel(peer.ref);
    await b.cmd({...grant,version:target.grantVersion,enabled:false});
    await a.submit('DISABLED',target,400);
    assert.equal((await a.state()).journalAutomation.targets.length,0);
  });
  await t.test('يتحقق المستلم من عملة الشركة المرسلة ويطبّق السعر والحد بعملة دفاتره',async()=>{
    const foreign=await farm('journalforeign');
    await foreign.api('accounting/professional',{kind:'company',code:'company',version:0,
      values:{name:'دينار',abbr:'KD',currency:'KWD'}});
    const lines=[{account:'111',debit:'1.203'},{account:'301',credit:'1.203'}];
    const grantFx={...grant,sender:'journalforeign'};
    let rule=await b.cmd(grantFx);
    const send=(status)=>foreign.submit('FXINT',{...target,grantVersion:rule.version,lines},status);
    await send(400);
    await b.api('event',{event:{type:'fx_account',ref:'KWD',currency:'KWD',precision:'3',fxName:'دينار',date:start}},201);
    await b.api('event',{event:{type:'fx_rate',ref:'FXR',currency:'KWD',purpose:'market',fxRate:'12.5',date:start}},201);
    rule=await b.cmd({...grantFx,version:rule.version,rateRef:'FXR',limit:'15.03'});
    await send(400);
    assert.equal((await foreign.state()).journal.length,0);
    rule=await b.cmd({...grantFx,version:rule.version,rateRef:'FXR',limit:'15.04'});
    await send(201);
    assert.equal((await b.state()).balances['519'],1504);
    assert.equal((await foreign.state()).balances['111'],1203);
    const [pair]=(await foreign.state()).journalAutomation.pairs;
    assert.deepEqual([pair.originCurrency,pair.currency,pair.total,pair.equivalent],['KWD','SAR',1203,1504]);
  });
  await t.test('تنفيذ متزامن وإيقاف واستئناف وإنشاء مسودات بلا ترحيل وتوقف عند النهاية',async()=>{
    await c.submit('RENT');
    const cmd={action:'repeat',operation:'configure',version:0,originalRef:'RENT',frequency:'monthly',output:'save',
      start:'2025-01-31',end:'2025-03-31'};
    const rule=await c.cmd(cmd);
    await c.cmd({...cmd,frequency:'daily'},409);
    await c.cancel('RENT',400);
    await run('2025-02-28',2);
    const after=await c.state();
    assert.deepEqual(after.journalDrafts.map(d=>d.date),['2025-01-31','2025-02-28']);
    assert.equal(after.balances['111'],1234);
    assert.equal(after.journalAutomation.repeats[0].next,'2025-03-31');
    const pause=await c.cmd({...cmd,version:after.journalAutomation.repeats[0].version,operation:'pause'});
    await run('2025-03-31');
    assert.equal((await c.state()).journalDrafts.length,2);
    await c.cmd({...cmd,operation:'resume',version:pause.version});
    await run('2025-04-01');
    const final=await c.state();
    assert.equal(final.journalDrafts.length,3);
    assert.equal(final.journalAutomation.repeats[0].enabled,false);
    assert.equal(final.journalAutomation.repeats[0].prefix,rule.prefix);
    await c.cancel('RENT');
    assert.deepEqual((await c.state()).journalAutomation.repeats,[]);
  });
  await t.test('اعتماد التكرار تلقائيًا مرة واحدة لكل تاريخ، وتوقفه عند تعارض رقم مستند',async()=>{
    await c.submit('AUTO');
    const rule=await c.cmd({action:'repeat',operation:'configure',version:0,originalRef:'AUTO',frequency:'weekly',
      output:'submit',start:'2025-03-01',end:'2025-03-15'});
    await c.submit(rule.prefix+'-2025-03-08',{note:'مشغول'});
    await run('2025-03-31');
    await run('2025-03-31');
    const state=await c.state();
    assert.equal(state.journal.length,3);
    const repeat=state.journalAutomation.repeats.find(r=>r.source==='AUTO');
    assert.equal(repeat.failed,true);
    assert.equal(repeat.next,'2025-03-08');
    assert.equal(repeat.count,1);
  });
  await t.test('تتوقف الجدولة عند تعطيل المحاسب ويستطيع المالك استئنافها من الموعد نفسه',async()=>{
    await c.api('users',{role:'accountant',username:'planner',name:'المحاسب',password},201);
    const accountant=await c.api('login',{tenant:'journalother',username:'planner',password});
    await c.submit('EXCISE',{voucherType:'excise'});
    const command={action:'repeat',operation:'configure',version:0,originalRef:'EXCISE',frequency:'monthly',
      output:'submit',start:'2025-04-01',end:'2025-04-01'};
    await c.cmd(command,200,accountant);
    await c.api('user-status',{username:'planner',active:false});
    await run('2025-04-01');
    const status=async()=>(await c.state()).journalAutomation.repeats.find(r=>r.source==='EXCISE');
    const stopped=await status();
    assert.equal(stopped.failed,true);
    assert.equal(stopped.count,0);
    await c.cmd({...command,operation:'resume',version:stopped.version});
    await run('2025-03-31T20:59:59Z');
    assert.equal((await status()).count,0);
    await run('2025-03-31T21:00:00Z');
    const posted=await status();
    assert.equal(posted.count,1);
    assert.equal(posted.next,null);
    assert.equal(posted.lastDate,'2025-04-01');
  });
});
