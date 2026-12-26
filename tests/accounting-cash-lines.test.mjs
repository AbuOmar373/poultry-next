import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, normalizeEvent, FarmError } from '../lib/engine.mjs';
import { bankMovements } from '../public/bank-fx.js';
import { isolate } from './fixtures/isolate.mjs';

const start = '2025-01-01', date = '2025-01-02', month = '2025-01';
const journal = {type:'journal',ref:'JV',date,note:'إيداعان',lines:[
  {account:'111',debit:'1.001',lineNo:99}, {account:'213',credit:'2.002'}, {account:'111',debit:'1.001'},
]};
const clearance = {type:'clearance',ref:'CL',date,cashAccount:'111',transactionRef:'JV'};
const report = events => compute({start,events,baseCurrency:'KWD',items:[],barns:[],locations:[],
  customAccounts:[{code:'1601',group:'asset',cash:true,name:'البنك'}]},month);

test('يتحدد رقم المطابقة من ترتيب القيد الكامل، ويظل العكس والتحويل والرصيد الافتتاحي مستقلين', () => {
  const reverse = {type:'reverse_journal',ref:'RV',date:'2025-01-03',journalRef:'JV',note:'تصحيح'};
  const events = [journal,{...clearance,lineNo:'3'},reverse,
    {...clearance,date:reverse.date,ref:'CL2',transactionRef:'RV',lineNo:1}];
  const result = report(events);
  assert.deepEqual(result.journal.map(j=>j.lines.map(l=>l.lineNo)),[[1,undefined,3],[1,undefined,3]]);
  assert.deepEqual(bankMovements(result).map(l=>[l.ref,l.lineNo,l.debit-l.credit,l.clearance?.ref]),
    [['JV',1,1001,undefined],['JV',3,1001,'CL'],['RV',1,-1001,'CL2'],['RV',3,-1001,undefined]]);
  assert.equal(result.report.cash,0);
  for (const lineNo of [undefined,null,0,1.5,-1,2,3,4,101,'1.0','',[]])
    assert.throws(()=>report([...events,{...clearance,ref:'BAD',lineNo}]),FarmError);
  const opening = {type:'open_cash',ref:'OPEN',date:start,amount:5};
  const transfer = {...journal,lines:[{account:'111',credit:1},{account:'1601',debit:1}]};
  assert.equal(report([opening,{...transfer,transfer:true}]).balances['1601'],1000);
  for (const account of ['111','213']) {
    const lines = [transfer.lines[0],{account,debit:1}];
    assert.throws(()=>report([opening,{...transfer,lines,transfer:true}]),/للتحويل الداخلي/);
    assert.equal(report([opening,{...transfer,lines}]).journal.length,2);
  }
  const legacy = report([opening,transfer,clearance,{...clearance,cashAccount:'1601',ref:'OTHER'}]);
  assert(legacy.clearances.every(c=>!Object.hasOwn(c,'lineNo')));
  assert.equal(bankMovements(legacy).length,2);
  assert.throws(()=>report([opening,transfer,{...clearance,lineNo:1}]),FarmError);
  assert.throws(()=>report([opening,{...clearance,transactionRef:'OPEN'}]),FarmError);
});

test('يُفحص رصيد كل حساب بعد كامل القيد وتبقى حدود السطور وتوازن القيد نافذة', () => {
  const cash = {account:'111'};
  const legs = [{...cash,credit:2},{account:'213',credit:1},{...cash,debit:3}];
  for (const lines of [legs,legs.toReversed()]) {
    const result = report([{...journal,lines}]);
    assert.equal(result.report.cash,1000);
    assert.deepEqual(bankMovements(result).map(m=>m.lineNo),[1,3]);
  }
  assert.throws(()=>report([{...journal,lines:[{...cash,credit:2},{...cash,debit:1},{account:'213',debit:1}]}]),/رصيد النقدية/);
  const lines = Array.from({length:100},(_,i)=>({...cash,[i%2?'credit':'debit']:'0.001'}));
  const state = report([{...journal,lines},{...clearance,lineNo:100}]);
  assert.equal(bankMovements(state).at(-1).clearance.lineNo,100);
  assert.throws(()=>normalizeEvent({...journal,lines:[...lines,...lines]}),FarmError);
});

test('تتحقق المطابقة الفردية والجماعية من السطر والمبلغ والإشارة وتعيد الإلغاء لسطر واحد', async t => {
  await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  let cookie = '';
  async function api(path, body, status=200) {
    const response = await handle(new Request(origin+'/api/'+path,{
      method:body ? 'POST' : 'GET',body:JSON.stringify(body),
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},
    }));
    const value = await response.json();
    assert.equal(response.status,status,path+' '+(value.error ?? ''));
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return value;
  }
  await api('register',{tenant:'bycash',username:'owner',password:'Temporary-owner-123',
    name:'مالك',farmName:'بياض',email:'cash-lines@example.test'},201);
  await api('settings',{name:'بياض',start});
  await api('accounting/professional',{kind:'company',code:'company',version:0,values:{name:'بياض',abbr:'HQ',currency:'KWD'}});
  const save = (event,status=201) => api('event',{event},status);
  const state = () => api('state?month='+month);
  const match = (entries,status=400) => api('accounting/clearances',{cashAccount:'111',entries},status);
  await save(journal);
  const second = {...clearance,lineNo:3};
  for (const event of [clearance,{...second,lineNo:2},{...second,date:start}]) await save(event,400);
  await save(second);
  assert((await save(second)).alreadySaved);
  await save({...second,lineNo:1},400);
  await save({...clearance,ref:'NO-LINE'},400);
  await api('void',{ref:'JV',reason:'مراجعة'},400);
  assert.deepEqual((await state()).clearances.map(c=>[c.ref,c.lineNo]),[['CL',3]]);
  await api('void',{ref:'CL',reason:'مراجعة'});
  const first = {ref:'B1',date,transactionRef:'JV',lineNo:1,amount:1001};
  const third = {...first,ref:'B3',lineNo:3};
  const before = await api('backup');
  for (const patch of [{lineNo:1},{lineNo:2},{lineNo:undefined},{amount:1000},{amount:-1001},{date:start}])
    await match([first,{...third,...patch}]);
  const after = await api('backup');
  assert.deepEqual(after.dataset.events,before.dataset.events);
  assert.deepEqual(after.audit,before.audit);
  assert.deepEqual(await match([third,first],201),{count:2});
  await api('void',{ref:'B1',reason:'مراجعة'});
  const rows = bankMovements(await state());
  assert.deepEqual(rows.map(m=>[m.lineNo,m.clearance?.ref]),[[1,undefined],[3,'B3']]);
  await match([{...third,ref:'DUP'}]);
  await match([{...first,ref:'B4'}],201);
  const mixed = {...journal,ref:'MIX',lines:[
    {account:'111',credit:'0.321'},{account:'213',credit:'1.002'},{account:'111',debit:'1.323'},
  ]};
  await save(mixed);
  const incoming = {...third,ref:'M3',transactionRef:'MIX',amount:1323};
  const outgoing = {...first,ref:'M1',transactionRef:'MIX',amount:-321};
  await match([{...incoming,amount:-321}]);
  await match([incoming,outgoing],201);
  const saved = await state();
  assert.equal(saved.balances['111'],3004);
  assert.equal(saved.clearances.length,4);
  assert(saved.events.filter(e=>e.type==='clearance').every(e=>e.lineNo && e.amount===undefined));
});
