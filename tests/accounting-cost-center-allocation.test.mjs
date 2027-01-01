import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {allocationAt,allocationPercent,allocationStatus,allocationWindow} from '../public/allocation-rules.js';
import {splitEntry} from '../public/center-allocation.js';
import {allocationCommand} from '../lib/cost-center-allocation.mjs';
import {FarmError} from '../lib/engine.mjs';

const section='/accounts/budget?section=cost-center-allocation';
test('رابط توزيع مراكز التكلفة يستعيد الفلاتر ويعزلها عن قوالب التوزيع الشهري',()=>{
  const {params}=farmRoute(section+'&ccStatus=effective&ccSource=M&ccTarget=A&ccTerm=مركز&ccDate=2025-02-01');
  assert.deepEqual(['desk','section','ccStatus','ccSource','ccTarget','ccTerm','ccDate'].map(k=>params.get(k)),
    ['professional','cost-center-allocation','effective','M','A','مركز','2025-02-01']);
  const invalid=farmRoute(section+'&ccStatus=any&ccSource=abc%00&ccDate=2025-02-30').params;
  assert(![...invalid.keys()].some(k=>k.startsWith('cc')));
  assert(!farmRoute('/accounts/budget?desk=professional&section=monthly-distribution&ccTarget=A').params.has('ccTarget'));
});

test('الأولوية لأحدث اعتماد في البيانات التاريخية المتزامنة دون المسودات والملغاة والمحذوفة',()=>{
  const old={kind:'allocation',code:'OLD',source:'A',from:'2025-03-01',createdAt:'2025-01-01'};
  const recent={...old,code:'NEW',createdAt:'2025-02-01',status:'submitted'};
  const newer={...recent,createdAt:'2025-02-02'};
  const skipped=[{...newer,status:'draft'},{...newer,status:'cancelled'},{...newer,disabled:true},{...newer,deleted:true}];
  for (const rows of [[recent,old],[old,recent]])
    assert.equal(allocationAt([...rows,...skipped],'A',recent.from),recent);
});

test('يتحقق السريان من قيد المستفيد بعد إلغاء القاعدة ويتجاهل القيود الملغاة والمراكز المعطلة',()=>{
  const start='2025-01-01',from='2025-01-10';
  const events=['A','B','M','OFF'].map(ref=>({type:'cost_center',ref,name:ref,date:start,disabled:ref==='OFF'}));
  const data={start,events,professional:[],closedThrough:'2025-01-02'};
  const entry={date:from,center:'M',centerAllocation:[{center:'A',ppm:100000000}],
    lines:[{account:'519',debit:100,credit:0},{account:'101',debit:0,credit:100}]};
  const ledger=()=>({journal:[entry,{...entry,date:'2025-01-11',voided:true}]});
  const save=patch=>allocationCommand({version:0,values:{action:'submit',source:'A',from,
    targets:[{center:'B',percent:100}],...patch}},data,ledger);
  assert.throws(()=>save({}),FarmError);
  assert.throws(()=>save({source:'OFF'}),FarmError);
  assert.throws(()=>save({source:'B',targets:[{center:'OFF',percent:100}]}),FarmError);
  assert.throws(()=>save({source:'M',from:data.closedThrough}),FarmError);
  assert.equal(save({from:'2025-01-11'}).record.status,'submitted');
  assert.equal(save({source:'M'}).record.status,'submitted');
});

test('دورة توزيع مراكز التكلفة وتواريخ القيود وأثر الإلغاء والتعديل',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const start='2025-01-01',origin='http://localhost:3000',tenant='center-rules',password='Temporary-owner-123';
  let cookie='',warning;
  async function api(path,body,status=200,lang='ar') {
    const res=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','X-Farm-Language':lang}}));
    const result=await res.json();
    assert.equal(res.status,status,path+' '+JSON.stringify(result).slice(0,250));
    cookie ||= res.headers.get('set-cookie')?.split(';')[0] ?? '';
    warning=decodeURIComponent(res.headers.get('X-Farm-Budget') || '');
    return result;
  }
  await api('register',{tenant,password,email:'cca@example.test',name:'مالك',username:'owner',farmName:'بيّاض'},201);
  await api('settings',{name:'المزرعة',start});
  const post=(event,status=201)=>api('event',{event:{date:start,...event}},status);
  const state=()=>api('state?month=2025-08');
  const save=(values,doc={},status=200,lang)=>api('accounting/professional',
    {kind:'allocation',code:doc.code ?? '',version:doc.version ?? 0,values},status,lang);
  const centers=['M','A','B','C','D','G','LATE'];
  for (const ref of centers) await post({type:'cost_center',name:ref,ref,isGroup:ref==='G',date:ref==='LATE'?'2025-06-01':start});
  const target=(center,percent=100)=>({center,percent});
  const first={action:'submit',source:'M',from:'2025-02-01',targets:[target('A','64.07'),target('B','35.93')]};
  const expense=(ref,date,center='M')=>({type:'expense',date,center,ref,amount:'100.01',party:'الفني',admin:'yes',costItemId:'electricity'});
  const leg=(state,ref)=>splitEntry(state.journal.find(row=>row.ref===ref)).map(e=>[e.center,
    e.lines.reduce((sum,line)=>sum+line.debit,0)]);
  for (const patch of [
    {targets:[]},{targets:[target('M')]},{source:'G'},{source:'missing'},{targets:[target('LATE')]},
    {targets:[target('A',50),target('A',50)]},{targets:[target('G')]},{targets:[target('A',0),target('B')]},
    {targets:[target('A','99.999999')]},{targets:[target('A','100.0000001')]},{company:'another'},
    {disabled:false},{status:'submitted'},{amendedFrom:'fake'},{targets:[{...target('A'),ppm:100000000}]},
  ]) await save({...first,...patch},{},400);
  await post(expense('BEFORE','2025-01-29'));
  await save({...first,from:'2025-01-29'},{},400);
  const later=await save({...first,from:'2025-05-01',targets:[target('C')]});
  assert.equal(later.code,'CC-ALLOC-00001');
  const draft=await save({...first,action:'save',name:'توزيع'});
  assert.equal(draft.status,'draft');
  assert.match(warning,/2025-04-30/);
  assert.equal(allocationAt([draft,later],'M','2025-04-30'),undefined);
  await save(first,{...draft,version:0},409);
  const approved=await save(first,draft,200,'en');
  assert.match(warning,/ends on 2025-04-30/);
  assert.equal(approved.status,'submitted');
  assert.equal(allocationPercent(approved.targets[0]),'64.07');
  assert.equal(allocationWindow([later,approved],approved).next.code,later.code);
  assert.equal(allocationAt([later,approved],'M','2025-05-01').code,later.code);
  await save(first,{},400);
  await save(first,approved,400);
  await save({name:'legacy',source:'M',from:first.from,targets:first.targets},approved,400);
  await save({...first,source:'A',targets:[target('D')]},{},400);
  await save({...first,source:'D',targets:[target('M')]},{},400);
  const posted=expense('SPLIT','2025-02-01');
  await post(posted);
  await post(expense('FUTURE','2025-05-01'));
  const snapshot=await state();
  assert.deepEqual(leg(snapshot,'BEFORE'),[['M',10001]]);
  assert.deepEqual(leg(snapshot,'SPLIT'),[['A',6408],['B',3593]]);
  assert.deepEqual(leg(snapshot,'FUTURE'),[['C',10001]]);
  const move={ref:posted.ref,version:snapshot.documentEdits[posted.ref].version,reason:'تصحيح التاريخ',changes:{date:'2025-05-02'}};
  await api('audit/edit',move);
  assert.deepEqual(leg(await state(),'SPLIT'),[['C',10001]]);
  await api('audit/edit',{...move,version:(await state()).documentEdits.SPLIT.version,changes:{date:posted.date}});
  await save({action:'delete'},approved,400);
  const renamed=await save({action:'rename',newCode:'NEW-1'},approved);
  await save({action:'cancel'},approved,409);
  await save({action:'rename',newCode:later.code},renamed,400);
  const cancelled=await save({action:'cancel'},renamed);
  assert.equal(allocationStatus(cancelled),'cancelled');
  assert.equal((await post(posted)).alreadySaved,true);
  assert.deepEqual(leg(await state(),'SPLIT'),[['A',6408],['B',3593]]);
  const amend=await save({action:'amend'},cancelled);
  assert.equal(amend.amendedFrom,renamed.code);
  await save({action:'amend'},cancelled,409);
  const amended=await save({...first,targets:[target('A','33.333333'),target('B','66.666667')]},amend);
  assert.equal(amended.amendedFrom,renamed.code);
  await post(expense('AMENDED','2025-04-02'));
  assert.deepEqual(leg(await state(),'AMENDED'),[['A',3334],['B',6667]]);
  const orphan=await save({...first,source:'D',from:'2025-08-01',action:'save',targets:[target('LATE')]});
  await api('void',{ref:'LATE',reason:'مستخدم في مسودة'},400);
  await save({action:'delete'},orphan);
  await api('void',{ref:'LATE',reason:'لم يعد مستخدمًا'});
  await api('state?mode=demo',undefined,400);
  await api('users',{username:'warehouse',name:'مستودع',role:'warehouse',password},201);
  cookie='';
  await api('login',{tenant,username:'warehouse',password});
  await save({action:'cancel'},amended,403);
  assert.equal((await state()).professional,undefined);
});
