import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, FarmError, normalizeEvent } from '../lib/engine.mjs';
import { paymentTermPayload, installmentRows } from '../app/accounts/_components/ledger/payment-terms.js';
import { invoiceInstallments } from '../app/accounts/_components/invoices/print.js';

const date = '2026-01-31';
const template = paymentTermPayload({ name:'Split', date, ref:'NET', termCount:'3',
  creditDays1:'0',portion1:'25',creditDays2:'15',portion2:'25',creditDays3:'30',portion3:'50' });
const term = normalizeEvent(template);

test('Installment deadlines and percentages are exact, stable on replay and optional for legacy terms', () => {
  assert.equal(term.days,30);
  assert.deepEqual(normalizeEvent(term),term);
  const single = normalizeEvent(paymentTermPayload({name:'Single',date,ref:'S',days:'45'}));
  assert.equal(single.days,45);
  assert.equal(single.installments,undefined);
  for (const installments of [
    [], [{days:0,percent:100}],
    [{days:0,percent:20},{days:30,percent:79.99}],
    [{days:0,percent:30.001},{days:30,percent:70}],
    [{days:30,percent:30},{days:30,percent:70}],
    [{days:31,percent:30},{days:30,percent:70}],
    [{days:-1,percent:30},{days:30,percent:70}],
    [{days:0,percent:100},{days:15,percent:0}],
  ]) assert.throws(()=>normalizeEvent({...template,installments}),FarmError);
  assert.throws(()=>normalizeEvent({...template,days:'31'}),FarmError);
});

test('Single purchases and multi-line sales retain the last deadline and allocate partial receipts only for display', () => {
  const line = { item:'F', location:'MAIN', qty:'1', price:'10' };
  const bill = { date, party:'Alpha', termRef:'NET', dueDate:'2026-03-02' };
  const purchase = {...bill,...line,qty:'2',type:'purchase',ref:'P'};
  const sale = {...bill,type:'sale',ref:'S',lines:[line,line]};
  const receive = {date,type:'receive',ref:'R',invoice:'S',amount:'7'};
  const data = {start:date,barns:[],locations:[{code:'MAIN'}],items:[{code:'F',group:'feed',unit:'kg',name:'A'}],
    events:[template,purchase,sale,receive]};
  const state = compute(data,'2026-01');
  const sales = state.invoices.find(i=>i.ref==='S');
  const before = structuredClone(state.invoices);
  assert.deepEqual(installmentRows(sales,term).map(row=>[row.date,row.due,row.paid,row.balance]),[
    ['2026-01-31',500,500,0], ['2026-02-15',500,200,300], ['2026-03-02',1000,0,1000],
  ]);
  assert.equal(installmentRows(state.invoices.find(i=>i.ref==='P'),term).at(-1).date,bill.dueDate);
  assert.deepEqual(state.invoices,before);
  assert.throws(()=>compute({...data,events:[template,{...purchase,dueDate:'2026-03-01'}]},'2026-01'),FarmError);
});

test('An adjusted FX invoice shows amounts and rounding in the invoice currency', () => {
  const invoice = { date, paid:512, balance:1499,
    foreign:{currency:'KWD',precision:3,total:1250,returned:249,paid:251,balance:750} };
  const rows = installmentRows(invoice,term);
  assert.deepEqual(rows.map(row=>row.due),[250,251,500]);
  assert.deepEqual(rows.map(row=>row.balance),[0,250,500]);
  const html = invoiceInstallments({state:{setup:[term]},tr:String,E:String,F:(n,d)=>n.toFixed(d),
    table:(_,data)=>data.flat().join(' ')},{type:'purchase',termRef:'NET'},invoice);
  assert.match(html,/0\.250 KWD/);
  assert.match(html,/2026-03-02/);
});
