import assert from 'node:assert/strict';
import test from 'node:test';
import { compute } from '../lib/engine.mjs';
import { buildMonthlyReport } from '../lib/monthly-report.mjs';
import { validateValuationMethod, valuationLocked } from '../lib/stock-valuation.mjs';
import { isolate } from './fixtures/isolate.mjs';

const month='2025-01';
const start=month+'-01';
const store={item:'F01',location:'MAIN'};
const buy=(ref,price,qty='2')=>({type:'purchase',ref,date:start,...store,party:'مورد',price,qty});
const sale=(ref,day,location='MAIN',qty='1')=>({type:'sale',ref,date:'2025-01-0'+day,
  ...store,location,party:'عميل',product:'item',price:'12',qty});
const back=(ref,invoice)=>({type:'return_item',date:'2025-01-04',ref,invoice,qty:'1',note:'مرتجع'});
const farm=(valuationMethod,events,currency='SAR')=>({
  mode:'live',start,events:events.map((event,i)=>({...event,seq:i+1})),professional:[{kind:'company',valuationMethod,currency}],
  locations:[{code:'MAIN',name:'الرئيسي'},{code:'B',name:'الفرعي'}],barns:[],
  items:[{code:'F01',name:'العلف',unit:'كجم',group:'feed'}],
});

test('يصرف مخزون المواد بحسب ترتيب الورود لكل مستودع ويحفظ تكلفة التحويل الداخلي',()=>{
  const events=[buy('LOW','2'),buy('HIGH','8'),
    {type:'transfer',date:'2025-01-02',...store,ref:'T',to:'B',qty:'1'},
    sale('BRANCH',3,'B'),sale('MAIN',4,'MAIN','2'),sale('LAST',5)];
  for (const [method,prices] of [['FIFO',[200,1000,800]],['LIFO',[800,1000,200]],
    ['Moving Average',[500,1000,500]],[undefined,[500,1000,500]]]) {
    const data=farm(method,events);
    const result=compute(data,month);
    assert.deepEqual(result.materialMoves.slice(3).map(m=>-m.value),prices);
    assert.equal(result.materialMoves[2].balanceValue,2000);
    assert.deepEqual(result.inventory[0].locations,{MAIN:0,B:0});
    assert.equal(result.balances['121'],0);
    assert.equal(result.balances['518'],2000);
    assert.deepEqual(compute(data,month).materialMoves,result.materialMoves);
    const policy=buildMonthlyReport(data,month,result).policies.materials;
    assert.match(policy,method==='FIFO'?/الوارد أولًا/:method==='LIFO'?/الوارد أخيرًا/:/متوسط/);
  }
});

test('يرد البند بتكلفته الأصلية ويستخدم طبقة المخزون المتاحة عند نفاد المشتريات الأصلية',()=>{
  for (const [method,selected] of [['FIFO','HIGH'],['LIFO','LOW']]) {
    const events=[buy('LOW','2','1'),buy('HIGH','8','1')];
    const value=method==='FIFO'?800:200;
    const returned=compute(farm(method,[...events,back('R',selected)]),month);
    assert.equal(returned.balances['121'],1000-value);
    assert.equal(returned.balances['5200'],0);
    const sold=sale('S',3);
    const restored=compute(farm(method,[...events,sold,back('R','S')]),month);
    assert.equal(restored.balances['121'],1000);
    assert.equal(restored.balances['518'],0);
    const replaced=compute(farm(method,[...events,sold,back('R',selected==='HIGH'?'LOW':'HIGH')]),month);
    assert.equal(replaced.balances['121'],0);
    assert.equal(replaced.balances['5200'],value-(1000-value));
  }
});

test('توزيع أجزاء الفلس على الصرف الجزئي لا يغيّر قيمة طبقة الاستلام أو الرصيد الختامي',()=>{
  const events=[{type:'open_stock',ref:'OPEN',date:start,...store,qty:'3',amount:'1.001'},
    sale('S1',2),sale('S2',3),sale('S3',4)];
  for (const method of ['FIFO','LIFO']) {
    const result=compute(farm(method,events,'KWD'),month);
    assert.deepEqual(result.materialMoves.map(m=>m.value),[1001,-334,-333,-334]);
    assert.equal(result.report.stockValue,0);
    assert.equal(result.balances['518'],1001);
  }
  assert(!valuationLocked(farm('FIFO',[{type:'capital'}, {type:'sale',product:'eggs'}])));
  assert(valuationLocked(farm('FIFO',[{type:'sale',lines:[{item:'F01'}]}])));
  assert.throws(()=>validateValuationMethod('OTHER',farm('FIFO',[])));
});

test('تُثبَّت طريقة الشركة بعد أول حركة مواد حتى عند عرض شهر أسبق',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  let cookie='';
  async function api(route,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+route,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},
    }));
    const result=await response.json();
    assert.equal(response.status,status,route+' '+(result.error || ''));
    cookie ||= response.headers.get('set-cookie')?.split(';')[0] ?? '';
    return result;
  }
  await api('register',{tenant:'stock-valuation',username:'owner',name:'المالك',farmName:'المزرعة',
    password:'Temporary-owner-123',email:'stock-valuation@example.test'},201);
  await api('settings',{name:'المزرعة',start:'2024-12-01'});
  const configure=(version,valuationMethod,status)=>api('accounting/professional',
    {kind:'company',code:'company',version,values:{name:'المزرعة',abbr:'ABC',valuationMethod}},status);
  const before=await api('state?month=2024-12');
  assert.equal(before.valuationMethod,'Moving Average');
  assert.equal(before.valuationLocked,false);
  await configure(0,'LIFO');
  await configure(1,'FIFO');
  for (const event of [buy('LOW','2'),buy('HIGH','8'),sale('SALE',3)]) await api('event',{event},201);
  const prior=await api('state?month=2024-12');
  assert.equal(prior.valuationLocked,true);
  assert.equal(prior.valuationMethod,'FIFO');
  assert.match((await configure(2,'LIFO',400)).error,/طريقة تقييم المخزون/);
  await configure(2,'FIFO');
  assert.equal((await api('state?month='+month)).balances['518'],200);
});
