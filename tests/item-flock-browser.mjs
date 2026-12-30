import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('ربط الصنف بالقطيع في الإضافة السريعة والنموذج الكامل وفاتورة البيع',
  'item-flock-browser', async ({ page, origin, submit }) => {
    const visit = path => page.goto(origin + path, { waitUntil: 'domcontentloaded' });
    const fields = selector => name => page.locator(selector + ' [name=' + name + ']');
    const quick = fields('#master-form');
    const full = fields('#item-form');
    const linked = fields('#linked-master-form');
    const save = async () => {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/master'),
        page.locator('#item-form .item-heading [type=submit]').click(),
      ]);
      assert(response.ok(), await response.text());
      const saved = await response.json();
      await page.locator('#item-form[data-modified="' + saved.modified + '"]').waitFor();
      return saved;
    };

    await visit('/items');
    await page.locator('.item-add [data-action=master]').click();
    await quick('code').fill('PRODUCE');
    await quick('group').selectOption('other');
    assert(await quick('flockProduct').isHidden());
    await quick('linkedToFlock').check();
    await quick('unit').fill('كجم');
    assert.equal(await quick('flockProduct').inputValue(), 'item');
    await quick('unit').fill('حبة');
    assert.equal(await quick('flockProduct').inputValue(), 'eggs');
    await quick('flockProduct').selectOption('manure');
    await quick('unit').fill('كجم');
    await page.locator('#master-form [data-action=item-full]').click();
    assert(await full('linkedToFlock').isChecked());
    assert.equal(await full('flockProduct').inputValue(), 'manure');
    await full('flockProduct').selectOption('eggs');
    assert(await full('flockProduct').evaluate(field => field.validity.customError));
    await full('unit').fill('حبة');
    assert(await full('flockProduct').evaluate(field => field.validity.valid));
    const saved = await save();
    assert.equal(saved.linkedToFlock, true);
    assert.equal(saved.flockProduct, 'eggs');
    assert(await full('linkedToFlock').isChecked());
    await full('linkedToFlock').uncheck();
    assert(await full('flockProduct').isHidden());
    await full('isSalesItem').uncheck();
    assert(await full('linkedToFlock').isDisabled());
    await full('isSalesItem').check();
    await full('hasVariants').check();
    assert(await full('linkedToFlock').isHidden());
    await full('hasVariants').uncheck();
    await full('isStockItem').uncheck();
    await full('isFixedAsset').check();
    assert(await full('linkedToFlock').isHidden());
    await full('isFixedAsset').uncheck();
    await full('isStockItem').check();
    const updated = await save();
    assert(!updated.linkedToFlock);
    assert(!updated.flockProduct);

    await visit('/sales');
    await page.locator('.workspace [data-action=event][data-value=sale]').click();
    await page.locator('#event-form [name=item]').click();
    await page.locator('#choice-search').fill('بيض القطيع');
    await page.locator('#choice-popup [data-choice-create]').click();
    await linked('code').fill('FLOCK-EGGS');
    await linked('group').selectOption('other');
    await linked('unit').fill('حبة');
    await linked('linkedToFlock').check();
    const { value } = await submit(page.locator('#linked-master-form'), 'master');
    assert.equal(value.linkedToFlock, true);
    assert.equal(value.flockProduct, 'eggs');
    assert.equal(await page.locator('#event-form [name=item]').inputValue(), value.code);
    assert(await page.locator('#event-form [name=flock]').isVisible());
  });
