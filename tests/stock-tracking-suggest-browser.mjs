import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('اقتراح أرقام البيع حسب صلاحية الدفعات مع الاحتفاظ بالتخصيص اليدوي',
  'stock-suggest-web',async({page,origin,post,submit})=>{
    const date='2025-01-01';
    await post('settings',{name:'مزرعة النخيل',start:date});
    await page.goto(origin+'/items?code=F01&month=2025-01#details',{waitUntil:'domcontentloaded'});
    const card=page.locator('#item-form');
    await card.locator('[name=hasBatchNo]').check();
    await card.locator('[name=hasSerialNo]').check();
    const [saved]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/master'),
      card.locator('.item-heading [type=submit]').click(),
    ]);
    assert(saved.ok(),await saved.text());
    for (const [code,expiry,serials,day] of [['A','2025-03-01','A1 A2','02'],['B','2025-01-15','B1 B2','03']]) {
      await post('inventory/document',{kind:'stock-batch',version:0,code,values:{item:'F01',manufactured:date,expiry}});
      await post('event',{event:{date:'2025-01-'+day,type:'purchase',ref:'P'+code,party:'المورّد',
        item:'F01',location:'MAIN',qty:2,price:10,tracking:[{batch:code,serials}]}});
    }
    await page.goto(origin+'/accounts/sales-invoices?month=2025-01',{waitUntil:'domcontentloaded'});
    await page.locator('.si-desk [data-action=acc-lines-sale]').first().click();
    const form=page.locator('#dialog[open] form');
    const field=name=>form.locator('[name="'+name+'"]');
    await field('ref').fill('S');
    await field('party').fill('العميل');
    await field('item_1').selectOption('F01');
    await field('location_1').selectOption('MAIN');
    await field('qty_1').fill('2');
    await field('price_1').fill('15');
    await field('date').fill('2025-01-05');
    const batches=form.locator('[data-track-batch]'),serials=form.locator('[data-track-serials]');
    await batches.first().selectOption('A');
    await serials.first().fill('A2');
    await form.locator('[data-track-qty]').first().fill('1');
    await form.locator('[data-track-method]').selectOption('FEFO');
    await form.locator('[data-track-suggest]').click();
    assert.equal(await batches.count(),2);
    assert.equal(await batches.nth(1).inputValue(),'B');
    assert.equal(await serials.first().inputValue(),'A2');
    assert.equal(await serials.nth(1).inputValue(),'B1');
    await form.locator('[data-track-suggest]').click();
    assert.equal(await batches.count(),2);
    await submit(form,'event');
    const state=await (await page.request.get(origin+'/api/state?month=2025-01')).json();
    const assigned=state.stockRecords.filter(r=>r.kind==='stock-bundle' && r.ref==='S');
    assert.deepEqual(assigned.flatMap(r=>r.serials).sort(),['A2','B1']);
  });
