import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تبقى قائمة البحث مفتوحة في شريط التنقل وفاتورة المبيعات بالفأرة واللمس',
  'choices-browser', async ({ page, origin, post }) => {
    const item = { code: 'TEST-CHOICE', name: 'صنف تجريبي', group: 'other', unit: 'قطعة' };
    await post('master', { kind: 'item', value: item });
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
    await phone.close();
  });
