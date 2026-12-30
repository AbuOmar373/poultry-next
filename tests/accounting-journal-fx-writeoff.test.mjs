import test from 'node:test';
import assert from 'node:assert/strict';
import {compute,interpolate,TYPES} from '../lib/engine.mjs';
import {writeOffInvoices,writeOffLines} from '../app/accounts/_components/journals/write-off.js';
import {journalPayload} from '../app/accounts/_components/journals/editor.js';
import {journalPreferences,journalRegister,exportJournals} from '../app/accounts/_components/journals/register.js';
import {journalPrint} from '../app/accounts/_components/journals/details.js';
import {invoicePrint} from '../app/accounts/_components/invoices/print.js';
import {exportSales,salesPreferences,salesRegister} from '../app/accounts/_components/invoices/sales-register.js';
import {render as fxReport} from '../app/accounts/_components/banking/foreign-currency.js';
import {installmentRows} from '../app/accounts/_components/ledger/payment-terms.js';

const date='2025-01-01', month='2025-01';
const seed = {start:date,mode:'live',name:'Farm',barns:[],locations:[{code:'MAIN',name:'Main'}],
  items:[{code:'F01',name:'Feed',unit:'kg',group:'feed'}]};
const events=[
  {type:'fx_account',ref:'KWD',currency:'KWD',precision:3,fxName:'دينار'},
  {type:'fx_rate',ref:'Q',currency:'KWD',purpose:'market',fxRate:'12.5'},
  {type:'purchase',ref:'PO',item:'F01',location:'MAIN',qty:'5',price:'1.203',party:'Vendor',invoiceRateRef:'Q',taxRate:'15'},
  {type:'capital',ref:'CAP',amount:'100'},
  {type:'pay',ref:'PAY',invoice:'PO',amount:'0.501',settlementRateRef:'Q',cashAccount:'111'},
].map(e=>({date,...e}));

test('يُعرض أصل مبلغ الشطب الأجنبي وقيمته الدفترية المستقلة في القيد والفاتورة والتصدير',()=>{
  const state={...seed,events,...compute({...seed,events},month)};
  const offers=writeOffInvoices(state,'ap',date,'80.21');
  assert.equal(offers.length,1);
  assert.equal(writeOffInvoices(state,'ap',date,'80.20').length,0);
  const lines=writeOffLines(offers,'ap','406',2);
  assert.deepEqual(lines,[{account:'211',reference:'PO',party:'Vendor',invoiceAmount:'6.416',debit:'80.21'},
    {account:'406',credit:'80.21'}]);
  const raw={date,ref:'WO',voucherType:'write_off',note:'Write-off'};
  lines.forEach((line,i)=>Object.entries(line).forEach(([key,value])=>{raw[key+i]=value;}));
  const form={dataset:{writeOffSide:'ap'},querySelectorAll:()=>lines.map((_,line)=>({dataset:{line}}))};
  const [,body]=journalPayload(form,raw);
  assert.deepEqual(body.event.lines,lines);
  const event={...body.event,postedWriteOff:{side:'ap',refs:['PO'],
    foreign:[{currency:'KWD',precision:3,amount:6416,rateRef:'Q'}]}};
  state.events=[...events,event];
  Object.assign(state,compute(state,month));
  state.journalEntries=[{...body.event,lines:[{...lines[0],currency:'KWD',fxRate:'12.5'},lines[1]]}];
  const flat=rows=>rows.flat().join(' ');
  const ctx={state,month,tr:interpolate,TYPE:TYPES,today:()=>date,params:new URLSearchParams(),
    E:String,F:(v,n)=>Number(v).toFixed(n),M:v=>(v/100).toFixed(2),table:(_,rows)=>flat(rows),
    list:flat,btn:String,pill:String,refText:String,monthName:String,eventBtn:String,link:String,
    csv:(_,heads,rows)=>rows.map(row=>Object.fromEntries(heads.map((key,i)=>[key,row[i]]))),
    journals:journalPreferences(),view:'purchase-invoices',sales:salesPreferences(true)};
  const invoice=invoicePrint(ctx,'PO');
  assert.match(invoice,/6\.416 KWD/);
  assert.match(invoice,/80\.21/);
  assert.doesNotMatch(invoice,/8\.021 KWD|undefined|NaN/);
  const terms=installmentRows(state.invoices[0],{installments:[{days:0,percent:50},{days:10,percent:50}]});
  assert.equal(terms.reduce((sum,r)=>sum+r.writtenOff,0),6416);
  assert.equal(terms.reduce((sum,r)=>sum+r.paid,0),501);
  assert(terms.every(r=>!r.balance));
  const [bill]=exportSales(ctx,salesRegister(ctx));
  assert.deepEqual([bill['المبلغ المشطوب'],bill['المبلغ المشطوب بعملة الفاتورة']],[80.21,6.416]);
  const [fx]=fxReport({...ctx,view:'foreign-invoices'},true);
  assert.deepEqual([fx['المبلغ المشطوب · SAR'],fx['المبلغ المشطوب بعملة الفاتورة']],[80.21,6.416]);
  const register=journalRegister(ctx);
  const je=register.rows.find(row=>row.ref==='WO');
  const [entry]=exportJournals(ctx,{...register,selected:[je]});
  assert.deepEqual([entry['مدين · SAR'],entry['مدين بعملة الحساب'],entry['العملة']],[80.21,'6.416','KWD']);
  let print;
  journalPrint({...ctx,dialog:(_,__,html)=>{print=html;}},[je]);
  assert.match(print,/6\.416 KWD/);
  assert.match(print,/80\.21/);
});
