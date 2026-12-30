import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('إضافة إعدادات محاسبة الصنف وتعديلها وحذفها مع ضبط فترات التأجيل',
  'item-accounts', async ({ page, origin, post }) => {
    const form = page.locator('#item-form');
    const tab = form.locator('#item-tab-accounting');
    const panel = form.locator('#item-panel-accounting');
    const empty = panel.locator('#item-defaults-empty');
    const dialog = page.locator('#item-default-editor');
    const field = name => form.locator('[name=' + name + ']');
    const account = name => dialog.locator('[name=' + name + ']');
    const edit = async () => {
      await panel.locator('#item-edit-default').click();
      await dialog.waitFor();
    };
    const close = async () => {
      await dialog.locator('#item-close-default').click();
      await dialog.waitFor({ state: 'hidden' });
    };
    // The full editor stays on the active tab after save. Wait for the refreshed version.
    const save = async () => {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/master'),
        form.locator('.item-heading button[type=submit]').click(),
      ]);
      assert(response.ok(), await response.text());
      const saved = await response.json();
      await page.locator('#item-form[data-modified="' + saved.modified + '"] #item-panel-accounting').waitFor();
      return saved;
    };

    const { start, itemGroups } = await (await page.request.get(origin + '/api/state')).json();
    const group = itemGroups.find(g => g.code === 'other');
    await post('master', { kind: 'itemGroup', originalCode: group.code, value: { ...group, supplier: 'مورد المجموعة' } });
    await post('event', { event: { type: 'cost_center', date: start, ref: 'CENTRE', name: 'الإنتاج' } });
    await page.goto(origin + '/items?new=1', { waitUntil: 'domcontentloaded' });
    await field('code').fill('PACK-AC');
    await field('name').fill('صنف التعبئة');
    await field('group').selectOption('other');
    await field('isStockItem').uncheck();
    await field('isFixedAsset').check();
    assert(await tab.isHidden());
    await field('isFixedAsset').uncheck();
    await field('isStockItem').check();
    await tab.click();
    assert(await empty.isVisible());
    const periods = [['Expense', '6'], ['Revenue', '12']];
    for (const [kind, months] of periods) {
      const duration = field('deferred' + kind + 'Months');
      assert(await duration.isHidden());
      await field('enableDeferred' + kind).check();
      await duration.fill(months);
    }
    await panel.locator('#item-add-default').click();
    assert(await empty.isHidden());
    await panel.locator('#item-grid-settings').click();
    const prices = panel.locator('[data-column=prices]');
    await prices.uncheck();
    assert(await field('priceList').isHidden());
    await prices.check();
    await panel.locator('#item-grid-settings').click();
    await field('defaultLocation').selectOption('MAIN');
    await field('priceList').fill('قائمة التجزئة');
    await edit();
    assert.match(await dialog.locator('[data-inherited=incomeAccount]').innerText(), /405/);
    assert.match(await dialog.locator('[data-inherited=inventoryAccount]').innerText(), /125/);
    assert.equal(await dialog.locator('[data-inherited=supplier]').innerText(), 'مورد المجموعة');
    await account('supplier').fill('مورد العبوات');
    const accounts = {
      inventoryAccount: '121', incomeAccount: '405', costOfGoodsSoldAccount: '518',
      deferredExpenseAccount: 'AC1', deferredRevenueAccount: 'AC2', buyingCostCenter: 'CENTRE',
    };
    for (const [key, code] of Object.entries(accounts)) await account(key).selectOption(code);
    assert.equal(await dialog.locator('#item-inventory-currency').innerText(), 'SAR');
    await close();
    await form.locator('#item-tab-purchasing').click();
    assert.equal(await field('supplier').inputValue(), 'مورد العبوات');
    await field('supplier').fill('مورد جديد');
    await tab.click();
    const created = await save();
    assert.equal(created.supplier, 'مورد جديد');
    assert.equal(created.defaultLocation, 'MAIN');
    assert.equal(created.itemDefaults.length, 1);
    const [row] = created.itemDefaults;
    assert.equal(row.company, 'company');
    assert.equal(row.priceList, 'قائمة التجزئة');
    for (const [key, code] of Object.entries(accounts)) assert.equal(row[key], code);
    for (const [kind, months] of periods) {
      assert.equal(created['enableDeferred' + kind], true);
      assert.equal(String(created['deferred' + kind + 'Months']), months);
    }

    assert.equal(new URL(page.url()).hash, '#accounting');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await panel.waitFor();
    assert(await form.evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await field('defaultLocation').inputValue(), 'MAIN');
    assert.equal(await field('priceList').inputValue(), row.priceList);
    await edit();
    assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await account('supplier').inputValue(), 'مورد جديد');
    for (const [key, code] of Object.entries(accounts)) assert.equal(await account(key).inputValue(), code);
    await close();
    await page.setViewportSize({ width: 1280, height: 850 });
    await field('priceList').fill('قائمة الجملة');
    const updated = await save();
    assert.equal(updated.itemDefaults[0].priceList, 'قائمة الجملة');
    assert.equal(updated.itemDefaults[0].incomeAccount, '405');
    for (const [kind, months] of periods) {
      const duration = field('deferred' + kind + 'Months');
      assert.equal(await duration.inputValue(), months);
      await field('enableDeferred' + kind).uncheck();
      assert(await duration.isHidden());
    }
    await edit();
    assert(await account('deferredExpenseAccount').isHidden());
    assert(await account('deferredRevenueAccount').isHidden());
    page.once('dialog', prompt => prompt.accept());
    await dialog.locator('#item-delete-default').click();
    await dialog.waitFor({ state: 'hidden' });
    assert(await empty.isVisible());
    const cleared = await save();
    assert.equal(cleared.itemDefaults?.length ?? 0, 0);
    assert(!cleared.defaultLocation);
    assert(!cleared.supplier);
    assert(!cleared.enableDeferredExpense && !cleared.enableDeferredRevenue);
    assert(await empty.isVisible());
  });
