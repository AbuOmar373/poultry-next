import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

const values = field => field.evaluate(el => Array.from(el.options, option => option.value).filter(Boolean));
async function snapshot(page, origin, month) {
  const response = await page.request.get(origin + '/api/state?month=' + month);
  assert(response.ok());
  return response.json();
}

itemBrowserTest('إضافة بند أجور بلا صنف ثم تعطيله ومراجعة مستنده في بطاقة تكلفة القطيع',
  'expense-browser', async ({ page, origin, post, submit }) => {
  await page.goto(origin + '/reports', { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'بطاقة تكلفة القطيع', exact: true }).waitFor();
  assert.equal(await page.locator('[data-cost-item]').count(), 0);
  const start = '2025-01-01', month = '2025-03';
  await post('settings', { name: 'المزرعة', start });
  await post('flocks', { date: start, ref: 'FLOCK', barn: 'H01', code: 'F1', count: '100', price: '2', party: 'المورد' });
  await page.goto(origin + '/accounts?month=' + month, { waitUntil: 'domcontentloaded' });
  await page.locator('.acc-shortcuts a[href^="/accounts/cost-items"]').click();
  await page.getByRole('heading', { name: 'دليل بنود التكلفة' }).waitFor();
  assert.equal(await page.locator('.accounting tbody tr').count(), 14);
  const name = 'أجور فريق الحظيرة', master = page.locator('#acc-costitem');
  await page.locator('[data-action=acc-costitem][data-value=""]').click();
  await master.locator('[name=name]').fill(name);
  await master.locator('[name=source]').selectOption('wages');
  assert.equal(await master.locator('[name=costGroup]').inputValue(), 'wages');
  assert.equal(await master.locator('[name=unit],[name=barcode],[name=location],[name=price]').count(), 0);
  assert(await master.locator('[name=sortOrder]').isHidden());
  await master.locator('summary').click();
  assert(await master.locator('[name=serviceItem]').isHidden());
  assert.match(await master.locator('[data-cost-account]').textContent(), /أجور مستحقة/);
  await master.locator('[name=sortOrder]').fill('1');
  const created = await submit(master, 'master');
  assert.equal(created.kind, 'costItem');
  assert.equal(created.value.serviceItem, undefined);
  const row = page.locator('.accounting tbody tr').filter({ hasText: name });
  await row.waitFor();
  const state = await snapshot(page, origin, month);
  const costItem = state.costItems.find(item => item.name === name);
  assert(costItem.id && costItem.code);
  assert.equal(state.events.length, 1);
  assert.equal(state.events[0].ref, 'FLOCK');

  const open = page.locator('.workspace [data-action=event][data-value=expense]');
  const form = page.locator('#event-form[data-type=expense]'), item = form.locator('select[name=costItemId]');
  await open.click();
  assert.equal(await item.inputValue(), '');
  const choices = await values(item);
  assert.equal(choices[0], costItem.id);
  for (const id of ['wages', 'electricity', 'water', 'maintenance', 'veterinary']) assert(choices.includes(id));
  for (const id of ['chicks', 'feed', 'medicine', 'packing', 'depreciation', 'flockLoad']) assert(!choices.includes(id));
  assert.equal(await form.locator('[name=wages],[name=category],[name=expenseItem]').count(), 0);
  await item.selectOption('electricity');
  assert.match(await form.locator('[name=liability]').inputValue(), /الموردون/);
  assert(await form.locator('[name=supplierBill]').isVisible());
  await item.click();
  await page.locator('#choice-search').fill(name);
  await page.locator('#choice-results [role=option]').filter({ hasText: name }).click();
  assert.equal(await item.inputValue(), costItem.id);
  assert.match(await form.locator('[name=liability]').inputValue(), /أجور مستحقة/);
  assert(await form.locator('[name=supplierBill]').isHidden());
  await form.locator('[name=party]').fill('العمال');
  await form.locator('[name=flock]').selectOption('F1');
  await form.locator('[name=amount]').fill('1200');
  const { event } = await submit(form, 'event');
  await form.waitFor({ state: 'detached' });
  assert.equal(event.costItemId, costItem.id);
  assert.equal(event.supplierBill, undefined);
  const saved = (await snapshot(page, origin, month)).events.find(entry => entry.ref === event.ref);
  assert.equal(saved.wages, 'yes');
  assert.equal(saved.category, name);
  assert.equal(saved.expenseItem, undefined);

  await row.locator('[data-action=acc-costitem]').click();
  assert(await master.locator('[name=source]').isDisabled());
  await master.locator('[name=active]').selectOption('no');
  await submit(master, 'master');
  await row.getByText('معطل').waitFor();
  await open.click();
  assert(!(await values(item)).includes(costItem.id));
  await form.locator('[data-action=close-dialog]').click();
  await page.goto(origin + '/reports?tab=cost&flock=F1&month=' + month, { waitUntil: 'domcontentloaded' });
  await page.setViewportSize({ width: 390, height: 844 });
  const movements = page.locator('[data-cost-item="' + costItem.id + '"]');
  await movements.locator('summary').click();
  assert(await movements.evaluate(el => el.open && document.documentElement.scrollWidth <= window.innerWidth));
  await movements.locator('[data-action=detail][data-value="' + event.ref + '"]').click();
  const documentText = await page.locator('#dialog[open] .detail-list').innerText();
  assert(documentText.includes(name) && documentText.includes(costItem.code) && documentText.includes('معطل'));
});

itemBrowserTest('ربط صنف خدمة اختياريًا ومراعاة صلاحيته عند تغيير تاريخ الاستحقاق واللغة',
  'service-expense', async ({ page, origin, post, submit }) => {
  await post('settings', { name: 'المزرعة', start: '2025-01-01' });
  const service = { code: 'SERVICE', name: 'صيانة المولد', barcode: '01234567' };
  for (const item of [
    service, { code: 'BUY', isSalesItem: false }, { code: 'STOCK', isStockItem: true },
    { code: 'DISABLED', disabled: true }, { code: 'TEMPLATE', hasVariants: true },
    { code: 'ASSET', isFixedAsset: true, assetCategory: 'equipment' },
    { code: 'SALE', isPurchaseItem: false }, { code: 'LIMIT', endOfLife: '2025-01-31' },
  ]) await post('master', { kind: 'item', value: {
    group: 'other', unit: 'قطعة', name: service.name, isStockItem: false, ...item,
  } });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + '/accounts/expenses?month=2025-02', { waitUntil: 'domcontentloaded' });
  await page.locator('.workspace a[href^="/accounts/cost-items"]').click();
  const master = page.locator('#acc-costitem'), name = 'صيانة مؤقتة';
  await page.locator('[data-action=acc-costitem][data-value=""]').click();
  await master.locator('[name=name]').fill(name);
  await master.locator('summary').click();
  const serviceItem = master.locator('select[name=serviceItem]');
  assert.deepEqual((await values(serviceItem)).sort(), ['BUY', 'LIMIT', 'SERVICE']);
  await serviceItem.click();
  await page.locator('#choice-search').fill(service.barcode);
  await page.locator('#choice-results [role=option]').filter({ hasText: service.name }).click();
  assert.equal(await serviceItem.inputValue(), service.code);
  assert.equal(await master.locator('[data-record-link=f-serviceItem]').getAttribute('href'),
    '/items?code=SERVICE&month=2025-02#details');
  await master.locator('[data-record-clear=f-serviceItem]').click();
  assert.equal(await serviceItem.inputValue(), '');
  await serviceItem.click();
  await page.locator('#choice-search').fill('تنظيف الحظائر');
  await page.locator('#choice-popup [data-choice-create]').click();
  const quick = page.locator('#linked-master-form');
  await quick.locator('[name=code]').fill('CLEAN');
  await quick.locator('[name=group]').selectOption('other');
  const added = (await submit(quick, 'master')).value;
  assert.equal(added.isStockItem, false);
  assert.equal(added.isPurchaseItem, true);
  assert.equal(await serviceItem.inputValue(), 'CLEAN');
  await serviceItem.selectOption('LIMIT');
  await submit(master, 'master');
  await page.locator('.accounting tbody tr').filter({ hasText: name }).waitFor();
  const id = (await snapshot(page, origin, '2025-02')).costItems.find(item => item.name === name).id;
  await page.locator('.workspace [data-action=event][data-value=expense]').click();
  const form = page.locator('#event-form[data-type=expense]');
  const item = form.locator('select[name=costItemId]'), date = form.locator('[name=date]');
  assert(!(await values(item)).includes(id));
  await date.fill('2025-01-31');
  await item.selectOption(id);
  await form.locator('[name=amount]').fill('90');
  await form.locator('[name=supplierBill]').fill('BILL-12');
  await post('language', { language: 'en' });
  await page.locator('html[lang=en] #event-form[data-type=expense]').waitFor();
  assert.equal(await date.inputValue(), '2025-01-31');
  assert.equal(await item.inputValue(), id);
  assert.equal(await form.locator('[name=amount]').inputValue(), '90');
  assert.equal(await form.locator('[name=supplierBill]').inputValue(), 'BILL-12');
  await date.fill('2025-02-01');
  assert.equal(await item.inputValue(), '');
  assert(!(await values(item)).includes(id));
  await date.fill('2025-01-31');
  await item.selectOption(id);
  await form.locator('[name=party]').fill('Maintenance supplier');
  await form.locator('[name=admin]').selectOption('yes');
  const { event } = await submit(form, 'event');
  const saved = (await snapshot(page, origin, '2025-02')).events.find(row => row.ref === event.ref);
  assert.equal(saved.expenseItem, 'LIMIT');
  assert.equal(saved.wages, 'no');
  assert.equal(saved.supplierBill, 'BILL-12');
  assert.equal(saved.item, undefined);
});
