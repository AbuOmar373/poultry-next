import test from 'node:test';
import assert from 'node:assert/strict';
import {compute,normalizeEvent,FarmError} from '../lib/engine.mjs';
import {payload,render} from '../app/accounts/_components/parties/collections.js';
import {matchableAdvances,matchesAdvance,priceMatches,proposedMatches} from '../app/accounts/_components/parties/matching.js';
import {receivableReport} from '../app/accounts/_components/parties/receivable-report.js';
import {isolate} from './fixtures/isolate.mjs';

const date='2025-01-01',party='Name';
const cash={type:'open_cash',date,ref:'OPEN',amount:'500'};
const ap={type:'open_due',date,ref:'AP',direction:'ap',amount:'50',party};
const wages={...ap,ref:'W',direction:'wages',dueDate:'2025-01-20'};
const advance={type:'advance',date,ref:'ADV',direction:'ap',amount:'25',cashAccount:'111',employee:true,party};
const apply={type:'allocate_advance',date,ref:'APPLY',transactionRef:'ADV',invoice:'W',amount:'15'};
function farm(...events) {
  const data={start:date,mode:'live',barns:[],items:[],locations:[],events};
  return {...data,...compute(data,'2025-01')};
}

test('تُنشأ سلفة الموظف مستقلة وتظهر في الذمم قبل المطابقة مع بقاء سلوك الدفعات الأخرى',()=>{
  const form={id:'acc-collections-advance'};
  const {employee,...normal}=advance;
  assert.deepEqual(payload(form,{...normal,direction:'employee'}),['event',{event:advance}]);
  assert.deepEqual(payload(form,normal),['event',{event:normal}]);
  assert.equal(normalizeEvent(advance).employee,true);
  assert.ok(!Object.hasOwn(normalizeEvent({...normal,employee:false}),'employee'));
  assert.throws(()=>normalizeEvent({...advance,direction:'ar'}),FarmError);
  assert.throws(()=>normalizeEvent({...advance,employee:'yes'}),FarmError);
  const state=farm(cash,ap,advance);
  const report=flags=>receivableReport({state,params:new URLSearchParams({apFlags:flags}),
    tr:String,view:'payables',today:()=>date});
  assert.equal(report('').rows.length,1);
  const rows=report('employees').rows;
  assert.deepEqual(rows.map(r=>[r.ref,r.outstanding,r.partyType]),[['ADV',-2500,'other'],['AP',5000,'supplier']]);
  assert.equal(report('advances,employees').rows.length,2);
  assert.equal(matchableAdvances(state).size,0);
  assert.deepEqual(proposedMatches(state),[]);
  assert.equal(proposedMatches(farm(cash,ap,normal))[0].invoice,'AP');
  const csv=render({view:'payment-reconciliation',state,month:state.month,today:()=>date,
    tr:String,TYPE:{},M:String,btn:String,E:String,link:String,
    csv:(_,heads,values)=>values.map(row=>Object.fromEntries(heads.map((k,i)=>[k,row[i]])))},true);
  assert.equal(csv[0]['النوع'],'سلفة موظف');
});

test('تقتصر المطابقة بالعملات الأجنبية على أجور الموظف وتعود السلفة عند فك الارتباط',()=>{
  const events=[cash,ap,wages,
    {type:'fx_account',date,ref:'USD',currency:'USD',precision:2,fxName:'Dollar'},
    {type:'fx_rate',date,ref:'RATE',currency:'USD',fxRate:'4',purpose:'market'},
    {type:'fx_buy',date,ref:'BUY',fxAccount:'USD',cashAccount:'111',units:'25',rateRef:'RATE'},
    {...advance,cashAccount:undefined,fxAccount:'USD',amount:'10',paymentRateRef:'RATE'},
  ];
  const state=farm(...events);
  const [fund]=state.collections.advances;
  const payable=state.invoices.find(row=>row.ref==='AP');
  assert.equal(matchesAdvance(fund,payable),false);
  const proposals=proposedMatches(state);
  assert.deepEqual(proposals.map(p=>[p.invoice,p.amount,p.invoiceAmount]),[['W',1000,4000]]);
  assert.ok(priceMatches(state,proposals));
  assert.equal(priceMatches(state,[{...proposals[0],invoice:'AP'}]),null);
  const allocation={...apply,amount:'8',invoiceAmount:'32',paymentRateRef:'RATE'};
  assert.throws(()=>farm(...events,{...allocation,invoice:'AP'}),/سلفة الموظف/);
  const after=farm(...events,allocation,{type:'unlink_payment',transactionRef:'APPLY',invoice:'W',
    date:'2025-01-05',ref:'UNDO',note:'Reassign'});
  assert.equal(after.collections.advances[0].foreign.balance,1000);
  assert.equal(after.collections.advances[0].employee,true);
  assert.deepEqual(proposedMatches(after).map(p=>p.invoice),['W']);
});

test('يمنع الخادم مطابقة سلفة الموظف مع مورد بالاسم نفسه يدويًا وجماعيًا',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  let cookie='';
  async function api(path,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'}}));
    const value=await response.json();
    assert.equal(response.status,status,path+' '+(value.error ?? ''));
    cookie=response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return value;
  }
  await api('register',{tenant:'ap-employees',farmName:'Demo',username:'owner',name:'Owner',
    email:'employee-advance@example.test',password:'Temporary-owner-123'},201);
  await api('settings?mode=live',{name:'Demo',start:date});
  const state=()=>api('state?mode=live&month=2025-01');
  const post=(event,status=201)=>api('event?mode=live',{event},status);
  for (const event of [cash,ap,wages]) await post(event);
  await post({...advance,partyRef:'W'});
  const initial=await state();
  assert.equal(initial.collections.advances[0].employee,true);
  assert.deepEqual(proposedMatches(initial).map(p=>p.invoice),['W']);
  await post({...apply,invoice:'AP'},400);
  const entry={...proposedMatches(initial)[0],ref:'BATCH'};
  await api('accounting/reconcile?mode=live',{date,entries:[{...entry,invoice:'AP'}]},400);
  assert.equal((await state()).collections.allocations.length,0);
  await api('accounting/reconcile?mode=live',{date,entries:[entry]},201);
  const final=await state();
  assert.equal(final.invoices.find(i=>i.ref==='W').balance,2500);
  assert.equal(final.invoices.find(i=>i.ref==='AP').balance,5000);
});
