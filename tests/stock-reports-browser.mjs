import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('اعتماد إشعارات المخازن وإلغاؤها وتتبع طرفي النقل وتصدير الحركات المصفاة',
  'stock-notes-browser', async ({ page, origin, post, submit }) => {
    await post('settings', { start:'2025-03-01', name:'مزرعة الحبوب' });
    await post('locations', { code:'SILO', name:'صومعة الحظيرة' });
    const record = event => post('event', { event:{ item:'F01', location:'MAIN', ...event } });
    for (const ref of ['BUY1','BUY2']) await record({
      date:'2025-03-08', type:'purchase', party:'شركة الأعلاف', qty:'10', price:'12', ref,
    });
    await record({ type:'transfer', ref:'MOVE1', date:'2025-03-10', qty:'5', to:'SILO' });
    await record({ type:'sale', ref:'SELL1', date:'2025-03-11', product:'item', location:'SILO',
      party:'مزرعة أخرى', qty:'3', price:'16' });
    await record({ type:'adjust', ref:'MATCH', date:'2025-03-12', location:'SILO', qty:'2', price:'0', note:'مطابق' });
    const open = async view => {
      await page.goto(origin + '/stock/' + view + '?month=2025-03', { waitUntil:'domcontentloaded' });
      await page.locator('.stock-workspace').waitFor();
    };
    const desk = page.locator('.stock-workspace');
    const dialog = page.locator('#dialog[open]');
    const action = (name, value = '') => desk.locator('[data-action="stock-' + name + '"][data-value="' + value + '"]');
    const save = async (name, endpoint) => {
      const before = await desk.elementHandle();
      const command = await submit(dialog.locator('#stock-move-' + name), 'accounting/' + endpoint);
      await page.waitForFunction(node => !node.isConnected, before);
      await before.dispose();
      return command;
    };
    await open('purchase-receipt');
    for (const ref of ['BUY1','BUY2']) await desk.locator('[data-stock-invoice][value=' + ref + ']').check();
    await action('move-new').click();
    await dialog.locator('[name=ref]').fill('PR-01');
    const purchase = await save('note','purchase-receipt');
    assert.deepEqual(purchase.invoices.sort(),['BUY1','BUY2']);
    assert.equal(await desk.locator('[data-stock-invoice]').count(),0);
    await action('move-view','PR-01').click();
    assert.match(await dialog.locator('.acc-invoice').innerText(),/BUY1/);
    await dialog.locator('[data-action="stock-move-cancel"]').click();
    await dialog.locator('[name=reason]').fill('خطأ في المرجع');
    assert.equal((await save('cancel','purchase-receipt-cancel')).ref,'PR-01');
    assert.equal(await desk.locator('[data-stock-invoice]').count(),2);
    await open('delivery-note');
    await action('move-new','SELL1').click();
    await dialog.locator('[name=ref]').fill('DEL-01');
    assert.deepEqual((await save('note','sales-delivery')).invoices,['SELL1']);
    await action('move-view','DEL-01').waitFor();
    await open('stock-reconciliation');
    assert.match(await desk.locator('tbody').innerText(),/MATCH/);
    await open('stock-balance');
    const filters = desk.locator('#stock-report-filters');
    await filters.locator('[name=location]').selectOption('SILO');
    await filters.locator('[name=item]').selectOption('F01');
    await filters.locator('button[type=submit]').click();
    await page.waitForURL(/location=SILO/);
    const table = desk.locator('[data-stock-report-table]');
    await table.locator('a[href*="stock-ledger"]').click();
    await page.waitForURL(/stock-ledger/);
    assert.equal(new URL(page.url()).searchParams.get('month'),'2025-03');
    assert.equal(await filters.locator('[name=location]').inputValue(),'SILO');
    assert.equal(await table.locator('tbody tr').count(),2);
    assert.match(await table.innerText(),/MOVE1/);
    assert.match(await table.innerText(),/SELL1/);
    await filters.locator('[name=ref]').fill('SELL1');
    await filters.locator('button[type=submit]').click();
    await page.waitForURL(/ref=SELL1/);
    const [file] = await Promise.all([page.waitForEvent('download'),action('report-export').click()]);
    const data = await readFile(await file.path(),'utf8');
    assert.match(data,/SELL1/);
    assert.doesNotMatch(data,/MOVE1/);
    await page.setViewportSize({ width:390, height:844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.reload({ waitUntil:'domcontentloaded' });
    assert.equal(await filters.locator('[name=ref]').inputValue(),'SELL1');
  });
