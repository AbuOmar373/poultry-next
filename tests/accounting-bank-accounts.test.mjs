import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {isolate} from './fixtures/isolate.mjs';
import {parseAccounts} from '../app/accounts/_components/banking/account-import.js';
import {farmRoute} from '../public/farm-routes.js';
import {accountRows} from '../app/accounts/_components/banking/account-directory.js';

test('استيراد الحسابات يرفض أعمدة الأسرار والمراجع المكررة ويميّز حساب الشركة عن الطرف',()=>{
  const header='ref,date,accountName,bank,isCompanyAccount,partyType,party,cashAccount';
  const one='C1,2025-01-02,Main,ABC,1,,,111';
  const two='C2,2025-01-01,Client,ABC,0,customer,Alpha,';
  const accounts=parseAccounts([header,one,two].join('\n'));
  assert.equal(accounts.length,2);
  for (const sample of [[header,one,one],[header,one.replace(',1,',',0,')],[header+',statementPassword',one+',x']])
    assert.throws(()=>parseAccounts(sample.join('\n')));
  const {params}=farmRoute('/accounts/bank-accounts?baOwner=parties&baBank=ABC&baOrder=bad&baTerm=alpha&iban=secret&statementPassword=x');
  assert.deepEqual([...params.keys()].sort(),['baBank','baOwner','baTerm']);
  assert.equal(accountRows({state:{bankDirectory:{accounts},invoices:[]},params})[0].ref,'C2');
});

test('ملفات الحسابات وإعداداتها لا تكشف الأرقام وتلتزم بعزل المزرعة والمستخدم والعملة والتاريخ',async t=>{
  await isolate(t);
  const old=process.env.FARM_BANK_ACCOUNT_KEY;
  process.env.FARM_BANK_ACCOUNT_KEY=randomBytes(32).toString('base64');
  t.after(()=>{if (old===undefined) delete process.env.FARM_BANK_ACCOUNT_KEY;else process.env.FARM_BANK_ACCOUNT_KEY=old;});
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000',date='2025-01-01',password='Temporary-owner-123';
  async function api(cookie,path,body,status=200) {
    const res=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'}}));
    const value=await res.json();
    assert.equal(res.status,status,path+' '+(value.error || ''));
    return res.headers.get('set-cookie')?.split(';')[0] || value;
  }
  const create=tenant=>api('','register',{tenant,username:'owner',name:'Owner',farmName:'Farm',email:tenant+'@example.test',password},201);
  const owner=await create('ba-primary'),other=await create('ba-secondary');
  await api(owner,'users',{username:'worker',name:'Worker',role:'worker',password},201);
  const worker=await api('','login',{tenant:'ba-primary',username:'worker',password});
  for (const cookie of [owner,other]) await api(cookie,'settings?mode=live',{name:'Farm',start:date});
  const post=(path,body,status=201)=>api(owner,path+'?mode=live',body,status);
  const send=(body,status=201)=>post('accounting/bank-account',body,status);
  const save=(account,status=201)=>send({action:'save',account},status);
  const state=(user=owner)=>api(user,'state?mode=live&month=2025-01');
  const account=async ref=>(await state()).bankDirectory.accounts.find(a=>a.ref===ref);
  const command=(action,ref,version,status=201)=>send({action,ref,version,reason:'review',confirm:true},status);
  const event=event=>post('event',{event:{date,...event}});
  await post('master',{kind:'account',value:{code:'119',name:'Bank 2',group:'asset',accountType:'Bank',cash:true}});
  await event({type:'fx_account',ref:'111',currency:'KWD',precision:3,fxName:'Foreign'});
  await event({type:'open_due',ref:'AP',amount:'1',direction:'ap',party:'Farm vendor'});
  await event({type:'capital',ref:'CAP',cashAccount:'111',amount:'100'});
  const base={ref:'MAIN',date,accountName:'Operating',bank:'ABC',isCompanyAccount:true,cashAccount:'111',version:0,
    isDefault:true,isCreditCard:true,branchCode:'010',swift:'BKABSA12',website:'https://bank.example.test'};
  const secret={iban:'SA0380000000608010167519',accountNumber:'004400008997',statementPassword:'secret-statement'};
  const supplier={ref:'VEN',date,partyType:'supplier',partyRef:'AP',bank:'ABC',accountName:'Vendor',isDefault:true};
  await t.test('رفض الروابط غير الصالحة واستيراد المجموعة بالكامل أو التراجع عنها',async()=>{
    for (const change of [{cashAccount:'301'},{fxAccount:'111'},{company:'Other'},{party:'Other'},
      {website:'javascript:alert(1)'},{swift:'NO'},{iban:secret.iban.slice(0,-1)+'1'}]) await save({...base,...change},400);
    await save({...supplier,partyType:'customer'},400);
    await send({action:'import',rows:[base,{...supplier,accountName:'OPERATING'}]},400);
    assert.equal((await state()).bankDirectory.accounts.length,0);
    await api(worker,'accounting/bank-account?mode=live',{action:'save',account:base},403);
    await save({...base,...secret,addresses:[{title:'Main',address:'A'}],contacts:[{name:'N',email:'n@example.test'}]});
    await save({...base,accountName:'Other',ref:'DUP'},400);
    await save({...base,ref:'DUP2',cashAccount:'119'},400);
  });
  await t.test('فصل تفاصيل الحساب والرقم السري عن الاستجابات العامة والنسخ الاحتياطية',async()=>{
    const info=await state();
    const record=info.bankDirectory.accounts[0];
    assert.equal(record.ibanTail,'7519');
    assert.equal(record.accountTail,'8997');
    assert.equal(record.hasStatementPassword,true);
    assert(!('privateFields' in record));
    for (const body of [info,await api(owner,'backup?mode=live')])
      for (const value of Object.values(secret)) assert(!JSON.stringify(body).includes(value));
    assert.equal((await state(worker)).bankDirectory,undefined);
    const get='accounting/bank-account?ref=MAIN&version=1&mode=live';
    const pdf=get.replace('account?','account-password?');
    assert.deepEqual(await api(owner,get),{iban:secret.iban,accountNumber:secret.accountNumber});
    assert.deepEqual(await api(owner,pdf),{statementPassword:secret.statementPassword});
    for (const url of [get,pdf]) {
      await api(worker,url,undefined,403);
      await api(other,url,undefined,400);
      await api(owner,url.replace('live','demo'),undefined,400);
    }
    await save({...base,version:1,accountName:'Revised'});
    await save({...base,version:1},400);
    await api(owner,get,undefined,400);
    assert.deepEqual(await api(owner,pdf.replace('version=1','version=2')),{statementPassword:secret.statementPassword});
  });
  await t.test('اختيار افتراضي واحد للشركة ولكل طرف دون خلط الحساب المحلي والمحفظة المتماثلة',async()=>{
    await save({...base,cashAccount:undefined,fxAccount:'111',accountName:'Foreign',ref:'FX',isCreditCard:false});
    assert.equal((await account('FX')).precision,3);
    assert.equal((await account('MAIN')).isDefault,false);
    assert.equal((await account('MAIN')).version,3);
    await save({...supplier,party:'Alias'});
    assert.equal((await account('VEN')).party,'Farm vendor');
    await save({...supplier,partyRef:undefined,party:'Farm vendor',ref:'VEN2',accountName:'Second vendor'});
    assert.equal((await account('VEN')).isDefault,false);
    assert.equal((await account('VEN2')).isDefault,true);
    assert.equal((await account('FX')).isDefault,true);
    await command('disable','VEN2',1);
    await command('default','VEN2',2,400);
    assert.equal((await account('VEN2')).isDefault,false);
    await command('delete','VEN2',2);
    assert(!await account('VEN2'));
  });
  await t.test('ربط الطلب والأمر والضمان بحساب الشركة والتحقق من صاحب الحساب والدفتر قبل الحفظ',async()=>{
    const order={type:'payment_order',date,ref:'ORDER',invoice:'AP',bankAccountRef:'MAIN'};
    await post('event',{event:{...order,bankAccountRef:'VEN'}},400);
    await event(order);
    await event({type:'open_due',ref:'AR',amount:'1',direction:'ar',party:'Customer'});
    await event({type:'payment_request',ref:'REQ',invoice:'AR',bankAccountRef:'FX'});
    const guarantee={type:'bank_guarantee',ref:'GUAR',date,bankAccountRef:'MAIN',cashAccount:'111',party:'Vendor',
      bank:'ABC',amount:'1',cover:'0',dueDate:date};
    await post('event',{event:{...guarantee,cashAccount:'119'}},400);
    await post('event',{event:{...guarantee,bank:'Unknown'}},400);
    await event(guarantee);
    const {collections}=await state();
    assert.equal(collections.reminders.find(r=>r.ref==='ORDER').bankAccountRef,'MAIN');
    assert.equal(collections.reminders.find(r=>r.ref==='REQ').bankAccountRef,'FX');
    assert.equal(collections.guarantees[0].bankAccountRef,'MAIN');
    await command('delete','FX',1,400);
  });
  await t.test('حساب البطاقة يرحّل قيد بطاقة ويحافظ على الحركات عند التعطيل ويمنع الحذف',async()=>{
    await post('accounting/bank-statement',{cashAccount:'111',currency:'SAR',precision:2,rows:[
      {date,reference:'FEE',amount:-100}]});
    const row=(await state()).bankFeed.rows[0];
    const entry={manual:true,cashAccount:'111',kind:'journal',ref:'CARD-ENTRY',precision:2,currency:'SAR',
      rows:[{date,id:row.id,amount:row.amount,remainingAmount:100}],lines:[{account:'519',debit:'1'}]};
    await command('disable','MAIN',3);
    await post('accounting/bank-entry',entry,400);
    await post('accounting/bank-balance',{date,currency:'SAR',precision:2,cashAccount:'111',version:0,amount:0},400);
    await event({type:'payment_mode',ref:'WIRE',modeType:'bank',name:'Wire'});
    const transfer={action:'submit',version:0,event:{type:'transfer',ref:'TR',date,amount:'1',
      cashAccount:'111',toAccount:'119',paymentMode:'WIRE',referenceNo:'WIRE-1',referenceDate:date}};
    await post('accounting/payment-entry',transfer,400);
    await post('accounting/bank-statement',{cashAccount:'111',currency:'SAR',precision:2,rows:[
      {date,reference:'MORE',amount:-100}]},400);
    await command('enable','MAIN',4);
    await post('accounting/payment-entry',transfer);
    await post('accounting/bank-entry',entry);
    assert.equal((await state()).journalEntries.find(e=>e.ref==='CARD-ENTRY').voucherType,'card');
    await command('delete','MAIN',5,400);
    await post('void',{ref:'MAIN',reason:'test'},400);
    assert.equal((await state()).bankFeed.rows[0].remainingAmount,0);
  });
  await t.test('قراءة الملف القديم وتعديله وحذف رصيده المرتبط فقط عند إزالة الحساب',async()=>{
    await event({type:'bank_profile',ref:'OLD',accountType:'Current',cashAccount:'119',accountTail:'0017',name:'Old'});
    const profile=await account('OLD');
    assert.equal(profile.accountTail,'0017');
    await save({...profile,accountName:'Former account',bank:'Revised Bank'});
    assert.equal((await state()).banking.profiles.find(a=>a.ref==='OLD').name,'Revised Bank');
    await post('accounting/bank-balance',{date,currency:'SAR',precision:2,cashAccount:'119',version:0,amount:0});
    await command('delete','OLD',2);
    assert(!await account('OLD'));
    assert.equal((await state()).bankFeed.balances,undefined);
  });
});
