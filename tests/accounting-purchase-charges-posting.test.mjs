import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, normalizeEvent } from '../lib/engine.mjs';
import { professionalRecord, prepareProfessionalEvent, snapshotProfessional } from '../lib/professional-accounting.mjs';
import { invoiceDocuments } from '../app/accounts/_components/parties/invoice-documents.js';
import { draftTotals } from '../app/accounts/_components/invoices/sales-editor.js';

const date = '2025-01-01';
const month = '2025-01';
const goods = {item:'F',location:'MAIN',qty:'4',price:'25'};
const purchase = {date,type:'purchase',ref:'P',party:'المورد',taxTemplate:'T'};
const change = {date:'2025-01-02',type:'return_item',invoice:'P',note:'إرجاع'};
const vat = {chargeType:'On Net Total',account:'113',rate:'15'};
const discount = {chargeType:'On Net Total',account:'406',rate:'2',addDeductTax:'Deduct'};
const shipping = {chargeType:'Actual',account:'513',amount:'5',category:'Valuation and Total'};
const landed = {chargeType:'Actual',account:'519',amount:'3',category:'Valuation',center:'SHIP',project:'SZ'};

function farm(rows) {
  const data = {
    start:date, barns:[], items:[{code:'F',group:'feed',name:'علف'}], locations:[{code:'MAIN'}], professional:[],
    events:[{date,type:'cost_center',ref:'SHIP',name:'الشحن'}],
  };
  const {record} = professionalRecord({kind:'purchase-tax-template',code:'T',version:0,values:{
    name:'الشراء',date,rows,
  }},data);
  data.professional.push(record);
  return data;
}

function post(data, raw) {
  const {event,defaulted} = prepareProfessionalEvent(raw,data);
  const posted = normalizeEvent(event,data.baseCurrency);
  snapshotProfessional(posted,data,defaulted);
  data.events.push(posted);
  return posted;
}

function ledger(data) {
  const state = compute(data,month);
  for (const entry of state.journal)
    assert.equal(entry.lines.reduce((sum,l)=>sum+l.debit-l.credit,0),0,entry.ref);
  return {...state,bill:state.invoices.find(row=>row.ref==='P')};
}

const balances = state => ['121','113','406','519','211','513'].map(code=>state.balances[code]);

test('لا يمنع قالب النسبة الافتراضي استلام صنف مجاني ولا ينشئ ذمة على المورد',()=>{
  const data=farm([vat]);
  data.professional[0].isDefault=true;
  post(data,{...purchase,...goods,price:'0',taxTemplate:undefined});
  const state=ledger(data);
  assert.equal(state.invoices.length,0);
  assert.equal(state.materialMoves[0].value,0);
});

test('تتطابق ضريبة سجل المشتريات مع حركة حساب المدخلات حتى مع رسملة الضريبة وعكس الإشعارات',()=>{
  for (const category of ['Valuation','Valuation and Total','Total']) {
    const data=farm([{...vat,category},discount,shipping,landed]);
    post(data,{...purchase,lines:[goods]});
    post(data,{...change,type:'credit_note',lineNo:1,amount:'25',ref:'C'});
    post(data,{...change,type:'debit_note',lineNo:1,amount:'25',ref:'D'});
    post(data,{...change,qty:'1',lineNo:1,ref:'R'});
    const state=ledger(data);
    const register=invoiceDocuments({...state,events:data.events},month,false);
    assert.equal(register.length,4);
    for (const doc of register) {
      const movement=state.journal.filter(e=>e.ref===doc.ref).flatMap(e=>e.lines)
        .reduce((n,l)=>n+(l.account==='113'?l.debit-l.credit:0),0);
      assert.equal(doc.inputTax || 0,movement,category+' '+doc.ref);
    }
  }
});

test('تراعي معاينة المسودة فئة المشتريات الحالية وترفض تسعير قالب صريح معطّل',()=>{
  const data=farm([vat,discount,shipping,landed]);
  Object.assign(data.professional[0],{taxCategory:'local',version:1});
  data.items[0].purchaseTaxCategory='LOCAL';
  const draft={...purchase,lines:[{...goods,taxTemplate:'T',taxRate:'0'}]};
  assert.equal(draftTotals(data,draft).total,11800);
  draft.lines[0].taxRevision='automatic/T/1';
  draft.lines[0].taxTemplate='OLD';
  assert.equal(draftTotals(data,draft).total,11800);
  data.professional[0].disabled=true;
  assert.equal(draftTotals(data,draft),null);
  draft.lines[0]={...goods,taxTemplate:'T',taxRate:'0'};
  assert.equal(draftTotals(data,draft),null);
});

test('تزيد رسوم التقييم تكلفة المخزون ويزيد الشحن الذمة مرة واحدة ويُطرح الخصم من استحقاق المورد', () => {
  const data = farm([vat,discount,shipping,landed]);
  const raw = {...purchase,...goods};
  const posted = post(data,raw);
  // Current template changes must not rewrite the purchase or its returns.
  data.professional[0].rows = [vat];
  data.professional[0].disabled = true;
  assert.deepEqual(normalizeEvent(prepareProfessionalEvent(raw,data,posted).event),normalizeEvent(posted));
  const state = ledger(data);
  const {bill} = state;
  assert.deepEqual([bill.net,bill.tax,bill.total,bill.valuation],[10000,1800,11800,800]);
  assert.deepEqual(bill.charges,[1500,200,500,300]);
  assert.deepEqual(balances(state),[10800,1500,-200,-300,-11800,0]);
  assert.equal(state.report.stockValue,10800);
  assert.equal(state.report.payables,11800);
  const cost = state.journal.find(entry=>entry.ref==='P').lines.find(l=>l.account==='519');
  assert.deepEqual([cost.center,cost.project],['SHIP','SZ']);

  post(data,{...change,ref:'R1',qty:'1'});
  const partial = ledger(data);
  assert.equal(partial.bill.balance,8850);
  assert.deepEqual(balances(partial),[8100,1125,-150,-225,-8850,0]);
  post(data,{...change,ref:'R2',qty:'3'});
  const restored = ledger(data);
  assert.equal(restored.bill.balance,0);
  assert.equal(restored.report.stockValue,0);
  assert.deepEqual(balances(restored),[0,0,0,0,0,0]);
});

test('يتوزع شحن فاتورة الشراء الأجنبية متعددة البنود ويُعكس فرق التقريب بعملتي الفاتورة والدفتر', () => {
  const data = farm([vat,discount,{...shipping,amount:'0.555'},{...landed,amount:'0.333'}]);
  data.events.push(
    {type:'fx_account',date,ref:'KWD-BANK',currency:'KWD',precision:3,fxName:'دينار'},
    {type:'fx_rate',date,ref:'KWD-RATE',currency:'KWD',purpose:'market',fxRate:'12.5'},
  );
  const item = {...goods,qty:'1',price:'10'};
  post(data,{...purchase,invoiceRateRef:'KWD-RATE',lines:[item,{...item,qty:'2'}]});
  const state = ledger(data);
  assert.deepEqual(state.bill.lines.map(l=>l.foreign.charges),[[1500,200,185,111],[3000,400,370,222]]);
  assert.deepEqual(state.bill.lines.map(l=>l.charges),[[1875,250,231,139],[3750,500,463,277]]);
  assert.deepEqual(state.bill.lines.map(l=>l.valuation),[370,740]);
  assert.equal(state.bill.valuation,1110);
  assert.equal(state.bill.foreign.total,34455);
  assert.deepEqual(balances(state),[38610,5625,-750,-416,-43069,0]);
  post(data,{...change,ref:'R2',qty:'2',lineNo:2});
  const partial = ledger(data);
  assert.equal(partial.bill.foreign.balance,11485);
  assert.equal(partial.bill.balance,14356);
  assert.deepEqual(balances(partial),[12870,1875,-250,-139,-14356,0]);
  post(data,{...change,ref:'R1',qty:'1',lineNo:1});
  const restored = ledger(data);
  assert.equal(restored.bill.foreign.balance,0);
  assert.deepEqual(balances(restored),[0,0,0,0,0,0]);
});

test('يظل مبلغ الخصم موجبًا وأثره على ذمة المورد سالبًا عند الشراء والمرتجع', () => {
  const data = farm([{...discount,rate:'7.5'}]);
  post(data,{...purchase,...goods});
  const {bill} = ledger(data);
  assert.deepEqual([bill.net,bill.tax,bill.total,bill.charges],[10000,-750,9250,[750]]);
  post(data,{...change,ref:'R1',qty:'2'});
  const partial = ledger(data);
  assert.equal(partial.bill.balance,4625);
  assert.deepEqual(balances(partial),[5000,0,-375,0,-4625,0]);
  post(data,{...change,ref:'R2',qty:'2'});
  assert.deepEqual(balances(ledger(data)),[0,0,0,0,0,0]);
});

test('يُوزّع الإشعار الدائن الجزئي رسوم المورد وحدها ويعكسه الإشعار المدين دون تحريك المخزون', () => {
  const data = farm([vat,discount,shipping,landed]);
  post(data,{...purchase,...goods});
  const original = ledger(data);
  post(data,{...change,type:'credit_note',ref:'C',amount:'25'});
  const partial = ledger(data);
  assert.equal(partial.bill.balance,8850);
  assert.deepEqual(partial.notes[0].charges,[375,50,125,0]);
  assert.deepEqual(balances(partial),[10800,1125,-150,-300,-8850,-125]);
  assert.equal(partial.balances.PN1,-2500);
  post(data,{...change,type:'debit_note',ref:'D',amount:'25'});
  const restored = ledger(data);
  assert.equal(restored.bill.balance,11800);
  assert.deepEqual(restored.balances,original.balances);
  assert.deepEqual(restored.inventory,original.inventory);
});

test('يُرحّل كل حساب عند تعادل الضريبة والخصم أو زيادة الخصم في الإشعارات الجزئية والمتبقية', () => {
  for (const [rate,tax] of [['15',0],['25',-500]]) {
    const data = farm([vat,{...discount,rate}]);
    post(data,{...purchase,lines:[goods]});
    const original = ledger(data);
    const note = {...change,lineNo:1,amount:'50',type:'credit_note'};
    post(data,{...note,ref:'C'});
    const partial = ledger(data);
    assert.equal(partial.notes[0].tax,tax);
    assert.deepEqual(partial.notes[0].charges,[750,750-tax]);
    assert.equal(partial.bill.balance,5000+tax);
    assert.equal(partial.balances['113'],750);
    assert.equal(partial.balances['406'],tax-750);
    post(data,{...note,ref:'D',type:'debit_note'});
    assert.deepEqual(ledger(data).balances,original.balances);
    post(data,{...note,ref:'C2',amount:'33.33'});
    post(data,{...note,ref:'C3',amount:'66.67'});
    const closed = ledger(data);
    assert.equal(closed.bill.balance,0);
    assert.deepEqual(closed.bill.lines[0].chargeBalances,[0,0]);
    assert.deepEqual(balances(closed),[10000,0,0,0,0,0]);
    assert.equal(closed.report.stockValue,10000);
  }
});
