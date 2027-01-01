import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('ربط هدف مندوب مبيعات بالتوزيع الشهري ومراجعته وتعديله وحذفه',
  'monthly-sales',async({page,origin,post,submit})=>{
    const setup='accounting/professional';
    await post('settings',{start:'2025-01-01',name:'مزرعة النخيل'});
    await post(setup,{kind:'fiscal-year',code:'FY',version:0,
      values:{name:'سنة النشاط',from:'2025-11',to:'2026-10'}});
    await post(setup,{kind:'distribution',code:'WINTER',version:0,
      values:{name:'الشتاء',fiscalYear:'FY',percentages:[50,30,20,0,0,0,0,0,0,0,0,0]}});
    await page.goto(origin+'/accounts/budget?month=2026-01&desk=professional&section=monthly-distribution',
      {waitUntil:'domcontentloaded'});
    const card=page.locator('[data-md="WINTER"]');
    const people=card.locator('[data-action=acc-mdtarget-list-salesPerson]');
    const dialog=page.locator('#dialog[open]');
    const form=page.locator('#acc-mdtarget-save');
    const field=key=>form.locator('[name="'+key+'"]');
    const action=op=>dialog.locator('[data-action="acc-mdtarget-'+op+'"]');
    await people.click();
    await action('new-salesPerson').click();
    assert.equal(await field('fiscalYear').inputValue(),'FY');
    assert.equal(await field('distribution').inputValue(),'WINTER');
    await field('name').fill('زيد');
    assert.equal(await form.evaluate(f=>f.checkValidity()),false);
    await field('quantity').fill('7.001');
    await field('amount').fill('120.02');
    await field('itemGroup').selectOption('feed');
    await field('period').selectOption('quarterly');
    const rows=form.locator('[data-target-preview] tbody tr:not(.total)');
    assert.equal(await rows.count(),4);
    assert.match(await rows.first().textContent(),/3\.501/);
    assert.match(await rows.first().textContent(),/60\.01/);
    const sent=await submit(form,setup);
    assert.equal(sent.values.scope,'salesPerson');
    assert.equal(sent.values.itemGroup,'feed');
    await people.filter({hasText:'· 1'}).click();
    const href=await dialog.locator('a.acc-link').filter({hasText:'زيد'}).getAttribute('href');
    assert.deepEqual(JSON.parse(new URL(href,origin).searchParams.get('csMulti')),{salesPerson:['زيد']});
    await action('view').click();
    await dialog.locator('[data-target-details] select').selectOption('half-yearly');
    assert.equal(await dialog.locator('[data-target-preview] tbody tr:not(.total)').count(),2);
    await action('list-salesPerson').click();
    await action('edit').click();
    assert.equal(await field('quantity').inputValue(),'7.001');
    await field('amount').fill('80');
    const edited=await submit(form,setup);
    assert.equal(edited.version,1);
    await people.click();
    await action('delete').click();
    const removed=await submit(page.locator('#acc-mdtarget-delete'),setup);
    assert.equal(removed.version,2);
    await people.filter({hasText:'· 0'}).waitFor();
  });
