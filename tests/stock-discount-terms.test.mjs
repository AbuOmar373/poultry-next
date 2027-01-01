import test from 'node:test';
import assert from 'node:assert/strict';
import {compute,normalizeEvent,FarmError} from '../lib/engine.mjs';
import {installmentRows,invoiceSchedule,paymentDueDate} from '../public/stock-payment-terms.js';
import {installmentSettlement} from '../public/installment-settlement.js';
import {paymentTermPayload,paymentTermDetails} from '../app/accounts/_components/ledger/payment-terms.js';
import {invoiceInstallments} from '../app/accounts/_components/invoices/print.js';
import {exportSales,salesPreferences,salesRegister} from '../app/accounts/_components/invoices/sales-register.js';
import {ledgerPostings} from '../app/accounts/_components/reports/gl-report.js';
import {receivableVouchers} from '../app/accounts/_components/parties/receivable-ledger.js';
import {receivableTerms} from '../app/accounts/_components/parties/receivable-age.js';

const date='2024-01-15';
const raw={date,ref:'EARLY',name:'Prompt',days:'45',discountType:'amount',discount:'2.125',
  discountBasis:'months',discountValidity:'1'};
const single=normalizeEvent(paymentTermPayload(raw));
const mixed=normalizeEvent(paymentTermPayload({date,ref:'MIX',name:'Mixed',termCount:'2',
  creditDays1:'0',creditBasis1:'month-end',portion1:'40',discountType1:'amount',discount1:'2',
  discountBasis1:'invoice',discountValidity1:'2',
  creditDays2:'1',creditBasis2:'months',portion2:'60',discountType2:'percentage',discount2:'5',
  discountBasis2:'month-end',discountValidity2:'4'}));

test('يحفظ النموذج خصمًا مستقلًا لكل قسط ويمنع التواريخ والقيم غير الصالحة',()=>{
  for (const term of [single,mixed]) assert.deepEqual(normalizeEvent(term),term);
  assert.equal(single.discount,'2.125');
  assert.equal(mixed.installments[1].discount,'5.00');
  assert.match(paymentTermDetails(mixed,String),/5\.00%/);
  assert.match(paymentTermDetails(single,String),/2\.125/);
  for (const patch of [{discount:0},{discount:'1.0001'},{discountType:'other'},{discountBasis:null},
    {discountType:'percentage',discount:100},{discountType:'percentage',discount:'1.001'},
    {discountValidity:-1},{discountValidity:121},{discountValidity:1.5},{discountValidity:undefined},
    {discountBasis:'invoice',discountValidity:46}])
    assert.throws(()=>normalizeEvent({...single,...patch}),FarmError);
  assert.throws(()=>normalizeEvent({...mixed,discount:1}),FarmError);
  assert.throws(()=>normalizeEvent({...mixed,installments:[mixed.installments[0],
    {...mixed.installments[1],discountType:'unrecognized'}]}),FarmError);
  // The discount deadline must be compared against the actual invoice
  // calendar. A mixed basis can be valid on one date but invalid on another.
  assert.equal(paymentDueDate(single,date),'2024-02-29');
  assert.equal(paymentDueDate(single,'2024-01-10'),'');
  const reordered=normalizeEvent({...mixed,days:10,installments:[mixed.installments[0],
    {days:10,percent:60,discountType:'percentage',discount:2,discountBasis:'invoice',discountValidity:0}]});
  assert.deepEqual(installmentRows({date,balance:10000},reordered).map(p=>[p.date,p.discountDate,p.discount]),
    [['2024-01-25','2024-01-15','2.00'],['2024-01-31','2024-01-17','2']]);
});

test('آخر يوم للخصم مشمول وتنتقل المهلة إلى الفاتورة بحسب تاريخ المورد',()=>{
  const invoice={date:'2024-01-21',billDate:date,total:10000,paid:0,balance:10000};
  invoice.paymentSchedule=invoiceSchedule(invoice,{term:mixed,billDate:date});
  const settle=(installmentNo,date)=>installmentSettlement(invoice,{date,installmentNo,amount:2000});
  assert.equal(settle(1,'2024-01-17').discounted,200);
  assert.equal(settle(1,'2024-01-18').discounted,0);
  assert.equal(settle(2,'2024-02-04').discounted,500);
  assert.equal(settle(2,'2024-02-05').discounted,0);
  assert.equal(installmentSettlement(invoice,{date,amount:2000,installmentNo:1,advance:true}).discounted,0);
});

test('تعرض الفاتورة الأجنبية قيمة الخصم الثابت وتُبقي إجمالي التسوية وصافي الدفع منفصلين',()=>{
  const fx={currency:'KWD',precision:3,total:12000,balance:12000,paid:0};
  const invoice={date,termRef:single.ref,total:15000,balance:15000,paid:0,foreign:fx};
  invoice.paymentSchedule=invoiceSchedule(invoice,{term:single});
  assert.equal(invoice.paymentSchedule[0].foreign.discountDate,'2024-02-29');
  const settlement=installmentSettlement(invoice,{date:'2024-02-29',amount:4000});
  assert.equal(settlement.discounted,2125);
  assert.equal(settlement.net,1875);
  const paid={...invoice,balance:10000,paid:5000,discounted:2656,
    foreign:{...fx,balance:8000,paid:4000,discounted:2125},paymentAllocations:settlement.allocations};
  paid.paymentSchedule=invoiceSchedule(paid,{term:single});
  const [row]=paid.paymentSchedule;
  assert.deepEqual([row.due,row.paid,row.netPaid,row.discounted,row.balance],[15000,5000,2344,2656,10000]);
  assert.deepEqual([row.foreign.netPaid,row.foreign.discounted],[1875,2125]);
  assert.equal(installmentSettlement(paid,{date,amount:3000}).discounted,0);
  const html=invoiceInstallments({state:{setup:[single]},tr:String,E:String,F:(n,d)=>n.toFixed(d),
    table:(heads,rows)=>[heads,...rows].flat().join(' ')},{termRef:single.ref,type:'purchase'},paid);
  for (const text of ['آخر يوم للخصم','2024-02-29','2.125 KWD','1.875 KWD','المسدد بعد الخصم'])
    assert.ok(html.includes(text),text);
  const invoiceRow={...paid,ref:'P',party:'Supplier',side:'ap',dueDate:'2024-02-29'};
  const state={records:[],invoices:[invoiceRow],events:[{type:'purchase',ref:'P',termRef:single.ref}]};
  const ctx={state,tr:String,TYPE:{},view:'purchase-invoices',month:'2024-02',today:()=>date,
    params:new URLSearchParams(),sales:salesPreferences(true),
    csv:(_,heads,rows)=>rows.map(row=>Object.fromEntries(heads.map((s,i)=>[s,row[i]])))};
  const [record]=exportSales(ctx,salesRegister(ctx));
  assert.deepEqual([record['الخصم المطبق'],record['المسدد بعد الخصم'],
    record['الخصم المطبق · بعملة الفاتورة'],record['المسدد بعد الخصم · بعملة الفاتورة']],
    [26.56,23.44,2.125,1.875]);
  assert.equal(invoiceRow.foreign.netPaid,undefined);
});

test('تحتفظ الأعمار بخصم القسط المختار وبالتاريخ السابق للتحصيل وفك الارتباط',()=>{
  const goods={item:'F',location:'MAIN',qty:'5',price:'20',party:'A',date};
  const events=[mixed,{...goods,type:'purchase',ref:'P'},{...goods,type:'sale',product:'item',
    ref:'S',termRef:'MIX',dueDate:'2024-02-29'},
    {type:'receive',ref:'R',date:'2024-02-04',invoice:'S',installmentNo:2,amount:'20'},
    {type:'unlink_payment',ref:'U',invoice:'S',transactionRef:'R',date:'2024-02-10',note:'Reapply'}];
  const data={start:date,barns:[],locations:[{code:'MAIN'}],items:[{code:'F',group:'feed'}],events};
  const state={...data,...compute(data,'2024-03')};
  const {postings}=ledgerPostings({state,tr:String,
    params:new URLSearchParams({glFrom:date,glTo:'2024-03-31',glFlags:'allBooks'})},'2024-03');
  function rows(reportDate) {
    const [row]=receivableVouchers(state,postings.filter(p=>p.date<=reportDate),
      postings.filter(p=>p.date>reportDate),{reportDate});
    return receivableTerms(row,state);
  }
  const after=rows('2024-02-05');
  assert.deepEqual(after.map(p=>[p.outstanding,p.paid,p.discounted ?? 0,p.netPaid ?? 0]),
    [[4000,0,0,0],[4000,2000,500,1500]]);
  for (const day of ['2024-02-02','2024-02-10'])
    assert.deepEqual(rows(day).map(p=>[p.outstanding,p.discounted ?? 0]),[[4000,0],[6000,0]]);
});

test('تعيد الأعمار توزيع المرتجع على الأقساط وتغلق المرتجع الكامل بعكس الخصم في العملتين',()=>{
  const term={type:'payment_term',date,ref:'T',name:'T',installments:[
    {days:15,percent:50,discountType:'percentage',discount:5,discountValidity:10},{days:30,percent:50}]};
  const goods={item:'F',location:'MAIN',qty:'10',price:'10',party:'A',date};
  const quote={type:'fx_rate',date,ref:'Q',currency:'USD',purpose:'market',fxRate:'3.75'};
  const account={type:'fx_account',date,ref:'USD',currency:'USD',precision:2,fxName:'USD'};
  for (const payable of [false,true]) for (const fx of [false,true]) for (const complete of [false,true]) {
    const doc={...goods,type:payable?'purchase':'sale',ref:'I',termRef:'T',dueDate:'2024-02-14',
      ...(!payable && {product:'item'}),...(fx && {invoiceRateRef:'Q'})};
    const events=[term,{type:'open_cash',date,ref:'C',amount:'1000'},...(fx?[account,quote]:[]),
      ...(payable?[]:[{...goods,type:'purchase',ref:'P'}]),doc,
      {type:payable?'pay':'receive',ref:'R',amount:'50',date:'2024-01-16',invoice:'I',installmentNo:1},
      {type:'return_item',ref:'X',date:'2024-01-17',invoice:'I',qty:complete?'10':'2',
        refundAmount:complete?'45':'20',cashAccount:'111',note:'Return'}];
    const data={start:date,barns:[],locations:[{code:'MAIN'}],items:[{code:'F',group:'feed'}],events};
    const state={...data,...compute(data,'2024-02')};
    const {postings}=ledgerPostings({state,tr:String,
      params:new URLSearchParams({glFrom:date,glTo:'2024-02-29',glFlags:'allBooks'})},'2024-02');
    for (const partyCurrency of [false,true]) {
      const factor=fx && !partyCurrency ? 3.75 : 1;
      const at=day=>receivableVouchers(state,postings.filter(p=>p.date<=day),[],
        {reportDate:day,payable,partyCurrency,revalue:true}).flatMap(row=>receivableTerms(row,state));
      assert.deepEqual(at('2024-01-16').map(p=>p.outstanding),[0,5000*factor]);
      const terms=at('2024-02-01');
      if (complete) assert.deepEqual(terms.map(p=>p.outstanding),[]);
      else {
        assert.deepEqual(terms.map(p=>p.outstanding),[1000*factor,4000*factor]);
        assert.deepEqual(terms.map(p=>p.credit),[1000*factor,1000*factor]);
        assert.equal(terms[0].netPaid,2500*factor);
      }
    }
  }
});

test('يطابق تقريب أعمار الأقساط بالعملة الأساسية قيمة كل قسط أجنبي قبل السداد وبعده',()=>{
  const term={type:'payment_term',date,ref:'T',name:'T',installments:[
    {days:15,percent:50},{days:30,percent:50,discountType:'amount',discount:1,discountValidity:5}]};
  const events=[term,{type:'fx_account',date,ref:'USD',currency:'USD',precision:2,fxName:'USD'},
    {type:'fx_rate',date,ref:'Q',currency:'USD',purpose:'market',fxRate:'3.75'},
    {type:'open_cash',date,ref:'C',amount:'100'},
    {type:'purchase',ref:'I',date,party:'A',item:'F',location:'MAIN',qty:'1',price:'10.03',
      invoiceRateRef:'Q',termRef:'T',dueDate:'2024-02-14'},
    {type:'pay',date:'2024-01-16',ref:'R',invoice:'I',installmentNo:2,amount:'3.02'}];
  const data={start:date,barns:[],locations:[{code:'MAIN'}],items:[{code:'F',group:'feed'}],events};
  const state={...data,...compute(data,'2024-02')};
  const {postings}=ledgerPostings({state,tr:String,
    params:new URLSearchParams({glFrom:date,glTo:'2024-02-29',glFlags:'allBooks'})},'2024-02');
  const at=day=>receivableVouchers(state,postings.filter(p=>p.date<=day),[],{reportDate:day,payable:true})
    .flatMap(row=>receivableTerms(row,state));
  assert.deepEqual(at(date).map(p=>p.outstanding),[1882,1879]);
  assert.deepEqual(at('2024-01-16').map(p=>[p.outstanding,p.paid,p.discounted]),
    state.invoices[0].paymentSchedule.map(p=>[p.balance,p.paid,p.discounted || undefined]));
});
