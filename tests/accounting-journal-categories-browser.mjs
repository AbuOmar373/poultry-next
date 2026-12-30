import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('تختار اليومية مجموعة استقطاع المورد وتعيد تسعير القيد حسب تاريخ النسبة وحساب الشركة',
  'journal-categories',async({page,origin,post,submit})=>{
    const period='mode=demo&month=2025-02';
    const group='محلي',party='مورد الخدمات';
    await post('settings?mode=demo',{start:'2025-01-01',name:'مزرعة بيّاض'});
    await post('accounts?mode=demo',{code:'2901',name:'استقطاع محلي',group:'liability',accountType:'Tax'});
    await post('event?mode=demo',{event:{ref:'CAP',type:'capital',date:'2025-01-01',cashAccount:'111',amount:'500'}});
    await post('accounting/professional?mode=demo',{kind:'tax-withholding-category',code:'SERV',version:0,
      values:{name:'خدمات',account:'2901',associations:[{party,group,side:'supplier'}],rates:[
        {group,rate:'5',fromDate:'2025-01-01',toDate:'2025-01-31'},
        {group,rate:'8',fromDate:'2025-02-01',toDate:'2025-02-28'},
      ]}});
    await page.goto(origin+'/accounts/journal-entry?desk=professional&'+period,{waitUntil:'domcontentloaded'});
    await page.locator('.acc-detail [data-action=acc-journal][data-value=""]').click();
    const form=page.locator('#dialog[open] #acc-journal');
    const field=name=>form.locator('[name="'+name+'"]');
    await field('ref').fill('WH-GROUP');
    await field('date').fill('2025-01-31');
    await field('note').fill('خدمات المورد');
    await field('account0').selectOption('519');
    await field('debit0').fill('100');
    await field('account1').selectOption('111');
    await field('credit1').fill('100');
    await form.locator('.je-withholding summary').click();
    await field('jeTaxSide').selectOption('supplier');
    await field('party').fill(party);
    assert.equal(await field('jeTaxTemplate').inputValue(),'@SERV');
    assert.equal(await field('jeTaxGroup').inputValue(),group);
    assert.equal(Number(await field('jeTaxRate').inputValue()),5);
    await field('date').fill('2025-02-01');
    assert.equal(Number(await field('jeTaxRate').inputValue()),8);
    await field('jeTaxGroup').selectOption('');
    assert.equal(await field('jeTaxSide').evaluate(el=>el.validity.valid),false);
    await field('jeTaxGroup').selectOption(group);
    await form.locator('.je-preview summary').click();
    const text=await form.locator('.je-preview .acc-invoice').innerText();
    for (const term of ['SERV',group,'2901','92.00']) assert(text.includes(term),text);
    const request=await submit(form,'accounting/journal-entry');
    assert.deepEqual(request.event.withholding,{side:'supplier',category:'SERV',group});
    const state=await (await page.request.get(origin+'/api/state?'+period)).json();
    assert.equal(state.balances['2901'],-800);
    assert.equal(state.balances['111'],40800);
  });
