import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('قائمة المستخدم تفتح إعدادات الحساب وتسجيل الخروج على الكمبيوتر والجوال',
  'profile-menu-long-mobile-tenant', async ({ page, origin }) => {
    await page.goto(origin + '/?mode=demo', { waitUntil: 'domcontentloaded' });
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
    assert.equal(await page.locator('#mode').inputValue(), 'demo');
    await page.locator('#language').selectOption('en');
    await page.locator('html[dir=ltr] .userbox').waitFor();
    await trigger.click();
    await menu.getByRole('button', { name: 'Sign out' }).click();
    await page.locator('#login-form').waitFor();
    assert.equal(new URL(page.url()).pathname, '/login');
  });
