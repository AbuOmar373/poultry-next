import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تبقى قائمة البحث مفتوحة في شريط التنقل وفاتورة المبيعات بالفأرة واللمس',
  'choices-browser', async ({ page, origin, post }) => {
    const item = { code: 'TEST-CHOICE', name: 'صنف تجريبي', group: 'other', unit: 'قطعة' };
    const date = '2025-03-01';
    await post('settings', { start: date, name: 'المزرعة' });
    await post('master', { kind: 'item', value: item });
    await post('locations', { code: 'NORTH', name: 'مستودع الشمال' });
    await post('event', { event: { type: 'payment_term', ref: 'SPLIT', name: 'دفعتان', date,
      installments: [{ days: 10, percent: 40 }, { days: 20, percent: 60 }] } });
    const url = origin + '/accounts/sales-invoices';
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const language = page.locator('#language');
    const editor = page.locator('#choice-search');
    const popup = page.locator('#choice-popup');
    // Releasing over a newly inserted input used to activate the wrapping label.
    await language.hover();
    await page.mouse.down();
    assert.equal(await page.locator('select:open, #choice-popup').count(), 0);
    await page.mouse.up();
    assert(await editor.evaluate(el => el.matches(':focus')));
    await page.keyboard.press('Escape');
    assert.equal(await popup.count(), 0);
    assert(await language.evaluate(el => el.matches(':focus')));
    await language.click({ position: { x: 12, y: 16 } });
    await page.keyboard.type('Eng');
    assert.equal(await editor.inputValue(), 'Eng');
    await page.locator('#month').click();
    assert.equal(await popup.count(), 1);
    assert(await editor.evaluate(el => el.matches(':focus')));
    await page.keyboard.press('Escape');

    const phone = await page.context().browser().newPage({
      storageState: await page.context().storageState(), hasTouch: true, isMobile: true,
      viewport: { width: 390, height: 844 },
    });
    phone.setDefaultTimeout(12000);
    const phoneErrors = [];
    phone.on('pageerror', error => phoneErrors.push(error.message));
    await phone.goto(url, { waitUntil: 'domcontentloaded' });
    const sheet = phone.locator('#choice-popup');
    async function tapChoice(field) {
      await field.evaluate(el => {
        el.addEventListener('touchend', e => { el.tapHandled = e.defaultPrevented; }, { once: true });
      });
      await field.tap();
      await sheet.waitFor();
      assert(await field.evaluate(el => el.tapHandled && !el.matches(':focus, :open')));
      assert(await sheet.evaluate(async el => {
        await Promise.allSettled(el.getAnimations().map(animation => animation.finished));
        return el.matches(':modal') && el.getBoundingClientRect().width === innerWidth;
      }));
    }
    for (const id of ['language', 'month', 'year']) {
      await tapChoice(phone.locator('#' + id));
      await sheet.locator('[data-action=close-dialog]').tap();
      await phone.waitForFunction(() => !history.state?.farmOverlay);
    }
    await phone.locator('[data-action=acc-lines-sale]').first().tap();
    const form = phone.locator('#acc-lines-sale');
    const party = form.locator('[name=party]');
    const product = form.locator('[name=item_1]');
    await tapChoice(party);
    await sheet.locator('#choice-search').fill('عميل تجريبي');
    await sheet.locator('#choice-custom').tap();
    await tapChoice(product);
    await sheet.locator('#choice-search').fill(item.code);
    await sheet.getByRole('option', { name: new RegExp(item.name) }).tap();
    assert.equal(await sheet.count(), 0);
    assert.equal(await product.inputValue(), item.code);
    assert.equal(await party.inputValue(), 'عميل تجريبي');
    assert.equal(await form.locator('[name=uom_1]').inputValue(), item.unit);

    // Pick from a dynamically added line, then remove it. The first line must
    // keep its selections when the invoice recalculates the payment schedule.
    const field = name => form.locator('[name="' + name + '"]');
    async function choose(name, label, expected) {
      await tapChoice(field(name));
      await sheet.getByRole('option', { name: label }).tap();
      assert.equal(await sheet.count(), 0);
      assert.equal(await field(name).inputValue(), expected);
    }
    await form.locator('[data-add-line]').tap();
    await choose('item_2', /صنف تجريبي/, item.code);
    await choose('location_2', /مستودع الشمال/, 'NORTH');
    assert.equal(await field('location_1').inputValue(), 'MAIN');
    await form.locator('[data-invoice-row="2"] [data-remove-line]').tap();
    await field('qty_1').fill('1');
    await field('price_1').fill('100');
    await field('taxRate_1').fill('0');
    await choose('termRef', /دفعتان/, 'SPLIT');
    await field('includePayment').tap();
    await choose('installmentNo', /القسط 2/, '2');
    assert.equal(Number(await field('paidAmount').inputValue()), 60);
    await choose('installmentNo', /القسط 1/, '1');
    assert.equal(Number(await field('paidAmount').inputValue()), 40);
    assert.equal(await product.inputValue(), item.code);
    assert.equal(await party.inputValue(), 'عميل تجريبي');
    assert.deepEqual(phoneErrors, []);
    await phone.close();
  });
