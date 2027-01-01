import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('قائمة المستخدم تفتح إعدادات الحساب وتسجيل الخروج على الكمبيوتر والجوال',
  'profile-menu-long-mobile-tenant', async ({ page, origin }) => {
    await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    const trigger = page.locator('.userbox > summary');
    const menu = page.locator('.user-menu');
    await trigger.waitFor();
    assert.equal(await menu.isVisible(), false);
    await trigger.press('Enter');
    await menu.waitFor();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    assert.equal(await menu.isVisible(), false);
    assert(await trigger.evaluate(el => el === document.activeElement));
    await trigger.locator('.avatar').click();
    await page.locator('.titleline').click();
    assert.equal(await menu.isVisible(), false);

    for (const action of ['email', 'password']) {
      await trigger.click();
      await menu.locator(`[data-action="${action}"]`).click();
      await page.locator(`#${action}-form`).waitFor();
      assert.equal(await menu.isVisible(), false);
      await page.keyboard.press('Escape');
      await page.locator('#dialog').waitFor({ state: 'hidden' });
    }

    await page.setViewportSize({ width: 320, height: 568 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const toolbar = page.locator('.app-controls');
    await page.locator('.workspace h1').first().click();
    await page.evaluate(() => window.scrollTo(0, 350));
    await page.waitForFunction(() => document.querySelector('.app-controls').getBoundingClientRect().bottom <= 1);
    await page.evaluate(() => window.scrollBy(0, -70));
    await page.waitForFunction(() => document.querySelector('.app-controls').getBoundingClientRect().top >= 0);
    assert(await page.evaluate(() => window.scrollY > 0));
    await trigger.locator('.avatar').click();
    await page.evaluate(() => window.scrollBy(0, 80));
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert(await toolbar.evaluate(el => !el.classList.contains('toolbar-hidden')));
    assert(await menu.evaluate(el => {
      const box = el.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
    }));
    assert(await trigger.evaluate(el => el.getBoundingClientRect().right <=
      document.querySelector('.mobile-tenant').getBoundingClientRect().left));
    await menu.locator('[data-action=user-settings]').click();
    await page.locator('#account-email [data-action=email]:focus').waitFor();
    assert.equal(new URL(page.url()).pathname, '/settings');
    assert.equal(await page.locator('#mode').count(), 0);
    await page.locator('#language').selectOption('en');
    await page.locator('html[dir=ltr] .userbox').waitFor();
    await trigger.click();
    await menu.getByRole('button', { name: 'Sign out' }).click();
    await page.locator('#login-form').waitFor();
    assert.equal(new URL(page.url()).pathname, '/login');
  });

itemBrowserTest('يطبّق شريط التنقل اختيار السنة والشهر واللغة باللمس ويحفظ الفترة عند فتح قائمة المستخدم',
  'mobile-nav-touch', async ({ page, origin, post }) => {
    await post('settings', { start: '2024-01-01', name: 'مزرعة الاختبار' });
    const phone = await page.context().browser().newPage({
      storageState: await page.context().storageState(), hasTouch: true, isMobile: true,
      viewport: { width: 320, height: 568 },
    });
    phone.setDefaultTimeout(12000);
    const errors = [];
    phone.on('pageerror', error => errors.push(error.message));
    await phone.goto(origin + '/?month=2024-01', { waitUntil: 'domcontentloaded' });
    async function choose(id, value) {
      const field = phone.locator('.topbar #' + id);
      const label = await field.locator('option[value="' + value + '"]').innerText();
      await field.tap();
      const popup = phone.locator('#choice-popup');
      await popup.getByRole('option', { name: label, exact: true }).tap();
      await popup.waitFor({ state: 'detached' });
      await phone.waitForFunction(() => !history.state?.farmOverlay);
    }
    await choose('year', '2025');
    await phone.waitForURL(/month=2025-01/);
    await choose('month', '2025-02');
    await phone.waitForURL(/month=2025-02/);
    await choose('language', 'en');
    await phone.locator('html[lang=en][dir=ltr] #language').waitFor();
    await phone.locator('.userbox > summary').tap();
    await phone.locator('.user-menu [data-action=user-settings]').tap();
    await phone.waitForURL(url => url.pathname === '/settings' && url.searchParams.get('month') === '2025-02');
    assert.equal(await phone.locator('#year').inputValue(), '2025');
    assert.equal(await phone.locator('#month').inputValue(), '2025-02');
    assert.equal(await phone.locator('#language').inputValue(), 'en');
    assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    await phone.close();
  });
