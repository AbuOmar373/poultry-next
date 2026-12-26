import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('حفظ إعدادات المحاسبة وتطبيقها على الحركات الجديدة مع حماية الأدوار والسنوات والمستندات السابقة', async t => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const date = '2025-01-01';
  async function api(cookie, path, body, status = 200) {
    const response = await handle(new Request(origin + '/api/' + path, {
      method:body ? 'POST' : 'GET', body:JSON.stringify(body),
      headers: { Cookie:cookie, Origin:origin, 'Content-Type':'application/json' },
    }));
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(data).slice(0, 250));
    return response.headers.get('set-cookie')?.split(';')[0] ?? data;
  }
  const password = 'Temporary-owner-123';
  const register = tenant => api('', 'register', {
    tenant, farmName:tenant, username:'owner', name:'مالك', email:tenant+'@example.test', password,
  }, 201);
  const owner = await register('pro-owner');
  const other = await register('pro-other');
  await api(owner, 'settings', { name:'بيّاض', start:date });
  async function as(role) {
    await api(owner, 'users', { username:role, role, name:role, password }, 201);
    return api('', 'login', { tenant:'pro-owner', username:role, password });
  }
  const accountant = await as('accountant');
  const warehouse = await as('warehouse');
  const state = (cookie = owner) => api(cookie, 'state?month=2025-02');
  const save = (kind, code, values, version = 0, status = 200, cookie = owner) =>
    api(cookie, 'accounting/professional', { kind, code, values, version }, status);
  const post = (event, status = 201) => api(owner, 'event', { event:{ date, ...event } }, status);
  const company = { name:'المزرعة الأولى', abbr:'FARM', address:'الرياض' };
  await save('company','company',company,0,403,accountant);
  await save('policy','policy',{},0,403,warehouse);
  await save('policy','policy',{graceDays:5},0,400);
  await save('subscriptions','subscriptions',{cycles:3,graceDays:2,staleDays:5},0,400);
  await save('company','company',company);
  await save('company','company',company,0,409);
  await save('unknown','code',{},0,400);
  const year = { name:'FY25',from:'2025-01',to:'2025-12' };
  await save('fiscal-year','FY25',year,0,200,accountant);
  await save('fiscal-year','FY26',year,0,400);
  assert.deepEqual((await api(owner,'state?mode=demo')).professional,[]);
  assert.deepEqual((await api(other,'state')).professional,[]);
  for (const ref of ['MAIN','C1','C2']) await post({type:'cost_center',ref,name:ref});
  await save('dimension','center',{name:'مركز',defaultRef:'MAIN',required:true});
  await save('allocation','ALLOC',{name:'التوزيع',source:'MAIN',from:date,
    targets:[{center:'C1',percent:'60'},{center:'C2',percent:'40'}]});
  await post({type:'payment_term',ref:'D30',days:'30',name:'شهر'});
  await api(owner,'master',{kind:'account',value:{code:'1108',name:'الحساب المصرفي',group:'asset',cash:true}},201);
  await post({type:'payment_mode',name:'تحويل',ref:'WRONG',modeType:'bank',defaultAccount:'406'},400);
  await post({type:'payment_mode',name:'تحويل',ref:'BANK',modeType:'bank',defaultAccount:'1108'});
  const policy = {purchaseTerm:'D30',paymentMode:'BANK',enforceFreshRates:true,staleDays:2,showBalances:true};
  await save('policy','policy',policy);
  await post({type:'fx_account',ref:'USD-BANK',currency:'USD',precision:2,fxName:'أمريكي'});
  await post({type:'fx_rate',ref:'USD',currency:'USD',fxRate:'3.75',purpose:'market'});
  await save('item-tax','VAT',{name:'صنف',item:'F01',percent:'5',appliesTo:'purchase'});
  const invoice = {type:'purchase',ref:'PO',qty:'2',price:'10',location:'MAIN',item:'F01',party:'مورد'};
  await post({...invoice,date:'2025-01-05',invoiceRateRef:'USD'},400);
  await post(invoice);
  const po = (await state()).events.find(e => e.ref === 'PO');
  assert.equal(po.taxRate,'5.00');
  assert.equal(po.dueDate,'2025-01-31');
  assert.equal(po.postedCompany.name,company.name);
  assert.equal(po.center,'MAIN');
  assert.deepEqual(po.centerAllocation.map(row=>row.bps),[6000,4000]);
  const redacted = await state(warehouse);
  assert.equal(redacted.professional,undefined);
  const copy = redacted.events.find(row=>row.ref==='PO');
  for (const field of ['postedCompany','centerAllocation','defaulted','taxRate','termRef'])
    assert.equal(copy[field],undefined);
  await save('item-tax','VAT',{name:'صنف',item:'F01',percent:'15',appliesTo:'purchase'},1);
  await save('company','company',{...company,name:'اسم جديد'},1);
  assert.equal((await post(invoice)).alreadySaved,true);
  await post({...invoice,ref:'PO2'});
  const posted = await state();
  assert.deepEqual(posted.invoices.slice(0,2).map(row=>row.tax),[100,300]);
  assert.equal(posted.events.find(e=>e.ref==='PO').postedCompany.name,company.name);
  await post({type:'capital',cashAccount:'1108',ref:'CAP',amount:'50'});
  const payment = {type:'pay',ref:'OUT',invoice:'PO',amount:'5'};
  await post(payment);
  assert.equal((await state()).balances['1108'],4500);
  await save('policy','policy',{...policy,paymentMode:''},1);
  assert.equal((await post(payment)).alreadySaved,true);
  await api(owner,'void',{ref:'C1',reason:'اختبار'},400);
  await api(owner,'void',{ref:'D30',reason:'اختبار'},400);
  await save('distribution','WEIGHTS',{name:'شهري',percentages:Array(11).fill('8').concat('12')});
  const annual = {account:'406',from:year.from,to:year.to,amount:'1000.01',distribution:'WEIGHTS',
    distributionVersion:1,versions:Array(12).fill(0)};
  await save('annual-budget','PLAN',annual);
  const plans = (await state()).budgets;
  assert.equal(plans.length,12);
  assert.equal(plans.reduce((total,row)=>total+row.lines[0].amount,0),100001);
  await save('annual-budget','PLAN',{...annual,amount:'2000'},1,400);
  assert.deepEqual((await state()).budgets,plans);
  await save('subscriptions','subscriptions',{graceDays:3,cycles:3,prorate:true,cancelAfterGrace:true});
  await post({type:'subscription_plan',ref:'PLAN-S',name:'دوري',amount:'31',interval:1,flow:'income'});
  await post({type:'subscription',ref:'SUB',party:'عميل',cycles:3,serviceStart:'2025-01-16',planRef:'PLAN-S'});
  await save('subscriptions','subscriptions',{graceDays:30,cycles:6,prorate:false,cancelAfterGrace:false},1);
  const sub = (await state()).accruals.subscriptions[0];
  assert.equal(sub.stopDate,'2025-01-20');
  assert.equal(sub.schedule[0].amount,1600);
  assert.equal(sub.schedule[1].dueDate,'2025-02-01');
  assert.equal(sub.schedule[1].cancelled,true);
  const settle = {type:'subscription_charge',ref:'PAY',date:'2025-02-05',subscriptionRef:'SUB',cashAccount:'111'};
  await post({...settle,cycle:2},400);
  await post({...settle,cycle:1});
  assert.equal((await state()).balances['111'],1600);
  await save('fiscal-year','FY25',{...year,disabled:true},1);
  await post({...invoice,ref:'LOCKED'},400);
  await api(owner,'void',{ref:'PAY',reason:'اختبار'},400);
  assert.equal((await state()).balances['111'],1600);
});
