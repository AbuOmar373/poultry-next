import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('اختيار الأصناف في بنود البيع والشراء وقوالب الضرائب وقواعدها',
  'invoice-browser', async ({ page, origin, post, submit }) => {
  const part = { code: 'PART', name: 'محمل المحرك', barcode: '07931824' };
  for (const item of [part, { code: 'SERVICE', isStockItem: false }, { code: 'DISABLED', disabled: true },
    { code: 'TEMPLATE', hasVariants: true }, { code: 'BUY', isSalesItem: false }, { code: 'SELL', isPurchaseItem: false }])
    await post('master', { kind: 'item', value: { group: 'other', unit: 'قطعة', ...item } });

  const search = page.locator('#choice-search');
  async function open(view, action) {
    await page.goto(origin + '/accounts/' + view, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-action="acc-' + action + '"]').click();
    return page.locator('#acc-' + action);
  }
  async function selectPart(form, field) {
    const select = form.locator('[name=' + field + ']');
    await select.click();
    await search.fill(part.barcode);
    await page.locator('#choice-results [role=option]').filter({ hasText: part.name }).click();
    assert.equal(await select.inputValue(), part.code);
    assert.equal(await form.locator('[data-record-link=f-' + field + ']').getAttribute('href'), '/items?code=PART#details');
  }

  let date;
  for (const type of ['purchase', 'sale']) {
    const purchase = type === 'purchase';
    const form = await open(purchase ? 'purchase-invoices' : 'sales-invoices', 'lines-' + type);
    const first = form.locator('[name=item_1]');
    assert.equal(await first.locator('option[value=DISABLED], option[value=TEMPLATE], option[value=SERVICE]').count(), 0);
    assert.equal(await first.locator('option[value=BUY]').count(), Number(purchase));
    assert.equal(await first.locator('option[value=SELL]').count(), Number(!purchase));
    await form.locator('[name=party]').fill(purchase ? 'مورد' : 'عميل');
    await selectPart(form, 'item_1');
    await form.locator('[name=qty_1]').fill('2');
    await form.locator('[name=price_1]').fill('18');
    await form.locator('[data-add-line]').click();
    const second = form.locator('[name=item_2]');
    await second.click();
    await search.fill('علف تجريبي');
    if (purchase) {
      await page.locator('#choice-popup [data-choice-create]').click();
      const quick = page.locator('#linked-master-form');
      assert.equal(await quick.locator('[name=name]').inputValue(), 'علف تجريبي');
      await quick.locator('[name=code]').fill('FEED2');
      await quick.locator('[name=group]').selectOption('feed');
      // Saving the linked item refreshes the catalog and may rebuild the
      // open editor. Wait for the state containing this item before typing.
      await Promise.all([
        page.waitForResponse(async response => new URL(response.url()).pathname === '/api/state' &&
          response.ok() && (await response.json()).items.some(item => item.code === 'FEED2')),
        submit(quick, 'master'),
      ]);
      assert.equal(await first.locator('option[value=FEED2]').count(), 1);
    } else {
      await page.locator('#choice-popup [data-choice-advanced]').click();
      await page.locator('#choice-advanced [data-advanced-result=FEED2]').click();
    }
    assert.equal(await first.inputValue(), part.code);
    assert.equal(await form.locator('[name=price_1]').inputValue(), '18');
    assert.equal(await form.locator('[name=uom_1]').inputValue(), 'قطعة');
    assert.equal(await second.inputValue(), 'FEED2');
    assert.equal(await form.locator('[name=uom_2]').inputValue(), 'كجم');
    await form.locator('[name=qty_2]').fill('3');
    await form.locator('[name=price_2]').fill('7');
    await form.locator('[data-invoice-totals]').getByText(/57\.00/).first().waitFor();
    const { event } = await submit(form, 'event');
    assert.equal(event.type, type);
    assert.deepEqual(event.lines.map(line => line.item), [part.code, 'FEED2']);
    date = event.date;
  }

  await post('event', { event: { type: 'tax_template', ref: 'TAX', date, name: 'بيع', appliesTo: 'sale', percent: '5' } });
  for (const kind of ['item-tax', 'tax-rule']) {
    const byItem = kind === 'item-tax';
    const form = await open('tax-templates?desk=professional&section=' + (byItem ? 'item-tax-template' : kind), 'ptax-' + kind);
    await selectPart(form, 'item');
    await form.locator('[data-record-clear=f-item]').click();
    const item = form.locator('[name=item]');
    assert.equal(await item.inputValue(), '');
    assert.equal(await item.evaluate(el => el.validity.valueMissing), byItem);
    await item.click();
    assert(await page.locator('#choice-popup [data-choice-create]').isVisible());
    await search.press('Escape');
  }
});
