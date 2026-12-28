import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {reviewLedger,balanceRequest} from '../app/accounts/_components/banking/review.js';
import {rankCandidates,scope} from '../app/accounts/_components/banking/desk.js';

const start='2025-01-01',first='2025-01-09',end='2025-01-31',next='2025-02-01';
const account={cashAccount:'111',key:'111',currency:'KWD',precision:3,label:'Cash'};
const wallet={fxAccount:'111',key:'fx:111',precision:2,currency:'USD',label:'Dollar'};
const movement=(ref,debit,credit=0,date=start)=>({ref,date,lines:[{account:'111',debit,credit}]});
const part=(transactionRef,ref,date,allocatedAmount)=>({cashAccount:'111',transactionRef,ref,date,allocatedAmount});
test('تفصل تسوية البنك بين الرصيد الدفتري والمطابق قبل تاريخ النهاية لكل عملة',()=>{
  const state={chartOfAccounts:[{code:'111',cash:true}],events:[{type:'open_cash',ref:'O'}],
    journal:[movement('O',1500),movement('R',3000),movement('P',0,900,first),movement('Y',100,0,next)],
    clearances:[part('R','C1',start,1000),part('R','C2',end,500),part('R','C3',next,1500),
      part('P','C4',end,400),part('Y','FUTURE',first,100)],
    banking:{cheques:[{paymentRef:'FX1',chequeDate:first,allocations:[{ref:'FXCH',date:end,allocatedAmount:30}]}]},
    fx:{movements:[{ref:'FX1',fxAccount:'111',units:-1500,date:first},{ref:'FX2',fxAccount:'111',units:2000,date:first,clearance:{ref:'DONE',date:first}}]},
    bankFeed:{balances:[{...account,amount:0,date:end},{...wallet,amount:170,date:end}]}};
  const review=reviewLedger(state,[account,wallet],first,end);
  const cash=review.get('111'),fx=review.get('fx:111');
  assert.deepEqual([cash.opening,cash.book,cash.receipts,cash.payments,cash.expected,cash.statement,cash.difference],
    [2500,3600,1500,500,2600,0,-2600]);
  assert.equal(cash.errors[0].ref,'FUTURE');
  assert.deepEqual([fx.book,fx.receipts,fx.payments,fx.expected,fx.difference],[50,0,120,170,0]);
  assert.equal(cash.lines[0].future,true);
  assert.equal(reviewLedger(state,[account],first,next).get('111').statement,undefined);
  const form={id:'acc-feed-balance',dataset:{account:'111',date:end,version:'1',currency:'KWD',precision:'3'}};
  assert.equal(balanceRequest(form,{amount:'-0.002'})[1].amount,-2);
  assert.equal(balanceRequest(form,{amount:'0'})[1].amount,0);
  assert.equal(balanceRequest(form,{amount:'0.0015'})[1].amount,'');
});

test('تستعيد روابط الخدمات المصرفية نطاق الكشف وتمنع تحويل اختيار تالف إلى جميع الحسابات',()=>{
  const path='/accounts/bank-feed?desk=professional&month=2025-01';
  const query={bfFrom:first,bfTo:end,bfTerm:'عميل ١٢',bfMin:'0.02',bfState:'partial',bfKind:'receipt',
    bfView:'match',bfOrder:'asc',bfType:'journal',bfExact:'1',bfRow:'a',fxAccount:'111'};
  const route=farmRoute(path+'&'+new URLSearchParams(query));
  for (const [k,v] of Object.entries(query)) assert.equal(route.params.get(k),v);
  const state={chartOfAccounts:[],start,bankFeed:{rows:[
    {...wallet,id:'a',manual:true,date:first,description:'عميل 12',amount:30,remainingAmount:5},
    {...wallet,id:'b',manual:true,date:first,description:'عميل 12',amount:30},
    {...wallet,id:'c',manual:true,date:first,description:'عميل 12',amount:1,remainingAmount:1},
    {...wallet,id:'d',manual:true,date:first,description:'عميل 12',amount:-30,remainingAmount:5}]}};
  const filter=params=>scope({params,tr:String,state,month:'2025-01'},[{...wallet,manual:true}],[],{from:first,to:end,limit:end});
  assert.deepEqual(filter(route.params).rows.map(r=>r.id),['a']);
  for (const invalid of ['account=bogus','bfFrom=2025-02-31','bfTo=abc','bfMin=3&bfMax=2','bfView=unknown',
      'bfState=missing','account=111&fxAccount=111','fxAccount=gibberish'])
    assert(filter(farmRoute(path+'&'+invalid).params).error,invalid);
});

test('ترتيب الاقتراحات يعتمد على رقم السند والشيك والمبلغ والطرف والتواريخ دون اعتمادها',()=>{
  const row={amount:1000,remainingAmount:240,date:end,description:'ACH 5678',memo:'Alpha'};
  const options=[{ref:'A',date:first,remainingAmount:100},{ref:'B',date:end,remainingAmount:240},
    {ref:'C',date:first,chequeNo:'5678',remainingAmount:240}];
  const lookup=ref=>ref==='C'?{party:'Alpha',kind:'payment',date:end}:{kind:'journal'};
  const ranked=rankCandidates(row,options,lookup,new URLSearchParams(),{partyMatching:true});
  assert.deepEqual(ranked.map(r=>r.m.ref),['C','B','A']);
  assert(ranked[0].contains && ranked[0].party && ranked[0].day);
  assert.deepEqual(rankCandidates(row,options,lookup,new URLSearchParams('bfType=journal&bfExact=1')).map(r=>r.m.ref),['B']);
  assert.equal(rankCandidates(row,options,lookup,new URLSearchParams('bfVoucher=alpha')).length,1);
  assert.equal(row.remainingAmount,240);
});

test('حفظ رصيد البنك واستيراد الكشف عبر شهرين مستقلان عن الدفتر ومعزولان بالمزرعة والوضع والصلاحيات',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000',password='Temporary-owner-123';
  const api=async(cookie,path,body,status=200)=>{
    const result=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',
      body:JSON.stringify(body),headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'}}));
    const data=await result.json();
    assert.equal(result.status,status,path+' '+(data.error || ''));
    return result.headers.get('set-cookie')?.split(';')[0] ?? data;
  };
  const create=tenant=>api('','register',{tenant,username:'owner',name:'مدير',farmName:'Farm',
    email:tenant+'@example.test',password},201);
  const owner=await create('bf-review'),other=await create('bf-review2');
  await api(owner,'users',{username:'user',role:'worker',name:'عامل',password},201);
  const worker=await api('','login',{tenant:'bf-review',username:'user',password});
  const save=(body,status=201,cookie=owner)=>api(cookie,'accounting/bank-balance?mode=demo',body,status);
  const state=(cookie=owner,mode='demo')=>api(cookie,'state?mode='+mode+'&month=2025-02&bankFrom='+start);
  for (const cookie of [owner,other]) await api(cookie,'settings?mode=demo',{start,name:'Farm'});
  await api(owner,'settings?mode=live',{start,name:'Farm'});
  const input={cashAccount:'111',currency:'SAR',precision:2,version:0,date:end,amount:0};
  const original=await state();
  await save(input,403,worker);
  for (const change of [{amount:1.5},{amount:'0'},{amount:null},{date:'2024-12-01'},{precision:3},{currency:'USD'},
    {cashAccount:'200'},{fxAccount:'111'},{version:-1},{amount:Number.MAX_SAFE_INTEGER+1}]) await save({...input,...change},400);
  const saved=await save(input);
  assert.equal(saved.version,1);
  assert.equal((await state()).bankFeed.balances[0].amount,0);
  await save(input,400);
  await save({...input,version:1,amount:-1111});
  const data={cashAccount:'111',currency:'SAR',precision:2,rows:[{date:first,reference:'P1',memo:'Test memo',amount:100},
    {date:next,reference:'P2',amount:-25}]};
  const post=body=>api(owner,'accounting/bank-statement?mode=demo',body,201);
  await api(owner,'accounting/bank-statement?mode=demo',{...data,rows:[{...data.rows[0],memo:'a'.repeat(251)}]},400);
  assert.equal((await post(data)).count,2);
  assert.equal((await post(data)).count,0);
  assert.equal((await api(owner,'state?mode=demo&month=2025-02')).bankFeed.rows.length,1);
  const after=await state(),feed=after.bankFeed;
  assert.equal(feed.rows.length,2);
  assert.equal(feed.rows.find(row=>row.date===first).memo,'Test memo');
  assert.equal(feed.imports.length,1);
  assert.equal(feed.imports[0].count,2);
  assert.equal(feed.imports[0].id,feed.rows[0].batch);
  assert.equal(feed.balances[0].amount,-1111);
  assert.deepEqual(after.journal,original.journal);
  assert.equal((await state(worker)).bankFeed,undefined);
  assert.equal((await state(other)).bankFeed.balances,undefined);
  assert.equal((await state(owner,'live')).bankFeed.imports,undefined);
  assert.equal((await api(owner,'backup?mode=demo')).bankReview.length,2);
  await save({...input,amount:null,version:2});
  assert.equal((await state()).bankFeed.balances[0].amount,null);
  await save({...input,version:2},400);
  const {id,date,amount}=feed.rows.find(row=>row.description==='P1');
  const entry={kind:'journal',manual:true,cashAccount:'111',currency:'SAR',precision:2,ref:'DOC',
    rows:[{id,date,amount,remainingAmount:amount}],lines:[{account:'406',credit:'1'}]};
  const file={name:'statement.pdf',data:Buffer.from('%PDF-1.4\n%%EOF').toString('base64')};
  const attach=(attachments,status=400)=>api(owner,'accounting/bank-entry?mode=demo',{...entry,attachments},status);
  await attach([{...file,name:'../x.pdf'}]);
  await attach([{...file,name:'x.jpg'}]);
  await attach(Array(5).fill(file));
  await attach([{...file,data:Buffer.alloc(524289).toString('base64')}]);
  assert.deepEqual((await state()).journal,original.journal);
  await attach([file],201);
  const [receipt]=(await state()).bankFeed.receipts;
  assert.equal(receipt.ref,'DOC');
  assert(!('data' in receipt));
  const download='accounting/bank-attachment?id='+receipt.id;
  assert.deepEqual(await api(owner,download+'&mode=demo'),file);
  await api(other,download+'&mode=demo',undefined,400);
  await api(worker,download+'&mode=demo',undefined,403);
  await api(owner,download+'&mode=live',undefined,400);
});
