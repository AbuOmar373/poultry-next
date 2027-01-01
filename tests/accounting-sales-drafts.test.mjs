import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { normalizeEvent } from '../lib/engine.mjs';

const date = '2025-01-01';
const line = {product:'item',item:'F01',location:'MAIN',qty:'2',price:'18.5',listRate:'20',discountRate:'7.5',taxRate:'15'};
const invoice = ref => ({type:'sale',ref,date,party:'عميل',lines:[line],customerOrder:'A10',terms:'استحقاق',
  contactName:'عمر',contactPhone:'123',billingAddress:'المركز',shippingAddress:'مخزن'});

test('تتحقق الخوادم من سعر البند بعد الخصم ومن الحقول الإضافية',()=>{
  const event = invoice('S-1');
  assert.equal(normalizeEvent(event).lines[0].discountRate,'7.5');
  const validate = extras=>normalizeEvent({...event,lines:[{...line,...extras}]});
  for (const row of [{price:'19'},{discountRate:'100',price:'0'},{discountRate:'-5'},{listRate:'bad'},
      {listRate:undefined},{discountRate:undefined}]) assert.throws(()=>validate(row));
  assert.equal(validate({listRate:'1.2345',discountRate:'50',price:'0.6173'}).lines[0].price,'0.6173');
  assert.throws(()=>normalizeEvent({...event,terms:'أ'.repeat(501)}));
});

test('دورة اعتماد فواتير البيع',async t=>{
  await isolate(t);
  await t.test('حفظ وتعديل واعتماد مسودات المبيعات وربط الفاتورة المعدّلة بملغاة دون تكرار الأثر',checkDrafts);
  await t.test('تحفظ المسودة اختيارات التغليف لكل بند دون الكميات والتكاليف المحسوبة',checkPackaging);
  await t.test('القبض الفوري عند اعتماد البيع محليًا وبالعملة الأجنبية يعيد المسودة والمخزون عند فشل القبض',checkPayments);
});

async function salesApi(tenant) {
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie,path,body,status=200) {
    const response = await handle(new Request(origin+'/api/'+path,{
      method:body ? 'POST' : 'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const data = await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(data).slice(0,240));
    return response.headers.get('set-cookie')?.split(';')[0] ?? data;
  }
  const password='Temporary-owner-123';
  const register = name=>api('','register',{tenant:name,farmName:name,username:'owner',name:'مالك',
    email:name+'@example.test',password},201);
  const owner = await register(tenant);
  await api(owner,'settings',{start:date,name:'بيّاض'});
  const path='accounting/sales-draft';
  const state = (token=owner)=>api(token,'state?month=2025-01');
  const post = (event,status=201)=>api(owner,'event',{event},status);
  const command = (body,status=200)=>api(owner,path,body,status);
  const save = (event,status=201)=>command({action:'save',version:0,event},status);
  const identity = ({ref,version})=>({originalRef:ref,version});
  return {owner,api,tenant,password,register,path,state,post,command,save,identity};
}

async function checkPackaging() {
  const {owner,api,post,state,command,save,identity} = await salesApi('packaging');
  const tray = {trayItem:'P01',location:'MAIN'};
  const carton = {...tray,cartonItem:'BOX'};
  const egg = {product:'eggs',eggItem:'POULTRY-EGGS',flock:'A',eggUom:'طبق',qty:'2',price:'12'};
  const event = {...invoice('PK'),lines:[
    {...egg,packaging:{...tray,qty:'200',cost:400,dimensions:{a:'b'}},postedPackaging:[{item:'FAKE'}]},
    {...egg,eggUom:'كرتون',qty:'1',price:'140',packaging:carton},
    line,
  ]};
  for (const packaging of [[],null,{trayItem:{}},{location:'A\0B'},{cartonItem:'X'.repeat(51)}])
    await save({...event,lines:[{...egg,packaging}]},400);
  const saved = await save(event);
  const [reloaded] = (await state()).salesDrafts;
  assert.deepEqual(reloaded.lines,[{...egg,packaging:tray},event.lines[1],line]);
  const edited = {...event,lines:[{...egg,eggUom:'حبة'},event.lines[1]]};
  const revised = await command({action:'save',...identity(saved),event:edited});
  assert.deepEqual((await state()).salesDrafts[0].lines,edited.lines);
  await api(owner,'items',{code:'BOX',name:'كرتون فارغ',group:'packing',unit:'كرتون'},201);
  await post({type:'open_flock',date,ref:'FLOCK',code:'A',barn:(await state()).barns[0].code,
    count:'100',amount:'0',producing:'yes',lastDay:'2025-02-01'});
  await post({type:'open_egg',date,ref:'EGGS',flock:'A',qty:'500',amount:'100'});
  for (const [item,qty] of [['P01','20'],['BOX','5']])
    await post({type:'open_stock',date,ref:'OPEN-'+item,item,location:'MAIN',qty,amount:qty});
  await command({action:'submit',drafts:[identity(revised)]});
  const posted = await state();
  assert.equal(posted.report.eggQty,138);
  const lines = posted.events.find(e=>e.ref===event.ref).lines;
  assert.equal(lines[0].postedPackaging,undefined);
  assert.deepEqual(lines[1].postedPackaging,[
    {item:'P01',location:'MAIN',qty:'12'},{item:'BOX',location:'MAIN',qty:'1'},
  ]);
}

async function checkDrafts() {
  const {owner,api,tenant,password,register,path,state,post,command,save,identity} = await salesApi('drafts');
  const other = await register('draftstwo');
  await api(owner,'users',{role:'warehouse',username:'store',name:'المخزن',password},201);
  const worker = await api('','login',{tenant,username:'store',password});
  const submit = (row,status=201)=>command({action:'submit',...identity(row)},status);
  const setup = await save({type:'sale',date,ref:'TEST',lines:[{}],total:1000,postedCompany:{name:'invalid'}});
  assert(!Object.hasOwn(setup,'total') && !Object.hasOwn(setup,'postedCompany'));
  assert.equal((await state()).salesDrafts.length,1);
  assert.equal((await api(owner,'backup')).dataset.salesDrafts.length,1);
  assert.deepEqual((await api(other,'state')).salesDrafts,[]);
  assert.equal((await state(worker)).salesDrafts,undefined);
  assert.equal((await state(worker)).cancelledSales,undefined);
  await api(worker,path,{action:'delete',...identity(setup)},403);
  await api(other,path,{action:'delete',...identity(setup)},409);
  await submit(setup,400);
  await save(invoice('TEST'),400);
  await post({type:'capital',ref:'TEST',date,amount:'2'},400);
  await save({...invoice('A'),type:'purchase'},400);
  await save({...invoice('A'),lines:Array(51).fill(line)},400);
  await save({...invoice('A'),amendedFrom:'NO'},400);

  const event = invoice('S1');
  const updated = await command({action:'save',...identity(setup),event});
  await command({action:'delete',...identity(setup)},409);
  await command({action:'delete',...identity(updated),version:0},409);
  await submit(updated,400); // not enough stock, keep the draft
  assert.equal((await state()).events.length,0);
  await post({type:'purchase',ref:'PO',date,item:'F01',location:'MAIN',qty:'5',price:'1',party:'مورد'});
  await submit(updated);
  await submit(updated,409);
  let view = await state();
  assert.equal(view.salesDrafts.length,0);
  assert.equal(view.invoices.find(i=>i.ref==='S1').total,4255);
  const customer = view.invoices.find(i=>i.ref==='S1').partyKey;
  assert(customer);
  const record = view.events.find(e=>e.ref==='S1');
  for (const key of ['contactName','contactPhone','customerOrder','shippingAddress','billingAddress','terms'])
    assert.equal(record[key],event[key]);
  assert.equal(record.lines[0].discountRate,'7.5');
  assert.equal((await post(event)).alreadySaved,true);
  await api(owner,'void',{ref:'S1',reason:'تعديل'});
  view = await state();
  assert.equal(view.cancelledSales[0].voidReason,'تعديل');
  assert.equal(view.cancelledSales[0].partyKey,customer);
  assert.equal(view.cancelledSales[0].cancelledBy,'owner');
  assert(view.cancelledSales[0].cancelledAt);
  assert(!view.events.some(e=>e.ref==='S1'));
  assert.equal(view.balances['112'],0);
  await save(invoice('S1'),400);
  const amend = ref=>({...invoice(ref),amendedFrom:'S1'});
  const amendment = await save(amend('S2'));
  await save(amend('S3'),400);
  await post(amend('S3'),400);
  await submit(amendment);
  await post(amend('S3'),400);
  assert.equal((await state()).events.find(e=>e.ref==='S2').amendedFrom,'S1');
  const a=await save(invoice('A')), b=await save(invoice('B'));
  const drafts=[identity(a),identity(b)];
  await command({action:'submit',drafts},400); // second invoice exceeds stock
  view = await state();
  assert.equal(view.salesDrafts.length,2);
  assert.equal(view.balances['112'],4255);
  await command({action:'delete',drafts:[identity(a),{...identity(b),version:0}]},409);
  assert.equal((await state()).salesDrafts.length,2);
  await command({action:'delete',drafts:[identity(a),identity(a)]},400);
  await post({type:'purchase',ref:'PO2',date,item:'F01',location:'MAIN',qty:'5',price:'2',party:'مورد'});
  const result = await command({action:'submit',drafts});
  assert.deepEqual(result.refs,['A','B']);
  assert.equal((await state()).balances['112'],3*4255);
  const x=await save(invoice('X')), y=await save(invoice('Y'));
  assert.equal((await command({action:'delete',drafts:[identity(x),identity(y)]})).count,2);
  assert.equal((await state()).salesDrafts.length,0);
  const replacement=await save(invoice('X'));
  await submit(x,409); // version token from a deleted draft cannot accept a later draft
  assert.notEqual(x.version,replacement.version);
}

async function checkPayments() {
  const {state,post,command,save,identity} = await salesApi('immediate-payment');
  await post({type:'purchase',ref:'PO',date,item:'F01',location:'MAIN',qty:'10',price:'2',party:'مورد'});
  await post({type:'cost_center',ref:'C1',date,name:'المركز'});
  const draft = await save({...invoice('DRAFT'),center:'C1'});
  const payment = {cashAccount:'111',amount:12.55};
  const body = {action:'submit',...identity(draft),payment};
  const before = await state();
  await command({...body,action:'delete'},400);
  await command({...body,action:'save',event:invoice('DRAFT')},400);
  await command({action:'submit',drafts:[identity(draft)],payment},400);
  await command({action:'submit',drafts:[{...identity(draft),payment}]},400);
  for (const value of [null,{}, {amount:1}, {...payment,amount:0}, {...payment,amount:42.56},
      {...payment,amount:1.001}, {...payment,cashAccount:'112'}, {...payment,invoice:'PO'}])
    await command({...body,payment:value},400);
  const failed = await state();
  for (const key of ['salesDrafts','events','inventory','balances']) assert.deepEqual(failed[key],before[key]);

  const {paymentRef} = await command(body,201);
  await command(body,409);
  const paid = await state();
  const receipt = paid.events.find(e=>e.ref===paymentRef);
  assert.equal(receipt.type,'receive');
  assert.equal(receipt.postedInvoicePayment,true);
  assert.equal(receipt.invoice,draft.ref);
  assert.equal(receipt.center,'C1');
  assert.equal(receipt.date,draft.date);
  assert.equal(paid.invoices.find(i=>i.ref===draft.ref).balance,3000);
  assert.equal(paid.balances['111']-before.balances['111'],1255);
  assert.equal(paid.salesDrafts.length,0);

  await post({type:'fx_account',ref:'USD',date,fxName:'دولار',currency:'USD',precision:'2'});
  await post({type:'fx_rate',ref:'R1',date,currency:'USD',fxRate:'3.75',purpose:'market'});
  const fx = {action:'submit',version:0,event:{...invoice('FX'),invoiceRateRef:'R1'},
    payment:{cashAccount:'111',amount:42.55}};
  await command({...fx,payment:{cashAccount:'111',amount:42.56}},400);
  const full = await command(fx,201);
  await command(fx,400);
  const final = await state();
  const bill = final.invoices.find(i=>i.ref==='FX');
  assert.equal(bill.balance,0);
  assert.equal(bill.foreign.balance,0);
  assert.equal(final.balances['111']-paid.balances['111'],bill.total);
  assert.equal(final.fx.settlements.find(r=>r.ref===full.paymentRef).realized,0);
  assert.equal(final.events.filter(e=>e.type==='receive').length,2);
}
