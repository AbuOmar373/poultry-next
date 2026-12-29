import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('إدخال الأرقام الهندية ولصقها وضبط المبلغ بزرّي الزيادة والنقصان دون تغييره بعجلة الفأرة',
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

    // Wheel events scroll asynchronously. Wait for the dialog to move before checking the amount.
    await page.setViewportSize({ width: 1280, height: 450 });
    await amount.hover();
    assert(await amount.evaluate(input => input.matches(':focus')));
    const top = await page.locator('#dialog').evaluate(dialog => dialog.scrollTop);
    await page.mouse.wheel(0, 60);
    await page.waitForFunction(y => document.querySelector('#dialog').scrollTop > y, top);
    assert.equal(await amount.inputValue(), '1234.56');

    const stepper = form.locator('.number-stepper:has([name=amount])');
    const plus = stepper.locator('button[data-step=up]');
    const minus = stepper.locator('button[data-step=down]');
    await plus.click();
    assert.equal(await amount.inputValue(), '1234.57');
    await minus.click();
    assert.equal(await amount.inputValue(), '1234.56');
    for (const property of ['readOnly', 'disabled']) {
      await amount.evaluate((input, key) => { input[key] = true; }, property);
      assert.equal(await stepper.locator('button:visible:enabled').count(), 0);
      await amount.evaluate((input, key) => { input[key] = false; }, property);
      await plus.waitFor();
      await minus.waitFor();
    }

    const note = 'تمويل ١٢٣';
    await form.locator('[name=note]').fill(note);
    const { event } = await submit(form, 'event');
    assert.equal(event.amount, '1234.56');
    assert.equal(event.ref, 'CAP-001');
    assert.equal(event.note, note);
    const state = await (await page.request.get(origin + '/api/state?month=2025-01')).json();
    assert.equal(state.balances['111'], 123456);

    // Open a different form dynamically and verify whole eggs, the lower
    // bound and the live preview on a phone-sized screen.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + '/daily?month=2025-01', { waitUntil: 'domcontentloaded' });
    await page.locator('.workspace [data-action=event][data-value=daily]').click();
    const daily = page.locator('#event-form[data-type=daily]');
    const eggs = daily.locator('[name=collected]');
    const controls = daily.locator('.number-stepper:has([name=collected])');
    await eggs.fill('0');
    await controls.locator('[data-step=down]').click();
    assert.equal(await eggs.inputValue(), '0');
    await controls.locator('[data-step=up]').click();
    assert.equal(await eggs.inputValue(), '1');
    assert.equal(await daily.locator('#daily-preview strong').innerText(), '1');
    assert.equal(await daily.locator('.number-stepper .number-stepper').count(), 0);
    assert.equal(await daily.locator('.number-stepper:has([name=ref])').count(), 0);
  });
