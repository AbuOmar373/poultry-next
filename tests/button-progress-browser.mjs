import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('يبقى مؤشر الحفظ في نموذج الشراء والجرد والبيع واستحقاق المصروف حتى استجابة الخادم',
  'transaction-progress', async ({ page, origin, post }) => {
    await post('master', { kind: 'item', value: {
      code: 'SERVICE', name: 'صيانة', group: 'other', unit: 'قطعة', isStockItem: false,
    } });
    for (const [section, type, values] of [
      ['inventory', 'purchase', { item: 'F01', qty: '10', price: '5', party: 'المورد' }],
      ['inventory', 'adjust', { item: 'F01', qty: '9', note: 'جرد المخزون' }],
      ['sales', 'sale', { item: 'F01', qty: '2', price: '7', party: 'العميل' }],
      ['accounts', 'expense', { expenseItem: 'SERVICE', party: 'المورد', admin: 'yes', amount: '10' }],
    ]) {
      await page.goto(origin + '/' + section, { waitUntil: 'domcontentloaded' });
      await page.locator('.workspace [data-action=event][data-value=' + type + ']').click();
      const form = page.locator('#event-form[data-type=' + type + ']');
      for (const [key, value] of Object.entries(values)) {
        const field = form.locator('[name=' + key + ']');
        if (['item', 'expenseItem', 'admin'].includes(key)) await field.selectOption(value);
        else await field.fill(value);
      }
      const gate = Promise.withResolvers();
      const route = '**/api/event?*';
      await page.route(route, async request => { await gate.promise; await request.continue(); }, { times: 1 });
      const button = form.locator('button[type=submit]');
      try {
        await button.click();
        await button.locator('.button-wave').waitFor();
        assert(await button.isDisabled(), type);
        assert.equal(await page.locator('dialog[open] .button-status').count(), 1, type);
      } finally {
        gate.resolve();
      }
      await form.waitFor({ state: 'hidden' });
      await page.locator('.button-status').waitFor({ state: 'detached' });
    }
  });

itemBrowserTest('حركة الحفظ والتحديث تستمر حتى الرد وتزول عند الخطأ والنجاح', 'button-progress',
  async ({ page, origin }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(origin + '/settings', { waitUntil: 'domcontentloaded' });
    const form = page.locator('#settings-form');
    const name = form.locator('[name=name]');
    const save = form.locator('button[type=submit]');
    const notice = page.locator('.button-status[role=status]');
    const moving = button => button.evaluate(el => el.getAnimations({ subtree: true }).length > 0);
    const size = button => button.evaluate(el => [el.offsetWidth, el.offsetHeight]);
    const gate = Promise.withResolvers();
    let attempts = 0;
    await page.route('**/api/settings?*', async route => {
      if (++attempts > 1) return route.continue();
      await gate.promise;
      await route.fulfill({ status: 400, json: { error: 'خطأ تجريبي' } });
    });

    await name.fill('');
    await save.click();
    assert.equal(await notice.count(), 0);
    assert.equal(attempts, 0);
    await name.fill('مزرعة اختبار الحفظ');
    const before = await size(save);
    const label = await save.textContent();
    try {
      await save.click();
      assert(await save.isDisabled());
      assert.equal(await save.getAttribute('aria-busy'), 'true');
      assert(await moving(save));
      assert.deepEqual(await size(save), before);
      await form.evaluate(el => el.requestSubmit());
      await notice.filter({ hasText: 'قد تستغرق الترجمة' }).waitFor();
      assert.equal(attempts, 1);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert(!(await moving(save)));
      assert(await notice.isVisible());
    } finally {
      gate.resolve();
    }
    await form.locator('.form-error').filter({ hasText: 'خطأ تجريبي' }).waitFor();
    assert.equal(await notice.count(), 0);
    assert.equal(await save.getAttribute('aria-busy'), null);
    assert.equal(await save.textContent(), label);
    assert(await save.isEnabled());
    assert.equal(await name.inputValue(), 'مزرعة اختبار الحفظ');
    await save.click();
    await page.locator('.toast').waitFor();
    assert.equal(attempts, 2);
    assert.equal(await notice.count(), 0);

    await page.goto(origin + '/accounts/sales-invoices', { waitUntil: 'domcontentloaded' });
    const refresh = page.locator('[data-action=acc-sales-refresh]');
    await refresh.waitFor();
    const reload = Promise.withResolvers();
    await page.route('**/api/state?*', async route => {
      await reload.promise;
      await route.continue();
    });
    try {
      await refresh.click();
      await notice.filter({ hasText: 'جارٍ التحديث' }).waitFor();
      assert(await refresh.isDisabled());
      assert(!(await moving(refresh)));
    } finally {
      reload.resolve();
    }
    await notice.waitFor({ state: 'detached' });
    assert(await refresh.isEnabled());

    await page.locator('[data-action=acc-lines-sale]').first().click();
    const invoice = page.locator('#acc-lines-sale');
    const draft = invoice.locator('[data-save-draft]');
    const post = invoice.locator('button[type=submit]');
    const hold = Promise.withResolvers();
    await page.route('**/api/accounting/sales-draft?*', async route => {
      await hold.promise;
      await route.continue();
    });
    try {
      await draft.click();
      await invoice.locator('[data-save-draft][aria-busy=true]').waitFor();
      assert(await draft.isDisabled());
      assert(await post.isDisabled());
      assert.equal(await post.getAttribute('aria-busy'), null);
      assert.equal(await page.locator('dialog[open] .button-status').count(), 1);
    } finally {
      hold.resolve();
    }
    await invoice.waitFor({ state: 'hidden' });
    await notice.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.button-wave').count(), 0);
  });
