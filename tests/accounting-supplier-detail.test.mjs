import assert from 'node:assert/strict';
import test from 'node:test';
import {compute} from '../lib/engine.mjs';
import {ledgerPostings} from '../app/accounts/_components/reports/gl-report.js';
import {customerLedger} from '../app/accounts/_components/parties/customer-ledger.js';
import {customerDetail,customerDetailCSV} from '../app/accounts/_components/parties/customer-detail.js';
import {customerOpenItems,customerOpenCSV,customerAgeing} from '../app/accounts/_components/parties/customer-open-items.js';
import {receivableReport} from '../app/accounts/_components/parties/receivable-report.js';
import {activePurchaseHolds} from '../app/accounts/_components/parties/matching.js';

const from='2025-01-01',to='2025-01-31';
const state={accounts:{211:['الموردون'],212:['الأجور'],AD1:['دفعات مقدمة']}};
const tr=String;
const report={payable:true,partyType:'supplier',base:'KWD',from,to,limit:to,flags:new Set(),
  gl:{glFrom:from,glTo:to,book:'BK'},invoiceMap:new Map([['PO',{balance:502}]])};
const line=(ref,account,value,meta={})=>({
  ref,account,date:'2025-01-15',debit:Math.max(-value,0),credit:Math.max(value,0),linked:true,against:[],
  meta:{partyType:'supplier',party:'Farm',partyKey:'k1',voucherCode:'purchase',voucherType:'شراء',voucherRef:ref,
    transactionCurrency:'USD',transactionPrecision:2,transactionDebit:value<0?100:0,transactionCredit:value>0?100:0,
    rate:0.301,...meta},
});
const E=x=>String(x).replaceAll('<','&lt;');
const ctx={state,tr,E,F:(n,d)=>n.toFixed(d),refText:E,btn:(title,action)=>action+' '+E(title),
  link:(view,title)=>E(title),table:(heads,rows,{total=[]})=>[...heads,...rows.flat(),...total].join(' ')};
function values({heads,rows}) {
  assert.equal(new Set(heads).size,heads.length);
  return rows.map(cells=>{
    assert.equal(cells.length,heads.length);
    assert.ok(cells.every(cell=>cell!==undefined && (typeof cell!=='number' || Number.isFinite(cell))));
    return Object.fromEntries(heads.map((key,i)=>[key,cells[i]]));
  });
}

test('يعرض كشف المورد الالتزام موجبًا والدفعة المقدمة سالبة ويحافظ على اتجاه طرفي كل قيد',()=>{
  const entries=[
    {...line('OLD','211',2000),date:'2024-12-30'},
    line('ADV','AD1',-3000,{voucherCode:'advance'}),
    line('PO','211',301,{billNo:'SUP-8',billDate:'2025-01-09'}),
    line('P','211',-100,{voucherCode:'pay',voucherType:'سداد',againstVoucher:'PO',
      referenceNo:'CHECK-1',referenceDate:'2025-01-10'}),
  ];
  const {rows}=customerLedger(state,entries,report);
  const saved=structuredClone(rows);
  const csv=groupBy=>values(customerDetailCSV(ctx,{...report,groupBy},rows));
  const details=csv('none');
  assert.deepEqual(details.map(r=>r['الرصيد']),[2,-1,-0.699,-0.799,-2.799,-0.799]);
  assert.deepEqual(details.map(r=>[r['مدين'],r['دائن']]),[[0,2],[3,0],[0,0.301],[0.1,0],[3.1,0.301],[0.799,0]]);
  assert.equal(details[2]['رقم فاتورة المورد'],'SUP-8');
  assert.equal(details[2]['تاريخ فاتورة المورد'],'2025-01-09');
  assert.equal(details[3]['رقم الشيك أو المرجع'],'CHECK-1');
  assert.equal(details[3]['تاريخ المرجع'],'2025-01-10');
  const account=csv('account');
  assert.deepEqual(account.filter(r=>r['نوع الحركة']==='رصيد ختامي').map(r=>r['الرصيد']),[2.201,-3,-0.799]);
  assert.equal(account.find(r=>r['المرجع']==='P')['الرصيد'],2.201);
  assert.deepEqual(csv('voucher').filter(r=>r['نوع الحركة']==='إجمالي المجموعة').map(r=>r['الرصيد']),[-3,-0.1,0.301]);
  assert.deepEqual(rows,saved);
});

test('توحيد سندات المورد يعرض الصافي بعملتين ويمنع السداد عند الإيقاف أو عرض فترة سابقة',()=>{
  const entries=[line('PO','211',301,{remarks:'<note>'}),line('PO','211',301),line('PO','211',-301)];
  const {rows}=customerLedger(state,entries,report);
  const f={...report,groupBy:'consolidated',flags:new Set(['net','transaction','remarks'])};
  const data=values(customerDetailCSV(ctx,f,rows));
  assert.equal(data.length,4);
  const [open,purchase,total,close]=data;
  assert.equal(open['الرصيد'],0);
  assert.equal(purchase['دائن بعملة المعاملة'],1);
  assert.equal(purchase['مدين بعملة المعاملة'],0);
  assert.equal(total['دائن'],0.301);
  assert.equal(close['الرصيد'],0.301);
  const render=overrides=>customerDetail(ctx,{...f,...overrides},rows[0]);
  const view=render({});
  assert.match(view,/settle سداد/);
  assert.match(view,/&lt;note>/);
  assert.doesNotMatch(view,/<note>|undefined|NaN|قبض/);
  assert.equal(view.match(/acc-invoice/g)?.length,1);
  const held=render({holds:new Map([['PO',{reason:'تعليق'}]])});
  assert.doesNotMatch(held,/settle/);
  assert.match(held,/موقوفة السداد/);
  assert.doesNotMatch(render({limit:'2025-02-01'}),/settle/);
  assert.doesNotMatch(customerDetail({...ctx,isCurrent:()=>false},f,rows[0]),/settle/);
});

test('يفتح رابط الأجور حساب الطرف الآخر بمعرّفه ولا يطبع فاتورة شراء له',()=>{
  const entries=[line('W','212',1200,{partyType:'other',voucherCode:'open_due',voucherType:'ذمة افتتاحية'})];
  const {rows}=customerLedger(state,entries,{...report,partyType:'other'});
  const links=[];
  const view=customerDetail({...ctx,link:(view,title,params)=>{links.push(params);return title;}},
    {...report,partyType:'other',invoiceMap:new Map([['W',{balance:1200}]])},{...rows[0],partyType:'other'});
  assert.equal(links[0].partyType,'other');
  assert.equal(links[0].glPartyKey,'k1');
  assert.equal(links[0].account,'212');
  assert.doesNotMatch(view,/acc-invoice|قبض/);
});

test('يتبع مرجع الشيك سطر السداد ويحافظ على مرجع فاتورة المورد وتاريخها',()=>{
  const data={mode:'demo',start:from,barns:[],items:[{code:'F',group:'feed'}],locations:[{code:'MAIN'}],events:[
    {type:'open_cash',ref:'CAP',date:from,amount:'1000'},
    {type:'purchase',date:from,ref:'PO',item:'F',location:'MAIN',qty:'1',price:'80',party:'Farm',
      supplierBill:'SUP-31',billDate:'2024-12-29'},
    {type:'pay',date:'2025-01-25',ref:'PAID',invoice:'PO',amount:'10'},
  ]};
  const state={...data,...compute(data,'2025-01'),banking:{cheques:[
    {paymentRef:'PAID',chequeNo:'CHECK-41',chequeDate:'2025-01-27'},
  ]}};
  const gl=ledgerPostings({state,tr,params:new URLSearchParams({glFrom:from,glTo:to})},state.month);
  assert.equal(gl.error,'');
  const {rows}=customerLedger(state,gl.postings,report);
  const [,bill,payment,,closing]=values(customerDetailCSV({...ctx,state},{...report,base:'SAR'},rows));
  assert.equal(bill['رقم فاتورة المورد'],'SUP-31');
  assert.equal(bill['رقم الشيك أو المرجع'],'');
  assert.equal(payment['رقم فاتورة المورد'],'SUP-31');
  assert.equal(payment['تاريخ فاتورة المورد'],'2024-12-29');
  assert.equal(payment['رقم الشيك أو المرجع'],'CHECK-41');
  assert.equal(payment['تاريخ المرجع'],'2025-01-27');
  assert.equal(closing['الرصيد'],70);
});

test('تُحفظ فواتير المورد الموقوفة ومدد الأعمار والدفعات اللاحقة في العرض والتصدير',()=>{
  const purchase={date:from,type:'purchase',item:'F',location:'MAIN',qty:'1',price:'80',party:'Farm'};
  const data={mode:'demo',start:from,barns:[],items:[{code:'F',group:'feed'}],locations:[{code:'MAIN'}],events:[
    {type:'open_cash',ref:'CAP',date:from,amount:'1000'},
    {...purchase,ref:'A',supplierBill:'INV-A',billDate:'2024-12-29',purchaseOrder:'O1'},
    {...purchase,ref:'B',price:'20'},
    {type:'pay',date:'2025-02-01',ref:'PAY',invoice:'B',amount:'10'},
  ]};
  const state={...data,...compute(data,'2025-02'),purchaseHolds:[{invoice:'A',reason:'<check>',releaseDate:'2025-02-10'}]};
  const ar=receivableReport({state,tr,view:'payables',params:new URLSearchParams({
    apDate:to,apBasis:'bill',apFlags:'future,terms,remarks',
  })});
  assert.equal(ar.error,'');
  const f={...report,ar,basis:ar.basis,holds:activePurchaseHolds(state,to),flags:new Set([...ar.flags,'ageing'])};
  const [group]=ar.groups;
  const [a,b,sum]=values(customerOpenCSV(ctx,f,ar.groups));
  assert.equal(a['رقم فاتورة المورد'],'INV-A');
  assert.equal(a['تاريخ فاتورة المورد'],'2024-12-29');
  assert.equal(a['العمر بالأيام'],33);
  assert.equal(a['أمر الشراء'],'O1');
  assert.match(a['إيقاف السداد'],/<check>/);
  assert.equal(b['المبالغ المسددة لاحقًا'],10);
  assert.match(b['مراجع الدفعات اللاحقة'],/PAY/);
  assert.equal(sum['المبلغ المتبقي'],100);
  assert.equal(sum['المتبقي بعد السداد اللاحق'],90);
  const view=customerOpenItems(ctx,f,group);
  assert.equal(view.match(/settle سداد/g)?.length,1);
  assert.match(view,/&lt;check>/);
  assert.doesNotMatch(view,/<check>|NaN|undefined|قبض/);
  assert.doesNotMatch(customerOpenItems(ctx,{...f,limit:'2025-02-28'},group),/settle/);
  assert.match(customerAgeing(ctx,f,group),/العمر من تاريخ فاتورة المورد/);
});
