import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, normalizeEvent, TYPES } from '../lib/engine.mjs';
import { prepareProfessionalEvent } from '../lib/professional-accounting.mjs';
import { draftTotals, editorLine, receiptPreview, salePrice } from '../app/accounts/_components/invoices/sales-editor.js';
import { invoicePrint } from '../app/accounts/_components/invoices/print.js';
import { suggestDueDate } from '../app/accounts/_components/ledger/forms.js';
import { templateInput } from '../app/accounts/_components/ledger/templates.js';

const start = '2026-01-01', month = '2026-01';
const line = {item:'F',location:'MAIN',qty:'2',freight:'3',taxRate:'15',...salePrice('20','7.5')};
const purchase = {type:'purchase',ref:'PI',date:'2026-01-18',party:'Feed supplier',lines:[line],
  supplierBill:'SUP-007',billDate:'2026-01-07',purchaseOrder:'PO-17',billingAddress:'<billing>',shippingAddress:'<warehouse>',
  contactName:'supplier rep',contactPhone:'555',terms:'<terms>'};
const seed = {start,mode:'demo',locations:[{code:'MAIN'}],items:[{code:'F',group:'feed',unit:'kg',name:'Feed'}],
  barns:[],professional:[]};
const view = events => ({...seed,events,...compute({...seed,events},month)});
function printed(state) {
  const E = text=>String(text).replaceAll('<','&lt;');
  return invoicePrint({month,state,TYPE:TYPES,today:()=>start,tr:String,M:String,F:String,E,
    pill:String,table:(headers,rows)=>[...headers,...rows.flat()].join(' '),list:rows=>rows.flat().join(' ')},'PI');
}

test('المشتريات تحتسب نقل البند بعد خصمه وقبل ضريبته وتحفظ بيانات المورد في الطباعة',()=>{
  const normalized = normalizeEvent(purchase);
  assert.deepEqual(normalizeEvent(normalized),normalized);
  for (const key of ['supplierBill','billDate','purchaseOrder','contactName','contactPhone','terms','billingAddress','shippingAddress'])
    assert.equal(normalized[key],purchase[key]);
  const state = view([purchase]);
  const [bill] = state.invoices;
  assert.deepEqual([bill.net,bill.tax,bill.total,bill.dueDate],[4000,600,4600,purchase.billDate]);
  const row = editorLine(bill.lines[0],1,state);
  assert.deepEqual([row.values.price,row.values.discountRate,row.values.freight],['20','7.5','3']);
  const draft = draftTotals(state,purchase);
  assert.deepEqual([draft.net,draft.tax,draft.total],[bill.net,bill.tax,bill.total]);
  const html = printed(state);
  for (const label of ['SUP-007','2026-01-07','PO-17','555','&lt;billing>','&lt;warehouse>','&lt;terms>',
    'السعر قبل الخصم','18.5','7.5','النقل']) assert(html.includes(label),label);
  assert.doesNotMatch(html,/<billing>|<terms>|<warehouse>/);
  const single = {...purchase,lines:undefined,...line};
  assert.equal(normalizeEvent(single).discountRate,'7.5');
  assert.match(printed(view([single])),/السعر قبل الخصم/);
  assert.throws(()=>normalizeEvent({...single,price:'20'}),/الخصم/);
  const free = view([{...single,price:'0',discountRate:undefined,listRate:undefined,freight:'0'}]);
  assert.equal(free.invoices.length,0);
  assert.match(printed(free),/مجانية/);
  assert.throws(()=>normalizeEvent({...purchase,listRate:'20',discountRate:'10'}));
  for (const patch of [{supplierBill:'x'.repeat(81)},{billDate:'2026-02-30'},{dueDate:'2026-01-06'},
    {lines:[{...line,price:'20'}]},{lines:[{...line,discountRate:'100'}]}])
    assert.throws(()=>normalizeEvent({...purchase,...patch}));
});

test('أجل المورد يبدأ من تاريخ فاتورته وتبقى حركة المخزون بتاريخ الترحيل',()=>{
  const term = normalizeEvent({type:'payment_term',ref:'TERM',date:start,name:'Split',installments:[
    {days:1,percent:'25'},{days:7,percent:'75'}]});
  const data = {...seed,events:[term]};
  const {event} = prepareProfessionalEvent({...purchase,termRef:term.ref},data);
  assert.equal(event.dueDate,'2026-01-14');
  const state = view([term,event]);
  const [bill] = state.invoices;
  assert.equal(bill.dueDate,'2026-01-14');
  assert.equal(bill.date,'2026-01-18');
  const html = printed(state);
  assert.match(html,/2026-01-08/);
  assert.match(html,/2026-01-14/);
  assert.throws(()=>view([term,{...event,dueDate:'2026-01-19'}]));
  const elements = {date:{value:purchase.date},billDate:{value:purchase.billDate},
    termRef:{value:term.ref},dueDate:{dataset:{}}};
  const form = {dataset:{type:'purchase'},elements};
  suggestDueDate(form,{},[term]);
  assert.equal(elements.dueDate.value,'2026-01-14');
  elements.billDate.value = '2026-01-11';
  templateInput({name:'billDate',form},state);
  assert.equal(elements.dueDate.value,'2026-01-18');
  elements.billDate.value = '';
  templateInput({name:'billDate',form},state);
  assert.equal(elements.dueDate.value,'2026-01-25');
});

test('معاينة المسودة الأجنبية والسداد الجزئي تحفظ دقة عملة المورد وكلفة الشحن',()=>{
  const wallet = {type:'fx_account',date:start,ref:'USD',currency:'USD',precision:2,fxName:'Dollar'};
  const rate = {type:'fx_rate',date:start,ref:'Q',currency:'USD',purpose:'market',fxRate:'3.75'};
  const invoice = {...purchase,invoiceRateRef:'Q',lines:[line,{...line,qty:'1',freight:'0.17'}]};
  const state = view([wallet,rate,invoice]);
  const [bill] = state.invoices;
  const preview = draftTotals(state,invoice);
  assert.deepEqual([preview.bookNet,preview.bookTax,preview.total],[bill.net,bill.tax,bill.foreign.total]);
  const partial = receiptPreview(preview,rate,2,'10','ap');
  assert.equal(partial.balance,bill.foreign.total-1000);
  assert.equal(partial.cash,3750);
  for (const freight of ['1.001','-1','5e1']) assert.equal(draftTotals(state,{...invoice,lines:[{...line,freight}]}),null);
});

test('قالب ضريبة البند يتقيد بنوع الفاتورة وتاريخ الترحيل ونسبة الضريبة',()=>{
  const vat = {type:'tax_template',ref:'VAT',date:start,name:'Standard',appliesTo:'purchase',percent:'15'};
  const reduced = {...vat,ref:'LOW',name:'Reduced',percent:'5'};
  const bill = {...purchase,lines:[{...line,taxTemplate:'VAT'},{...line,taxTemplate:'LOW',taxRate:'5'}]};
  const state = view([vat,reduced,bill]);
  const [posted] = state.invoices;
  assert.deepEqual(posted.lines.map(row=>[row.taxTemplate,row.tax]),[['VAT',600],['LOW',200]]);
  assert.equal(editorLine(posted.lines[1],2,state).values.taxTemplate,'LOW');
  for (const changed of [{appliesTo:'sale'},{date:'2026-01-28'},{percent:'10'}])
    assert.throws(()=>view([{...vat,...changed},reduced,bill]));
  assert.throws(()=>view([reduced,bill]));
});
