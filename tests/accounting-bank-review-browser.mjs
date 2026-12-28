import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('مراجعة كشف شهرين وحفظ الرصيد ومطابقة الإيداع وتصدير السجل وفك المطابقة',
  'bank-review',async ({page,origin,post,submit})=>{
    const start='2025-01-01',month='2025-02';
    await post('settings?mode=demo',{name:'مزرعة الاختبار',start});
    await post('event?mode=demo',{event:{type:'capital',date:'2025-01-02',cashAccount:'111',ref:'CAP',amount:'100'}});
    await post('accounting/bank-statement?mode=demo',{cashAccount:'111',precision:2,currency:'SAR',rows:[
      {reference:'CAP',date:'2025-01-07',amount:10000,memo:'credit one'},
      {reference:'FEE',date:'2025-02-01',amount:-55},
    ]});
    await page.goto(origin+'/accounts/bank-feed?mode=demo&month='+month+'&account=111&desk=professional',
      {waitUntil:'domcontentloaded'});
    const desk=page.locator('.bf-desk'),filters=desk.locator('#acc-bf-filters');
    const tab=async key=>{
      await desk.locator('.bf-nav a[href*="bfView='+key+'"]').click();
      await page.locator('[data-bf-view="'+key+'"]').waitFor();
    };
    const checks=desk.locator('[data-bf-check]');
    await checks.first().waitFor();
    assert(await desk.locator('.bf-nav .primary').evaluate(tab=>{
      const style=getComputedStyle(tab);
      return style.backgroundColor!==style.color;
    }));
    assert.equal(await checks.count(),1);
    await filters.locator('[name=bfFrom]').fill(start);
    await filters.locator('[type=submit]').click();
    await checks.nth(1).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('bfFrom'),start);
    await page.reload({waitUntil:'domcontentloaded'});
    await checks.nth(1).waitFor();
    await checks.first().click();
    await checks.last().click({modifiers:['Shift']});
    assert.equal(await desk.locator('[data-bf-count]').textContent(),'2');
    await desk.locator('[data-bf-all]').uncheck();
    assert(await desk.locator('.bf-selection').isHidden());
    await desk.locator('[data-action=acc-feed-balance]').click();
    const balance=page.locator('#acc-feed-balance');
    await balance.locator('[name=amount]').fill('100');
    assert.equal((await submit(balance,'accounting/bank-balance')).amount,10000);
    await desk.locator('[data-action=acc-feed-drop-balance]').waitFor();
    await tab('imports');
    await desk.locator('a[href*="bfBatch="]').first().click();
    await desk.locator('tr').filter({hasText:'credit one'}).locator('a[href*="bfRow="]').click();
    const current=desk.locator('[data-bf-focus]');
    await current.waitFor();
    assert.match(await current.innerText(),/credit one/);
    await current.locator('[data-action=acc-feed-pick]').first().click();
    const form=page.locator('#acc-feed-allocate');
    assert.equal(Number(await form.locator('[name=portion0]').inputValue()),100);
    await submit(form,'accounting/bank-match');
    await tab('history');
    const cancel=desk.locator('[data-action=void]');
    await cancel.waitFor();
    assert.equal(await cancel.count(),1);
    const [file]=await Promise.all([page.waitForEvent('download'),page.locator('[data-action=acc-export]').click()]);
    assert.match(file.suggestedFilename(),/\.csv$/i);
    assert.match(await (await file.createReadStream()).toArray().then(items=>Buffer.concat(items).toString()),/CAP/);
    await cancel.click();
    const undo=page.locator('#void-form');
    await undo.locator('[name=reason]').fill('مراجعة الكشف');
    await submit(undo,'void');
    await cancel.waitFor({state:'detached'});
    await tab('statement');
    await desk.getByText('CAP',{exact:true}).first().waitFor();
    await page.emulateMedia({media:'print'});
    assert.equal(await filters.isVisible(),false);
    await page.emulateMedia({media:'screen'});
    await page.setViewportSize({width:375,height:812});
    await tab('transactions');
    assert.equal(await checks.count(),2);
    const fits=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);
    assert(await fits());
    await page.locator('#language').selectOption('en');
    await page.locator('html[lang=en]').waitFor();
    assert(await fits());
  });
