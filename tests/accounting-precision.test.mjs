import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, normalizeEvent } from '../lib/engine.mjs';
import { buildMonthlyReport } from '../lib/monthly-report.mjs';
import { isolate } from './fixtures/isolate.mjs';
import { priceLines } from '../public/invoice-lines.js';

const date = '2025-01-01', month = '2025-01';
function ledger(events, currency = 'KWD') {
  return { name:'بيّاض', start:date, mode:'demo', barns:[{code:'H',name:'حظيرة'}],
    locations:[{code:'MAIN',name:'المستودع'}], items:[{code:'F',group:'feed',unit:'kg',name:'علف'}],
    professional:[{kind:'company',currency}],events:events.map(e=>({date,...e})) };
}

test('تحويل كسور العملة والتقريب التراكمي لضريبة البنود دون فقد الأجزاء الصغيرة', () => {
  const rows = [{net:3,vat:1500},{net:3,vat:1500},{net:4,vat:1500}];
  const fractions = priceLines(rows,3,1000000,3);
  assert.deepEqual(fractions.lines.map(r=>[r.bookNet,r.bookTax]),[[3,0],[3,1],[4,1]]);
  const converted = priceLines(rows,2,305000,3);
  assert.equal(converted.bookNet,31);
  assert.equal(converted.bookTax,6);
  assert.equal(converted.lines.reduce((s,l)=>s+l.bookNet+l.bookTax,0),37);
  assert.equal(priceLines(rows,3,1000000,2).bookNet,1);
});

test('توزيع تكاليف التربية والإنتاج والمخزون يعتمد وحدة الدفتر ولا يتسرب لدفتر آخر', () => {
  const data = ledger([
    {type:'flock',ref:'FLOCK',flock:'B',code:'B',barn:'H',count:2,price:'0.0255',freight:'0.001',party:'المورد'},
    {type:'purchase',ref:'P',party:'المورد',item:'F',location:'MAIN',qty:'1.25',price:'2.0004',freight:'0.001'},
    {type:'consume',ref:'C',flock:'B',item:'F',location:'MAIN',qty:'1.25'},
  ]);
  const result = compute(data,month);
  assert.equal(result.basePrecision,3);
  assert.equal(result.moneyScale,1000);
  assert.deepEqual(result.invoices.map(i=>i.total),[52,2502]);
  assert.equal(result.balances['141'],2554);
  const sar = ledger([{type:'capital',ref:'M',amount:'1.23'}],'SAR');
  assert.equal(compute(sar,month).balances['111'],123);
  assert.throws(()=>normalizeEvent({type:'capital',date,ref:'C',amount:'1.234'},'AED'));
  assert.throws(()=>normalizeEvent({type:'capital',date,ref:'C',amount:'1.2345'},'KWD'));
  const snapshot = buildMonthlyReport(data,month);
  assert.equal(snapshot.summary.rearingCost,2554);
  assert.equal(snapshot.policies.moneyScale,1000);
  assert.match(JSON.stringify(snapshot.sections),/2\.554/);
  const production = ledger([
    {type:'open_flock',ref:'FLOCK',code:'B',barn:'H',count:2,amount:'0.031',producing:'yes',lastDay:'2025-01-31'},
    {type:'daily',ref:'D',flock:'B',collected:2,rejected:0,waste:0,dead:0},
  ],'OMR');
  const report = buildMonthlyReport(production,month);
  assert.equal(report.summary.unitCost,0.0155);
  assert.equal(report.flocks[0].unitCost,report.summary.unitCost);
  assert.equal(report.summary.trayCost,report.summary.unitCost * 30);
});

test('الافتتاح والميزانية والاستحقاق والقيد والفاتورة والسداد والتقرير تتفق على الفلس الواحد', async t => {
  await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  let cookie;
  async function api(path,body,status=200) {
    const response = await handle(new Request(origin+'/api/'+path,{
      headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie ?? ''},
      method:body?'POST':'GET',body:JSON.stringify(body),
    }));
    const result = await response.json();
    assert.equal(response.status,status,path+' '+(body?.event?.ref ?? '')+' '+(result.error ?? ''));
    cookie ??= response.headers.get('set-cookie').split(';')[0];
    return result;
  }
  const post=(event,status=201)=>api('event',{event:{date,...event}},status);
  const setup=(kind,code,values)=>api('accounting/professional',{kind,code,values,version:0});
  const state=()=>api('state?month='+month);
  await api('register',{tenant:'precision',farmName:'بيّاض',username:'owner',name:'المالك',
    email:'precision@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{start:date,name:'بيّاض'});
  await setup('company','company',{name:'المزرعة',abbr:'F',currency:'KWD'});
  const annual = await setup('annual-budget','PLAN',{account:'406',amount:'120.007',
    from:month,to:'2025-12',versions:Array(12).fill(0)});
  assert.equal(annual.amounts.reduce((n,r)=>n+r,0),120007);
  const budget = await api('accounting/budget',{month,version:1,targets:[{account:'406',amount:'1.003'}]});
  assert.equal(budget.lines[0].amount,1003);
  await api('accounting/import',{kind:'opening',rows:[
    {ref:'AR',party:'العميل',direction:'ar',amount:'0.001',dueDate:date},
  ]},201);
  await post({type:'capital',ref:'OPEN',amount:'10.003'});
  const lines = [{account:'111',credit:'0.001'},{account:'406',debit:'0.001'}];
  await post({type:'journal_template',ref:'JT',name:'مصروف',lines});
  await post({type:'journal',ref:'J',journalTemplate:'JT',note:'مصروف',lines});
  await post({type:'journal',ref:'J2',note:'خطأ',lines:[lines[0],{account:'406',debit:'0.002'}]},400);
  const line = {item:'F01',qty:'1',price:'0.003',location:'MAIN',taxRate:'15'};
  const invoice = {type:'purchase',ref:'P',party:'مورد',lines:[line,{...line,freight:'0.001'}]};
  await post(invoice);
  assert.equal((await post(invoice)).alreadySaved,true);
  await post({type:'credit_note',ref:'N',invoice:'P',lineNo:2,note:'خصم',amount:'0.001'});
  await post({type:'pay',ref:'PAY',invoice:'P',amount:'0.007'});
  await post({type:'receive',ref:'RCV',invoice:'AR',amount:'0.001'});
  const data = await state();
  assert.equal(data.baseCurrency,'KWD');
  assert.equal(data.basePrecision,3);
  assert.equal(data.moneyScale,1000);
  assert.equal(data.balances['111'],9996);
  assert.equal(data.invoices.find(r=>r.ref==='P').balance,0);
  assert.equal(data.invoices.find(r=>r.ref==='AR').balance,0);
  assert.equal(data.trial.reduce((sum,r)=>sum+r.debit-r.credit,0),0);
  const {snapshot,html} = await api('monthly-report?month='+month);
  assert.equal(snapshot.policies.moneyScale,1000);
  assert.equal(snapshot.currency,'KWD');
  assert.match(html,/9\.996/);
  assert.doesNotMatch(html,/هللة|جزء من مئة|بمنزلتين/);
});
