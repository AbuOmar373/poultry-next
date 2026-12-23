import test from 'node:test';
import assert from 'node:assert/strict';
import {compute,FarmError,normalizeEvent,TYPES} from '../lib/engine.mjs';
import {priceLines} from '../public/invoice-lines.js';
import {analyticsView} from '../public/accounting-analytics.js';
import {isolate} from './fixtures/isolate.mjs';

const start = '2026-01-01', feb = '2026-02-01';
const event = (type,ref,values) => ({type,ref,date:start,...values});
const stock = (item,qty,price,taxRate='15',other={}) => ({item,qty,price,taxRate,location:'MAIN',...other});
const purchase = event('purchase','PO',{party:'المورد',lines:[
  stock('A','5','2','15',{freight:'1'}),stock('B','2','3','5'),stock('A','5','2','15',{location:'BR'})]});
const sale = event('sale','SO',{party:'العميل',lines:[stock('A',2,4),stock('A',1,6,'15',{location:'BR'}),stock('B',1,7,'5')]});
const note = (ref,type,invoice,lineNo,amount) => event(type,ref,{invoice,lineNo,amount,note:'تصحيح سعر',date:feb});
const data = events => ({mode:'demo',start,events,barns:[],locations:[{code:'MAIN'},{code:'BR'}],
  items:[{code:'A',group:'feed',name:'A',unit:'kg'},{code:'B',group:'medicine',name:'B',unit:'kg'}]});
function report(events,month='2026-02') {
  const d = data(events);
  return {...d,...compute(d,month)};
}
const csv = (state,view) => analyticsView({state,view,params:new URLSearchParams({from:'2026-01'}),
  tr:k=>k,TYPE:TYPES,csv:(file,heads,rows)=>rows},true);

test('One invoice per document, individual warehouses, tax groups, cost and repeated item line returns',()=>{
  const jan = report([purchase,sale],'2026-01');
  const [po,so] = jan.invoices;
  assert.deepEqual([po.net,po.tax,po.total],[2700,345,3045]);
  assert.deepEqual([so.net,so.tax,so.total],[2100,245,2345]);
  assert.equal(jan.materialMoves.length,6);
  assert.deepEqual(so.lines.map(x=>x.total),[920,690,735]);
  assert.deepEqual(jan.inventory[0].locations,{MAIN:3000,BR:4000});
  const ret = event('return_item','R',{date:feb,invoice:'SO',lineNo:'2',qty:1,note:'مرتجع'});
  const state = report([purchase,sale,ret]);
  assert.deepEqual(state.history[0],jan.report);
  assert.equal(state.returns[0].lineNo,2);
  assert.deepEqual(state.inventory[0].locations,{MAIN:3000,BR:5000});
  assert.equal(state.invoices[1].lines[1].returnedQty,'1');
  assert.equal(state.invoices[1].balance,1655);
  assert.equal(state.report.receivables,1655);
  assert.equal(state.report.itemCogs,-210);
  const a = csv(state,'item-sales').find(row=>row[0].startsWith('A ·'));
  assert.deepEqual(a.slice(1),[1,2,'kg',8,1.2,9.2,4.2,3.8]);
  for (const fields of [{lineNo:undefined},{lineNo:4},{qty:'1.01'}])
    assert.throws(()=>report([purchase,sale,{...ret,...fields}]),FarmError);
  assert.throws(()=>report([purchase,sale,ret,{...ret,ref:'R2'}]),FarmError);
});

test('Value adjustments preserve the issued amounts and stock, post VAT and affect only the selected invoice',()=>{
  const original = report([purchase,sale]);
  const updates = [note('C','credit_note','SO',1,'2'),note('D','debit_note','SO',3,'1'),
    note('S','credit_note','PO',2,'2'),note('V','debit_note','PO',1,'3')];
  const state = report([purchase,sale,...updates]);
  assert.deepEqual(state.inventory,original.inventory);
  assert.deepEqual(state.materialMoves,original.materialMoves);
  assert.deepEqual(state.notes.map(n=>n.total),[230,105,210,345]);
  assert.deepEqual(state.invoices.map(i=>[i.total,i.adjusted,i.balance]),[[3045,135,3180],[2345,-125,2220]]);
  assert.equal(state.report.receivables,2220);
  assert.equal(state.report.payables,3180);
  assert.equal(state.balances.PN1,100);
  assert.equal(state.balances['213'],-220);
  assert.equal(state.balances['113'],380);
  assert.equal(state.report.result,-200);
  assert.deepEqual(csv(state,'tax-register').at(-1).slice(-3),[2.2,3.8,-1.6]);
  assert.equal(csv(state,'invoice-trends').at(-1)[1],1);
  for (const change of [{amount:9},{lineNo:undefined},{lineNo:4},{amount:0},{note:''},{invoice:'X'}])
    assert.throws(()=>report([purchase,sale,{...updates[0],...change}]),FarmError);
  const paid = event('receive','REC',{amount:'23.45',invoice:'SO'});
  assert.throws(()=>report([purchase,sale,paid,updates[0]]),FarmError);
  const updated = report([purchase,sale,paid,updates[1]]);
  assert.equal(updated.invoices[1].balance,105);
});

test('Currency and VAT allocation use cumulative rounding and the final partial return closes the exact remainder',()=>{
  const rounded = priceLines([{net:10,vat:1500},{net:10,vat:1500},{net:10,vat:500}],2,3750000);
  assert.deepEqual(rounded.lines.map(l=>l.tax),[2,1,1]);
  assert.deepEqual([rounded.net,rounded.tax,rounded.bookNet,rounded.bookTax],[30,4,113,15]);
  const fx = [event('fx_account','FX',{currency:'USD',precision:2,fxName:'USD'}),
    event('fx_rate','RATE',{purpose:'market',currency:'USD',fxRate:'3.75'})];
  const small = {...sale,invoiceRateRef:'RATE',lines:[stock('A',1,'0.10'),stock('A',2,'0.05')]};
  const docs = [...fx,purchase,small];
  const bill = report(docs).invoices[1];
  assert.deepEqual([bill.net,bill.tax,bill.total,bill.foreign.total],[75,11,86,23]);
  const changed = report([...docs,note('N','debit_note','SO',1,'1')]);
  assert.equal(changed.invoices[1].foreign.balance,138);
  assert.equal(changed.notes[0].total,431);
  const ret = (ref,lineNo) => event('return_item',ref,{invoice:'SO',lineNo,qty:'1',date:feb,note:'مرتجع'});
  const current = report([...docs,ret('1',1),ret('2',2),ret('3',2)]);
  assert.equal(current.invoices[1].foreign.balance,0);
  assert.equal(current.invoices[1].balance,0);
  assert.equal(current.report.receivables,0);
  assert.equal(current.balances['213'],0);
});

test('Disallow nested invoices, ambiguous headers, invalid quantities, and excess lines',()=>{
  for (const lines of [null,[],Array(51).fill(stock('A',1,1)),[null],[{...stock('A',1,1),lines:[]}],
    [stock('A',0,1)],[stock('A',1,1,'101')],[stock('B',1,1,'5',{invoiceRateRef:'X'})]])
    assert.throws(()=>normalizeEvent({...sale,lines}),FarmError);
  assert.throws(()=>normalizeEvent({...sale,qty:'10'}),FarmError);
  assert.throws(()=>report([purchase,{...sale,lines:[...sale.lines,stock('B',2,1)]}]),FarmError);
});

test('Whole document is rolled back on a bad line, converted once, retried safely and hidden from unrelated users',async t=>{
  await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const api = async (cookie,path,body,code=200) => {
    const response = await handle(new Request(origin+'/api/'+path,{
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},
      method:body?'POST':'GET',body:JSON.stringify(body),
    }));
    const result = await response.json();
    assert.equal(response.status,code,path+' '+(result.error ?? ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  };
  const tenant = 'multi-ledger', password = 'Temporary-owner-123';
  const register = tenant=>api('','register',{tenant,password,farmName:tenant,name:'المالك',username:'owner',
    email:tenant+'@example.test'},201);
  const owner = await register(tenant), other = await register('other-ledger');
  await api(owner,'users',{role:'warehouse',name:'المستودع',username:'warehouse',password},201);
  const warehouse = await api('','login',{tenant,username:'warehouse',password});
  const state = cookie=>api(cookie,'state?mode=demo&month=2026-01');
  const post = (event,status=201,cookie=owner)=>api(cookie,'event?mode=demo',{event},status);
  await api(owner,'settings?mode=demo',{start,name:'دفتر'});
  await api(other,'settings?mode=demo',{start,name:'مستقل'});
  const po = event('purchase','P',{party:'PRIVATE-SUPPLIER',lines:[stock('F01','2','7'),stock('F01','4','3')]});
  await post(po,403,warehouse);
  await post({...po,lines:[po.lines[0],stock('UNKNOWN',1,4)]},400);
  await post({...po,lines:[po.lines[0],{...po.lines[1],expectedFactor:2}]},400);
  assert.equal((await state(owner)).events.length,0);
  assert.equal((await post(po)).alreadySaved,false);
  assert.equal((await post(po)).alreadySaved,true);
  await post({...po,lines:po.lines.slice().reverse()},400);
  const ordered = await state(owner);
  assert.equal(ordered.items.find(i=>i.code==='F01').used,true);
  assert.deepEqual(ordered.events[0].lines.map(x=>x.stockQty),['2','4']);
  const visible = await state(warehouse);
  assert.equal(visible.invoices,undefined);
  assert.equal(visible.notes,undefined);
  assert(!JSON.stringify(visible).includes(po.party));
  assert(visible.events[0].lines.every(row=>!('price' in row || 'taxRate' in row || 'freight' in row)));
  const sale = event('sale','S',{party:'بائع',lines:[stock('F01',2,5),stock('F01',5,7)]});
  await post(sale,400);
  assert.deepEqual((await state(owner)).inventory,ordered.inventory);
  await post({...sale,lines:[sale.lines[0],stock('F01',3,7)]});
  const credit = {...note('C','credit_note','S',1,1),date:start};
  await post(credit,403,warehouse);
  await post(credit,400,other);
  await post(credit);
  assert.equal((await post(credit)).alreadySaved,true);
  const returned = event('return_item','R',{invoice:'S',lineNo:2,qty:2,note:'مرتجع'});
  await post(returned);
  assert.equal((await post(returned)).alreadySaved,true);
  assert.equal((await state(owner)).notes[0].total,115);
  assert.equal((await state(other)).notes.length,0);
  await api(owner,'void?mode=demo',{ref:'S',reason:'تجربة'},400);
  await api(owner,'void?mode=demo',{ref:'C',reason:'تجربة'});
  assert.equal((await state(owner)).notes.length,0);
  // Two 0.10 credits on the same 0.20 at 15% distribute 0.03 of VAT.
  // Removing the first credit must not silently reprice the second one.
  await post(event('sale','TINY',{party:'العميل',lines:[stock('F01',1,'0.20')]}));
  const adjustment = {...credit,invoice:'TINY',amount:'0.10',postedNote:{tax:99}};
  await post({...adjustment,ref:'TINY-1'});
  await post({...adjustment,ref:'TINY-2'});
  const issued = (await state(owner)).notes;
  assert.deepEqual(issued.map(n=>n.tax),[2,1]);
  await api(owner,'void?mode=demo',{ref:'TINY-1',reason:'إلغاء جزء أقدم'},400);
  assert.deepEqual((await state(owner)).notes,issued);
});
