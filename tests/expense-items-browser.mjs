import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('البحث عن بند المصروف بالباركود وفتح الصنف والإضافة السريعة وحفظ الخدمة',
  'expense-browser', async ({ page, origin, post, submit }) => {
  const service = { code: 'SERVICE', name: 'صيانة المولد', isStockItem: false, barcode: '01234567' };
  for (const item of [service, { code: 'OTHER', name: service.name }, { code: 'DISABLED', name: 'صنف معطل', disabled: true },
    { code: 'TEMPLATE', name: 'قالب صنف', hasVariants: true }])
    await post('master', { kind: 'item', value: { group: 'other', unit: 'قطعة', ...item } });

  await page.goto(origin + '/accounts', { waitUntil: 'domcontentloaded' });
  await page.locator('.workspace [data-action=event][data-value=expense]').click();
  const form = page.locator('#event-form[data-type=expense]');
  const item = form.locator('select[name=expenseItem]');
  const arrow = form.locator('[data-record-link=f-expenseItem]');
  const search = page.locator('#choice-search');
  assert.equal(await item.inputValue(), '');
  assert.equal(await item.locator('option[value=DISABLED], option[value=TEMPLATE]').count(), 0);
  await form.locator('[name=party]').fill('مؤسسة الصيانة');
  await form.locator('[name=admin]').selectOption('yes');
  await form.locator('[name=amount]').fill('75');
  await item.click();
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
  await quick.locator('[name=isStockItem]').uncheck();
  assert.equal((await submit(quick, 'master')).value.isStockItem, false);
  assert.equal(await item.inputValue(), 'CLEAN');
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
