import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('طي القائمة الجانبية يحفظ المسودة ويستمر عند التنقل ولا يعطّل قائمة الجوال',
  'sidebar-browser', async ({ page, origin }) => {
    const desktop = { width: 1440, height: 900 };
    await page.setViewportSize(desktop);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(origin + '/settings', { waitUntil: 'domcontentloaded' });
    const sidebar = page.locator('.sidebar');
    const toggle = page.locator('button.sidebar-toggle');
    async function expectExpanded(expanded) {
      await sidebar.locator(`.sidebar-toggle[aria-expanded="${expanded}"]`).waitFor();
      assert.equal(await page.locator('.shell.sidebar-collapsed').count(), expanded ? 0 : 1);
    }

    await expectExpanded(true);
    const name = page.locator('#settings-form [name=name]');
    await name.fill('مسودة اسم المزرعة');
    const field = await name.elementHandle();
    await toggle.press('Enter');
    await expectExpanded(false);
    await page.waitForFunction(() => Math.abs(document.querySelector('.sidebar').offsetWidth - 72) <= 4);
    assert(await field.evaluate(el => el.isConnected));
    assert.equal(await name.inputValue(), 'مسودة اسم المزرعة');
    await sidebar.locator('[data-jump]').click();
    await page.locator('#choice-search').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#choice-search').waitFor({ state: 'hidden' });
    await sidebar.locator('[data-value=dashboard]').click();
    await sidebar.locator('[data-value=dashboard][aria-current=page]').waitFor();
    await expectExpanded(false);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expectExpanded(false);
    const settings = sidebar.getByRole('link', { name: 'الإعدادات', exact: true });
    await settings.hover();
    assert(await settings.evaluate(el => {
      const hint = getComputedStyle(el, '::after');
      const box = el.getBoundingClientRect();
      return hint.content.includes('الإعدادات') && Math.abs(parseFloat(hint.top) - box.top - box.height / 2) < 1;
    }));

    await sidebar.locator('[data-value=professional]').click();
    const reports = sidebar.locator('.acc-nav-group[data-group=reports]');
    await reports.locator('summary').waitFor();
    await expectExpanded(false);
    await reports.locator('summary').click();
    await expectExpanded(true);
    assert(await reports.evaluate(el => el.open));
    await reports.locator('a[href^="/accounts/general-ledger"]').click();
    await page.locator('.gl-report').waitFor();
    await toggle.click();
    await expectExpanded(false);

    await page.setViewportSize({ width: 390, height: 844 });
    assert(await sidebar.isHidden());
    assert(await toggle.isHidden());
    const trigger = page.locator('.topbar .mobile-menu-toggle');
    const mobile = page.locator('dialog.mobile-drawer');
    assert(await mobile.isHidden());
    await trigger.click();
    await mobile.locator('.acc-nav-group[open] [aria-current=page]').waitFor();
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    assert(await mobile.evaluate(el => el.matches(':modal') && el.getBoundingClientRect().right === innerWidth));
    await page.keyboard.press('Escape');
    await trigger.and(page.locator('[aria-expanded=false]:focus')).waitFor();
    await trigger.click();
    await mobile.locator('.acc-nav-back').click();
    await mobile.waitFor({ state: 'hidden' });
    await trigger.click();
    await mobile.locator('[data-value=dashboard][aria-current=page]').waitFor();
    await page.mouse.click(10, 300);
    await mobile.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+k');
    await page.locator('#choice-search').waitFor();
    await page.keyboard.press('Escape');
    await trigger.click();
    await mobile.locator('[data-jump]').click();
    await mobile.locator('#choice-search').waitFor();
    await page.keyboard.press('Escape');
    await mobile.locator('.mobile-drawer-close').click();
    await mobile.waitFor({ state: 'hidden' });
    await page.locator('#language').selectOption('en');
    await page.locator('html[dir=ltr] .topbar').waitFor();
    await trigger.click();
    assert(await mobile.evaluate(el => el.getBoundingClientRect().left === 0));
    await mobile.locator('[data-value=settings]').click();
    await name.waitFor();
    assert(await mobile.isHidden());
    await name.fill('Draft');
    await trigger.click();
    await page.setViewportSize(desktop);
    await mobile.waitFor({ state: 'hidden' });
    assert(await trigger.isHidden());
    assert.equal(await name.inputValue(), 'Draft');
    await expectExpanded(false);
    await toggle.click();
    await expectExpanded(true);
  });

itemBrowserTest('سحب الحافة يفتح قائمة الجوال والسحب العكسي يغلقها دون تنشيط الروابط',
  'sidebar-swipe', async ({ page, origin }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await page.goto(origin + '/?mode=demo', { waitUntil: 'domcontentloaded' });
    const drawer = page.locator('#mobile-navigation');
    const toggle = page.locator('.mobile-menu-toggle');
    await toggle.waitFor();
    const url = page.url();
    async function swipe(x, y, dx, dy = 0, cancel = false) {
      const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      await touch('touchStart', [{ x, y }]);
      for (let i = 1; i <= 6; i++)
        await touch('touchMove', [{ x: x + dx * i / 6, y: y + dy * i / 6 }]);
      await touch(cancel ? 'touchCancel' : 'touchEnd', []);
    }

    await swipe(240, 350, -160);
    assert(await drawer.isHidden());
    await swipe(382, 350, -30);
    assert(await drawer.isHidden());
    await swipe(382, 350, -150, 0, true);
    assert(await drawer.isHidden());
    assert.equal(await page.evaluate(() => !!history.state?.farmOverlay), false);
    await swipe(382, 580, -6, -265);
    await page.locator('.app-controls.toolbar-hidden').waitFor({ state: 'attached' });
    assert(await drawer.isHidden());

    await swipe(382, 350, -180);
    await drawer.waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    const link = await drawer.locator('[data-value=inventory]').boundingBox();
    const y = link.y + link.height / 2;
    await swipe(link.x + 16, y, 30);
    assert(await drawer.isVisible());
    await swipe(link.x + 16, y, 170);
    await drawer.waitFor({ state: 'hidden' });
    assert.equal(page.url(), url);
    assert(await page.evaluate(() => scrollY > 0));

    await page.locator('#language').selectOption('en');
    await page.locator('html[dir=ltr] .mobile-menu-toggle').waitFor();
    await swipe(8, 350, 180);
    await drawer.waitFor();
    const englishURL = page.url();
    await page.goBack();
    await drawer.waitFor({ state: 'hidden' });
    assert.equal(page.url(), englishURL);
    await swipe(8, 350, 180);
    await drawer.waitFor();
    await swipe(240, 350, -160);
    await drawer.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !history.state?.farmOverlay);
  });

itemBrowserTest('رجوع الجوال يغلق القائمة ويحفظ المسودة ثم يعود للصفحة السابقة بضغطة واحدة',
  'sidebar-back', async ({ page, origin }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(origin + '/?mode=demo', { waitUntil: 'domcontentloaded' });
    const trigger = page.locator('.mobile-menu-toggle');
    const drawer = page.locator('#mobile-navigation');
    await trigger.waitFor();
    const dashboard = page.url();
    await trigger.click();
    await drawer.locator('[data-value=settings]').click();
    const name = page.locator('#settings-form [name=name]');
    await name.fill('اسم لم يُحفظ بعد');
    const field = await name.elementHandle();
    const settings = page.url();
    await page.evaluate(() => window.scrollTo(0, 65));
    await trigger.click();
    const y = await page.evaluate(() => scrollY);
    await page.goBack();
    await drawer.waitFor({ state: 'hidden' });
    assert.equal(page.url(), settings);
    assert.equal(await page.evaluate(() => scrollY), y);
    assert(await field.evaluate(el => el.isConnected));
    assert.equal(await name.inputValue(), 'اسم لم يُحفظ بعد');
    await page.goBack();
    await page.waitForURL(dashboard);
    await name.waitFor({ state: 'detached' });
    assert(await drawer.isHidden());

    await page.goForward();
    await name.waitFor();
    assert.equal(page.url(), settings);
    await trigger.click();
    await drawer.locator('.mobile-drawer-close').click();
    await page.waitForFunction(() => !history.state?.farmOverlay);
    await page.goBack();
    await page.waitForURL(dashboard);
    assert(await drawer.isHidden());
  });
