import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('إدخال الأرقام الهندية ولصق المبالغ في الحقول الرقمية مع الحفاظ على الدقة وموضع المؤشر',
  'numeric-input', async ({ page, origin, post, submit }) => {
    await post('settings', { start: '2025-01-01', name: 'المزرعة' });
    await page.goto(origin + '/accounts?month=2025-01', { waitUntil: 'domcontentloaded' });
    await page.locator('.acc-shortcuts [data-action=event][data-value=capital]').click();
    const form = page.locator('#event-form[data-type=capital]');
    const amount = form.locator('[name=amount]');
    const ref = form.locator('[name=ref]');
    await ref.fill('CAP-٠٠١');
    assert.equal(await ref.inputValue(), 'CAP-001');
    await amount.pressSequentially('١٣٫۴५');
    assert.equal(await amount.inputValue(), '13.45');
    await amount.press('Home');
    await amount.press('ArrowRight');
    await page.keyboard.insertText('٢');
    assert.equal(await amount.inputValue(), '123.45');
    await amount.press('Shift+ArrowLeft');
    await page.keyboard.insertText('٨');
    assert.equal(await amount.inputValue(), '183.45');
    await page.keyboard.insertText('۷');
    assert.equal(await amount.inputValue(), '1873.45');

    await amount.selectText();
    await amount.evaluate(input => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', '١٬٢٣٤٫٥٦');
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    assert.equal(await amount.inputValue(), '1234.56');
    await amount.press('End');
    await page.keyboard.insertText('٧');
    assert(await amount.evaluate(input => input.validity.stepMismatch));
    await amount.press('Backspace');
    assert(await amount.evaluate(input => input.validity.valid));

    const note = 'تمويل ١٢٣';
    await form.locator('[name=note]').fill(note);
    const { event } = await submit(form, 'event');
    assert.equal(event.amount, '1234.56');
    assert.equal(event.ref, 'CAP-001');
    assert.equal(event.note, note);
    const state = await (await page.request.get(origin + '/api/state?month=2025-01')).json();
    assert.equal(state.balances['111'], 123456);
  });
