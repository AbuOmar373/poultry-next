import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {stockFixture,feed,date,start} from './fixtures/stock-api.mjs';
import {runMigrations} from '../lib/database.mjs';
import {purchaseOrder as PO,salesOrder as SO} from '../public/stock-trade-orders.js';

const receipt='stock-purchase-receipt',delivery='stock-delivery-note',party='الوادي';
const line={...feed,qty:3,price:10},submit={date,action:'submit',party,lines:[line]};
const order={...submit,dueDate:'2025-01-25',invoiceRateRef:'USD1',termRef:'SPLIT'};
const bill=(ref,qty,patch={})=>({date,action:'bill',ref,lines:[{index:0,qty}],...patch});
const quote=(ref,fxRate,patch={})=>({type:'fx_rate',ref,currency:'USD',fxRate,purpose:'market',...patch});
async function setup(t,name) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(name);
  await farm.post({type:'fx_account',ref:'US',date:start,currency:'USD',precision:2,fxName:'Dollar'});
  await farm.post(quote('USD1','3.75',{date:start}));
  await farm.post(quote('USD2','4'));
  await farm.post({type:'payment_term',ref:'SPLIT',date:start,name:'دفعتان',
    installments:[{days:0,percent:'50'},{days:30,percent:'50'}]});
  return farm;
}

test('فاتورة أمر الشراء بعملة المورد قبل الاستلام، ثم سعر جديد للاستلام وللسداد',async t=>{
  const {command,post,state,api}=await setup(t,'fx-order-early');
  await post({type:'open_cash',date:start,ref:'CASH',amount:1000});
  const po=await command(PO,'PO',0,order);
  assert.deepEqual([po.currency,po.fxRate,po.amount,po.baseAmount,po.termRef,po.paymentDueDate,po.dueDate],
    ['USD','3.75','30','112.5','SPLIT','2025-02-09','2025-01-25']);
  assert.deepEqual(po.paymentSchedule.map(r=>[r.date,r.due,r.foreign.due]),[['2025-01-10',5625,1500],['2025-02-09',5625,1500]]);
  for (const ref of ['USD1','SPLIT']) await api('void',{ref,reason:'تصحيح'},400);
  const early=await command(PO,'PO',1,bill('PI',2,{supplierBill:'Supplier-1',billDate:'2025-01-09',
    lines:[{index:0,qty:2,taxRate:15}]}));
  const [b]=early.directInvoices;
  assert.deepEqual([b.currency,b.net,b.tax,b.total,b.baseNet,b.baseTax,b.baseTotal,b.invoiceRateRef,b.termRef,b.dueDate],
    ['USD','20','3','23','75','11.25','86.25','USD1','SPLIT','2025-02-08']);
  const s=await state();
  assert.equal(s.materialMoves.length,0);
  assert.equal(s.balances.GRNI,7500);
  assert.equal(s.balances['211'],-8625);
  const pr=await command(receipt,'PR',0,{...submit,order:'PO',orderVersion:2,invoiceRateRef:'USD2',
    lines:[{...line,qty:2,orderLine:0}]});
  assert.deepEqual([pr.currency,pr.amount,pr.baseAmount,pr.termRef,pr.status],['USD','20','80','SPLIT','billed']);
  await post({type:'pay',ref:'PAY',invoice:'PI',amount:'11.50',settlementRateRef:'USD2'});
  const final=await state(),invoice=final.invoices.find(i=>i.ref==='PI');
  assert.equal(final.balances.GRNI,0);
  assert.equal(final.balances.PN1,-500);
  assert.equal(final.materialMoves[0].value,8000);
  assert.equal(final.balances.FX3,287);
  assert.equal(invoice.foreign.balance,1150);
  assert.deepEqual(invoice.paymentSchedule.map(p=>[p.date,p.foreign.balance,p.balance]),
    [['2025-01-09',0,0],['2025-02-08',1150,4312]]);
});

test('فاتورة مجمّعة بعد التسليم تفرض وحدة العملة واختيار السعر والأجل وتحتفظ بسعر كل إشعار',async t=>{
  const {command,post,state,staff}=await setup(t,'fx-orders-group');
  await post({type:'stock_receipt',ref:'IN',qty:12,amount:12,...feed});
  await command(SO,'SO',0,order);
  const dn=await command(delivery,'A',0,{...submit,order:'SO',orderVersion:1,lines:[{...line,orderLine:0}]});
  assert.deepEqual([dn.invoiceRateRef,dn.termRef,dn.baseAmount],['USD1','SPLIT','112.5']);
  await command(delivery,'B',0,{...submit,invoiceRateRef:'USD2'});
  await command(delivery,'C',0,submit);
  const grouped=(code,extra={})=>bill('SI',3,{additional:[{code,version:1,lines:[{index:0,qty:1}]}],...extra});
  await command(delivery,'A',1,grouped('C',{invoiceRateRef:'USD2',termRef:'SPLIT'}),400);
  await command(delivery,'A',1,grouped('B'),400);
  await command(delivery,'A',1,grouped('B',{invoiceRateRef:'USD2'}),400);
  const rows=await command(delivery,'A',1,grouped('B',{invoiceRateRef:'USD2',termRef:'SPLIT'}));
  const [doc]=rows.invoices;
  assert.equal(rows.fxRate,'3.75');
  assert.deepEqual([doc.fxRate,doc.net,doc.baseTotal,doc.lines[0].baseAmount,doc.dueDate],['4','40','160','120','2025-02-09']);
  const {invoices,events,stockRecords}=await state();
  const other=stockRecords.find(r=>r.kind===delivery && r.code==='B').invoices[0];
  assert.equal(other.lines[0].baseAmount,'40');
  assert.equal(invoices[0].total,16000);
  assert.equal(invoices[0].foreign.total,4000);
  assert.equal(events.find(e=>e.ref==='SI').termRef,'SPLIT');
  await post({type:'return_item',ref:'R',invoice:'SI',lineNo:2,qty:1,note:'مرتجع'});
  const corrected=(await state()).invoices[0];
  assert.deepEqual([corrected.balance,corrected.foreign.balance],[12000,3000]);
  await staff('warehouse');
  const hidden=JSON.stringify(await state('warehouse'));
  for (const ref of ['USD1','USD2','SPLIT']) assert(!hidden.includes(ref));
});

test('حماية العملة والتواريخ والاتجاه وتطبيق سعر القائمة المحوّل وسعر الصرف التلقائي',async t=>{
  const {command,post,state,api}=await setup(t,'fx-orders-guards');
  await post(quote('SELL','4.1',{purpose:'sell'}));
  await post(quote('FUTURE','5',{date:'2025-01-11'}));
  await post({type:'payment_term',ref:'LATER',date:'2025-01-11',name:'الأسبوع القادم',days:1});
  for (const patch of [{currency:'SAR'},{invoiceRateRef:'SELL'},{invoiceRateRef:'FUTURE'},
    {invoiceRateRef:'NO'},{termRef:'LATER'},{termRef:'USD2'},{fxRate:'4'},{currency:'XYZ',invoiceRateRef:undefined}])
    await command(PO,'ORDER',0,{...order,...patch},400);
  await command('stock-price','LIST',0,{item:feed.item,list:'Local',buying:true,rate:'15',from:start});
  const po=await command(PO,'ORDER',0,{...order,priceList:'Local',lines:[{...feed,qty:1}]});
  assert.deepEqual([po.lines[0].price,po.amount,po.baseAmount],['4','4','15']);
  for (const patch of [{currency:'SAR'},{invoiceRateRef:''},{invoiceRateRef:'SELL'},{dueDate:date},{termRef:'NONE'}])
    await command(PO,'ORDER',1,bill('BAD',1,patch),400);
  await command(receipt,'PR',0,{...submit,order:'ORDER',orderVersion:1,currency:'SAR',lines:[{...feed,qty:1,orderLine:0}]},400);
  assert.equal((await state()).invoices.length,0);
  const manual=await command(PO,'ORDER',1,bill('OK',1,{termRef:'',dueDate:date}));
  assert.equal(manual.directInvoices[0].termRef,undefined);
  assert.equal(manual.directInvoices[0].dueDate,date);
  const sale=await command(SO,'SALE',0,{...order,currency:'USD',invoiceRateRef:undefined});
  assert.equal(sale.invoiceRateRef,'SELL');
  await api('void',{ref:'SELL',reason:'تصحيح'},400);
  await command(SO,'SALE',1,{date,action:'cancel',reason:'تصحيح'});
  await api('void',{ref:'SELL',reason:'تصحيح'});
});

test('دقة الدينار والفرق الكسري يطابقان بنود الفاتورة والاستلام دون أرصدة معلقة',async t=>{
  const {command,post,state}=await setup(t,'fx-order-rounding');
  await post({type:'fx_account',ref:'KW',date:start,currency:'KWD',precision:3,fxName:'Dinar'});
  await post(quote('KWD1','12.25',{currency:'KWD'}));
  const lines=[{...feed,price:'1.002',qty:1},{...feed,location:'SILO',price:'1.002',qty:1}];
  const pr=await command(receipt,'PR',0,{...submit,invoiceRateRef:'KWD1',lines});
  assert.deepEqual([pr.precision,pr.amount,pr.baseAmount],[3,'2.004','24.55']);
  assert.deepEqual(pr.lines.map(l=>l.baseAmount),['12.27','12.28']);
  const posted=await command(receipt,'PR',1,bill('PI',1,{lines:[{index:0,qty:1},{index:1,qty:1}]}));
  assert.equal(posted.invoices[0].baseTotal,pr.baseAmount);
  assert.equal((await state()).balances.GRNI,0);
});

test('تستخدم الموافقة العملة الأساسية وتقرأ شروط الدفع والتخصيصات عبر مسار Frappe',async t=>{
  const {staff,command,api,state}=await setup(t,'fx-order-fields');
  await staff('accountant');
  const fields=[{fieldname:'custom_zone',label:'القطاع',fieldtype:'Data',reqd:1},
    {fieldname:'custom_limit',label:'الحد',fieldtype:'Currency',default:'100.5'}];
  await command('stock-custom-fields',SO,0,{fields});
  await command('stock-approval-rule','FX',0,{action:'save',name:'مراجعة العملة',target:SO,operation:'submit',
    minAmount:100,workflow:{states:['مراجعة'],transitions:[{from:0,to:'approved',role:'accountant',action:'موافقة',
      condition:{field:'amount',operator:'gte',value:'110'},
      expression:'doc.custom_zone == "South" and doc.base_net_total > doc.custom_limit and doc.currency == "USD" and doc.conversion_rate == 3.75 and doc.payment_terms_template == "SPLIT"'}]}});
  const pending=await command(SO,'SO',0,{...order,customFields:{custom_zone:'South'}});
  assert.equal(pending.status,'pending');
  const [effect]=pending.effects;
  assert.deepEqual([effect.amount,effect.baseAmount,effect.customFields.custom_limit],['30','112.5',100.5]);
  for (const ref of ['USD1','SPLIT']) await api('void',{ref,reason:'تعديل'},400);
  await command('stock-custom-fields',SO,1,{fields:[fields[0],{...fields[1],default:105}]});
  await command('stock-approval',pending.code,1,{action:'transition',transition:0},400,'accountant');
  assert(!(await state()).stockRecords.some(r=>r.kind===SO));
});

test('تعمل حقول الفاتورة المجمّعة ومجموعها المقوّم داخل Python مرة واحدة لكل عملية',async t=>{
  const {staff,command,state}=await setup(t,'fx-group-review');
  await staff('accountant');
  const fields=[{fieldname:'custom_lot',label:'الشحنة',fieldtype:'Int',reqd:1}];
  await command('stock-custom-fields','purchase',0,{fields});
  await command('stock-approval-rule','PY',0,{action:'save',name:'فاتورة',target:receipt,operation:'bill',minAmount:'200',
    workflow:{runtime:'python',states:['مراجعة'],transitions:[{from:0,to:'approved',role:'accountant',action:'اعتماد',
      expression:'doc.custom_lot == doc.custom_fields.custom_lot == 7 and doc.grand_total == 60 and doc.base_grand_total == 225 and sum(i.base_amount for i in doc.items) == 225'}]}});
  for (const code of ['R1','R2']) await command(receipt,code,0,{...submit,invoiceRateRef:'USD1'});
  const pending=await command(receipt,'R1',1,bill('PI',3,{customFields:{custom_lot:7},
    additional:[{code:'R2',version:1,lines:[{index:0,qty:3}]}]}));
  assert.equal(pending.status,'pending');
  assert.equal(pending.effects.length,2);
  assert.equal((await state()).invoices.length,0);
  await command('stock-approval',pending.code,1,{action:'transition',transition:0},200,'accountant');
  const [invoice]=(await state()).invoices;
  assert.equal(invoice.total,22500);
  assert.equal(invoice.customFields.custom_lot,7);
});

test('تُحفظ الحقول في مسودة المحاسبة وتُراجع نسختها عند الترحيل ولا يتكرر أثر إعادة الإرسال',async t=>{
  const {command,post,state,api}=await setup(t,'fx-draft-fields');
  const fields=[{fieldname:'custom_zone',label:'القطاع',fieldtype:'Data',reqd:1}];
  await command('stock-custom-fields','sale',0,{fields});
  await post({type:'stock_receipt',ref:'IN',qty:10,amount:10,...feed});
  const event={type:'sale',ref:'INV',date,party,invoiceRateRef:'USD1',termRef:'SPLIT',
    lines:[{...line,product:'item'}],customFields:{custom_zone:'South'},customFieldVersion:1};
  const path='accounting/sales-draft';
  const saved=await api(path,{action:'save',version:0,event},201);
  assert.deepEqual(saved.customFields,event.customFields);
  await api(path,{action:'submit',originalRef:saved.ref,version:saved.version},201);
  assert.deepEqual((await state()).invoices[0].customFields,event.customFields);
  await post({...event,ref:'INV2',customFieldMeta:[{}]},400);
  const retry={...event,ref:'INV2'};
  await post(retry);
  assert.equal((await post(retry)).alreadySaved,true);
  await post({...retry,customFields:{custom_zone:'North'}},400);
  assert.equal((await state()).invoices.length,2);
});

// ERPNext purchase_invoice/test_purchase_invoice.py validates equal receipt
// rates by default and treats order-based rate suggestions independently.
test('تفصل إعدادات الشراء بين سعر الاستلام وسعر يوم الفاتورة المباشرة',async t=>{
  const {command,state}=await setup(t,'fx-rate-policy');
  const settings={expiryDays:30,allowReceiptRateChange:true,purchaseInvoiceDateRate:true};
  await command(receipt,'PR',0,{...submit,invoiceRateRef:'USD1'});
  const mismatch=bill('INV',3,{invoiceRateRef:'USD2'});
  assert.match((await command(receipt,'PR',1,mismatch,400)).error,/سعر صرف الفاتورة/);
  assert.equal((await state()).invoices.length,0);
  await command('stock-settings','settings',0,{...settings,allowReceiptRateChange:'maybe'},400);
  await command('stock-settings','settings',0,settings);
  const result=await command(receipt,'PR',1,mismatch);
  assert.equal(result.invoices[0].baseTotal,'120');
  assert.equal((await state()).balances.PN1,750);
  await command(PO,'PO',0,order);
  const direct=await command(PO,'PO',1,bill('NEW',1));
  assert.equal(direct.directInvoices[0].invoiceRateRef,'USD2');
  assert.equal(direct.invoiceRateRef,'USD1');
  await command('stock-settings','settings',1,{expiryDays:30,purchaseInvoiceDateRate:false,allowReceiptRateChange:false});
  const inherited=await command(PO,'PO',2,bill('OLD',1));
  assert.equal(inherited.directInvoices[1].invoiceRateRef,'USD1');
});

test('تتحقق الفاتورة المحاسبية المستقلة ومسودتها من عملة المستند والسعر قبل التسعير',async t=>{
  const {api,post,state}=await setup(t,'fx-accounting-quote');
  const event={date,type:'purchase',party,ref:'BUY',currency:'USD',lines:[line]};
  await post({...event,currency:'SAR',invoiceRateRef:'USD2'},400);
  await post({...event,fxRate:8},400);
  await post(event);
  assert.equal((await state()).invoices[0].foreign.rateRef,'USD2');
  const save=patch=>({action:'save',version:0,event:{...event,type:'sale',ref:'SALE',lines:[{...line,product:'item'}],...patch}});
  await api('accounting/sales-draft',save({currency:'KWD'}),400);
  const draft=await api('accounting/sales-draft',save({}),201);
  assert.equal(draft.invoiceRateRef,'USD2');
  await post(quote('SELL','4.1',{purpose:'sell'}));
  assert.equal((await post(event)).alreadySaved,true);
  await api('accounting/sales-draft',{action:'submit',originalRef:draft.ref,version:draft.version},201);
  assert.equal((await state()).invoices.find(r=>r.ref==='SALE').foreign.rateRef,'USD2');
});
