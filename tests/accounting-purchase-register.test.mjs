import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { proposedMatches } from '../public/accounting-matching.js';

const date = '2025-01-04';
const line = {item:'F01',location:'MAIN',qty:'2',price:'18',listRate:'20',discountRate:'10',freight:'4',taxRate:'15'};
const invoice = ref => ({type:'purchase',ref,date,party:'مورّد',supplierBill:'INV-'+ref,billDate:'2025-01-02',
  purchaseOrder:'ORDER',contactName:'المشتريات',billingAddress:'الرياض',shippingAddress:'مزرعة',terms:'آجل',lines:[line]});

async function setup(name) {
  const {handle} = await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  async function api(token,path,body,status=200) {
    const result = await handle(new Request(origin+'/api/'+path,{
      method:body ? 'POST' : 'GET', body:JSON.stringify(body),
      headers:{Cookie:token,Origin:origin,'Content-Type':'application/json'},
    }));
    const data = await result.json();
    assert.equal(result.status,status,path+' '+JSON.stringify(data).slice(0,225));
    return result.headers.get('set-cookie')?.split(';')[0] ?? data;
  }
  const password='Temporary-owner-123',tenant='purchase-'+name;
  const owner = await api('','register',{tenant,username:'owner',password,name:'مالك',
    email:tenant+'@example.test',farmName:tenant},201);
  const command = (path,body,status)=>api(owner,path,body,status);
  const purchase = (path,body,status)=>command('accounting/purchase-'+path,body,status);
  const state = (token=owner)=>api(token,'state?month=2025-02');
  const post = (event,status=201)=>command('event',{event},status);
  await command('settings',{name:'بيّاض',start:'2025-01-01'});
  await post({type:'open_cash',date:'2025-01-01',ref:'CAP',amount:'1000'});
  return {owner,api,command,purchase,state,post,password,tenant};
}

test('فواتير الشراء',async t=>{
  await isolate(t);

  await t.test('المسودة تحجز الرقم وتتحقق من فاتورة المورد، والفشل يعيد المخزون والذمم والوسوم',async()=>{
    const {owner,api,command,purchase,state,post,password,tenant}=await setup('draft');
    const draft = (body,status=200)=>purchase('draft',body,status);
    const save = (event,status=201)=>draft({action:'save',event,version:0},status);
    await post({type:'tax_template',ref:'VAT',date:'2025-01-01',name:'Standard',appliesTo:'purchase',percent:'15'});
    const first = {...invoice('D1'),lines:[{...line,taxTemplate:'VAT'}]};
    const old = await save(first);
    const before = await state();
    assert.equal(before.purchaseDrafts[0].lines[0].freight,'4');
    assert.equal(before.purchaseDrafts[0].lines[0].taxTemplate,'VAT');
    assert.equal(before.invoices.length,0);
    assert.equal((await command('backup')).dataset.purchaseDrafts.length,1);
    await api(owner,'state?mode=demo',undefined,400);
    assert.equal((await api(owner,'state')).purchaseDrafts[0].ref,'D1');
    await api(owner,'users',{role:'warehouse',username:'store',name:'مخزن',password},201);
    const worker=await api('','login',{tenant,username:'store',password});
    for (const key of ['purchaseDrafts','cancelledPurchases','purchaseHolds','purchaseReceipts','purchaseOrganization'])
      assert.equal((await state(worker))[key],undefined);
    for (const op of ['draft','payment','receipt','receipt-cancel','hold','cancel','organize'])
      await api(worker,'accounting/purchase-'+op,{},403);
    await api(worker,'event',{event:{...invoice('W'),...line,lines:undefined}},403);
    await post(invoice('D1'),400);
    await post({...invoice('B'),supplierBill:old.supplierBill},400);
    await command('accounting/sales-draft',{action:'save',version:0,event:{type:'sale',date,ref:'D1'}},400);
    await save({...invoice('B'),supplierBill:old.supplierBill},400);
    await purchase('organize',{entries:[{ref:'D1',version:0}],assignee:'owner',tags:'مراجعة'});
    const update = {action:'save',originalRef:'D1',version:old.version,event:{...first,ref:'P1'}};
    const saved = await draft(update);
    await draft(update,409);
    const submit = {action:'submit',version:saved.version,originalRef:'P1'};
    await draft({...submit,payment:{cashAccount:'111',amount:46.01}},400);
    const failed = await state();
    assert.equal(failed.purchaseDrafts[0].version,saved.version);
    assert.deepEqual(failed.inventory,before.inventory);
    assert.deepEqual(failed.balances,before.balances);
    const result = await draft({...submit,payment:{cashAccount:'111',amount:15}},201);
    const view = await state();
    assert.equal(view.purchaseDrafts.length,0);
    assert.equal(view.purchaseOrganization[0].ref,'P1');
    assert.equal(view.purchaseOrganization[0].tags,'مراجعة');
    assert.equal(view.invoices[0].balance,3100);
    assert.equal(view.invoices[0].total,4600);
    assert.equal(view.events.find(e=>e.ref===result.paymentRef).type,'pay');
    assert.equal(view.events.find(e=>e.ref===result.paymentRef).postedInvoicePayment,true);
    assert.equal(view.events.find(e=>e.ref==='P1').purchaseOrder,'ORDER');
    assert.equal(view.events.find(e=>e.ref==='P1').lines[0].taxTemplate,'VAT');
    await draft(submit,409);
    await save({...invoice('OTHER'),supplierBill:old.supplierBill,party:'اسم مترجم',partyRef:'P1'},400);
    await post({...invoice('OTHER'),supplierBill:old.supplierBill,party:'مورد آخر'});
    await post({...invoice('NEXT'),supplierBill:old.supplierBill,date:'2026-01-01',billDate:'2026-01-01'});
    await post({type:'fx_account',ref:'USD',date,fxName:'دولار',currency:'USD',precision:'2'});
    await post({type:'fx_rate',ref:'R1',date,currency:'USD',fxRate:'3.75',purpose:'market'});
    const foreign = await draft({action:'submit',version:0,event:{...invoice('FX'),invoiceRateRef:'R1'},
      payment:{cashAccount:'111',amount:46}},201);
    const paid = await state();
    assert.equal(paid.invoices.find(i=>i.ref==='FX').foreign.balance,0);
    assert.equal(paid.fx.settlements.find(r=>r.ref===foreign.paymentRef).realized,0);
  });

  await t.test('تعليق الفاتورة يمنع أوامر الدفع والسداد الفردي والجماعي ومطابقة الدفعات المقدمة حتى تاريخ الرفع',async s=>{
    s.mock.timers.enable({apis:['Date'],now:Date.parse('2025-02-09T23:59:00+03:00')});
    const {command,purchase,post,state}=await setup('hold');
    await post(invoice('A'));
    await post(invoice('B'));
    await post({date,type:'advance',ref:'ADV',direction:'ap',party:'مورّد',cashAccount:'111',amount:'5'});
    const entries = proposedMatches(await state()).map((row,i)=>({...row,ref:'ALLOC'+i}));
    assert.equal(entries.length,1);
    const ref = entries[0].invoice;
    const other = ref==='A'?'B':'A';
    const holds = (action,releaseDate,status=200)=>purchase('hold',{invoices:[ref],action,releaseDate},status);
    await holds('reschedule','2025-02-12',400);
    await holds('hold',date,400);
    await holds('hold');
    assert(!proposedMatches(await state()).some(row=>row.invoice===ref));
    const invoicePayment = {date,type:'pay',ref:'P1',invoice:ref,cashAccount:'111',amount:'10'};
    await post(invoicePayment,400);
    await post({type:'payment_order',date,ref:'PO',invoice:ref},400);
    await post({type:'allocate_advance',date,ref:'A1',invoice:ref,transactionRef:'ADV',amount:'5'},400);
    await command('accounting/reconcile',{date,entries},400);
    const payment = {date,ref:'BATCH',cashAccount:'111',entries:[{invoice:other,amount:'4'},{invoice:ref,amount:'5'}]};
    await purchase('payment',payment,400);
    assert.deepEqual((await state()).invoices.map(i=>i.balance),[4600,4600]);
    await holds('reschedule','2025-02-10');
    assert.equal((await state()).purchaseHolds[0].releaseDate,'2025-02-10');
    await post({...invoicePayment,date:'2025-02-09'},400);
    s.mock.timers.tick(120000);
    await post({...invoicePayment,date:'2025-02-10'});
    await holds('release');
    assert.deepEqual((await state()).purchaseHolds,[]);
    const batch = {...payment,date:'2025-02-10'};
    await purchase('payment',batch,201);
    assert((await purchase('payment',batch,201)).alreadySaved);
    assert.equal((await state()).invoices.find(i=>i.ref===ref).balance,3100);
  });

  await t.test('الاستلام يربط عدة فواتير دون ازدواج المخزون، ويحمي الإلغاء والتعديل',async()=>{
    const {command,purchase,post,state}=await setup('receipt');
    for (const ref of ['PO1','PO2']) await post(invoice(ref));
    await post({...invoice('PO3'),party:'مورد آخر'});
    const snapshot = await state();
    const doc = {date,ref:'GR',invoices:['PO1','PO2'],note:'تم الاستلام'};
    await purchase('receipt',{...doc,invoices:['PO1','PO3']},400);
    await purchase('receipt',doc,201);
    assert((await purchase('receipt',doc,201)).alreadySaved);
    await purchase('receipt',{...doc,ref:'OTHER'},400);
    const active = await state();
    assert.deepEqual(active.inventory,snapshot.inventory);
    assert.deepEqual(active.trial,snapshot.trial);
    assert.deepEqual(active.purchaseReceipts[0].invoices,doc.invoices);
    const cancel = {invoices:doc.invoices,reason:'تصحيح'};
    const pending = {...invoice('D'),partyRef:'PO1'};
    await purchase('draft',{action:'save',version:0,event:pending},201);
    await purchase('cancel',cancel,400);
    await command('void',{ref:'PO1',reason:'تصحيح'},400);
    await purchase('receipt-cancel',{ref:'GR',reason:'تصحيح'});
    await purchase('cancel',cancel);
    const after = await state();
    assert.equal(after.cancelledPurchases.length,2);
    assert.equal(after.cancelledPurchases[0].cancelledBy,'owner');
    assert(after.purchaseReceipts[0].cancelled);
    assert.equal(after.invoices.length,1);
    await post({...invoice('DIFFERENT'),party:'مورد آخر',supplierBill:pending.supplierBill});
    const corrected = {...invoice('PO4'),supplierBill:'INV-PO1',amendedFrom:'PO1'};
    await post(corrected);
    await post({...corrected,supplierBill:'DIFF',ref:'PO5'},400);
  });
});
