import assert from 'node:assert/strict';
import test from 'node:test';
import { salesPreferences, salesRegister, exportSales } from '../app/accounts/_components/invoices/sales-register.js';
import { proposedMatches, matchableAdvances, priceMatches } from '../app/accounts/_components/parties/matching.js';
import { distributeFreight } from '../app/accounts/_components/invoices/purchase-freight.js';

test('توزيع نقل المشتريات يحفظ أصغر وحدة من عملة الفاتورة عند التقريب وبعد الخصم',()=>{
  const lines = [{qty:'2',price:'20',discountRate:'25'},{qty:'1',price:'10'}];
  assert.deepEqual(distributeFreight(lines,'4.00',2,'value'),[300,100]);
  assert.deepEqual(distributeFreight(lines,'4.00',2,'qty'),[267,133]);
  assert.equal(distributeFreight(lines,'1.001',2,'qty'),null);
  assert.equal(distributeFreight([{qty:'',price:'20'}],'4',2,'value'),null);
  const many = Array.from({length:50},()=>({qty:'0.001',price:'0.0001'}));
  const shares = distributeFreight(many,'1.001',3,'value');
  assert.equal(shares.reduce((sum,share)=>sum+share,0),1001);
});

function purchaseContext() {
  const common = {date:'2026-01-02',dueDate:'2026-01-15',side:'ap',party:'المورد',balance:25000,total:25000,paid:0};
  const state = {mode:'live',baseCurrency:'KWD',month:'2026-02',records:[],
    events:[{ref:'P',type:'purchase',supplierBill:'INV-91',billDate:'2026-01-01',purchaseOrder:'ORD-7'},
      {ref:'P2',type:'purchase'},{ref:'S',type:'sale'}],
    invoices:[{...common,ref:'P'},{...common,ref:'P2'},{...common,ref:'S',side:'ar'}],
    purchaseHolds:[{invoice:'P',releaseDate:'2026-02-03',reason:'مراجعة النقل'},{invoice:'P2'}],
    purchaseReceipts:[{ref:'PR',invoices:['P']}],
    purchaseOrganization:[{ref:'P',tags:'مراجعة'}],salesOrganization:[{ref:'S',tags:'بيع'}],
    collections:{advances:[{ref:'A',side:'ap',party:common.party,date:'2026-01-01',balance:32000}]}};
  return {tr:s=>s,TYPE:{},today:()=> '2026-02-02',month:state.month,view:'purchase-invoices',
    state,params:new URLSearchParams(),sales:salesPreferences(true)};
}

test('تبقى المديونية بالدفاتر أثناء التعليق، وتتاح المطابقة في تاريخ رفعه وحده',()=>{
  const ctx = purchaseContext();
  const {state} = ctx;
  ctx.params.set('status','hold');
  const report = salesRegister(ctx);
  assert.equal(report.totals.balance,50000);
  assert.equal(report.totals.overdue,50000);
  assert.deepEqual(report.rows.map(r=>r.badge),['hold','temporary']);
  assert.deepEqual(proposedMatches(state,false,ctx.today()),[]);
  assert.equal(matchableAdvances(state,ctx.today()).size,0);
  const release = state.purchaseHolds[0].releaseDate;
  const proposals = proposedMatches(state,false,release);
  assert.deepEqual(proposals.map(p=>p.invoice),['P']);
  assert.equal(priceMatches(state,proposals,ctx.today()),null);
  assert.equal(priceMatches(state,proposals,release).value,25000);
  ctx.today = ()=>release;
  assert.deepEqual(salesRegister(ctx).rows.map(r=>r.ref),['P2']);
  ctx.params.set('status','overdue');
  assert.equal(salesRegister(ctx).rows.find(r=>r.ref==='P').badge,'overdue');
});

test('يحترم سجل الشراء رقم المورد وأمر الشراء ويفصل وسوم المبيعات عند التصدير',()=>{
  const ctx = purchaseContext();
  Object.assign(ctx.sales,{bill:'inv-٩١',order:'ord-٧',min:'25',max:'25',tag:'مراجعة'});
  const report = salesRegister(ctx);
  assert.deepEqual(report.rows.map(r=>r.ref),['P']);
  ctx.csv = (view,keys,rows)=>({view,row:Object.fromEntries(keys.map((k,i)=>[k,rows[0][i]]))});
  const result = exportSales(ctx,report);
  assert.equal(result.view,'purchase-invoices');
  assert.equal(result.row['المورد'],'المورد');
  assert.equal(result.row['رقم فاتورة المورد'],'INV-91');
  assert.equal(result.row['سبب التعليق'],'مراجعة النقل');
  assert.equal(result.row['إشعار الاستلام'],'PR');
  assert.equal(result.row['الباقي'],25);
});
