import assert from 'node:assert/strict';
import test from 'node:test';
import { salesRegister, exportSales, salesPreferences } from '../app/accounts/_components/invoices/sales-register.js';

function context(query='') {
  const first = {ref:'S1',date:'2024-12-18',party:'عميل',partyKey:'p1',side:'ar',net:10000,tax:1500,
    total:11500,paid:5000,balance:3050,returned:2300,adjusted:-1150};
  const second = {ref:'S2',date:'2025-01-01',dueDate:'2025-02-02',party:'عميل',partyKey:'p2',side:'ar',
    total:4600,net:4000,tax:600,paid:4600,balance:0,foreign:{currency:'USD',precision:2,total:1199,balance:0}};
  const adjustments = [
    {type:'sale_return',ref:'RT',date:'2025-01-02',net:2000,tax:300,total:2300,invoice:'S1'},
    {type:'credit_note',ref:'CN',date:'2025-01-03',net:1500,tax:225,total:1725,invoice:'S1'},
    {type:'debit_note',ref:'DN',date:'2025-01-04',net:500,tax:75,total:575,invoice:'S1'},
  ];
  const draft = {ref:'DR',date:'2025-01-09',lines:[],amendedFrom:'VOID'};
  const cancelled = {ref:'VOID',date:'2025-01-08',party:'ملغاة',lines:[{qty:'3',price:'22'}]};
  const state = {records:[],items:[{code:'CHK',barcode:'1234'}],
    invoices:[first,second,{...second,ref:'P1',side:'ap'}],
    events:[{type:'sale',ref:first.ref,lines:[{item:'CHK'}]}, {type:'sale',ref:second.ref,customerOrder:'WO7'},
      {type:'purchase',ref:'P1'},...adjustments],
    notes:adjustments.slice(1),returns:adjustments.slice(0,1),salesDrafts:[draft],cancelledSales:[cancelled],
    salesDeliveries:[{ref:'DEL',invoices:['S2']}],salesAssignees:[{username:'owner',name:'المالك'}],
    salesOrganization:[{ref:'S2',assignee:'owner',tags:'يومي'}]};
  return {state,tr:x=>x,view:'sales-invoices',TYPE:{},month:'2025-01',today:()=> '2025-01-30',
    sales:salesPreferences(),params:new URLSearchParams(query)};
}

test('يقتصر سجل السنة على مستندات الفترة حتى اليوم عند تغيّر السنة داخل الشهر',()=>{
  const ctx=context('period=year');
  ctx.state.professional=[{kind:'fiscal-year',from:'2025-01',to:'2025-01',startDate:'2025-01-03',endDate:'2025-01-07'}];
  ctx.today=()=> '2025-01-04';
  const report=salesRegister(ctx);
  assert.deepEqual(report.rows.map(r=>r.ref),['DN','CN']);
  assert.equal(report.totals.net,-1000);
  ctx.today=()=> '2025-01-08';
  assert.deepEqual(salesRegister(ctx).rows.map(r=>r.ref),['VOID']);
});

test('لا تغيّر ضريبة صنف جديدة إجمالي فاتورة ملغاة قديمة في سجل المبيعات',()=>{
  const ctx=context('status=cancelled');
  const [event]=ctx.state.cancelledSales;
  event.type='sale';
  Object.assign(event.lines[0],{item:'CHK',taxRate:'5'});
  ctx.state.chartOfAccounts=[{code:'213',name:'ضريبة المخرجات',accountType:'Tax'}];
  ctx.state.professional=[{kind:'item-tax-template',code:'NEW',name:'جديد',version:1,
    assignments:[{item:'CHK'}],rows:[{account:'213',rate:'15',notApplicable:false}]}];
  assert.equal(salesRegister(ctx).rows.find(r=>r.ref==='VOID').total,6930);
});

test('سجل المبيعات يحسب قيود التسوية بتاريخها ويستبعد الملغاة والمسودات والمشتريات',()=>{
  const ctx = context('period=year');
  const year = salesRegister(ctx);
  assert.deepEqual(year.rows.map(r=>r.ref),['DR','VOID','DN','CN','RT','S2']);
  assert.equal(year.rows[0].total,null);
  assert.equal(year.rows[1].successor.ref,'DR');
  assert.equal(year.rows[1].total,6600);
  assert.deepEqual(year.totals,{net:1000,tax:150,total:1150,paid:4600,balance:0,overdue:0});
  ctx.params.delete('period');
  const all = salesRegister(ctx);
  assert.equal(all.totals.total,12650);
  assert.equal(all.totals.paid+all.totals.balance,all.totals.total);
  assert.equal(all.totals.overdue,3050);
  assert.notEqual(all.customers.get('p1'),all.customers.get('p2'));
  for (const [status,ref] of Object.entries({credit:'CN',debit:'DN',return:'RT',draft:'DR',
    cancelled:'VOID',returned:'S1',overdue:'S1',partial:'S1',open:'S1',paid:'S2',delivered:'S2'})) {
    ctx.params.set('status',status);
    assert.deepEqual(salesRegister(ctx).rows.map(r=>r.ref),[ref],status);
  }
});

test('السجل يدمج مرشحات العميل والصنف والمبلغ ويصدر المحدد مع عملتي الفاتورة والشركة',()=>{
  const ctx = context('party=p1');
  Object.assign(ctx.sales,{item:'١٢٣٤',min:'115',max:'115'});
  assert.deepEqual(salesRegister(ctx).rows.map(r=>r.ref),['S1']);
  ctx.params.delete('party');
  ctx.sales = {...salesPreferences(),sort:'total',limit:2,selection:new Set(['S2'])};
  const data = salesRegister(ctx);
  assert.deepEqual(data.visible.map(r=>r.ref),['S1','VOID']);
  ctx.csv = (name,fields,rows)=>({name,fields,rows});
  const file = exportSales(ctx,data);
  assert.equal(file.rows.length,1);
  assert.equal(file.rows[0][0],'S2');
  assert.deepEqual(file.rows[0].slice(5,11),['USD',11.99,'SAR',40,6,46]);
  assert.deepEqual(file.rows[0].slice(-3),['DEL','المالك','يومي']);
  Object.assign(ctx.sales,{text:'wo٧',currency:'USD',assignee:'owner',tag:'يومي',onlyStarred:true,stars:['S2']});
  assert.deepEqual(salesRegister(ctx).rows.map(r=>r.ref),['S2']);
  ctx.sales.dueEnd = '2025-02-01';
  assert.deepEqual(salesRegister(ctx).rows,[]);
});
