import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, TYPES } from '../lib/engine.mjs';
import { open, payload, render } from '../public/accounting-collections.js';
import { priceMatches, proposedMatches } from '../public/accounting-matching.js';

const start = '2026-01-01', day = '2026-01-10', party = 'Customer <A>';
const entry = (type,ref,data,date=start)=>({type,ref,date,...data});
const quote = (ref,fxRate,purpose='market',date=start)=>entry('fx_rate',ref,{currency:'KWD',fxRate,purpose},date);
const item = {party,qty:'1',item:'F',location:'MAIN',product:'item'};
const source = [
  entry('fx_account','K1',{currency:'KWD',precision:3,fxName:'West'}),
  entry('fx_account','K2',{currency:'KWD',precision:3,fxName:'East'}),
  entry('fx_account','U1',{currency:'USD',precision:2,fxName:'Dollar'}),
  quote('K','10'),quote('KS','11','sell',day),quote('KB','12','buy',day),
  entry('fx_rate','U',{currency:'USD',fxRate:'4',purpose:'market'}),
  entry('purchase','AP',{...item,qty:'5',price:'2',invoiceRateRef:'K'}),
  entry('sale','SAR',{...item,price:'100'}),
  entry('sale','USD',{...item,price:'20',invoiceRateRef:'U'}),
  entry('sale','KWD',{...item,price:'10',invoiceRateRef:'K'}),
  entry('advance','A',{party,amount:'12.125',fxAccount:'K1',paymentRateRef:'KS',direction:'ar'},day),
];
const match = entry('allocate_advance','MATCH',{invoice:'KWD',transactionRef:'A',amount:'5'},day);
const receipt = entry('receive','PAID',{invoice:'KWD',amount:'4',fxAccount:'U1',settlementRateRef:'KS',paymentRateRef:'U'},day);
const local = entry('advance','LOCAL',{party,amount:'25',cashAccount:'111',direction:'ar'},day);

function context(events,view='payment-reconciliation') {
  const raw = {events,start,mode:'demo',name:'Example',barns:[],locations:[{code:'MAIN',name:'Store'}],
    items:[{code:'F',group:'feed',name:'Feed',unit:'kg'}]};
  const state = {...raw,...compute(raw,'2026-01'),closedThrough:'',accountingSettings:{cashAccount:'111'}};
  const E = s=>String(s).replaceAll('<','&lt;').replaceAll('"','&quot;');
  const input = (name,label,value='')=>({name,label,value});
  return {state,view,TYPE:TYPES,month:'2026-01',today:()=>day,defaultDate:()=>day,newRef:type=>'NEW-'+type,
    tr:String,F:(v,d)=>v.toFixed(d),M:v=>(v/100).toFixed(2),E,link:()=>'',panel:(_,sub,body,actions)=>[sub,body,actions].join(' '),
    btn:(label,act,ref)=>[E(label),act,E(ref)].join('/'),table:(heads,rows)=>{
      for (const row of rows) assert.equal(row.length,heads.length);
      return rows.flat().join(' ');
    },csv:(_,headers,rows)=>rows.map(row=>{
      assert.equal(row.length,headers.length);
      assert.equal(new Set(headers).size,headers.length);
      return Object.fromEntries(headers.map((key,i)=>[key,row[i]]));
    }),sf:(name,label,options,value='')=>({name,label,options,value}),tf:input,nf:input,df:input,
    noteField:()=>input('note','Note'),dialog:()=>{}};
}

function formFor(ctx,type,source) {
  const listeners = {}, elements = {}, hint = {}, submit = {}, checked = [];
  const form = {elements,hint,submit,checked,addEventListener:(name,fn)=>{listeners[name]=fn;},
    querySelector:s=>s==='button[type=submit]' ? submit : hint,querySelectorAll:()=>checked,
    change(name,value,event='change'){elements[name].value=value;listeners[event]({target:elements[name]});}};
  ctx.formHTML = (id,fields,extra)=>{
    for (const f of fields) {
      const label = {}, help = {}, field = {querySelector:key=>key==='label' ? label : help};
      elements[f.name] = {...f,help,label,closest:()=>field,setCustomValidity(message){this.message=message;},
        options:[['',''],...(f.options ?? [])].map(([value])=>({value}))};
    }
    form.id=id;
    form.extra=extra;
    return extra;
  };
  const saved = globalThis.document;
  globalThis.document = {getElementById:()=>form};
  try {open(ctx,'acc-collections-'+type,source);}
  finally {if (saved) globalThis.document=saved;else delete globalThis.document;}
  return form;
}

test('Proposals isolate identities, currencies, precision and direction, and skip unrepresentable partial shares',()=>{
  const row = (ref,balance,minor,options={})=>({ref,party,date:start,dueDate:day,side:'ar',balance,
    foreign:{currency:'KWD',precision:3,balance:minor},...options});
  const state = {invoices:[row('Z',200,2000),row('A',200,2000),row('TINY',1,1,{dueDate:start}),
    row('BAD-KEY',200,2000,{partyKey:'Other'}),row('AP',200,2000,{side:'ap'}),
    row('BAD-PRECISION',2,2,{foreign:{currency:'KWD',precision:2,balance:2}})],
    collections:{advances:[row('BIG',451,3000),row('NEXT',1,1)]}};
  const saved = structuredClone(state);
  const proposals = proposedMatches(state);
  assert.deepEqual(proposals.map(r=>[r.transactionRef,r.invoice,r.amount,r.currency,r.precision]),[
    ['BIG','A',2000,'KWD',3],['BIG','Z',1000,'KWD',3],['NEXT','TINY',1,'KWD',3]]);
  assert.deepEqual(priceMatches(state,proposals),{value:452,applied:301,realized:151});
  assert.deepEqual(priceMatches(state,[proposals[1]]),{value:150,applied:100,realized:50});
  assert.equal(priceMatches(state,[{...proposals[1],amount:1}]),null);
  assert.deepEqual(state,saved);
});

test('Mixed batch and advance reports export precise denominations, SAR values and realized gains',()=>{
  const ctx = context([...source,local,match]);
  const [advance] = render(ctx,true);
  assert.deepEqual(['رمز العملة','المبلغ','المستخدم أو المردود','الباقي','الباقي · SAR'].map(k=>advance[k]),
    ['KWD',12.125,5,7.125,78.38]);
  assert.doesNotMatch(render(ctx),/<A>|undefined|NaN/);
  ctx.view='process-payment-reconciliation';
  const rows = render(ctx,true);
  assert.equal(rows.length,2);
  const foreign = rows.find(r=>r['الفاتورة']==='KWD');
  assert.deepEqual(['رمز العملة','المبلغ','القيمة الدفترية · SAR','المبلغ المطبق · SAR','فرق محقق · SAR'].map(k=>foreign[k]),
    ['KWD',5,55,50,5]);
  const form = formFor(ctx,'batch');
  assert.ok(form.submit.disabled);
  const boxes = [...form.extra.matchAll(/data-match value="([^"]+)"/g)].map(([,v])=>({value:v.replaceAll('&quot;','"')}));
  form.checked.push(...boxes);
  form.onchange();
  assert.equal(form.submit.disabled,false);
  assert.match(form.hint.textContent,/80\.00 SAR.*75\.00 SAR.*5\.00 SAR/);
  const [path,{entries}] = payload(form,{date:day});
  assert.equal(path,'accounting/reconcile');
  assert.deepEqual(entries.map(r=>[r.invoice,r.amount,r.currency,r.precision]),[
    ['KWD',5000,'KWD',3],['SAR',2500,undefined,undefined]]);
  form.checked.pop();
  form.onchange();
  assert.match(form.hint.textContent,/55\.00 SAR.*50\.00 SAR.*5\.00 SAR/);
});

test('Manual advance and refund use dated, direction-specific quotes and exclude incompatible wallets',()=>{
  const ctx = context(source);
  const form = formFor(ctx,'advance'), f = form.elements;
  assert.ok(f.paymentRateRef.disabled && !f.cashAccount.disabled);
  form.change('direction','ar');
  form.change('fxAccount','K1');
  form.change('amount','4.123');
  assert.equal(f.amount.step,'0.001');
  assert.ok(f.cashAccount.disabled && f.paymentRateRef.required);
  assert.equal(f.paymentRateRef.value,'KS');
  assert.match(form.hint.textContent,/45\.35 SAR.*16\.248 KWD/);
  form.change('direction','ap');
  assert.equal(f.paymentRateRef.value,'KB');
  form.change('amount','13');
  assert.ok(f.amount.message);
  form.change('date',start);
  assert.ok(f.paymentRateRef.message);
  form.change('fxAccount','');
  assert.ok(f.paymentRateRef.disabled && !f.cashAccount.disabled && form.hint.hidden);
  assert.equal(f.amount.step,'0.01');
  const refund = formFor(ctx,'refund_advance','A'), r = refund.elements;
  assert.equal(r.cashAccount,undefined);
  assert.equal(r.amount.value,'12.125');
  assert.deepEqual(r.fxAccount.options.map(o=>o.value),['','K1','K2']);
  assert.equal(r.paymentRateRef.value,'KB');
  refund.change('amount','2');
  assert.match(refund.hint.textContent,/22\.00 SAR.*24\.00 SAR.*-2\.00 SAR.*2\.00 SAR.*10\.125 KWD/);
  refund.change('fxAccount','K2');
  assert.ok(r.amount.message);
});

test('Manual matching filters other currency and side and previews carrying amounts for partial settlements',()=>{
  const form = formFor(context(source),'allocate_advance','A');
  assert.deepEqual(form.elements.invoice.options.map(o=>o.value),['','KWD']);
  assert.equal(form.elements.amount.max,'10.000');
  form.change('amount','4');
  assert.match(form.hint.textContent,/44\.00 SAR.*40\.00 SAR.*4\.00 SAR/);
  form.change('amount','10.001');
  assert.ok(form.elements.amount.message);
});

test('Unlink shows the invoice currency for a cross payment and restores an allocation to its source only once',()=>{
  const events = [...source,match,receipt], ctx = context(events,'unreconcile-payment');
  const html = render(ctx);
  for (const ref of ['MATCH','PAID']) assert.ok(html.includes('acc-collections-unlink_payment/'+ref));
  assert.doesNotMatch(html,/<A>|undefined|NaN/);
  const paid = render(ctx,true).find(r=>r['المرجع']==='PAID');
  assert.deepEqual([paid['عملة الفاتورة'],paid['المبلغ بعملة الفاتورة'],paid['القيمة الدفترية · SAR']],['KWD',4,44]);
  assert.match(formFor(ctx,'unlink_payment','PAID').extra,/بعملة الفاتورة.*4\.000 KWD.*44\.00.*40\.00.*-4\.00/);
  assert.match(formFor(ctx,'unlink_payment','MATCH').extra,/دون إنشاء دفعة جديدة.*A.*5\.000 KWD/);
  const undo = entry('unlink_payment','U-MATCH',{invoice:'KWD',transactionRef:'MATCH',note:'Restore'},day);
  const restored = context([...events,undo],'unreconcile-payment');
  assert.doesNotMatch(render(restored),/acc-collections-unlink_payment\/MATCH/);
  restored.state.banking.cheques.push({paymentRef:'PAID'});
  assert.doesNotMatch(render(restored),/acc-collections-unlink_payment\/PAID/);
  restored.state.banking.cheques.pop();
  restored.state.collections.withheld.push({ref:'PAID'});
  assert.doesNotMatch(render(restored),/acc-collections-unlink_payment\/PAID/);
});

test('Supplier refunds use incoming quotes and show the advance exchange loss independently of the wallet',()=>{
  const ctx = context([...source,entry('advance','SUP',{party,amount:'4',fxAccount:'K1',paymentRateRef:'KB',direction:'ap'},day)]);
  const form = formFor(ctx,'refund_advance','SUP');
  assert.equal(form.elements.paymentRateRef.value,'KS');
  form.change('fxAccount','K2');
  assert.match(form.hint.textContent,/48\.00 SAR.*44\.00 SAR.*-4\.00 SAR.*0\.00 SAR.*4\.000 KWD/);
  const match = formFor(ctx,'allocate_advance','SUP');
  assert.equal(match.elements.invoice.value,'AP');
  match.change('amount','3');
  assert.match(match.hint.textContent,/36\.00 SAR.*30\.00 SAR.*-6\.00 SAR/);
});

test('Unlinking a domestic allocation reopens the original advance and records the undo reference',()=>{
  const allocation = entry('allocate_advance','L-MATCH',{invoice:'SAR',transactionRef:'LOCAL',amount:'25'},day);
  const list = [...source,local,allocation];
  const form = formFor(context(list),'unlink_payment','L-MATCH');
  assert.match(form.extra,/دون إنشاء دفعة جديدة.*LOCAL.*25\.00 SAR/);
  const raw = {invoice:'SAR',transactionRef:'L-MATCH',ref:'L-UNDO',note:'Reopen',date:day};
  const [path,{event}] = payload(form,raw);
  assert.equal(path,'event');
  assert.equal(event.type,'unlink_payment');
  const ctx = context([...list,event],'unreconcile-payment');
  const row = render(ctx,true)[0];
  assert.deepEqual([row['فك ارتباط سند'],row['دفعة مقدمة'],row['الحالة']],['L-UNDO','LOCAL','فُك الارتباط']);
  assert.doesNotMatch(render(ctx),/acc-collections-unlink_payment\/L-MATCH/);
});
