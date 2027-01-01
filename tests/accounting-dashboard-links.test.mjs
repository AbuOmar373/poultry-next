import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, interpolate, TYPES } from '../lib/engine.mjs';
import { farmRoute } from '../public/farm-routes.js';
import { partyExport, partyView } from '../app/accounts/_components/parties/statements.js';

const start = '2026-03-01', month = '2026-05';
const item = {item:'F',location:'MAIN',taxRate:'15'};
const purchase = {...item,qty:'10',price:'10',party:'Supplier'};
const sale = {...item,qty:'2',price:'13',party:'Buyer',product:'item'};
const seed = {
  start,mode:'live',name:'Farm',barns:[],items:[{code:'F',name:'Feed',group:'feed',unit:'kg'}],
  locations:[{code:'MAIN',name:'Main'}],
  events:[
    {type:'open_cash',ref:'OPEN',date:start,amount:'50'},
    {type:'purchase',ref:'P1',date:start,...purchase},
    {type:'sale',ref:'S1',date:start,...sale},
    {type:'receive',ref:'OLD',date:'2026-03-03',invoice:'S1',amount:'3'},
    {type:'purchase',ref:'P2',date:'2026-04-01',...purchase},
    {type:'sale',ref:'S2',date:'2026-04-02',...sale},
    {type:'credit_note',ref:'C',date:'2026-04-04',invoice:'S1',amount:'5',note:'Price correction'},
    {type:'return_item',ref:'R',date:'2026-04-04',invoice:'P1',qty:'1',note:'Return'},
    {type:'pay',ref:'B',date:'2026-04-05',invoice:'P1',amount:'10',withholdingRate:'10'},
    {type:'advance',ref:'A',date:'2026-05-01',direction:'ar',party:'Buyer',amount:'20',cashAccount:'111'},
    {type:'refund_advance',ref:'F',date:'2026-05-02',transactionRef:'A',amount:'4',cashAccount:'111'},
  ],
};
const state = {...seed,...compute(seed,month),
  professional:[{kind:'fiscal-year',from:'2026-04',to:'2027-03',code:'FY27'}]};
function context(view,filters={}) {
  const query = new URLSearchParams({desk:'professional',mode:'live',month,period:'year',...filters});
  const {params} = farmRoute('/accounts/'+view+'?'+query);
  const ctx = {state,view,month,params,TYPE:TYPES,tr:interpolate,monthName:String,today:()=>month+'-31',
    E:String,M:String,link:String,btn:String,eventBtn:String,refText:String,pill:String,table:String,
    F:(n,d)=>n.toFixed(d),panel:(title,caption,content)=>caption+content,
    metrics:items=>{ctx.figures = Object.fromEntries(items.map(([key,value])=>[key,value])); return '';},
    csv:(_,heads,rows)=>rows.map(row=>Object.fromEntries(heads.map((key,i)=>[key,row[i]]))),
  };
  return ctx;
}

test('Fiscal invoice links preserve the professional desk and net postings in their own period',()=>{
  for (const [view,ref,key,net,gross] of [
    ['sales-invoices','S2','صافي المبيعات','21.00','29.90'],
    ['purchase-invoices','P2','صافي المشتريات','90.00','115.00'],
  ]) {
    const ctx = context(view);
    assert.equal(ctx.params.get('desk'),'professional');
    assert.equal(ctx.params.get('month'),month);
    assert.match(partyView(ctx),/value="year" selected>السنة المالية/);
    assert.equal(ctx.figures[key],net);
    assert.equal(ctx.figures['الإجمالي'],gross);
    assert.deepEqual(partyExport(ctx).map(row=>row['الفاتورة']),[ref]);
    assert.equal(partyExport(context(view,{period:'month'})).length,0);
    assert.equal(partyExport(context(view,{period:'all'})).length,2);
    const filtered = context(view,{party:'unknown'});
    partyView(filtered);
    assert.equal(filtered.figures[key],'0.00');
  }
});

test('Fiscal payment links count net bank flows and classify refunds by their actual direction',()=>{
  for (const [side,refs,key,value] of [['ar',['A'],'المقبوضات','20.00'],['ap',['F','B'],'المدفوعات','13.00']]) {
    const ctx = context('payments',{side});
    assert.match(partyView(ctx),/value="year" selected/);
    assert.deepEqual(partyExport(ctx).map(row=>row['المرجع']),refs);
    assert.equal(ctx.figures[key],value);
  }
  const calendar = context('payments',{side:'ar'});
  calendar.state = {...state,professional:[]};
  assert.deepEqual(partyExport(calendar).map(row=>row['المرجع']),['A','OLD']);
  assert.equal(context('expenses').params.has('period'),false);
});

test('تراعي روابط لوحة القيادة يوم بدء السنة وتاريخ الإشعار والمرتجع داخل الشهر',()=>{
  const professional=[{kind:'fiscal-year',code:'S',from:'2026-04',to:'2026-05',
    startDate:'2026-04-04',endDate:'2026-05-01'}];
  for (const [view,key,net] of [['sales-invoices','صافي المبيعات','-5.00'],['purchase-invoices','صافي المشتريات','-10.00']]) {
    const ctx=context(view);
    ctx.state={...state,professional};
    ctx.today=()=> '2026-05-01';
    partyView(ctx);
    assert.equal(ctx.figures[key],net);
    assert.deepEqual(partyExport(ctx),[]);
  }
  const ctx=context('payments');
  ctx.state={...state,professional};
  ctx.today=()=> '2026-05-01';
  assert.deepEqual(partyExport(ctx).map(r=>r['المرجع']),['A','B']);
  ctx.today=()=> '2026-05-02';
  assert.deepEqual(partyExport(ctx).map(r=>r['المرجع']),['F']);
});
