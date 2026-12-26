import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('يقتصر بند المصروف على خدمات الشراء السارية في البحث والإضافة السريعة والحفظ',
  'expense-browser', async ({ page, origin, post, submit }) => {
  await post('settings', { name: 'المزرعة', start: '2025-01-01' });
  const service = { code: 'SERVICE', name: 'صيانة المولد', isStockItem: false, barcode: '01234567' };
  for (const item of [
    service, { code: 'BUY', isSalesItem: false }, { code: 'STOCK', isStockItem: true },
    { code: 'DISABLED', disabled: true }, { code: 'TEMPLATE', hasVariants: true },
    { code: 'ASSET', isFixedAsset: true, assetCategory: 'equipment' },
    { code: 'SALE', isPurchaseItem: false }, { code: 'LIMIT', endOfLife: '2025-01-31' },
  ]) await post('master', { kind: 'item', value: {
    group: 'other', unit: 'قطعة', name: service.name, isStockItem: false, ...item,
  } });

  await page.goto(origin + '/accounts', { waitUntil: 'domcontentloaded' });
  await page.locator('.workspace [data-action=event][data-value=expense]').click();
  const form = page.locator('#event-form[data-type=expense]');
  const item = form.locator('select[name=expenseItem]');
  const arrow = form.locator('[data-record-link=f-expenseItem]');
  const search = page.locator('#choice-search');
  const choices = () => item.evaluate(el => Array.from(el.options, option => option.value).filter(Boolean).sort());
  const date = form.locator('[name=date]');
  assert.equal(await item.inputValue(), '');
  assert.deepEqual(await choices(), ['BUY', 'SERVICE']);
  const originalDate = await date.inputValue();
  await date.fill('2025-01-31');
  assert.deepEqual(await choices(), ['BUY', 'LIMIT', 'SERVICE']);
  await item.selectOption('LIMIT');
  await date.fill('2025-01-30');
  assert.equal(await item.inputValue(), 'LIMIT');
  await date.fill(originalDate);
  assert.equal(await item.inputValue(), '');
  assert.equal(await arrow.count(), 0);
  assert.deepEqual(await choices(), ['BUY', 'SERVICE']);
  await form.locator('[name=party]').fill('مؤسسة الصيانة');
  await form.locator('[name=admin]').selectOption('yes');
  await form.locator('[name=amount]').fill('75');
  await item.click();
  await search.fill(service.name);
  assert.equal(await page.locator('#choice-results [role=option]').count(), 2);
  await search.fill(service.barcode);
  await page.locator('#choice-results [role=option]').filter({ hasText: service.name }).click();
  assert.equal(await item.inputValue(), service.code);
  assert.equal(await arrow.getAttribute('href'), '/items?code=SERVICE#details');
  const [editor] = await Promise.all([page.context().waitForEvent('page', { timeout: 12000 }), arrow.click()]);
  assert.equal(await editor.locator('#item-form [name=code]').inputValue(), service.code);
  await editor.close();
  await form.locator('[data-record-clear=f-expenseItem]').click();
  assert.equal(await item.inputValue(), '');
  assert(await item.evaluate(el => el.validity.valueMissing));
  assert.equal(await arrow.count(), 0);

  await item.click();
  await search.fill('تنظيف الحظائر');
  await page.locator('#choice-popup [data-choice-create]').click();
  const quick = page.locator('#linked-master-form');
  assert.equal(await quick.locator('[name=name]').inputValue(), 'تنظيف الحظائر');
  await quick.locator('[name=code]').fill('CLEAN');
  await quick.locator('[name=group]').selectOption('other');
  assert.equal(await quick.locator('[name=isStockItem], [name=isFixedAsset]').count(), 0);
  const added = (await submit(quick, 'master')).value;
  assert.equal(added.isStockItem, false);
  assert.equal(added.isPurchaseItem, true);
  assert.equal(await item.inputValue(), 'CLEAN');
  await date.fill('2025-01-31');
  assert.equal(await item.inputValue(), 'CLEAN');
  await date.fill(originalDate);
  assert.deepEqual(await choices(), ['BUY', 'CLEAN', 'SERVICE']);
  assert.equal(await form.locator('[name=party]').inputValue(), 'مؤسسة الصيانة');
  assert.equal(await form.locator('[name=amount]').inputValue(), '75');

  await item.click();
  await search.fill(service.name);
  await page.locator('#choice-popup [data-choice-advanced]').click();
  const advanced = page.locator('#choice-advanced');
  await advanced.locator('[data-advanced-filters]').click();
  const results = advanced.locator('[data-advanced-result]');
  assert.equal(await results.count(), 2);
  await advanced.locator('[data-advanced-field=code]').fill(service.code);
  assert.equal(await results.count(), 1);
  await results.click();
  assert.equal(await item.inputValue(), service.code);
  const { event } = await submit(form, 'event');
  assert.equal(event.expenseItem, service.code);
  const response = await page.request.get(origin + '/api/state?month=' + event.date.slice(0, 7));
  assert(response.ok());
  const saved = (await response.json()).events.find(row => row.ref === event.ref);
  assert.equal(saved?.type, 'expense');
  assert.equal(saved.expenseItem, service.code);
  assert.equal(saved.category, service.name);
  assert.equal(saved.item, undefined);
});

itemBrowserTest('إضافة أول خدمة من قائمة فارغة واستعادة مصروف بتاريخ سابق بعد تغيير اللغة',
  'empty-expense', async ({ page, origin, post, submit }) => {
  await post('settings', { name: 'المزرعة', start: '2025-01-01' });
  await post('master', { kind: 'item', value: {
    code: 'OLD', name: 'خدمة قديمة', unit: 'قطعة', group: 'other', isStockItem: false, endOfLife: '2025-04-01',
  } });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + '/accounts', { waitUntil: 'domcontentloaded' });
  await page.locator('.workspace [data-action=event][data-value=expense]').click();
  const form = page.locator('#event-form[data-type=expense]');
  const item = form.locator('select[name=expenseItem]');
  const date = form.locator('[name=date]');
  const today = await date.inputValue();
  assert.equal(await item.locator('option:not([value=""])').count(), 0);
  await item.click();
  await page.locator('#choice-search').fill('فاتورة الكهرباء');
  await page.locator('#choice-popup [data-choice-create]').click();
  const quick = page.locator('#linked-master-form');
  await quick.locator('[name=code]').fill('POWER');
  await quick.locator('[name=group]').selectOption('other');
  await submit(quick, 'master');
  assert.equal(await item.inputValue(), 'POWER');

  await date.fill('2025-04-01');
  await item.selectOption('OLD');
  await form.locator('[name=amount]').fill('90');
  await post('language', { language: 'en' });
  await page.locator('html[lang=en] #event-form[data-type=expense]').waitFor();
  assert.equal(await date.inputValue(), '2025-04-01');
  assert.equal(await item.inputValue(), 'OLD');
  assert.equal(await form.locator('[name=amount]').inputValue(), '90');
  await date.fill(today);
  assert.equal(await item.inputValue(), '');
  assert.equal(await item.locator('option[value=OLD]').count(), 0);
});
