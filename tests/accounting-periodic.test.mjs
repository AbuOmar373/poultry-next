import test from 'node:test';
import assert from 'node:assert/strict';
import {isolate} from './fixtures/isolate.mjs';
import {compute} from '../lib/engine.mjs';
import {stockAtDate,periodicEntries} from '../public/periodic-inventory.js';

test('يساوي رصيد الجرد الدوري بعد التسوية تكلفة الجرد المستمر مع الافتتاح والبيع والمرتجع',()=>{
  const start = '2025-01-01';
  const feed = {item:'F01',location:'MAIN'};
  const data = {mode:'demo',start,barns:[],locations:[{code:'MAIN'}],
    items:[{code:'F01',group:'feed',name:'علف',unit:'kg'}],closedThrough:'',
    events:[
      {...feed,date:start,type:'open_stock',ref:'OPEN',qty:'2',amount:'20'},
      {...feed,date:start,type:'purchase',ref:'BUY',qty:'8',price:'10',party:'مورد'},
      {...feed,date:'2025-01-02',type:'sale',ref:'SALE',product:'item',qty:'3',price:'17',party:'عميل'},
      {date:'2025-01-03',type:'return_item',ref:'RETURN',invoice:'SALE',qty:'1',note:'مرتجع'},
    ]};
  const standard = compute(data,'2025-01');
  const periodic = {...data,accountingSettings:{periodicFrom:start}};
  const pending = compute(periodic,'2025-01');
  assert.deepEqual([pending.balances['121'],pending.balances['519']],[2000,6000]);
  assert.equal(stockAtDate(pending,'2025-01-02','121')[0].difference,5000);
  const closing = {date:'2025-01-31',type:'journal',ref:'STOCK',note:'تسوية',
    postedPeriodic:{scope:'all',offset:'519'},lines:[{account:'121',debit:'60'},{account:'519',credit:'60'}]};
  const settled = compute({...periodic,events:[...periodic.events,closing]},'2025-01');
  assert.deepEqual(settled.balances,standard.balances);
  assert.deepEqual(settled.report,standard.report);
  assert.deepEqual(settled.inventory,standard.inventory);
  assert.deepEqual(settled.invoices,standard.invoices);
});

test('جرد المواد الدوري يحمي الحسابات الرقابية ويطابق التكلفة الفعلية قبل الإقفال',async t=>{
  await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const password = 'Temporary-owner-123', tenant = 'periodicstock';
  let owner;
  async function request(url,body,status=200,cookie=owner) {
    const response = await handle(new Request(origin+'/api/'+url,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie || '',Origin:origin,'Content-Type':'application/json','X-Farm-Language':'ar'},
    }));
    const data = await response.json();
    assert.equal(response.status,status,url+' '+JSON.stringify(data).slice(0,200));
    return response.headers.get('set-cookie')?.split(';')[0] ?? data;
  }
  const start = '2025-01-01', date = '2025-01-31';
  const state = (month='2025-01')=>request('state?month='+month);
  const post = (event,status=201)=>request('event',{event:{date:start,...event}},status);
  const command = (event,status=201)=>request('accounting/journal-entry',{action:'submit',version:0,event},status);
  const close = status=>request('close',{month:'2025-01',confirmed:true},status);
  const expense = '519';
  const adjustment = (ref,amount='10.123')=>({type:'journal',ref,date,voucherType:'periodic',stockAccount:'all',
    differenceAccount:expense,note:'تسوية',lines:[{account:'121',debit:amount},{account:expense,credit:amount}]});
  owner = await request('register',{tenant,username:'owner',farmName:tenant,name:'مالك',
    email:tenant+'@example.test',password},201);
  await request('settings',{start,name:'مزرعة الجرد'});
  await request('accounting/professional',{kind:'company',code:'company',version:0,values:{name:'بياض',abbr:'HQ',currency:'KWD'}});
  const defaults = (await state()).accountingSettings;
  const settings = {...defaults,periodicFrom:'2025-01-02'};
  const account = (originalCode,version,values,status=200)=>request('master',{
    kind:'account',originalCode,value:{...values,version}},status);
  await request('users',{role:'accountant',username:'staff',name:'محاسب',password},201);
  const staff = await request('login',{tenant,username:'staff',password});
  await request('accounting/settings',settings,403,staff);
  const product = {item:'F01',location:'MAIN',qty:'1',party:'مورد'};
  await post({...product,type:'purchase',ref:'BASE',price:'10.123'});
  assert.equal((await state()).balances['121'],10123);
  await command(adjustment('WRONG-METHOD'),400);
  await request('accounting/settings',{...settings,periodicFrom:start},400);
  await account('519',0,{frozen:true});
  await request('accounting/settings',settings,400);
  const parent = await request('master',{kind:'account',value:{
    number:'590',group:'expense',isGroup:true,name:'مصروفات التشغيل'}},201);
  await account('519',1,{frozen:false,parent:parent.code});
  await request('accounting/settings',settings);
  await account('519',2,{disabled:true},400);
  await account(parent.code,parent.version,{frozen:true},400);
  await request('accounting/settings',{...defaults,version:1},200,staff);
  assert.equal((await state()).accountingSettings.periodicFrom,settings.periodicFrom);
  await post({...product,type:'purchase',ref:'BUY',price:'10.123',date:'2025-01-03'});
  await request('accounting/settings',{...defaults,version:2,periodicFrom:''},400);
  const pending = await state();
  assert.deepEqual([pending.balances['121'],pending.balances[expense],pending.report.stockValue],[10123,10123,20246]);
  assert.equal(stockAtDate(pending,start,'121')[0].difference,0);
  assert.deepEqual(periodicEntries(stockAtDate(pending,date,'all'),expense),[['121',10123,0],[expense,0,10123]]);
  await close(400);
  await post({...adjustment('FORGED'),postedPeriodic:{scope:'all',offset:expense}},400);
  await command(adjustment('WRONG','10.122'),400);
  await command({...adjustment('CASH'),differenceAccount:'111'},400);
  await command(adjustment('ADJUST'));
  assert.equal((await state()).balances['121'],20246);
  await command(adjustment('DUPLICATE'),400);
  await post({...product,type:'waste',date:'2025-01-04',ref:'BACKDATE',note:'تلف'},400);
  await post({type:'reverse_journal',ref:'UNDO',journalRef:'ADJUST',date,note:'مراجعة'});
  await close(400);
  await command(adjustment('ADJUST2'));
  await request('accounting/journal-entry',{action:'cancel',refs:['ADJUST2'],reason:'مراجعة'});
  await close(400);
  await command({...adjustment('AMENDED'),amendedFrom:'ADJUST2'});
  await close(200);
  const feb = '2025-02-01';
  await post({...product,type:'waste',date:feb,ref:'LOSS',note:'تلف'});
  await post({...product,item:'M01',type:'purchase',date:feb,ref:'MED',price:'10.123'});
  const next = await state('2025-02');
  assert.deepEqual(periodicEntries(stockAtDate(next,feb,'all'),expense),[
    ['121',0,10123],[expense,10123,0],['122',10123,0],[expense,0,10123]]);
  await command({...adjustment('REDUCE'),date:feb,stockAccount:'121',
    lines:[{account:'121',credit:'10.123'},{account:expense,debit:'10.123'}]});
  await command({...adjustment('INCREASE'),date:feb,stockAccount:'122',
    lines:[{account:'122',debit:'10.123'},{account:expense,credit:'10.123'}]});
  const done = await state('2025-02');
  assert.deepEqual([done.balances['121'],done.balances['122'],done.balances[expense]],[10123,10123,0]);
  assert.equal(done.report.expense,10123);
  assert.equal(done.warnings.length,0);

  // The packaging ledger cannot go negative by undoing an old adjustment
  // after a later adjustment reduced that same stock account to zero.
  const settlement = (ref,date,positive)=>command({...adjustment(ref),date,stockAccount:'123',
    lines:[{account:'123',[positive?'debit':'credit']:'10.123'},{account:expense,[positive?'credit':'debit']:'10.123'}]});
  const packing = {...product,item:'P01'};
  await post({...packing,type:'purchase',ref:'PACK',date:'2025-02-02',price:'10.123'});
  await settlement('UP','2025-02-02',true);
  await post({...packing,type:'waste',ref:'BREAK',date:'2025-02-03',note:'تلف'});
  await settlement('DOWN','2025-02-03',false);
  const reverse = (journalRef,status)=>post({type:'reverse_journal',journalRef,
    ref:'REVERSE-'+journalRef,date:'2025-02-04',note:'مراجعة'},status);
  const rejected = await reverse('UP',400);
  assert.match(rejected.error,/123/);
  assert.equal((await state('2025-02')).balances['123'],0);
  await reverse('DOWN',201);
  await reverse('UP',201);
  const restored = await state('2025-02');
  assert.equal(restored.balances['123'],0);
  assert.equal(restored.warnings.length,0);
});
