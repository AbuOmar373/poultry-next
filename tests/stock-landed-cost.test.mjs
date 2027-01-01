import assert from 'node:assert/strict';
import test from 'node:test';
import { compute } from '../lib/engine.mjs';
import { stockLandedCostRecord, landedCostAt } from '../lib/stock-landed-cost.mjs';
import { landedCosts, landedExpenses, landedShares, stockReport } from '../public/stock-reports.js';
import { stockAtDate } from '../public/periodic-inventory.js';
import { isolate } from './fixtures/isolate.mjs';
import { date, feed, start, stockFixture } from './fixtures/stock-api.mjs';

const kind='stock-landed-cost';
const feb='2025-02-08';
const first={type:'purchase',ref:'P1',date:start,party:'Supplier',...feed,qty:2,price:10};
const second={...first,ref:'P2',date,price:30};
const transfer={type:'transfer',ref:'T',date:'2025-01-11',...feed,to:'SILO',qty:1};
const sale={type:'sale',product:'item',ref:'S',date:'2025-01-12',...feed,location:'SILO',qty:0.5,price:50,party:'Buyer'};
const submit={action:'submit',date:feb,account:'519',method:'value',amount:'4',lines:[{ref:'P1'}]};
const cancel={action:'cancel',reason:'تصحيح'};
function farm(valuationMethod='FIFO',events=[first,second,transfer,sale],currency='SAR') {
  return {mode:'live',name:'Farm',start,barns:[],items:[{code:feed.item,name:'Feed',unit:'kg',group:'feed'}],
    locations:[{code:'MAIN'},{code:'SILO'}],events,professional:[{kind:'company',valuationMethod,currency}]};
}
const ledger=data=>compute(data,'2025-02');
function voucher(data,values=submit,code='1',previous) {
  return {...stockLandedCostRecord({code,values},data,previous,()=>ledger(data),{role:'owner'}),kind,code};
}

test('يعاد تقييم طبقات الاستلام والتحويل والمبيعات بطرق التقييم الثلاث ويعيد الإلغاء القيد الأصلي',()=>{
  for (const [method,cost] of [['FIFO',1200],['LIFO',3000],['Moving Average',2100]]) {
    const data=farm(method);
    const before=ledger(data);
    const row=voucher(data);
    data.professional.push(row);
    const after=ledger(data);
    assert.equal(after.materialMoves[0].landedCost,400);
    assert.equal(after.materialMoves[0].value,2400);
    assert.equal(after.materialMoves[2].transferValue ?? after.materialMoves[2].balanceValue/4,cost);
    assert.equal(after.materialMoves[3].value,-cost/2);
    assert.equal(after.balances['518'],cost/2);
    assert.equal(after.balances['519'],-400);
    assert.equal(after.balances['121'],8400-cost/2);
    assert.deepEqual(after.invoices,before.invoices);
    assert.deepEqual(after.journal.find(e=>e.ref===row.journalRef).lines,[
      {account:'121',debit:400,credit:0},{account:'519',debit:0,credit:400},
    ]);
    const state={...data,...after,valuationMethod:method};
    const [main,silo]=stockReport(state).bins;
    assert.deepEqual([main.value,silo.value],[8400-cost,cost/2]);
    assert.ok(stockAtDate(state,sale.date).every(r=>!r.difference));
    assert.deepEqual(compute(data,'2025-01').materialMoves,after.materialMoves);
    data.professional[1]=voucher(data,cancel,'1',row);
    assert.deepEqual(ledger(data).journal,before.journal);
    assert.deepEqual(ledger(data).materialMoves,before.materialMoves);
  }
});

test('توزيع دقيق حسب الكمية والقيمة أو يدويًا على أكثر من استلام دون احتساب السند السابق مرتين',()=>{
  const data=farm('FIFO',[first,{...second,date:feb,qty:4}], 'KWD');
  const values={...submit,amount:'1.001',lines:[{ref:'P1'},{ref:'P2'}]};
  const byValue=voucher(data,values);
  assert.deepEqual(byValue.lines.map(l=>l.amount),[143,858]);
  const early=landedCostAt(byValue,'2025-01-31');
  assert.deepEqual([early.amount,early.partial,early.lines.length],[143,true,1]);
  assert.equal(landedCostAt(byValue,'2024-12-31'),undefined);
  data.professional.push(byValue);
  const byQty=voucher(data,{...values,method:'qty'},'2');
  assert.deepEqual(byQty.lines.map(l=>l.amount),[334,667]);
  data.professional.push(byQty);
  const manual=voucher(data,{...values,method:'manual',lines:[{ref:'P1',amount:'0.001'},{ref:'P2',amount:'1'}]},'3');
  data.professional.push(manual);
  const state=ledger(data);
  const costs=landedCosts({...state,events:data.events},state.materialMoves);
  assert.deepEqual(costs.map(l=>[l.subtotal,l.landedCost]),[[20000,478],[120000,2525]]);
  assert.equal(state.balances['121'],143003);
  assert.equal(compute(data,'2025-01').balances['121'],20478);
  assert.deepEqual(landedShares(1,'qty',[{qty:1},{qty:1},{qty:1}]),[0,1,0]);
  assert.equal(landedShares(1,'value',[{value:0}]),null);
  assert.equal(landedShares(9,'manual',[{amount:10}]),null);
  assert.throws(()=>voucher(data,{...values,amount:'0.0001'}));
  assert.throws(()=>voucher(data,{...values,method:'manual',lines:[{ref:'P1',amount:1}]}));
});

test('تكلفة الوصول تحفظ العملة والضريبة والذمم وتعيد تقييم مردود الشراء وفرق السعر',()=>{
  const data=farm('FIFO',[
    {type:'fx_account',date:start,ref:'USD',currency:'USD',precision:2,fxName:'Dollar'},
    {type:'fx_rate',date:start,ref:'FX',currency:'USD',purpose:'market',fxRate:'3.75'},
    {...first,invoiceRateRef:'FX',taxRate:15,freight:2},
    {type:'return_item',ref:'R',date,invoice:'P1',qty:1,note:'تالف'},
  ]);
  const before=ledger(data);
  data.professional.push(voucher(data));
  const after=ledger(data);
  assert.deepEqual(after.invoices,before.invoices);
  assert.deepEqual(after.fx,before.fx);
  for (const id of ['113','211']) assert.equal(after.balances[id],before.balances[id]);
  assert.equal(after.balances['121']-before.balances['121'],200);
  assert.equal(after.balances['5200']-before.balances['5200'],200);
  const [cost]=landedCosts({...after,events:data.events},after.materialMoves);
  assert.deepEqual([cost.subtotal,cost.freight,cost.landedCost,cost.value],[7500,750,400,8650]);
});

test('تصان فترات الإقفال والتجميد وحسابات الرقابة ومراجع بنود الشراء',()=>{
  const data=farm();
  const posted=voucher(data);
  data.closedThrough='2025-01-31';
  assert.throws(()=>voucher(data),/مقفلة/);
  assert.throws(()=>voucher(data,cancel,'1',posted),/مقفلة/);
  delete data.closedThrough;
  data.professional[0].frozenThrough=start;
  assert.throws(()=>voucher(data),/تجميد/);
  delete data.professional[0].frozenThrough;
  data.professional.push({kind:'fiscal-year',from:'2025-01',to:'2025-01',disabled:true});
  assert.throws(()=>voucher(data),/معطّلة/);
  data.professional.pop();
  for(const account of ['121','211','518','111','113','missing']) assert.throws(()=>voucher(data,{...submit,account}));
  for(const lines of [[],[{ref:'S'}],[{ref:'P1'},{ref:'P1'}],[{ref:'P1',expectedValue:99}]])
    assert.throws(()=>voucher(data,{...submit,lines}));
  data.professional.push(posted);
  data.events=data.events.map(e=>e.ref==='P1'?{...e,price:999}:e);
  assert.throws(()=>ledger(data),/تغيّرت/);
});

test('في الجرد الدوري تُضاف التكلفة إلى فرق المخزون وتبقى القيمة الفعلية صحيحة',()=>{
  const data=farm('FIFO',[first]);
  data.accountingSettings={periodicFrom:start};
  data.customAccounts=[{code:'2600',name:'Freight accrual',group:'liability'}];
  data.professional.push(voucher(data,{...submit,account:'2600'}));
  const state=ledger(data);
  assert.deepEqual([state.balances['121'],state.balances['519'],state.balances['2600'],state.report.stockValue],
    [0,2400,-400,2400]);
  assert.equal(stockAtDate(state,feb,'121')[0].difference,2400);
});

test('تسوية صفوف الرسوم المتعددة والفلس الأخير لكل استلام وحساب مع إخفاء المستندات اللاحقة',()=>{
  const service={type:'expense',admin:'yes',category:'Delivery',wages:'no',party:'Carrier'};
  const data=farm('LIFO',[first,{...second,date:feb},
    {...service,ref:'SHIPPING',date,amount:'1.001'},
    {...service,ref:'CUSTOMS',date:feb,amount:'0.502'},
  ],'KWD');
  data.customAccounts=[{code:'2600',name:'Unbilled charges',group:'liability'}];
  const values={action:'submit',date:feb,method:'manual',
    charges:[{expenseRef:'SHIPPING',amount:'1.001'},{account:'2600',amount:'0.003'},
      {expenseRef:'CUSTOMS',amount:'0.502'},{account:'519',amount:'0.001'}],
    lines:[{ref:'P1',amount:'0.999'},{ref:'P2',amount:'0.508'}]};
  const before=ledger(data);
  const row=voucher(data,values);
  assert.equal(row.amount,1507);
  assert.deepEqual(row.accounts,['513','2600','519']);
  for (const line of row.lines) {
    assert.ok(line.shares.every(n=>Number.isSafeInteger(n)&&n>=0));
    assert.equal(line.shares.reduce((s,n)=>s+n,0),line.amount);
  }
  for(const [i,charge] of row.charges.entries())
    assert.equal(row.lines.reduce((s,l)=>s+l.shares[i],0),charge.amount);
  data.professional.push(row);
  const full=ledger(data);
  assert.deepEqual(full.invoices,before.invoices);
  assert.deepEqual(['121','513','2600','519'].map(a=>full.balances[a]),[81507,0,-3,-1]);
  const partial=landedCostAt(row,'2025-01-31');
  assert.equal(partial.amount,999);
  assert.equal(partial.charges[0].expenseRef,'SHIPPING');
  assert.equal(JSON.stringify(partial).includes('CUSTOMS'),false);
  assert.deepEqual(partial.charges.map(c=>c.amount),row.lines[0].shares);
  const january=compute(data,'2025-01');
  assert.equal(january.balances['121'],20999);
  const credits=january.journal.filter(r=>r.ref===row.journalRef).flatMap(r=>r.lines)
    .reduce((sum,l)=>sum+l.credit,0);
  assert.equal(credits,999);
  const available=landedExpenses(data.events,full,data.professional);
  assert.equal(available.get('CUSTOMS').remaining,0);
  assert.equal(available.get('SHIPPING').remaining,0);
  data.professional[1]=voucher(data,cancel,'1',row);
  assert.deepEqual(ledger(data).journal,before.journal);
  assert.deepEqual(ledger(data).materialMoves,before.materialMoves);
});

test('لا يسمح توزيع الرسوم السالبة أو المكررة أو المتجاوزة للمتبقي بتغيير رصيد المصروف',()=>{
  const data=farm('FIFO',[first,{type:'expense',ref:'E',date,amount:'1',category:'Delivery',admin:'yes',party:'Carrier'}]);
  const legacy=voucher(data,{...submit,amount:'0.25',expenseRef:'E'});
  data.professional.push(legacy);
  const fee={expenseRef:'E',amount:'0.25'};
  const manual={account:'519',amount:'0.01'};
  const body={date:feb,action:'submit',method:'qty',lines:[{ref:'P1'}]};
  for(const charges of [[],null,[null],[fee,fee],[fee,{...manual,amount:'-0.01'}],[{...fee,amount:'0.76'}],
    [fee,{...manual,amount:'0'}],[fee,{...manual,account:'211'}],Array(51).fill(manual)])
    assert.throws(()=>voucher(data,{...body,charges},'B'));
  assert.throws(()=>voucher(data,{...body,charges:[fee,manual],amount:'0.99'},'B'));
  assert.throws(()=>voucher(data,{...body,charges:[fee],account:'519'},'B'));
  const row=voucher(data,{...body,charges:[{...fee,amount:'0.75'},manual]},'B');
  data.professional.push(row);
  assert.equal(ledger(data).balances['513'],0);
  assert.throws(()=>voucher(data,{...submit,expenseRef:'E',amount:'0.01'},'C'));
});

test('توزيع رسوم صغيرة بالقيمة يحفظ إجمالي كل حساب حتى مع بنود حصتها صفر',()=>{
  const data=farm('FIFO',[{type:'purchase',date,ref:'P',party:'Supplier',
    lines:Array.from({length:7},()=>({...feed,price:10,qty:1}))}]);
  const charges=[{account:'513',amount:'0.01'},{account:'519',amount:'0.01'}];
  const lines=Array.from({length:7},(_,i)=>({ref:'P',lineNo:i+1}));
  const row=voucher(data,{action:'submit',date,method:'value',charges,lines});
  assert.equal(row.lines.filter(l=>l.amount===0).length,5);
  assert.deepEqual(row.lines.filter(l=>l.amount).map(l=>l.shares),[[1,0],[0,1]]);
  data.professional.push(row);
  const after=ledger(data);
  assert.deepEqual([after.balances['121'],after.balances['513'],after.balances['519']],[7002,-1,-1]);
});

test('ترحيل سند فعلي متعدد البنود وحماية ارتباط الفاتورة والصلاحية ومنع تكرار مطالبة المصروف',async t=>{
  await isolate(t);
  const {command,api,post,state,staff}=await stockFixture('stock-landed-cost');
  await staff('warehouse');
  await post({type:'purchase',ref:'PO',party:'المورد',lines:[{...feed,qty:1,price:10},{...feed,qty:2,price:5}]});
  await post({type:'expense',ref:'SERVICE',amount:'3.01',admin:'yes',costItemId:'electricity',party:'المتعهد'});
  const fields={...submit,expenseRef:'SERVICE',date,amount:'3.01',lines:[{ref:'PO',lineNo:1},{ref:'PO',lineNo:2}]};
  const save=(...args)=>command(kind,...args);
  const before=await state();
  await save('A',0,fields,403,'warehouse');
  const row=await save('A',0,fields);
  assert.deepEqual(row.lines.map(l=>l.amount),[151,150]);
  assert.equal(row.account,'513');
  await save('A',0,fields,409);
  await save('B',0,{...fields,amount:'0.01'},400);
  await api('void',{ref:'PO',reason:'تصحيح'},400);
  await api('void',{ref:'SERVICE',reason:'تصحيح'},400);
  const after=await state();
  assert.deepEqual(after.invoices,before.invoices);
  assert.equal(after.balances['121'],2301);
  assert.equal(after.balances['513'],0);
  const wh=await state('warehouse');
  assert.ok(!wh.stockRecords.some(r=>r.kind===kind));
  assert.ok(wh.materialMoves.every(m=>!('landedCost' in m) && !('value' in m) && !('balanceValue' in m)));
  await save('A',1,cancel);
  await save('A',2,cancel,400);
  assert.deepEqual((await state()).materialMoves,before.materialMoves);
  await save('B',0,fields);
  await save('B',1,cancel);
  await post({type:'expense',ref:'SERVICE2',amount:'2',admin:'yes',costItemId:'electricity',party:'المتعهد'});
  const charges=[{expenseRef:'SERVICE',amount:'3.01'},{expenseRef:'SERVICE2',amount:'2'},
    {account:'519',amount:'0.01'}];
  const multi={action:'submit',date,method:'qty',charges,lines:fields.lines};
  const combined=await save('C',0,multi);
  assert.equal(combined.amount,502);
  for (const ref of ['SERVICE','SERVICE2']) await api('void',{ref,reason:'تصحيح'},400);
  await save('D',0,{...fields,expenseRef:'SERVICE2',amount:'0.01'},400);
  assert.equal((await state()).balances['121'],2502);
  await save('C',1,cancel);
  await save('D',0,multi);
});
