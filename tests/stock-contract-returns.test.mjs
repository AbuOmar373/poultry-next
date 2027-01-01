import test from 'node:test';
import assert from 'node:assert/strict';
import {runMigrations} from '../lib/database.mjs';
import {date,feed,start,stockFixture} from './fixtures/stock-api.mjs';
import {isolate} from './fixtures/isolate.mjs';
import {productReturnPlan,remainingAccepted,remainingRejected} from '../public/stock-contract-rejections.js';
import {productionPlan} from '../public/stock-production.js';
import {dimensionReport} from '../public/stock-inventory-dimensions.js';
import {creditIndex,feeBalances} from '../app/stock/_components/contract-refunds.js';
import {stockDiagnostics} from '../public/stock-diagnostics.js';

const order='stock-subcontract-order',target='SILO',wip='MAKER',rejectedLocation='HOLD';
const receive={action:'receive',date,qty:5,rejectedQty:2,rejectedLocation};
const reverse=row=>({action:'reverse',ref:row.operations.findLast(op=>!op.cancelled).ref,reason:'تصحيح'});
const send=(ref,qty,rejectedQty=0,other={})=>({action:'return-products',ref,date,qty,rejectedQty,reason:'إعادة للمقاول',...other});
const tracked=(batch,serials)=>[{batch,serials}];
async function fixture(t,tenant,{serial=false,secondary=false,tagged=false,child=false,method,pair=false,custom=false}={}) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(tenant);
  const {api,command,post,state}=farm;
  for (const code of [wip,rejectedLocation]) await api('locations',{code,name:code},201);
  const items=(await state()).items;
  const [product,by,parent]=items.filter(i=>i.code!==feed.item).map(i=>i.code);
  const raw=feed.item;
  if (custom) {
    await api('accounts',{code:'172',name:'دفعات لدى المقاولين',group:'asset',accountType:'Payable'},201);
    await api('accounting/professional',{kind:'company',code:'company',version:0,
      values:{name:'المزرعة',abbr:'RTN',currency:'KWD',defaultAdvancePaidAccount:'172',
        defaultAdvanceReceivedAccount:'AD2',bookAdvancePaymentsInSeparatePartyAccount:true}});
  }
  if (method) await api('accounting/professional',{kind:'company',code:'company',version:0,
    values:{name:'المزرعة',abbr:'RTN',valuationMethod:method}});
  if (method==='Standard Cost') for (const item of [raw,product])
    await command('stock-standard-cost','RATE-'+item,0,{action:'submit',item,date:start,rate:item===raw?10:15});
  if (tagged) await command('stock-inventory-dimension','Rack',0,{action:'save',name:'الرف',
    options:[{code:'A',name:'خامات'},{code:'B',name:'ناتج'}],validateNegative:true,mandatory:true});
  const tags=tagged?{inventoryDimensions:{Rack:'A'}}:{};
  if (serial) for (const [item,batch] of [[raw,'RAW'],[product,'FG'],[by,'SCRAP']]) {
    await api('items',{...items.find(i=>i.code===item),originalCode:item,hasSerialNo:true,hasBatchNo:true});
    await command('stock-batch',batch,0,{item,manufactured:start,expiry:'2025-05-01'});
  }
  await post({type:'open_stock',ref:'RAW-OPEN',date:start,...feed,qty:5,amount:50,...tags,
    ...(serial && {tracking:tracked('RAW','A B C D E')})});
  await command('stock-bom','BASE',0,{action:'submit',date:start,item:product,qty:pair?2:1,lines:[{item:raw,qty:pair?3:1}],
    ...(secondary && {secondary:[{item:by,qty:pair?3:1,type:'scrap',valuation:'percent',percent:10}]})});
  const supplier='المقاول',rate=3;
  let id='ORDER';
  if (child) {
    await command('stock-item',product,0,{subcontract:{supplier,warehouse:wip,rate,leadDays:1}});
    await command('stock-bom','TOP',0,{action:'submit',date:start,item:parent,qty:1,lines:[{item:product,qty:1,child:'BASE'}]});
    const result=await command('stock-work-order','MAIN-ORDER',0,{action:'submit',date,bom:'TOP',source:'MAIN',target,
      qty:5,skipTransfer:true,subassemblies:true,reserve:true,plannedStart:'2025-01-12'});
    id=result.childOrders[0];
  } else await command(order,id,0,{action:'submit',date,qty:pair?2:5,bom:'BASE',source:'MAIN',wip,target,rate,supplier,
    ...tags,...(tagged && {toInventoryDimensions:{Rack:'B'}})});
  const get=async()=> (await state()).stockRecords.find(r=>r.kind===order && r.code===id);
  const act=async(values,status,as)=>command(order,id,(await get()).version,values,status,as);
  await act({action:'transfer',date,qty:pair?2:5,...(serial && {lines:[{item:raw,tracking:tracked('RAW',pair?'A B C':'A B C D E')}]})});
  return {...farm,raw,by,product,id,act,get};
}

// ERPNext test_combined_accepted_and_rejected_return_with_additional_costs_balances_the_ledger,
// test_bom_backflush_return_of_accepted_and_rejected_qty and test_return_of_accepted_qty_values_goods_at_receipt_rate.
test('سند واحد يعيد المقبول والمرفوض والثانوي ويسترد الخام ويخصم أجرة الخدمة ويعكس كل الأطراف',async t=>{
  const {act,api,state,product,by,raw}=await fixture(t,'contract-combined',{secondary:true,tagged:true});
  const row=await act(receive),receipt=row.operations.at(-1);
  const returned=await act(send(receipt.ref,3,2)),op=returned.operations.at(-1);
  assert.deepEqual([op.qty,op.goodQty,op.rejectedQty,op.serviceCredit,op.secondary[0].qty],['5','3','2','15','5']);
  assert.deepEqual([returned.processed,returned.produced,returned.pendingRejected,returned.lines[0].consumed],['0','0','0','0']);
  const s=await state();
  assert.deepEqual(s.materialMoves.filter(m=>op.refs.includes(m.ref)).map(m=>[m.item,m.location,m.qty,m.value]),
    [[product,target,-3000,-6000],[product,rejectedLocation,-2000,0],[by,target,-5000,-500],[raw,wip,5000,5000]]);
  assert.equal(s.invoices.find(i=>i.ref===receipt.expenseRef).balance,0);
  const entries=dimensionReport(s,{dimension:'Rack'}).entries;
  assert.deepEqual(entries.filter(m=>op.refs.includes(m.ref)).map(m=>m.tag),['B','B','B','A']);
  const net=new Map();
  for (const j of s.journal.filter(j=>j.ref!=='RAW-OPEN')) for (const l of j.lines)
    net.set(l.account,(net.get(l.account) ?? 0)+l.debit-l.credit);
  assert.deepEqual([...net.values()].filter(Boolean),[]);
  for (const ref of op.refs) await api('void',{ref,reason:'منفرد'},400);
  const restored=await act(reverse(returned));
  assert.equal(restored.pendingRejected,'2');
  assert.equal((await state()).invoices.find(i=>i.ref===receipt.expenseRef).balance,1500);
  await act(send(receipt.ref,3,2));
  const done=await act({action:'receive',date,qty:5});
  assert.equal(done.status,'completed');
  assert.equal(done.operations.at(-1).extra,'15');
});

test('مرتجعات جزئية متتابعة تحافظ على آخر جزء من الكمية والتكلفة ولا تتجاوز الرصيد',async t=>{
  const {act,state,staff}=await fixture(t,'contract-round',{secondary:true});
  await staff('warehouse');
  const row=await act({...receive,extra:'0.01'}),receipt=row.operations.at(-1);
  assert.equal(productReturnPlan(row,receipt,1000).secondary[0].qty,'1.667');
  for (const invalid of [send(receipt.ref,4,0),send(receipt.ref,0,3),send(receipt.ref,0,0),send('UNKNOWN',1),
    send(receipt.ref,1,1,{secondary:[{item:receipt.secondary[0].item,qty:5}]}),send(receipt.ref,1,1,{extra:9})]) await act(invalid,400);
  await act(send(receipt.ref,1),403,'warehouse');
  const a=await act(send(receipt.ref,1,1));
  await act(send(receipt.ref,1,2),400);
  const b=await act(send(receipt.ref,1));
  const c=await act(send(receipt.ref,1,1));
  assert.deepEqual([a,b,c].map(r=>r.operations.at(-1).secondary[0].qty),['1.667','1.666','1.667']);
  assert.deepEqual([a,b,c].map(r=>r.operations.at(-1).serviceCredit),['0','0.01','0']);
  assert.equal((await state()).invoices.find(i=>i.ref===receipt.expenseRef).balance,0);
  await act(send(receipt.ref,1),400);
});

test('يمنع خلط تسلسلات المقبول والمرفوض ويعيد المنتجات الثانوية والمواد بهويتها نفسها',async t=>{
  const {act,raw,by}=await fixture(t,'contract-identity',{serial:true,secondary:true});
  const details={lines:[{item:raw,tracking:tracked('RAW','A B C D E')}],
    secondary:[{item:by,tracking:tracked('SCRAP','S1 S2 S3 S4 S5')}]};
  const row=await act({...receive,...details,tracking:tracked('FG','F1 F2 F3'),rejectedTracking:tracked('FG','F4 F5')});
  const receipt=row.operations.at(-1);
  await act(send(receipt.ref,0.5,0.5),400);
  await act(send(receipt.ref,3,2,{tracking:tracked('FG','F4 F2 F3')}),400);
  await act(send(receipt.ref,3,2,{rejectedTracking:tracked('FG','F2 F5')}),400);
  await act(send(receipt.ref,3,2,{secondary:[{item:by,tracking:tracked('SCRAP','S1 S2 S3 S4 S6')}]}),400);
  const back=await act(send(receipt.ref,3,2));
  assert.equal(remainingAccepted(back,receipt).available,0);
  assert.equal(remainingRejected(back,receipt).available,0);
  assert.deepEqual(back.lines[0].tracking[0].serials,['A','B','C','D','E']);
  const redo=await act({...details,action:'receive',date,qty:5,tracking:tracked('FG','F1 F2 F3 F4 F5')});
  assert.equal(redo.status,'completed');
});

test('إرجاع المقبول يعيد فتح أمر الخدمة ويصحح حجز التجميعة في الفترة اللاحقة فقط',async t=>{
  const {act,state,command,id}=await fixture(t,'contract-service',{child:true});
  const purchase=async (month='2025-01')=>(await state('owner',month)).stockRecords.find(r=>r.kind==='stock-subcontract-purchase');
  const complete=await act({action:'receive',date,qty:5}),receipt=complete.operations.at(-1);
  assert.equal(complete.status,'completed');
  const back=await act(send(receipt.ref,2,0,{date:'2025-02-01'})),credit=back.operations.at(-1);
  assert.equal(back.status,'in_progress');
  assert.equal(productionPlan(back,date).output,0);
  assert.equal(productionPlan(back,'2025-02-01').output,2000);
  assert.equal((await purchase()).status,'completed');
  const after=await purchase('2025-02'),line=after.lines[0];
  assert.deepEqual([after.status,line.acceptedReturned,line.received,line.processed,line.actual,line.serviceCredit],
    ['partial','2','3','3','9','6']);
  assert.deepEqual(line.expenses.at(-1),{ref:credit.creditRef,date:'2025-02-01',invoice:receipt.expenseRef,amount:'-6',credit:true});
  const parent={action:'receive',date:'2025-02-02',qty:5};
  await command('stock-work-order','MAIN-ORDER',1,parent,400);
  const redone=await command(order,id,back.version,{...parent,qty:2});
  assert.equal((await purchase('2025-02')).lines[0].actual,'15');
  await command('stock-work-order','MAIN-ORDER',1,parent);
  await command(order,id,redone.version,send(redone.operations.at(-1).ref,2,0,{date:'2025-02-03'}),400);
});

test('يحوّل أجرة مسددة إلى رصيد للمقاول مرة واحدة ويستردها جزئيًا في الخزينة والبنك',async t=>{
  const {act,post,state,api,staff}=await fixture(t,'contract-paid');
  await staff('warehouse');
  await staff('accountant');
  await api('accounts',{code:'119',name:'البنك',group:'asset',cash:true,accountType:'Bank'},201);
  const result=await act(receive),receipt=result.operations.at(-1),invoice=receipt.expenseRef;
  await post({type:'capital',ref:'FUNDS',amount:15});
  await post({type:'pay',ref:'SERVICES',invoice,amount:15});
  await act(send(receipt.ref,3,2,{supplierCredit:15}),400);
  const back=await act(send(receipt.ref,3,2)),op=back.operations.at(-1);
  assert.equal(op.supplierCredit,'15');
  const snapshot=await state();
  const credit=s=>s.collections.advances.find(a=>a.ref===op.creditRef);
  const bill=s=>s.invoices.find(i=>i.ref===invoice);
  assert.deepEqual([bill(snapshot).balance,bill(snapshot).paid,bill(snapshot).supplierCredit],[0,0,1500]);
  assert.deepEqual([credit(snapshot).total,credit(snapshot).balance,credit(snapshot).party,credit(snapshot).creditInvoice],
    [1500,1500,'المقاول',invoice]);
  assert.deepEqual([snapshot.balances.AD1,snapshot.balances['211'],snapshot.balances['111']],[1500,0,0]);
  assert.equal((await state('warehouse')).collections,undefined);
  const refund={ref:'RF1',date:'2025-01-11',transactionRef:op.creditRef,cashAccount:'111',amount:6};
  const collect=(fields={},status=201,actor='accountant')=>api('collections/refund-advance',{...refund,...fields},status,actor);
  await collect({},403,'warehouse');
  await collect({date:start},400);
  await collect({transactionRef:invoice},400);
  await collect({cashAccount:'513'},400);
  await collect({amount:16},400);
  await collect();
  await collect();
  await collect({ref:'OVER',amount:10},400);
  const partial=await state();
  assert.deepEqual([credit(partial).balance,partial.balances['111']],[900,600]);
  await api('void',{ref:'SERVICES',reason:'تصحيح'},400);
  await post({type:'unlink_payment',date:refund.date,ref:'DETACH',transactionRef:'SERVICES',invoice,note:'فك'},400);
  await act(reverse(back),400);
  await collect({ref:'RF2',amount:9,cashAccount:'119',date:'2025-02-01'});
  const end=await state('owner','2025-02');
  assert.deepEqual([credit(end).balance,end.balances.AD1,end.balances['111'],end.balances['119']],[0,0,600,900]);
  assert.equal(credit(await state()).balance,900);
  await api('void',{ref:'RF2',reason:'تصحيح'});
  await api('void',{ref:'RF1',reason:'تصحيح'});
  await act(reverse(back));
  const reversed=await state();
  assert.equal(credit(reversed),undefined);
  assert.deepEqual([bill(reversed).paid,bill(reversed).balance,reversed.balances.AD1],[1500,0,0]);
});

test('يقسم المرتجع بين خصم المتبقي ورصيد مدفوع متاح للمطابقة مع أجرة لاحقة للمقاول نفسه',async t=>{
  const {act,post,state,api}=await fixture(t,'contract-matched');
  const receipt=(await act(receive)).operations.at(-1),invoice=receipt.expenseRef;
  await post({type:'capital',ref:'CAP',amount:15});
  await post({type:'pay',ref:'PAID',invoice,amount:12,date:'2025-01-11'});
  await act(send(receipt.ref,2,1),400);
  const day='2025-01-12';
  const back=await act(send(receipt.ref,2,1,{date:day})),op=back.operations.at(-1);
  assert.deepEqual([op.serviceCredit,op.supplierCredit],['10','7']);
  const snapshot=await state(),bill=snapshot.invoices.find(i=>i.ref===invoice);
  assert.deepEqual([bill.balance,bill.paid,bill.adjusted,snapshot.balances.AD1],[0,500,-1000,700]);
  const lines=snapshot.journal.find(e=>e.ref===op.creditRef).lines;
  assert.deepEqual(lines.map(l=>[l.account,l.debit,l.credit]),[['211',300,0],['513',0,1000],['AD1',700,0]]);
  await post({ref:'REWRITE',type:'pay',date,invoice,amount:1},400);
  await post({type:'expense',ref:'OTHER',amount:10,party:'شركة مختلفة',admin:'yes',costItemId:'services'});
  const match={type:'allocate_advance',ref:'MATCH',date:day,transactionRef:op.creditRef,amount:5};
  await post({...match,invoice:'OTHER'},400);
  const replacement=(await act({action:'receive',date:day,qty:3})).operations.at(-1);
  await post({...match,invoice:replacement.expenseRef});
  const after=await state();
  assert.equal(after.collections.advances.find(r=>r.ref===op.creditRef).balance,200);
  await api('collections/refund-advance',{date:day,ref:'SPLIT',transactionRef:op.creditRef,cashAccount:'111',amount:3},400);
  await api('collections/refund-advance',{date:day,ref:'SPLIT',transactionRef:op.creditRef,cashAccount:'111',amount:2},201);
  const settled=await state();
  assert.equal(settled.balances.AD1,0);
  assert.deepEqual(feeBalances(back,creditIndex(settled)),{total:700,collected:200,matched:500,open:0});
  await post({type:'unlink_payment',date:day,ref:'UNMATCH',transactionRef:'MATCH',
    invoice:replacement.expenseRef,note:'تخصيص آخر'});
  const restored=creditIndex(await state());
  assert.deepEqual(feeBalances(back,restored),{total:700,collected:200,matched:0,open:500});
  assert.deepEqual(restored.get(op.creditRef).history.map(e=>e.ref),['MATCH','SPLIT','UNMATCH']);
});

test('يتقاسم المساران رصيد المرفوض والخام والأجرة عبر الإعادات المتتالية',async t=>{
  const {act,state,raw}=await fixture(t,'contract-legacy');
  const receipt=(await act(receive)).operations.at(-1);
  const reject={action:'return-rejected',ref:receipt.ref,qty:1,date,reason:'مرفوض'};
  await act(reject);
  await act(send(receipt.ref,1,2),400);
  const rest=await act(send(receipt.ref,3,1));
  assert.deepEqual([rest.produced,rest.pendingRejected,rest.processed,rest.lines[0].consumed],['0','0','0','0']);
  await act(reject,400);
  const s=await state();
  assert.equal(s.inventory.find(item=>item.code===raw).value,4000);
  assert.equal(s.invoices.find(i=>i.ref===receipt.expenseRef).balance,0);
  const replacement=await act({action:'receive',date,qty:5});
  assert.equal(replacement.operations.at(-1).extra,'15');
});

for (const method of ['Moving Average','FIFO','LIFO','Standard Cost']) {
  test('يعيد تكلفة الاستلام المحدد دون خلطها بالرصيد السابق وفق '+method,async t=>{
    const {act,state,post,product,command}=await fixture(t,'contract-'+method.toLowerCase().replace(' ','-'),{method});
    await post({type:'open_stock',ref:'OLD',date:start,item:product,location:target,qty:5,amount:100});
    const receipt=(await act(receive)).operations.at(-1);
    const operation=(await act(send(receipt.ref,3,2))).operations.at(-1);
    const snapshot=await state();
    const standard=method==='Standard Cost';
    const movements=snapshot.materialMoves.filter(m=>operation.refs.includes(m.ref));
    assert.deepEqual(movements.map(m=>[m.qty,m.value]),[[-3000,standard?-4500:-6500],[-2000,0],[5000,5000]]);
    assert.equal(snapshot.inventory.find(item=>item.code===product).value,standard?7500:10000);
    const audit=stockDiagnostics('stock-valuation-comparison',snapshot,{from:start,financial:true});
    assert.deepEqual(audit.rows.filter(r=>r.status!=='matched').map(r=>[r.ref,r.value,r.expectedValue]),[]);
    const bins=dimensionReport(snapshot,{dimension:'Rack'}).rows;
    assert.equal(bins.filter(r=>r.item===product).reduce((n,r)=>n+r.variance,0),0);
    await command('stock-inventory-dimension','Rack',0,{action:'save',name:'الرف',
      options:[{code:'A',name:'الأول'}],validateNegative:true});
    await command('stock-dimension-posting','AUTO',0,{action:'start',dimension:'Rack',date:start,account:'515'});
    const active=await state();
    assert.deepEqual(active.balances,snapshot.balances);
    assert(!active.journal.some(j=>j.dimensionPosting));
  });
}

// ERPNext test_partial_returns_take_back_whole_units.
test('يقسّم المواد والمخرجات المتسلسلة إلى وحدات كاملة عند الإرجاع الجزئي',async t=>{
  const {act,raw,by}=await fixture(t,'contract-whole',{serial:true,secondary:true,pair:true});
  const result=await act({action:'receive',date,qty:2,tracking:tracked('FG','F1 F2'),
    lines:[{item:raw,tracking:tracked('RAW','A B C')}],
    secondary:[{item:by,tracking:tracked('SCRAP','S1 S2 S3')}]});
  const receipt=result.operations.at(-1);
  const first=await act(send(receipt.ref,1)),last=await act(send(receipt.ref,1));
  const returns=[first,last].map(row=>row.operations.at(-1));
  assert.deepEqual(returns.map(op=>op.lines[0].tracking[0].serials),[['B','C'],['A']]);
  assert.deepEqual(returns.map(op=>op.secondary[0].tracking[0].serials),[['S1','S2'],['S3']]);
  assert.deepEqual([last.processed,last.lines[0].consumed,last.secondary[0].produced],['0','0','0']);
});

test('يحفظ الرصيد المسدد بدقة العملة على حساب الشركة الأصلي عبر عدة مرتجعات',async t=>{
  const {act,state,post,api}=await fixture(t,'contract-kwd',{custom:true});
  const receipt=(await act({...receive,extra:'0.007'})).operations.at(-1);
  await post({type:'capital',ref:'CAP',amount:'0.006'});
  await post({type:'pay',ref:'PAID',invoice:receipt.expenseRef,amount:'0.006'});
  const credits=[];
  for (const bad of [1,0,1]) credits.push((await act(send(receipt.ref,1,bad))).operations.at(-1));
  assert.deepEqual(credits.map(op=>[op.serviceCredit,op.supplierCredit]),[
    ['0.002','0.001'],['0.003','0.003'],['0.002','0.002']]);
  const snapshot=await state();
  assert.deepEqual([snapshot.balances['172'],snapshot.balances.AD1],[6,0]);
  assert.deepEqual(snapshot.collections.advances.map(row=>row.balance),[1,3,2]);
  await api('accounting/professional',{kind:'company',code:'company',version:1,values:{
    name:'المزرعة',abbr:'RTN',currency:'KWD',bookAdvancePaymentsInSeparatePartyAccount:false}});
  await post({type:'refund_advance',ref:'RF',amount:'0.003',cashAccount:'111',transactionRef:credits[1].creditRef});
  const after=await state();
  assert.deepEqual([after.balances['172'],after.balances.AD1,after.balances['111']],[3,0,3]);
});

test('يعيد الطلب للمراجعة إذا تغيّرت حصة الرصيد المسدد أثناء انتظار موافقة المرتجع',async t=>{
  const {act,command,staff,post,state}=await fixture(t,'contract-pending');
  await staff('accountant');
  const receipt=(await act(receive)).operations.at(-1);
  await command('stock-approval-rule','RET',0,{action:'save',name:'موافقة المرتجع',target:order,
    operation:'return-products',steps:[{role:'accountant',name:'مراجعة'}]});
  const pending=await act(send(receipt.ref,3,2));
  assert.equal(pending.status,'pending');
  await post({type:'capital',ref:'FUNDS',amount:10});
  await post({type:'pay',ref:'PAID',invoice:receipt.expenseRef,amount:10});
  const before=await state();
  await command('stock-approval',pending.code,1,{action:'approve'},400,'accountant');
  assert.deepEqual((await state()).materialMoves,before.materialMoves);
  assert.equal((await state()).collections.advances.length,0);
  await command('stock-approval',pending.code,1,{action:'withdraw',reason:'إعادة احتساب الرصيد'});
  const revised=await act(send(receipt.ref,3,2));
  await command('stock-approval',revised.code,1,{action:'approve'},200,'accountant');
  assert.equal((await state()).collections.advances[0].balance,1000);
});
