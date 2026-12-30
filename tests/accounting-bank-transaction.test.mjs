import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {automaticMatches,automaticBankAllocations,bankCandidateIndex,
  bankVoucherIndex,suggestBankDistribution} from '../public/bank-fx.js';
import {payload} from '../app/accounts/_components/banking/transaction.js';

const start='2025-01-01',day='2025-01-03',later='2025-01-05';
const byReference={referenceFrom:day,referenceTo:day};

test('مرجع السند وتاريخ الشيك والطرف يقيّدان المطابقة التلقائية والاقتراحات دون تغيير الترحيل',()=>{
  const receipt={cashAccount:'111',date:later,description:'Original',amount:100};
  const journal=ref=>({ref,date:later,lines:[{account:'111',debit:100,credit:0}]});
  const state={chartOfAccounts:[{code:'111',cash:true}],journal:['A','B','C','D'].map(journal),
    journalEntries:[{ref:'A',referenceNo:'BANK/31',referenceDate:day,voucherType:'bank'}],
    paymentEntries:[{ref:'B',party:'Delta',type:'receive',referenceNo:'PAY-X',referenceDate:start},
      {ref:'C',party:'Beta',type:'receive',referenceNo:'PAY-Y',referenceDate:day}],
    banking:{cheques:[{paymentRef:'D',chequeDate:day,chequeNo:'CH-1'}]}};
  assert.equal(bankVoucherIndex(state).get('D').date,day);
  assert.deepEqual(bankCandidateIndex(state,byReference)(receipt).map(m=>m.ref),['A','C','D']);
  const resolved=(changes,range)=>automaticMatches(state,[{...receipt,...changes}],range).map(m=>m.movement.ref);
  assert.deepEqual(resolved({}),[]);
  assert.deepEqual(resolved({reference:'BANK/31'},byReference),['A']);
  assert.deepEqual(resolved({party:'Delta',partyType:'customer'}),['B']);
  assert.deepEqual(resolved({party:'Delta',partyType:'supplier'}),[]);
  assert.deepEqual(resolved({party:'Delta',partyType:'customer'},byReference),[]);
  assert.deepEqual(resolved({reference:'CH-1'},byReference),['D']);
  assert.deepEqual(resolved({reference:'UNKNOWN',description:'B',party:'Delta'}),[]);
  assert.deepEqual(resolved({reference:'PAY-Y',party:'Delta'}),[]);
  const partial={...receipt,reference:'PAY-X',amount:60};
  assert.deepEqual(automaticBankAllocations(state,[partial],byReference),[]);
  assert.equal(automaticBankAllocations(state,[partial])[0].allocatedAmount,60);
  assert.equal(suggestBankDistribution(state,partial).reason,'reference');
  assert.equal(suggestBankDistribution(state,partial,byReference).reason,'unavailable');
  state.paymentEntries[0].refs=['B','B-2'];
  state.journal.push(journal('B-2'));
  const total={...receipt,amount:200,reference:'PAY-X'};
  assert.deepEqual(automaticBankAllocations(state,[total]).map(part=>part.movement.ref),['B','B-2']);
  state.paymentEntries[1].referenceNo='PAY-X';
  assert.deepEqual(automaticBankAllocations(state,[{...total,amount:300}]),[]);
});

test('تعديل الحركة البنكية معزول عن الكشف المحلي والمزوّد ولا يسمح بتغيير الأصل أو إصدار قديم',async t=>{
  await isolate(t);
  const origin='http://localhost:3000',tenant='bank-row-edits',password='Temporary-owner-123';
  const previous=process.env.FARM_BANK_CONNECTIONS;
  t.after(()=>{
    if (previous===undefined) delete process.env.FARM_BANK_CONNECTIONS;
    else process.env.FARM_BANK_CONNECTIONS=previous;
  });
  const connection={tenant,mode:'live',provider:'plaid',cashAccount:'111',clientId:'private-client',
    clientSecret:'private-secret',accountId:'private-bank-id',accessToken:'private-access'};
  process.env.FARM_BANK_CONNECTIONS=JSON.stringify([connection]);
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,'https://production.plaid.com/transactions/get');
    return Response.json({total_transactions:1,transactions:[{account_id:connection.accountId,
      transaction_id:'abc',date:later,pending:false,iso_currency_code:'SAR',amount:-7.5,name:'External'}]});
  });
  const {handle}=await import('../lib/server.mjs');
  async function api(cookie,path,body,status=body?201:200) {
    const response=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}));
    const value=await response.json();
    assert.equal(response.status,status,path+' '+(value.error || ''));
    return response.headers.get('set-cookie')?.split(';')[0] || value;
  }
  const create=name=>api('','register',{tenant:name,username:'owner',name:'Owner',farmName:'Farm',
    email:name+'@example.test',password});
  const owner=await create(tenant),other=await create(tenant+'-other');
  for (const cookie of [owner,other]) await api(cookie,'settings?mode=live',{name:'Farm',start},200);
  await api(owner,'users',{username:'worker',name:'Worker',role:'worker',password});
  const worker=await api('','login',{tenant,username:'worker',password},200);
  const post=(path,body,status)=>api(owner,'accounting/'+path+'?mode=live',body,status);
  const state=()=>api(owner,'state?mode=live&month=2025-01');
  const cash={cashAccount:'111',currency:'SAR',precision:2};
  const statement={...cash,rows:[{date:later,amount:400,reference:'Original',memo:'Unchanged'}]};
  const window={cashAccount:'111',from:start,to:later};
  await api(owner,'event?mode=live',{event:{type:'open_due',date:start,ref:'AR',party:'Client',direction:'ar',amount:'4'}});
  await post('payment-entry',{action:'submit',version:0,event:{type:'receive',ref:'R',date:day,cashAccount:'111',
    amount:'4',entries:[{invoice:'AR',amount:'4'}],partyRef:'AR',referenceNo:'BANK-001',referenceDate:day}});
  await post('bank-statement',statement);
  await post('bank-sync',window);
  const rows=(await state()).bankFeed.rows;
  const local=rows.find(r=>r.manual),external=rows.find(r=>!r.manual);
  const snapshot=(r)=>({...cash,id:r.id,manual:r.manual,date:r.date,version:0,amount:r.amount,remainingAmount:r.amount});
  const path='accounting/bank-transaction';
  const [url,edit]=payload({dataset:{transaction:JSON.stringify(snapshot(local))}},
    {reference:'BANK-001',partyType:'customer',partyRef:'AR',comment:'Approved'});
  assert.equal(url,path);
  await api(worker,path+'?mode=live',edit,403);
  await api(other,path+'?mode=live',edit,400);
  await api(owner,path+'?mode=demo',edit,400);
  for (const patch of [{manual:undefined},{cashAccount:'112'},{precision:3},{currency:'KWD'},{amount:401},
    {date:day},{remainingAmount:350},{comment:'\n'},{reference:'a'.repeat(141)},{description:'Changed'},
    {partyType:'supplier'},{partyRef:'Missing'},{partyType:''},{version:1}])
    await post('bank-transaction',{...edit,...patch},400);
  assert.deepEqual(await post('bank-transaction',edit),{id:local.id,version:1});
  await post('bank-transaction',edit,400);
  await post('bank-transaction',{...snapshot(external),reference:'CARD-3',partyType:'supplier',party:'Supplier'});
  assert.equal((await post('bank-statement',statement)).count,0);
  assert.equal((await post('bank-sync',window)).count,0);
  const updated=(await state()).bankFeed.rows;
  const saved=updated.find(r=>r.id===local.id),remote=updated.find(r=>r.id===external.id);
  assert.deepEqual([saved.version,saved.reference,saved.party,saved.partyType,saved.comment,saved.description,saved.memo],
    [1,'BANK-001','Client','customer','Approved','Original','Unchanged']);
  assert.deepEqual([remote.version,remote.reference,remote.party,remote.description],
    [1,'CARD-3','Supplier',external.description]);
  const auto=patch=>({...window,manual:true,...patch});
  await post('bank-auto',auto({referenceFrom:day}),400);
  await post('bank-auto',auto({referenceFrom:day,referenceTo:start}),400);
  await post('bank-auto',auto({from:'2024-01-01'}),400);
  assert.equal((await post('bank-auto',auto({referenceFrom:later,referenceTo:later}))).matched,0);
  assert.deepEqual(await post('bank-auto',auto({...byReference,from:'2024-11-01'})),{matched:1,remaining:0});
  await post('bank-transaction',{...edit,version:1},400);
  await api(owner,'close?mode=live',{month:'2025-01',confirmed:true},200);
  await post('bank-transaction',{...snapshot(external),version:1,reference:'CLOSED'},400);
});
