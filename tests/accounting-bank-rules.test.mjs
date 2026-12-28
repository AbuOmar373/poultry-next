import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {compileRule,validRule,splitBankRule,rulePreferences} from '../public/bank-rules.js';
import {formulaAmount,descriptionPattern} from '../public/bank-rule-expressions.js';
import {matchingRules} from '../app/accounts/_components/banking/rules.js';

const date='2025-05-05';
const rule={name:'رسوم',direction:'withdrawal',kind:'journal',account:'519',
  checks:[{check:'contains',value:'BANK FEE'},{check:'starts',value:'رسوم'}]};
const row={id:'r',date,amount:-10500,description:'D1',memo:'Bank Fee 12',cashAccount:'111'};
const cash={cashAccount:'111',currency:'SAR',precision:2};
const state={chartOfAccounts:[{code:'519',manual:true},{code:'406',manual:true},{code:'111',manual:true,cash:true},
  {code:'119',manual:true,cash:true}],bankFeed:{rows:[row],rules:{items:[rule]}}};

test('يعامل المبلغ بعملة الحساب ويطبّق أول شرط مطابق ويحترم اتجاه الحركة وأولوية القاعدة',()=>{
  assert(validRule(rule));
  const match=compileRule({...rule,min:'105',max:'105.000'},state);
  assert(match(row));
  assert(!match({...row,amount:-10501}));
  assert(!match({...row,amount:10500}));
  assert(!match({...row,clearanceRef:'C'}));
  assert(match({...row,remainingAmount:1}));
  assert(match({...row,memo:'رُسُوم محلية'}));
  assert(!match({...row,fxAccount:'USD',precision:2}));
  const payment=compileRule({...rule,kind:'payment',min:'10.500',max:'10.500'},state);
  assert(payment({...row,fxAccount:'KWD',precision:3,amount:-10500}));
  const rules={items:[rule,{...rule,name:'B',account:'406'}]};
  const ctx={state:{...state,bankFeed:{rows:[row],rules}}};
  assert.equal(matchingRules(ctx).suggest(row).account,'519');
  rules.items.reverse();
  assert.equal(matchingRules(ctx).suggest(row).account,'406');
  rules.preferences={automatic:false};
  assert.equal(matchingRules(ctx).suggest(row),null);
  assert.equal(matchingRules(ctx,true).suggest(row).account,'406');
  rules.evaluated=['r'];
  assert.equal(matchingRules(ctx).suggest(row).account,'406');
});

test('تحسب قوالب التوزيع كسور العملة بدقة وتضع المتبقي فقط في الحساب الأخير',()=>{
  const lines=[{account:'519',debit:'transaction_amount * 0.15',credit:''},
    {account:'406',debit:'',credit:''}];
  assert(validRule({...rule,account:undefined,lines}));
  assert.deepEqual(splitBankRule(lines,{...row,remainingAmount:10},state),[
    {account:'519',debit:'0.02',credit:''},{account:'406',debit:'0.08',credit:''}]);
  const kwd={...state,baseCurrency:'KWD'};
  assert.equal(splitBankRule(lines,{...row,remainingAmount:11},kwd)[1].debit,'0.009');
  assert.equal(formulaAmount('transaction_amount / 3 + 1',100,2),133);
  assert.equal(formulaAmount('2^3*(10-8)%9',10,2),700);
  for (const invalid of ['value','2**3','1 // 2','-.7','transaction_amount/0','7n','2^101','+','alert(1)'])
    assert.equal(formulaAmount(invalid,100,2),null);
  assert(!validRule({...rule,account:undefined,lines:[lines[0],lines[0]]}));
  assert(!validRule({...rule,account:undefined,lines:[{...lines[0],debit:'alert(1)'},lines[1]]}));
});

test('تدعم شروط البيان الأنماط ذات البدائل والحدود ولا تعتمد على الرجوع المكلف',()=>{
  const match=descriptionPattern('^(FEE|دفعة)[- ]?[0-9]{2,4}$');
  assert(match('fee01'));
  assert(match('دفعة-1234'));
  assert(!match('دفعة12345'));
  assert(!match('ref FEE12'));
  assert(!descriptionPattern('^(a+)+$')('a'.repeat(6000)+'!'));
  assert(descriptionPattern('ref\\.\\d+')('REF.001'));
  for (const invalid of ['[','(a','*','(?=a)','(x)\\1']) assert.equal(descriptionPattern(invalid),null);
});

test('تُقترح التحويلات ضمن مهلة المطابقة فقط ويُمنع التخمين بين طرفين متطابقين',()=>{
  const other={...row,amount:10500,date:'2025-05-07',cashAccount:'119',id:'o'};
  const rules={items:[],preferences:{...rulePreferences,transferDays:1,partyMatching:true}};
  const ctx={state:{...state,bankFeed:{rows:[row,other],rules},invoices:[]}};
  const suggest=()=>matchingRules(ctx).suggest(row);
  assert.equal(suggest(),null);
  rules.preferences.transferDays=2;
  assert.equal(suggest().account,'119');
  ctx.state.bankFeed.rows.pop();
  const supplier={side:'ap',party:'Bank Fee 12',partyKey:'one',ref:'PI01'};
  ctx.state.invoices.push(supplier);
  assert.equal(suggest().partyKey,'one');
  ctx.state.invoices.push({...supplier,partyKey:'two',ref:'PI02'});
  assert.equal(suggest(),null);
  rules.preferences.partyMatching=false;
  ctx.state.invoices.pop();
  assert.equal(suggest(),null);
});

test('يحفظ المصرف قواعد المزرعة بإصدار مستقل ويعزل التدريب والأدوار دون تغيير الدفتر',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000',password='Temporary-owner-123';
  async function api(cookie,path,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const result=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(result).slice(0,150));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  const register=tenant=>api('','register',{tenant,username:'owner',name:'المالك',farmName:tenant,
    email:tenant+'@example.test',password},201);
  const owner=await register('rules1'),other=await register('rules2');
  const save=(body,status=201,cookie=owner)=>api(cookie,'accounting/bank-rules',body,status);
  const get=(cookie=owner,mode='live')=>api(cookie,'state?mode='+mode+'&month=2025-05');
  await api(owner,'settings',{start:'2025-05-01',name:'مزرعة'});
  await api(other,'settings',{start:'2025-05-01',name:'مزرعة'});
  await api(owner,'settings?mode=demo',{start:'2025-05-01',name:'مزرعة'});
  await api(owner,'users',{username:'worker',role:'worker',name:'عامل',password},201);
  const worker=await api('','login',{tenant:'rules1',username:'worker',password});
  const body={action:'save',rule,version:0};
  await save(body,403,worker);
  for (const patch of [{account:'111'},{name:' '},{checks:[]},{min:'1.25',max:'0.1'},
    {checks:[{check:'regex',value:'['}]},{id:'x'},{kind:'payment',partyRef:'UNKNOWN'}])
    await save({...body,rule:{...rule,...patch}},400);
  await api(owner,'accounting/bank-statement',{...cash,rows:[{reference:'BANK FEE 45',date,amount:row.amount}]},201);
  const before=await get();
  assert.equal((await save(body)).version,1);
  await save(body,409);
  assert.equal((await get(other)).bankFeed.rules,undefined);
  assert.equal((await get(owner,'demo')).bankFeed.rules,undefined);
  assert.equal((await get(worker)).bankFeed,undefined);
  await save({...body,version:1,rule:{...rule,name:'Other',account:'406'}});
  const {items}=(await get()).bankFeed.rules;
  await save({action:'move',version:2,id:items[1].id,priority:1});
  const preferences={transferDays:2,automatic:false,partyMatching:false,fuzzy:false};
  await save({action:'preferences',version:3,preferences:{...preferences,fuzzy:true}},400);
  await save({action:'preferences',version:3,preferences});
  assert.equal((await save({action:'run',month:'2025-05',from:'2025-05-01',version:4})).count,1);
  const after=await get();
  assert.deepEqual(after.journal,before.journal);
  assert.deepEqual(after.bankFeed.rows,before.bankFeed.rows);
  assert.equal(matchingRules({state:after}).suggest(after.bankFeed.rows[0]).account,'406');
  assert.deepEqual((await api(owner,'backup')).bankRules.preferences,preferences);
  await save({action:'remove',version:4,id:items[1].id});
  const next=await get();
  assert.equal(matchingRules({state:next}).suggest(next.bankFeed.rows[0]),null);
  await save({...body,version:5,id:items[0].id,rule:{...rule,name:'edited'}});
  assert.equal((await get()).bankFeed.rules.items[0].name,'edited');
  await api(owner,'event',{event:{date,type:'cost_center',ref:'CC1',name:'ورشة'}},201);
  await api(owner,'event',{event:{date:'2025-05-01',type:'open_due',direction:'ap',ref:'PI1',party:'المورد',amount:'450'}},201);
  await save({action:'save',version:6,rule:{...rule,name:'Split',account:undefined,
    lines:[{account:'519',center:'CC1',debit:'transaction_amount*0.1',credit:''},{account:'513',debit:'',credit:''}]}});
  const payment={...rule,account:undefined,name:'Payment',kind:'payment',partyRef:'PI1'};
  await save({action:'save',version:7,rule:{...payment,direction:'deposit'}},400);
  await save({action:'save',version:7,rule:payment});
  const last=await get();
  const selected=last.bankFeed.rules.items.at(-1);
  await save({action:'move',version:8,id:selected.id,priority:1});
  const match=matchingRules({state:await get()},true).suggest(last.bankFeed.rows[0]);
  assert.equal(match.partyRef,'PI1');
  assert.equal(match.partyKey,last.invoices[0].partyKey);
});
