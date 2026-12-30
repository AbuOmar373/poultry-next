import assert from 'node:assert/strict';
import test from 'node:test';
import {open,render} from '../public/accounting-feed.js';
import {tenant,account,period,day,due,later,sync,match,setup,entry} from './fixtures/bank-wallet.mjs';

test('فصل الربط يحمي المزامنة والجدولة ويحفظ المطابقة والتاريخ لحساب العملة دون المساس بالنقدي',async t=>{
  const now=new Date(later+'T06:35:00+03:00');
  t.mock.timers.enable({apis:['Date'],now:+now});
  const {post,state,add,bank}=await setup(t);
  const {transact,getDataSource}=await import('../lib/database.mjs');
  const {runBankSchedules,withStore}=await import('../lib/store.mjs');
  const fxAccount=account.fxAccount;
  await add('capital','CAP',{amount:'1000'});
  await add('fx_account',fxAccount,{fxName:'Wallet',currency:'USD',precision:2});
  await add('fx_rate','USD-R',{currency:'USD',fxRate:'3.75',purpose:'market'});
  await add('fx_buy','BUY',{fxAccount,cashAccount:'111',units:'10',rateRef:'USD-R'});
  await add('bank_profile','BANK',{fxAccount,name:'Bank',accountType:'Current',accountTail:'0017'});
  const key={tenant_id:tenant,mode:'live',kind:'bankAccount',code:'BANK'};
  const wallet={ref:key.code,accountName:'Wallet',bank:'Bank',isCompanyAccount:true,
    fxAccount,date:day,version:1,lastIntegrationDate:due};
  const save=profile=>transact(db=>db.manager.getRepository('masters').upsert({...key,
    payload:JSON.stringify(profile)},['tenant_id','mode','kind','code']),true,tenant);
  const read=()=>transact(async db=>JSON.parse((await db.manager.getRepository('masters').findOneByOrFail(key)).payload),
    false,tenant);
  const schedule='accounting/bank-schedule?mode=live';
  const settings={enabled:true,fxAccount,lookback:7,time:'06:15',autoMatch:false,
    connectionId:(await state()).bankFeed.connections.find(c=>c.fxAccount===fxAccount).id};
  await save(wallet);
  await post(schedule,settings);
  // A request in flight may not bypass a later edit, even if the bank and
  // profile are both available again by the time the provider responds.
  bank.rows=[entry('Before',2,day),entry('Deposit',10,due),entry('After',5,later)];
  const manual={...period,to:later,autoMatch:false};
  bank.onRead=()=>save({...wallet,version:2});
  await post(sync,manual,400);
  assert.equal((await state()).bankFeed.rows.length,0);
  bank.onRead=undefined;
  await runBankSchedules(await getDataSource(),now);
  const imported=(await state()).bankFeed;
  assert.deepEqual(imported.rows.map(r=>r.date),[later,due]);
  assert.equal(imported.schedules[0].lastFrom,due);
  assert.equal((await read()).lastIntegrationDate,later);
  assert.equal((await read()).version,3);
  await post(sync,{...manual,to:day});
  assert.equal((await read()).lastIntegrationDate,later);
  const profile=await read();
  await withStore(store=>store.bank.stopAccountSchedules('live',profile,'owner'),true,undefined,{signInTenant:tenant});
  assert.equal((await state()).bankFeed.schedules[0].enabled,false);
  const calls=bank.requests;
  for (const flag of ['disabled','unlinked']) {
    await save({...profile,[flag]:true,version:profile.version+1});
    await post(schedule,settings,400);
    await post(sync,manual,400);
    const {rows,connections}= (await state()).bankFeed;
    assert.equal(rows.length,3);
    assert.equal(connections.find(c=>c.fxAccount===fxAccount)[flag],true);
    assert.equal(connections.find(c=>c.cashAccount==='111')[flag],undefined);
  }
  assert.equal(bank.requests,calls);
  await post(match,{fxAccount,id:imported.rows[1].id,transactionRef:'BUY',ref:'MATCH'});
  assert.equal((await state()).bankFeed.rows.find(r=>r.date===due).clearanceRef,'MATCH');
  await save({...profile,version:profile.version+2});
  assert.equal((await state()).bankFeed.schedules[0].enabled,false);
  await post(sync,manual);
  assert.equal(bank.requests,calls+1);
});

test('تبدأ نافذة المزامنة من تاريخ الربط وتختفي أوامر الاتصال بعد فصله',()=>{
  const connection={cashAccount:'111',provider:'plaid',sandbox:false,id:'a'.repeat(64),lastIntegrationDate:due};
  const state={mode:'live',chartOfAccounts:[{cash:true,code:'111'}],accounts:{111:['Bank']},
    bankFeed:{connections:[connection],rows:[],schedules:[]},start:period.from};
  const field=(name,label,value)=>({name,label,value});
  const ctx={state,month:'2024-03',today:()=>later,tr:String,E:String,tf:field,df:field,
    params:new URLSearchParams(),formHTML:(id,fields)=>({id,fields}),
    dialog:(_,hint,form)=>{ctx.form=form;},pill:String,btn:(_,name)=>name,
    panel:(_,hint,body)=>body,table:(_,rows)=>rows.flat().join(' ')};
  open(ctx,'acc-feed-sync','111');
  assert.equal(ctx.form.fields.find(f=>f.name==='from').value,due);
  assert.equal(ctx.form.fields.find(f=>f.name==='from').min,period.from);
  ctx.form=null;
  connection.unlinked=true;
  open(ctx,'acc-feed-sync','111');
  assert.equal(ctx.form,null);
  assert.equal(render({...ctx,month:null}),'');
});
