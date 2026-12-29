import assert from 'node:assert/strict';
import test from 'node:test';
import { chart, FarmError, normalizeEvent } from '../lib/engine.mjs';
import {
  checkDefinitionRemoval, prepareProfessionalEvent, professionalRecord, snapshotProfessional,
} from '../lib/professional-accounting.mjs';
import { validatePurchaseTaxTemplate } from '../lib/sales-tax-templates.mjs';
import { purchaseTaxAccounts, salesTaxAccounts } from '../public/sales-tax-accounts.js';
import { purchaseTemplates } from '../public/sales-tax-templates.js';
import { isolate } from './fixtures/isolate.mjs';

const kind = 'purchase-tax-template';
const sales = 'sales-tax-template';
const date = '2025-01-01';
const vat = {chargeType:'On Net Total',account:'113',rate:'15',description:'ضريبة المدخلات'};
const freight = {chargeType:'Actual',account:'519',amount:'4.125',description:'شحن',category:'Valuation and Total'};
const values = {date,name:'ضريبة',taxCategory:'Local',rows:[vat]};
const line = {item:'F01',location:'MAIN',qty:'1',price:'50'};
const create = (data,code,rows) => professionalRecord({kind,code,version:0,values:{...values,rows}},data).record;

test('يفصل حساب المدخلات عن المخرجات ويراجع فئة الرسوم والتقييم والخصم', () => {
  const data = {events:[],professional:[],customAccounts:[
    {code:'213',accountType:'Tax'},{code:'113',accountType:'Tax'},
    {code:'5500',accountType:'Expenses Included In Valuation'},{code:'5501',accountType:'Income Account'},
    {code:'5502',accountType:'Tax',taxRate:'12.50'}, {code:'5503',accountType:'Chargeable'},
    {code:'5504',isGroup:true,disabled:true},{code:'5505',parent:'5504',accountType:'Tax'},
  ]};
  const accounts = chart(data.customAccounts);
  const allowed = purchaseTaxAccounts(accounts).map(row => row.code);
  for (const code of ['113','406','519','5500','5501','5502','5503']) assert(allowed.includes(code));
  for (const code of ['111','213','5504','5505']) assert(!allowed.includes(code));
  assert(!salesTaxAccounts(accounts).some(row => row.code === '113'));
  const rows = [vat,{...freight,account:'5500'},{...vat,account:'5502',rate:''},
    {...freight,category:'Valuation',allocateFullAmountToStockItems:false},
    {...vat,addDeductTax:'Deduct',category:'Total'},
    {...freight,addDeductTax:'Deduct'}]; // ERPNext accepts a deduction on combined rows.
  const record = create(data,'P',rows);
  assert.deepEqual(record.rows.map(row => row.allocateFullAmountToStockItems),[false,true,false,false,false,true]);
  assert.deepEqual([record.rows[0].category,record.rows[0].addDeductTax],['Total','Add']);
  assert.equal(record.rows[2].rate,'12.50');
  assert.deepEqual(validatePurchaseTaxTemplate(record,data,date),record.rows);
  for (const change of [{category:'Unknown'}, {addDeductTax:'Other'}, {account:'213'}, {account:'5505'},
    {category:'Valuation',addDeductTax:'Deduct'}, {category:'Valuation',includedInPrintRate:true},
    {category:'Valuation',includedInPaidAmount:true}, {allocateFullAmountToStockItems:true},
    {allocateFullAmountToStockItems:'0'}, {isTax:false}, {rowId:2}])
    assert.throws(() => create(data,'P',[{...vat,...change}]),FarmError,JSON.stringify(change));
  assert.throws(() => validatePurchaseTaxTemplate({...record,kind:sales},data,date),FarmError);
  data.customAccounts[2].disabled = true;
  assert.throws(() => validatePurchaseTaxTemplate(record,data,date),FarmError);
});

test('يجمّد قالب الشراء المشترك مرة واحدة مع نسب توزيع مركز الشحن ويستعيد المدخلات عند التكرار', () => {
  const data = {
    start:date,items:[],customAccounts:[{code:'5502',accountType:'Tax'}],
    professional:[{kind:'allocation',source:'CC',from:date,targets:[{center:'A',bps:10000}]}],
    events:[{type:'cost_center',date,ref:'CC'},{type:'cost_center',date,ref:'A'}],
  };
  const template = create(data,'PUR',[vat,{...freight,center:'CC',amount:'3'}, {...vat,account:'5502'}]);
  data.professional.push(template);
  const raw = {type:'purchase',date,ref:'INV',party:'مورد',taxTemplate:'PUR',
    lines:[line,line,{...line,taxTemplate:'PUR'}],postedPurchaseTax:[{code:'PUR',rows:[]}]};
  const {event,defaulted} = prepareProfessionalEvent(raw,data);
  const stored = normalizeEvent(event);
  snapshotProfessional(stored,data,defaulted);
  assert.deepEqual(stored.lines.map(row => row.taxTemplate),['PUR','PUR','PUR']);
  assert.equal(stored.postedSalesTax,undefined);
  assert.equal(stored.postedPurchaseTax.length,1);
  const [snapshot] = stored.postedPurchaseTax;
  assert.equal(snapshot.kind,kind);
  assert.deepEqual(snapshot.rows.map(r => r.isTax),[true,false,true]);
  assert.deepEqual(snapshot.rows[1].centerAllocation,[{center:'A',bps:10000}]);
  data.events.push(stored);
  data.professional[0].disabled = true;
  template.rows = [vat];
  template.disabled = true;
  assert.equal(snapshot.rows.length,3);
  assert.deepEqual(normalizeEvent(prepareProfessionalEvent(raw,data,stored).event),normalizeEvent(stored));
  assert.throws(() => snapshotProfessional({type:'sale',date,taxTemplate:'PUR'},data),FarmError);
  for (const center of data.events.slice(0,2)) assert.throws(() => checkDefinitionRemoval(data,center),FarmError);
  assert.throws(() => professionalRecord({kind,code:'PUR',version:1,values:{deleted:true}},data),FarmError);
});

test('يعزل افتراضي المشتريات وفئاته عن المبيعات ويحمي المسودات والقوالب القديمة والمراجع', async t => {
  await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  let cookie = '';
  async function api(path,body,status=200) {
    const response = await handle(new Request(origin+'/api/'+path,{
      method:body ? 'POST' : 'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const result = await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(result).slice(0,260));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  cookie = await api('register',{tenant:'purchase-tax',username:'owner',name:'مالك',farmName:'بيّاض',
    email:'purchase-tax@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{start:date,name:'بيّاض'});
  const save = (code,values,version=0,status=200,type=kind) =>
    api('accounting/professional',{kind:type,code,version,values},status);
  const state = () => api('state?month=2025-01');
  const sale = {...values,isDefault:true,rows:[{...vat,account:'213'}]};
  await save('SELL',sale,0,200,sales);
  await save('SELL',values,0,400);
  await save('P',{...values,isDefault:true});
  await save('P',sale,0,400,sales);
  await save('OTHER',{...values,name:'ضريبة أخرى',taxCategory:'local'},0,400);
  await save('OTHER',{...values,name:'ضريبة أخرى',taxCategory:'Second',isDefault:true});
  const current = await state();
  const record = code => current.professional.find(t => t.code === code);
  assert.equal(record('SELL').isDefault,true);
  assert.equal(record('SELL').version,1);
  assert.equal(record('P').isDefault,false);
  assert.equal(record('P').version,2);
  assert.equal(record('OTHER').isDefault,true);
  await save('P',values,1,409);
  const legacy = {date,type:'tax_template',appliesTo:'purchase',ref:'ضريبة / 1',percent:'5',name:'قديمة'};
  await api('event',{event:{...legacy,ref:'P'}},400);
  await api('event',{event:legacy},201);
  await save(legacy.ref,{...values,name:'تعديل',taxCategory:''});
  const revised = await state();
  assert.equal(purchaseTemplates(revised).find(t => t.code === legacy.ref).rows[0].rate,'15');
  assert.equal(revised.events.find(t => t.ref === legacy.ref).percent,'5.00');
  const draft = await api('accounting/purchase-draft',{action:'save',version:0,
    event:{type:'purchase',ref:'D',date,taxTemplate:legacy.ref,lines:[line]}},201);
  assert.equal(draft.lines[0].taxTemplate,legacy.ref);
  await save(legacy.ref,{deleted:true},1,400);
  await api('accounting/purchase-draft',{action:'delete',originalRef:draft.ref,version:draft.version});
  await save(legacy.ref,{deleted:true},1);
  assert(!purchaseTemplates(await state()).some(t => t.code===legacy.ref));
  await save('PURCHASE-WRONG',{...values,taxCategory:'',name:'غير متاح',rows:sale.rows},0,400);

  const purchase = {type:'purchase',date,ref:'PO',party:'مورّد',taxTemplate:'OTHER',lines:[line,line],
    postedPurchaseTax:[{code:'OTHER',rows:[]}]};
  await api('event',{event:{...purchase,taxTemplate:'SELL'}},400);
  await api('event',{event:purchase},201);
  const old = await state();
  const posted = old.events.find(e => e.ref === purchase.ref);
  assert.equal(posted.postedPurchaseTax[0].rows[0].isTax,true);
  assert.equal(posted.postedPurchaseTax[0].rows[0].rate,'15');
  assert.equal(old.invoices.find(i => i.ref === purchase.ref).total,11500);
  const pending = await api('accounting/purchase-draft',{action:'save',version:0,
    event:{...purchase,ref:'PENDING',taxRevision:kind+'/OTHER/1',
      lines:[{...line,taxRate:'15'},{...line,taxTemplate:'P'}]}},201);
  assert(!pending.postedPurchaseTax);
  assert.deepEqual(pending.lines.map(row => [row.taxTemplate,row.taxRevision]),
    [['OTHER',kind+'/OTHER/1'],['P',undefined]]);
  await save('OTHER',{...values,taxCategory:'Second',name:'تعديل النسبة',rows:[{...vat,rate:'5'}]},1);
  assert.equal((await api('event',{event:purchase},201)).alreadySaved,true);
  const submit = {action:'submit',originalRef:pending.ref,version:pending.version};
  await api('accounting/purchase-draft',submit,400);
  assert.equal((await state()).purchaseDrafts[0].version,pending.version);
  assert.deepEqual((await state()).balances,old.balances);
  await save('OTHER',{deleted:true},2,400);
  await api('accounting/purchase-draft',{...submit,event:{...pending,
    lines:[{...line,taxTemplate:'OTHER',taxRate:'5',taxRevision:kind+'/OTHER/2'},pending.lines[1]]}},201);
  assert.equal((await state()).invoices.find(i => i.ref === 'PENDING').total,11000);
  await api('event',{event:{...purchase,ref:'PO-2'}},201);
  assert.equal((await state()).invoices.find(i => i.ref === 'PO-2').total,10500);

  // A backdated note must not shift a cent between VAT and a matching
  // discount even when the net and total of the old note would not change.
  await save('MIX',{...values,name:'بنود متقابلة',taxCategory:'',
    rows:[vat,{...vat,account:'406',addDeductTax:'Deduct',description:'خصم'}]});
  await api('event',{event:{type:'purchase',date,ref:'MIX-1',party:'مورّد',taxTemplate:'MIX',...line,qty:'2'}},201);
  const note={type:'credit_note',ref:'CN',date:'2025-01-05',invoice:'MIX-1',amount:'0.10',note:'تعديل'};
  await api('event',{event:note},201);
  assert.deepEqual((await state()).events.find(e=>e.ref==='CN').postedNote.charges,[2,2]);
  await api('event',{event:{...note,date:'2025-01-04',ref:'CN-BEFORE',amount:'0.04'}},400);
  assert.equal((await state()).events.some(e=>e.ref==='CN-BEFORE'),false);
});
