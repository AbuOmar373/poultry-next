import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('تحصيل فواتير العميل وإصدار مذكرات التسليم وإلغاء المبيعات بأمان داخل معاملة واحدة', async t => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000', date = '2025-02-01';
  async function api(cookie,path,body,status=200) {
    const res = await handle(new Request(origin+'/api/'+path,{
      method:body ? 'POST' : 'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie, Origin:origin,'Content-Type':'application/json'},
    }));
    const result = await res.json();
    assert.equal(res.status,status,path+' '+JSON.stringify(result).slice(0,250));
    return res.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  const password = 'Temporary-owner-123';
  const create = tenant => api('','register',{
    tenant,username:'owner',name:'مدير',farmName:'المزرعة',email:tenant+'@example.test',password,
  },201);
  const owner = await create('sale-bulk');
  const other = await create('sale-other');
  await api(owner,'settings',{name:'المزرعة',start:'2025-01-01'});
  await api(owner,'users',{username:'warehouse',role:'warehouse',name:'أمين',password},201);
  const warehouse = await api('','login',{tenant:'sale-bulk',username:'warehouse',password});
  const state = (cookie=owner) => api(cookie,'state?month=2025-02');
  const post = event => api(owner,'event',{event:{date,...event}},201);
  const payment = (body,status=201) => api(owner,'accounting/sales-payment',body,status);
  const deliver = (body,status=201) => api(owner,'accounting/sales-delivery',body,status);
  const revoke = (body,status=200) => api(owner,'accounting/sales-delivery-cancel',body,status);
  const cancel = (invoices,status=200) => api(owner,'accounting/sales-cancel',{invoices,reason:'تصحيح'},status);
  const item = {item:'F01',location:'MAIN',qty:'1',price:'10'};
  await post({...item,type:'purchase',ref:'PO',party:'مورد',qty:'25'});
  const sale = {type:'sale',party:'عميل',product:'item',...item};
  for (const ref of ['A','B','C','D','E']) await post({...sale,ref});
  await post({...sale,ref:'OTHER',party:'عميل آخر'});
  await post({...sale,ref:'FREE',price:'0'});
  await post({type:'sale',party:'عميل',ref:'MULTI',lines:[
    {...item,product:'item'},{...item,product:'item',qty:'2'},
  ]});
  const note = {ref:'DN',date,invoices:['A','MULTI'],note:'تسليم'};
  const before = await state();
  for (const [key,body] of [
    ['delivery',note], ['payment',{}], ['delivery-cancel',{}], ['cancel',{}],
  ]) await api(warehouse,'accounting/sales-'+key,body,403);
  for (const invoices of [[],['A','A'],['A','PO'],['A','OTHER'],['A','UNKNOWN']])
    await deliver({...note,invoices},400);
  await deliver({...note,date:'2025-01-30'},400);
  const [first,retry] = await Promise.all([deliver(note),deliver(note)]);
  assert.deepEqual([first.alreadySaved,retry.alreadySaved].sort(),[false,true]);
  assert.equal(first.count,2);
  await deliver({...note,ref:'NEW'},400);
  await deliver({...note,note:'تغيير'},400);
  const active = await state();
  assert.deepEqual(active.inventory,before.inventory);
  assert.deepEqual(active.trial,before.trial);
  assert.deepEqual(active.salesDeliveries[0].invoices,note.invoices);
  assert.equal(active.salesDeliveries[0].party,sale.party);
  assert.equal((await state(warehouse)).salesDeliveries,undefined);
  assert.deepEqual((await api(other,'state')).salesDeliveries,[]);
  assert.deepEqual((await api(owner,'state?mode=demo')).salesDeliveries,[]);
  assert.deepEqual((await api(owner,'state?month=2025-01')).salesDeliveries,[]);
  await cancel(['A','C'],400);
  await api(owner,'void',{ref:'A',reason:'تصحيح'},400);
  await revoke({ref:'DN',reason:''},400);
  await revoke({ref:'DN',reason:'تصحيح'});
  assert.equal((await state()).salesDeliveries[0].cancelled,true);
  await deliver(note,400);
  await deliver({...note,ref:'DN2',invoices:['MULTI','FREE']});
  const bill = (invoice,amount='10') => ({invoice,amount});
  const collect = {date,ref:'RC',cashAccount:'111',entries:[bill('A','2.75'),bill('B')]};
  for (const entries of [[],[bill('A'),bill('A')],[bill('A'),bill('OTHER')],[bill('PO')],[bill('FREE')],
    [bill('A'),bill('B','10.01')],[bill('A','0')],[bill('UNKNOWN')]]) await payment({...collect,entries},400);
  assert.equal((await state()).events.some(e=>e.type==='receive'),false);
  const [saved,replayed] = await Promise.all([payment(collect),payment(collect)]);
  assert.deepEqual([saved.alreadySaved,replayed.alreadySaved].sort(),[false,true]);
  assert.deepEqual(saved.refs,['RC-1','RC-2']);
  await payment({...collect,entries:[bill('A','2.75')]},400);
  await payment({...collect,ref:'RC2'},400);
  const paid = await state();
  assert.equal(paid.events.filter(e=>e.type==='receive').length,2);
  assert.equal(paid.invoices.find(i=>i.ref==='A').balance,725);
  assert.equal(paid.invoices.find(i=>i.ref==='B').balance,0);
  // One dependent transaction invalidates the entire cancellation, even if
  // the first invoice can individually be voided.
  await cancel(['C','B'],400);
  assert((await state()).events.some(e=>e.ref==='C'));
  await cancel(['PO'],400);
  await cancel(['C','C'],400);
  assert.equal((await cancel(['C','D'])).count,2);
  await deliver({...note,ref:'DN3',invoices:['C']},400);
  await payment({...collect,ref:'RC3',entries:[bill('C')]},400);
  await post({type:'return_item',ref:'RETURN',qty:'1',invoice:'E',note:'مرتجع'});
  await deliver({...note,ref:'DN3',invoices:['E']},400);
  await post({type:'fx_account',ref:'USD',fxName:'دولار',currency:'USD',precision:'2'});
  await post({type:'fx_rate',ref:'R1',currency:'USD',fxRate:'3.75',purpose:'market'});
  await post({type:'fx_rate',ref:'R2',date:'2025-02-02',currency:'USD',fxRate:'3.8',purpose:'market'});
  for (const ref of ['USD1','USD2']) await post({...sale,ref,invoiceRateRef:'R1'});
  await payment({...collect,ref:'MIX',entries:[bill('A','1'),bill('USD2')]},400);
  await payment({...collect,ref:'RC4',date:'2025-02-02',entries:[bill('USD1'),bill('USD2')],settlementRateRef:'R2'});
  const fx = await state();
  assert.equal(fx.invoices.find(i=>i.ref==='USD1').foreign.balance,0);
  assert.deepEqual(fx.fx.settlements.map(row=>row.realized),[50,50]);
  assert.equal(fx.events.filter(e=>e.type==='receive' && e.postedAllocation).length,2);
});
