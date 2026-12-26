import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('اختيار صنف أصل ثابت عند الشراء والافتتاح وإضافة أصل من المسودة',
  'asset-browser', async ({ page, origin, post, submit }) => {
  const fixed = { isStockItem: false, isFixedAsset: true, assetCategory: 'land' };
  const land = { ...fixed, code: 'LAND', name: 'أرض زراعية', barcode: '01723456' };
  for (const row of [land, { ...fixed, code: 'DISABLED', name: 'معطل', disabled: true },
    { ...fixed, code: 'TEMPLATE', name: 'قالب أرض', hasVariants: true },
    { code: 'SERVICE', name: 'خدمة', isStockItem: false }, { code: 'STOCK', name: 'مادة' }])
    await post('master', { kind: 'item', value: { group: 'other', unit: 'قطعة', ...row } });

  await page.goto(origin + '/assets', { waitUntil: 'domcontentloaded' });
  const search = page.locator('#choice-search');
  for (const type of ['asset', 'open_asset']) {
    await page.locator('.workspace [data-action=event][data-value=' + type + ']').click();
    const form = page.locator('#event-form[data-type=' + type + ']');
    const item = form.locator('select[name=assetItem]');
    const name = form.locator('[name=name]');
    const code = form.locator('[name=code]');
    const category = form.locator('[name=category]');
    assert.equal(await item.inputValue(), '');
    assert.equal(await item.evaluate(el => el.required), false);
    assert.deepEqual(await item.evaluate(el => Array.from(el.options, option => option.value).filter(Boolean)), [land.code]);
    await code.fill('ASSET-01');
    await category.selectOption('vehicle');
    await item.click();
    await search.fill(land.barcode);
    await page.locator('#choice-results [role=option]').filter({ hasText: land.name }).click();
    assert.equal(await item.inputValue(), land.code);
    assert.equal(await form.locator('[data-record-link=f-assetItem]').getAttribute('href'), '/items?code=LAND#details');
    assert.equal(await code.inputValue(), 'ASSET-01');
    assert.equal(await name.inputValue(), land.name);
    assert.equal(await category.inputValue(), 'land');
    assert(await category.isDisabled());
    assert(await form.locator('.land-note').isVisible());
    const depreciation = form.locator('[name=lifeMonths], [name=residual], [name=accumulated], [name=readyNow]');
    for (const field of await depreciation.all()) assert(await field.isDisabled());
    if (type === 'asset') {
      await name.fill('أرض الحظيرة الشرقية');
      await form.locator('[data-record-clear=f-assetItem]').click();
      assert.equal(await item.inputValue(), '');
      assert.equal(await name.inputValue(), 'أرض الحظيرة الشرقية');
      assert.equal(await code.inputValue(), 'ASSET-01');
      assert(await category.isEnabled());
      assert.equal(await category.inputValue(), 'vehicle');
      await item.selectOption('LAND');
      await form.locator('[name=party]').fill('مورد أصول');
      await form.locator('[name=amount]').fill('25000');
      const { event } = await submit(form, 'event');
      assert.equal(event.name, 'أرض الحظيرة الشرقية');
      assert.equal(event.category, 'land');
      assert.equal(event.residual, event.amount);
      assert.equal(event.assetItem, 'LAND');
      await page.locator('.workspace').getByText('أرض الحظيرة الشرقية', { exact:true }).first().waitFor();
      continue;
    }

    await item.click();
    await search.fill('مولد كهربائي');
    await page.locator('#choice-popup [data-choice-create]').click();
    const quick = page.locator('#linked-master-form');
    assert.equal(await quick.locator('[name=name]').inputValue(), 'مولد كهربائي');
    await quick.locator('[name=code]').fill('GENERATOR');
    await quick.locator('[name=group]').selectOption('other');
    await quick.locator('[name=assetCategory]').selectOption('equipment');
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/master'),
      quick.locator('button[type=submit]').click(),
    ]);
    assert(response.ok(), 'master ' + response.status());
    const created = await response.json();
    assert.equal(created.isFixedAsset, true);
    assert.equal(created.isStockItem, false);
    assert.equal(created.assetCategory, 'equipment');
    await quick.waitFor({ state: 'hidden' });
    assert.equal(await item.inputValue(), 'GENERATOR');
    assert.equal(await code.inputValue(), 'ASSET-01');
    assert.equal(await name.inputValue(), 'مولد كهربائي');
    assert.equal(await category.inputValue(), 'equipment');
    assert(await form.locator('.land-note').isHidden());
    for (const field of await depreciation.all()) assert(await field.isEnabled());
    await code.fill('ASSET-02');
    await form.locator('[name=lifeMonths]').fill('24');
    await form.locator('[name=amount]').fill('2400');
    const { event } = await submit(form, 'event');
    assert.equal(event.assetItem, 'GENERATOR');
    assert.equal(event.category, 'equipment');
    assert.equal(event.name, undefined);
    await page.locator('.workspace').getByText('مولد كهربائي', { exact:true }).first().waitFor();
  }
});
