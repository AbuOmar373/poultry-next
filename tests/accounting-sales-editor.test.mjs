import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, normalizeEvent, TYPES } from '../lib/engine.mjs';
import { discountedRate } from '../public/sales-discount.js';
import { draftTotals, editorLine, receiptPreview, salePrice } from '../app/accounts/_components/invoices/sales-editor.js';
import { invoicePrint } from '../app/accounts/_components/invoices/print.js';
import { payload } from '../app/accounts/_components/invoices/lines.js';

const start = '2026-01-01', month = start.slice(0,7);
const stock = {item:'F',location:'MAIN',qty:'1',product:'item',taxRate:'15'};
const purchase = {type:'purchase',ref:'PO',date:start,party:'Supplier',item:'F',location:'MAIN',qty:'10',price:'2'};
const sale = {type:'sale',ref:'SI',date:start,party:'Customer',contactName:'<test>',terms:'<paid>',
  customerOrder:'ORDER-11',shippingAddress:'Town',lines:[
    {...stock,...salePrice('10.75','12.5')},{...stock,...salePrice('4.9','20')},
  ]};
const state = events => {
  const seed = {mode:'live',start,events:[purchase,...events],barns:[],locations:[{code:'MAIN'}],
    items:[{code:'F',group:'feed',name:'Feed',unit:'kg'}]};
  return {...seed,...compute(seed,month)};
};
function print(data,ref) {
  const E = text=>String(text).replaceAll('<','&lt;');
  return invoicePrint({month,state:data,TYPE:TYPES,today:()=>start,tr:String,M:String,F:String,E,
    pill:String,table:(headers,rows)=>[...headers,...rows.flat()].join(' '),list:rows=>rows.flat().join(' ')},ref);
}

test('A discount rounds the unit rate to four decimals before quantity, grouped tax and currency conversion',()=>{
  assert.equal(discountedRate('0.0001','50'),'0.0001');
  assert.equal(discountedRate('12.3456','12.5'),'10.8024');
  assert.equal(discountedRate('100000000','0'),'100000000');
  for (const [rate,percent] of [['2','100.01'],['2','0.001'],['2.12345','10'],['1','-2'],['','10'],['1e2','5']])
    assert.equal(discountedRate(rate,percent),undefined);
  assert.deepEqual(salePrice('18.00','12.5'),{listRate:'18.00',discountRate:'12.5',price:'15.75'});
  const preview = draftTotals({},sale);
  const actual = state([sale]).invoices.find(i=>i.ref==='SI');
  assert.deepEqual([preview.net,preview.tax,preview.total],[actual.net,actual.tax,actual.total]);
  const wrong = {...sale,lines:[{...sale.lines[0],price:'4.00'}]};
  assert.throws(()=>normalizeEvent(wrong),/الخصم/);
  const html = print(state([sale]),'SI');
  for (const text of ['ORDER-11','Town','&lt;test>','&lt;paid>','10.75','12.5','السعر قبل الخصم'])
    assert(html.includes(text),text);
  assert.doesNotMatch(html,/<test>|<paid>/);
});

test('Incomplete drafts stay unpriced, while foreign previews retain invoice and base precision',()=>{
  for (const row of [{qty:'',price:'1'},{qty:'2'},{qty:'1',price:'2',taxRate:'101'},
    ...['-1','0','1.0001','1e4','NaN','999999999999999999'].map(qty=>({qty,price:'1'}))])
    assert.equal(draftTotals({},{lines:[row]}),null);
  const fx = {rates:[{ref:'Q',date:start,currency:'USD',fxRate:'0.4'}],accounts:[{currency:'USD',precision:2}]};
  const data = {baseCurrency:'KWD',fx};
  const input = {...sale,invoiceRateRef:'Q',lines:[{...stock,...salePrice('1.00','10')}]};
  const preview = draftTotals(data,input);
  assert.deepEqual([preview.net,preview.tax,preview.total,preview.bookNet,preview.bookTax],[90,14,104,360,56]);
  assert.equal(preview.currency,'USD');
  assert.equal(draftTotals(data,{...input,date:'2025-12-31'}),null);
  assert.equal(draftTotals(data,{...input,invoiceRateRef:'missing'}),null);
});

test('Restoring a sales line preserves its original rate, unit snapshot and row dimensions',()=>{
  const row = editorLine({...sale.lines[0],book:'B',center:'C',dimensions:{P:'North'},unitCode:'KG',expectedFactor:'1'},3,
    {items:[{code:'F',unit:'kg'}]});
  assert.equal(row.unit.code,'KG');
  assert.equal(row.unit.factor,'1');
  assert.equal(row.values.price,'10.75');
  assert.equal(row.values.discountRate,'12.5');
  assert.equal(row.values['row-3-book'],'B');
  assert.equal(row.values['row-3-center'],'C');
  assert.equal(row.values['row-3-dimension-P'],'North');
});

function invoiceRow({values,unit,product,packaging},code,linked,draft=false) {
  const controls = ['flock','item','location','qty','price','taxRate']
    .map(key=>({name:key+'_1',value:values[key],disabled:key==='flock' && !linked,dataset:{}}));
  controls.push({name:'uom_1',value:unit.unit,selectedIndex:1,selectedOptions:[{conversion:{...unit,code}}]});
  const slot = packaging && {querySelectorAll:()=>Object.entries(packaging)
    .map(([packagingField,value])=>({dataset:{packagingField},value}))};
  const row = {dataset:{invoiceRow:'1',product},querySelectorAll:()=>controls,
    querySelector:selector=>selector==='[data-line-packaging]' ? slot : null};
  const form = {id:'acc-lines-sale',dataset:{type:'sale'},elements:{dueDate:{dataset:{}}},querySelectorAll:()=>[row]};
  if (draft) form.dataset.savingDraft='yes';
  return payload(form,sale)[1].event.lines[0];
}

test('Copied flock sales preserve the chosen egg unit without becoming warehouse movements',()=>{
  const data = {items:[{code:'E',unit:'Each',salesUom:'Carton',linkedToFlock:true,flockProduct:'eggs'}]};
  const posted = {product:'eggs',flock:'A',eggItem:'E',eggUom:'Tray',pack:'24',qty:'1.5',price:'10',taxRate:'0'};
  const row = editorLine(posted,1,data);
  assert.equal(row.values.item,'E');
  assert.equal(row.unit.unit,'Tray');
  assert.equal(row.unit.factor,'24');
  const expected = {product:'eggs',flock:'A',eggItem:'E',eggUom:'Tray',expectedFactor:'24',qty:'1.5',price:'10',taxRate:'0'};
  assert.deepEqual(invoiceRow(row,'tray',true),expected);
  const draft = invoiceRow(row,'tray',true,true);
  assert.deepEqual(draft,{...expected,unitCode:'tray'});
  const reopened = editorLine(draft,1,data);
  assert.equal(reopened.values.item,'E');
  assert.deepEqual(reopened.unit,{...row.unit,code:'tray'});
});

test('Manure uses the chosen conversion and only linked warehouse products carry a flock',()=>{
  const data = {items:[{code:'M',unit:'kg',linkedToFlock:true,flockProduct:'manure'},{code:'F',unit:'kg'}]};
  const base = {flock:'A',qty:'2',price:'18',taxRate:'0',uom:'Bag'};
  const manure = {...base,product:'manure',manureItem:'M'};
  const row = editorLine({...manure,factor:'25'},1,data);
  assert.equal(row.values.item,'M');
  const draft = invoiceRow(row,'bag',true,true);
  assert.deepEqual(draft,{...manure,expectedFactor:'25',unitCode:'bag'});
  assert.deepEqual(invoiceRow(editorLine(draft,1,data),'bag',true),{...manure,expectedFactor:'25'});
  const warehouse = {...base,item:'F',product:'item',location:'MAIN',expectedFactor:'20'};
  const stockRow = editorLine(warehouse,1,data);
  assert.deepEqual(invoiceRow(stockRow,'bag',true),warehouse);
  assert.equal(invoiceRow(stockRow,'bag',false).flock,undefined);
});

test('Packaging selections survive draft and copy without reusing posted stock quantities',()=>{
  const data = {items:[{code:'E',unit:'Each',linkedToFlock:true,flockProduct:'eggs'}]};
  const packaging = {location:'STORE',trayItem:'TRAY',cartonItem:'CARTON'};
  const line = {product:'eggs',flock:'A',eggItem:'E',eggUom:'Box',qty:'2',price:'35',taxRate:'0',packaging};
  const row = editorLine({...line,pack:'96',postedPackaging:[{item:'TRAY',location:'STORE',qty:'16'}]},1,data);
  const draft = invoiceRow(row,'box',true,true);
  assert.deepEqual(draft,{...line,unitCode:'box',expectedFactor:'96'});
  assert.deepEqual(invoiceRow(editorLine(draft,1,data),'box',true),{...line,expectedFactor:'96'});
  assert.deepEqual(draftTotals(data,{lines:[line]}),draftTotals(data,{lines:[{...line,packaging:undefined}]}));
});

test('Copying a legacy flock line without an item requires a fresh product choice',()=>{
  for (const product of ['eggs','manure']) {
    const row = editorLine({product,flock:'A',pack:'12'},1,{items:[{code:'F',unit:'kg'}]});
    assert.equal(row.values.item,'');
    assert.equal(row.unit,undefined);
  }
});

test('Payment preview checks precision, caps collection and preserves the ledger allocation for FX',()=>{
  const totals = {total:4255,bookNet:13875,bookTax:2081};
  assert.deepEqual(receiptPreview(totals,null,2,'12.55'),{cash:1255,balance:3000});
  assert.deepEqual(receiptPreview(totals,null,3,'4.255'),{cash:4255,balance:0});
  const quote = {fxRate:'3.75'};
  assert.deepEqual(receiptPreview(totals,quote,2,'42.55'),{cash:15956,balance:0});
  assert.deepEqual(receiptPreview(totals,quote,2,'12.55'),{cash:4706,balance:3000});
  for (const invalid of ['','0','-1','42.56','1.001','1e2'])
    assert.equal(receiptPreview(totals,quote,2,invalid),null);
  assert.equal(receiptPreview(null,quote,2,'0.01'),null);
  assert.equal(receiptPreview({total:2,bookNet:1,bookTax:0},{fxRate:'0.5'},2,'0.01'),null);
});

test('Stock-only free sales can be printed without fabricating an open receivable',()=>{
  const free = {type:'sale',ref:'FREE',date:start,party:'Buyer',...stock,price:'0'};
  const data = state([free]);
  assert(!data.invoices.some(row=>row.ref===free.ref));
  assert.match(print(data,free.ref),/مجانية/);
  assert.equal(print(data,'UNPOSTED'),'');
});
