import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تخصيص دفعتين عند الشراء ثم البيع وإعادة التقييم وإقفال المخزون', 'stock-bundles-ui',
  async ({page,origin,post,submit})=>{
    const month='?month=2025-01';
    const state=async()=> (await page.request.get(origin+'/api/state'+month)).json();
    await post('settings',{name:'مزرعة الرابية',start:'2025-01-01'});
    await page.goto(origin+'/items?code=F01&month=2025-01#details',{waitUntil:'domcontentloaded'});
    const card=page.locator('#item-form');
    await card.locator('[name=hasBatchNo]').check();
    await card.locator('[name=hasSerialNo]').check();
    const [saved]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/master'),
      card.locator('.item-heading [type=submit]').click(),
    ]);
    assert(saved.ok(),await saved.text());
    const item=await saved.json();
    assert(item.hasBatchNo && item.hasSerialNo && item.wholeUnit);
    for (const code of ['LOT1','LOT2']) await post('inventory/document',{kind:'stock-batch',version:0,code,
      values:{item:'F01',manufactured:'2025-01-01',expiry:'2025-02-28'}});
    const open=path=>page.goto(origin+path+month,{waitUntil:'domcontentloaded'});
    await open('/stock/stock-entry');
    const desk=page.locator('.stock-workspace');
    await desk.locator('[data-action=event][data-value=purchase]').click();
    const form=page.locator('#dialog[open] form');
    const field=name=>form.locator('[name="'+name+'"]');
    await field('item').selectOption('F01');
    await field('ref').fill('PO');
    await field('location').selectOption('MAIN');
    await field('party').fill('المورد');
    await field('qty').fill('3');
    await field('price').fill('10');
    await field('date').fill('2025-01-03');
    await form.locator('[data-track-add]').click();
    const batches=form.locator('[data-track-batch]');
    const serials=form.locator('[data-track-serials]');
    for (const [i,batch,qty,numbers] of [[0,'LOT1','2','A B'],[1,'LOT2','1','C']]) {
      await batches.nth(i).selectOption(batch);
      await serials.nth(i).fill(numbers);
      await form.locator('[data-track-qty]').nth(i).fill(qty);
    }
    const input=await submit(form,'event');
    assert.equal(input.event.tracking.length,2);
    await open('/accounts/sales-invoices');
    await page.locator('.si-desk [data-action=acc-lines-sale]').first().click();
    await field('ref').fill('SO');
    await field('party').fill('العميل');
    await field('item_1').selectOption('F01');
    await field('location_1').selectOption('MAIN');
    await field('qty_1').fill('1');
    await field('price_1').fill('15');
    await field('date').fill('2025-01-05');
    await batches.selectOption('LOT1');
    await form.locator('[data-serial-picker]').selectOption('B');
    assert.equal(await serials.inputValue(),'B');
    await submit(form,'event');
    const records=(await state()).stockRecords;
    assert.equal(records.find(r=>r.ref==='SO' && r.kind==='stock-bundle').serials[0],'B');
    for (const [path,action,ref,batch,serial] of [
      ['sales-invoices','acc-lines-return','SO','LOT1','B'],
      ['purchase-invoices','acc-return','PO','LOT2','C'],
    ]) {
      await open('/accounts/'+path);
      await page.locator('[data-action="'+action+'"][data-value="'+ref+'"]').first().click();
      await field('ref').fill('RET-'+ref);
      if (ref==='SO') await field('lineNo').selectOption('1');
      await field('qty').fill('1');
      await field('note').fill('إرجاع صنف مسلسل');
      await batches.selectOption(batch);
      await form.locator('[data-serial-picker]').selectOption(serial);
      const returned=await submit(form,'event');
      assert.equal(returned.event.tracking[0].serials,serial);
    }
    const action=name=>desk.locator('[data-action="stock-repost-'+name+'"]').first().click();
    await open('/stock/stock-reposting-settings');
    await action('settings');
    await field('requireItem').selectOption('yes');
    await submit(form,'inventory/document');
    await open('/stock/repost-item-valuation');
    await action('run');
    await field('item').selectOption('F01');
    await submit(form,'inventory/document');
    await action('snapshot');
    const article=page.locator('article.stock-paper');
    await article.waitFor();
    assert.doesNotMatch(await article.innerText(),/undefined|NaN/);
    await open('/stock/stock-closing-entry');
    await action('close');
    await submit(form,'inventory/document');
    await action('cancel');
    await field('reason').fill('تصحيح');
    await submit(form,'inventory/document');
    assert.equal((await state()).stockRecords.find(r=>r.kind==='stock-closing').cancelled,true);
  });
