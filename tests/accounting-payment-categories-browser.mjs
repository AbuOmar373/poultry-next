import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('تطبّق فئة المورد عند السداد السريع وتنتقل عتبة الاستقطاع عبر بنود سند الدفع',
  'payment-withholding',async({page,origin,post,submit})=>{
    const period='mode=demo&month=2025-02';
    const party='مورد الحبوب',group='محلي',code='WH-LOCAL';
    const first='2025-01-01';
    await post('settings?mode=demo',{start:first,name:'مزرعة النخيل'});
    await post('event?mode=demo',{event:{type:'capital',ref:'OPEN',amount:'500',cashAccount:'111',date:first}});
    for (const ref of ['P-A','P-B','P-C']) await post('event?mode=demo',{event:{
      type:'purchase',ref,party,item:'F01',qty:'1',price:'100',location:'MAIN',date:'2025-02-03',
    }});
    await post('accounting/professional?mode=demo',{kind:'tax-withholding-category',code,version:0,values:{
      name:'استقطاع محلي',account:'WH1',basis:'gross',taxOnExcess:true,disableTransactionThreshold:true,
      rates:[{fromDate:first,toDate:'2025-12-31',group,rate:'10',cumulativeThreshold:'150'}],
      associations:[{side:'supplier',party,group}],
    }});
    await page.goto(origin+'/accounts?'+period,{waitUntil:'domcontentloaded'});
    await page.locator('.acc-shortcuts [data-action=event][data-value=pay]').click();
    const quick=page.locator('#event-form[data-type=pay]');
    const q=name=>quick.locator('[name="'+name+'"]');
    await q('invoice').selectOption('P-A');
    await q('ref').fill('QUICK-WH');
    await q('date').fill('2025-02-05');
    assert.equal(await q('withholdingCategory').inputValue(),code);
    assert.equal(await q('withholdingGroup').inputValue(),group);
    assert(await q('withholdingRate').isDisabled());
    assert.match(await q('withholdingCategory').locator('..').innerText(),/100\.00/);
    const payment=await submit(quick,'event');
    assert.equal(payment.event.withholdingCategory,code);
    assert.equal(payment.event.withholdingRate,undefined);

    await page.goto(origin+'/accounts/payments?desk=professional&'+period,{waitUntil:'domcontentloaded'});
    await page.locator('.acc-detail [data-action=acc-payments-new]').first().click();
    const form=page.locator('#acc-payments-entry');
    const field=name=>form.locator('[name="'+name+'"]');
    await field('type').selectOption('pay');
    await field('date').fill('2025-02-09');
    await field('ref').fill('ENTRY-WH');
    await field('party').fill(party);
    await field('cashAccount').selectOption('111');
    await field('amount').fill('200');
    await form.locator('[data-pe-outstanding]').click();
    assert.equal(await field('withholdingCategory').inputValue(),code);
    assert.equal(await field('withholdingGroup').inputValue(),group);
    assert.match(await form.locator('[data-pe-tax-amount]').innerText(),/15\.00/);
    assert.match(await form.locator('[data-pe-net]').innerText(),/185\.00/);
    await field('withholdingCategory').selectOption('');
    assert(await field('withholdingRate').isEnabled());
    assert.match(await form.locator('[data-pe-net]').innerText(),/200\.00/);
    await field('withholdingCategory').selectOption(code);
    const {event}=await submit(form,'accounting/payment-entry');
    assert.equal(event.withholdingCategory,code);
    assert.equal(event.withholdingGroup,group);
    assert.equal(event.withholdingRate,undefined);
    assert.equal(event.entries.length,2);
    const state=await (await page.request.get(origin+'/api/state?'+period)).json();
    assert.equal(state.balances.WH1,-1500);
    assert.equal(state.balances['111'],21500);
    assert.equal(state.events.find(e=>e.ref==='QUICK-WH').postedWithholding.tax,0);
    assert.deepEqual(state.collections.withheld.map(r=>r.tax).sort((a,b)=>a-b),[500,1000]);
  });
