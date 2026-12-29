import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

// A phone keyboard can resize only the visual viewport.
async function keyboardViewport(page, height, offsetTop = 0) {
  await page.evaluate(values => {
    for (const [key, value] of Object.entries(values)) {
      if (values.height) Object.defineProperty(visualViewport, key, { configurable: true, value });
      else delete visualViewport[key];
    }
    visualViewport.dispatchEvent(new Event('resize'));
  }, { height, offsetTop });
}

async function expectAboveKeyboard(input) {
  const bounds = await input.evaluate(async field => {
    await new Promise(requestAnimationFrame);
    const sheet = field.closest('dialog');
    const panel = sheet.getBoundingClientRect();
    const box = field.getBoundingClientRect();
    const head = sheet.querySelector(':scope > .dialog-head, :scope > header').getBoundingClientRect();
    const foot = field.form?.querySelector('.form-foot')?.getBoundingClientRect();
    return {
      focused: document.activeElement === field,
      keyboard: visualViewport.offsetTop + visualViewport.height,
      bottom: panel.bottom,
      visible: box.top >= Math.max(head.bottom, visualViewport.offsetTop)
        && box.bottom <= Math.min(panel.bottom, foot?.top ?? panel.bottom)
        && document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === field,
    };
  });
  assert(bounds.focused);
  assert(Math.abs(bounds.bottom - bounds.keyboard) < 1);
  assert(bounds.visible, 'The focused field should be clear of the header, actions and keyboard');
}

async function expectSheet(locator) {
  await locator.waitFor();
  const bounds = await locator.evaluate(async el => {
    await Promise.allSettled(el.getAnimations().map(animation => animation.finished));
    const { left, top, right, bottom } = el.getBoundingClientRect();
    return { left, top, right: innerWidth - right, bottom: innerHeight - bottom, height: innerHeight };
  });
  assert(Math.abs(bounds.left) < 1 && Math.abs(bounds.right) < 1);
  assert(Math.abs(bounds.bottom) < 1 && bounds.top >= bounds.height * .1 - 1);
}

async function expectInputOnDemand(input) {
  await input.waitFor();
  assert.equal(await input.evaluate(() =>
    document.activeElement.matches('input:not([type=checkbox], [type=radio]), textarea, [contenteditable=true]')), false);
  await input.click();
  assert(await input.evaluate(el => el.matches(':focus')));
}

async function expectKeyboardDismissed(panel, input, dismiss) {
  const draft = await input.inputValue();
  assert(await input.evaluate(el => el.matches(':focus')));
  await dismiss();
  assert(await panel.isVisible(), 'Dismissing the keyboard must not close the active sheet');
  assert.equal(await input.evaluate(el => el.matches(':focus')), false);
  assert.equal(await input.inputValue(), draft);
}

async function backHidesKeyboard(page, panel, field) {
  const url = page.url();
  const index = await page.evaluate(() => navigation.currentEntry.index);
  await keyboardViewport(page, 390, 54);
  await expectKeyboardDismissed(panel, field, () => page.goBack());
  assert.equal(page.url(), url);
  assert.equal(await page.evaluate(() => navigation.currentEntry.index), index);
  await keyboardViewport(page);
}

async function tapBackdropWhileEditing(page, panel, field) {
  await keyboardViewport(page, 360);
  await expectKeyboardDismissed(panel, field, () => page.mouse.click(12, 12));
  await keyboardViewport(page);
}

itemBrowserTest('لمس الخلفية يخفي لوحة المفاتيح ثم يغلق النافذة العلوية فقط',
  'mobile-backdrop', async ({ page, origin }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(origin + '/items', { waitUntil: 'domcontentloaded' });
    const sheet = page.locator('#dialog');
    const child = page.locator('#group-overlay');
    const name = sheet.locator('[name=name]');
    const outside = () => page.mouse.click(12, 12);
    await page.locator('.item-add [data-action=master]').click();
    await name.fill('مسودة الصنف');
    await sheet.locator('[data-action=group-inline]').click();
    const group = child.locator('[name=name]');
    await group.fill('مسودة المجموعة');
    await tapBackdropWhileEditing(page, child, group);
    await child.locator('.dialog-head h2').click();
    assert(await child.isVisible());
    await outside();
    await child.waitFor({ state: 'hidden' });
    assert(await sheet.isVisible());
    assert.equal(await name.inputValue(), 'مسودة الصنف');

    // A keyboard hidden by the OS can leave the input focused.
    await name.click();
    await keyboardViewport(page, 360);
    await keyboardViewport(page);
    await outside();
    await sheet.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !history.state?.farmOverlay);
    assert.equal(new URL(page.url()).pathname, '/items');
  });

itemBrowserTest('نافذة الجوال تثبّت الأزرار وتغلق بالسحب من المقبض مع بقاء مسودة النافذة الأم',
  'mobile-sheets', async ({ page, origin }) => {
    await page.setViewportSize({ width: 360, height: 568 });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await page.goto(origin + '/items', { waitUntil: 'domcontentloaded' });
    const add = page.locator('.item-add [data-action=master]');
    const sheet = page.locator('#dialog');
    const child = page.locator('#group-overlay');
    const footer = sheet.locator('.form-foot');
    // A transient focus followed by blur can still bring up the keyboard.
    await page.evaluate(() => {
      window.editing = [];
      document.addEventListener('focusin', event => {
        if (event.target.matches('dialog input, dialog textarea')) window.editing.push(event.target.name);
      });
    });
    await add.click();
    await expectSheet(sheet);
    assert.deepEqual(await page.evaluate(() => window.editing), []);
    const before = await footer.boundingBox();
    assert.equal(Math.round(before.y + before.height), 568);
    await sheet.evaluate(el => { el.scrollTop = el.scrollHeight; });
    assert(await sheet.evaluate(el => el.scrollTop > 0));
    assert(Math.abs((await footer.boundingBox()).y - before.y) < 1);
    const name = sheet.locator('[name=name]');
    await expectInputOnDemand(name);
    await name.fill('صنف قيد التحرير');
    await sheet.evaluate(el => { el.scrollTop = 0; });
    await keyboardViewport(page, 300);
    await page.waitForFunction(() => {
      const footer = document.querySelector('#dialog .form-foot').getBoundingClientRect();
      const input = document.querySelector('#master-form [name=name]').getBoundingClientRect();
      const head = document.querySelector('#dialog .dialog-head').getBoundingClientRect();
      return Math.abs(footer.bottom - 300) < 1 && input.top > head.bottom && input.bottom < footer.top;
    });
    await keyboardViewport(page);
    // Open from a focused parent input without first focusing the button.
    await sheet.locator('[data-action=group-inline]').evaluate(button => button.click());
    await expectSheet(child);
    assert.deepEqual(await page.evaluate(() => window.editing), ['name']);
    await expectInputOnDemand(child.locator('[name=name]'));
    async function pull(distance) {
      const handle = child.locator('.dialog-head [data-action=close-dialog]');
      const box = await handle.boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      await touch('touchStart', [{ x, y }]);
      for (let i = 1; i <= 5; i++) await touch('touchMove', [{ x, y: y + distance * i / 5 }]);
      assert(await child.evaluate(el => el.classList.contains('sheet-dragging')));
      await touch('touchEnd', []);
    }
    await pull(30);
    await expectSheet(child);
    await pull(120);
    await child.waitFor({ state: 'hidden' });
    assert.equal(await name.inputValue(), 'صنف قيد التحرير');
    assert.deepEqual(await page.evaluate(() => window.editing), ['name', 'name']);
    await page.goBack();
    await sheet.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 1280, height: 800 });
    await add.click();
    assert((await sheet.boundingBox()).x > 0);
    assert(await sheet.locator('[name=code]').evaluate(el => el.matches(':focus')));
  });

itemBrowserTest('البحث في قوائم الجوال يختار القيمة الأصلية ولا يغيّر الحقول أثناء البحث أو الإلغاء',
  'mobile-picker', async ({ page, origin }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await page.goto(origin + '/items', { waitUntil: 'domcontentloaded' });
    const form = page.locator('#master-form');
    const group = form.locator('[name=group]');
    const unit = form.locator('[name=unit]');
    const picker = page.locator('#choice-popup');
    const search = picker.locator('#choice-search');
    const results = picker.locator('[role=option]');
    await page.locator('.item-add [data-action=master]').click();
    const name = form.locator('[name=name]');
    await name.fill('مسودة');
    await name.evaluate(el => el.addEventListener('focus', () => { el.refocused = true; }));
    await group.click();
    await expectSheet(picker);
    assert(await picker.evaluate(el => el.matches(':modal')));
    assert.equal(await picker.locator('h2').innerText(), 'مجموعة الصنف');
    await expectInputOnDemand(search);
    await search.fill('other');
    await tapBackdropWhileEditing(page, picker, search);
    assert.equal(await group.inputValue(), '');
    await results.filter({ hasText: 'مواد أخرى' }).click();
    assert.equal(await group.inputValue(), 'other');
    assert.equal(await name.evaluate(el => !!el.refocused), false);

    const original = await unit.inputValue();
    await unit.evaluate(el => {
      el.events = [];
      for (const type of ['input', 'change']) el.addEventListener(type, () => el.events.push(type));
    });
    await unit.click();
    await expectSheet(picker);
    await expectInputOnDemand(search);
    await search.fill('غرام');
    assert.equal(await unit.inputValue(), original);
    await keyboardViewport(page, 263);
    assert(await picker.evaluate(panel => {
      const box = panel.getBoundingClientRect();
      const inside = [...panel.querySelectorAll('input, button:not([hidden]), #choice-results')].every(el => {
        const r = el.getBoundingClientRect();
        return r.top >= box.top && r.bottom <= box.bottom + 1 && r.height > 0;
      });
      return inside && Math.abs(box.bottom - visualViewport.height) < 1;
    }));
    await keyboardViewport(page);
    await search.press('Escape');
    await picker.waitFor({ state: 'detached' });
    assert.deepEqual(await unit.evaluate(el => el.events), []);
    await unit.click();
    await search.fill('غرام');
    await results.filter({ hasText: 'جرام' }).first().click();
    assert.equal(await unit.inputValue(), 'جرام');
    assert.deepEqual(await unit.evaluate(el => el.events), ['input', 'change']);
    await unit.click();
    await search.fill('وحدة مخصصة');
    await picker.locator('[data-choice-custom]').click();
    assert.equal(await unit.inputValue(), 'وحدة مخصصة');
    assert(await unit.evaluate(el => !!el.list));
    assert.equal(await form.locator('[name=name]').inputValue(), 'مسودة');
    await unit.click();
    await expectSheet(picker);
    assert.equal(await search.inputValue(), 'وحدة مخصصة');
    assert.equal(await search.evaluate(el => el.matches(':focus')), false);
    await page.goBack();
    await picker.waitFor({ state: 'detached' });

    await page.setViewportSize({ width: 1280, height: 800 });
    await group.click();
    await page.locator('#choice-search.choice-editor').waitFor();
    assert(await page.locator('#choice-search.choice-editor').evaluate(el => el.matches(':focus')));
    assert.equal(await picker.locator('input').count(), 0);
    assert((await picker.boundingBox()).width < 1280);
  });

itemBrowserTest('يعرض الجوال تأكيد المغادرة من الأسفل ويحفظ المسودة إلى أن يوافق المستخدم',
  'mobile-confirm', async ({ page, origin }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(origin + '/items', { waitUntil: 'domcontentloaded' });
    await page.locator('.item-add [data-action=master]').click();
    await page.locator('#master-form [data-action=item-full]').click();
    const name = page.locator('#item-form [name=name]');
    await name.fill('صنف غير محفوظ');
    const editor = page.url();
    const exit = page.locator('[data-action=item-list]');
    const confirm = page.locator('#action-confirm');
    await exit.click();
    await expectSheet(confirm);
    await page.goBack();
    await confirm.waitFor({ state: 'detached' });
    assert.equal(page.url(), editor);
    assert.equal(await name.inputValue(), 'صنف غير محفوظ');

    await page.goBack();
    await expectSheet(confirm);
    await confirm.locator('.form-foot [data-action=close-dialog]').click();
    await page.waitForURL(editor);
    assert.equal(await name.inputValue(), 'صنف غير محفوظ');
    await exit.click();
    await confirm.locator('[data-confirm]').click();
    await page.locator('.item-directory').waitFor();
    assert(!new URL(page.url()).searchParams.has('new'));
    assert.equal(await page.evaluate(() => !!history.state?.farmOverlay), false);
  });

itemBrowserTest('رجوع الجوال يغلق آخر قائمة أو نافذة فقط ويحافظ على مسودة الصنف وسجل التنقل',
  'mobile-overlays', async ({ page, origin }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    const toggle = page.locator('.mobile-menu-toggle');
    const drawer = page.locator('#mobile-navigation');
    const profile = page.locator('.userbox > summary');
    const menu = page.locator('.user-menu');
    const dialog = page.locator('#dialog');
    const picker = page.locator('#choice-popup');
    await toggle.waitFor();
    const dashboard = page.url();
    await toggle.click();
    await drawer.locator('[data-value=items]').click();
    const add = page.locator('.item-add');
    await add.waitFor();
    const items = page.url();
    const list = await page.locator('.item-directory').elementHandle();

    async function backCloses(overlay) {
      await overlay.waitFor();
      await page.goBack();
      await overlay.waitFor({ state: 'hidden' });
      assert.equal(page.url(), items);
      assert(await list.evaluate(el => el.isConnected));
    }

    await toggle.click();
    await drawer.locator('[data-jump]').click();
    await expectInputOnDemand(drawer.locator('#choice-search'));
    await drawer.locator('#choice-search').fill('علف');
    await expectSheet(picker);
    await tapBackdropWhileEditing(page, picker, drawer.locator('#choice-search'));
    await page.mouse.click(12, 12);
    await picker.waitFor({ state: 'hidden' });
    assert(await drawer.isVisible());
    await drawer.locator('[data-jump]').click();
    await drawer.locator('#choice-search').click();
    await drawer.locator('#choice-search').fill('علف');
    await backHidesKeyboard(page, picker, drawer.locator('#choice-search'));
    await backCloses(picker);
    await backCloses(drawer);

    await profile.click();
    await backCloses(menu);
    for (const action of ['email', 'password']) {
      await profile.click();
      await menu.locator(`[data-action=${action}]`).click();
      await dialog.locator(`#${action}-form`).waitFor();
      await backCloses(dialog);
      assert(await menu.isHidden());
    }

    await add.locator('summary').click();
    await backCloses(add.locator('[data-action=item-full]'));
    const quick = add.locator('[data-action=master]');
    await quick.click();
    const form = dialog.locator('#master-form');
    const name = form.locator('[name=name]');
    await name.fill('صنف لم يُحفظ');
    await expectKeyboardDismissed(dialog, name, () => dialog.locator('.dialog-head h2').click());
    await name.click();
    await tapBackdropWhileEditing(page, dialog, name);
    await form.locator('[name=group]').click();
    const search = picker.locator('#choice-search');
    await search.fill('other');
    await backHidesKeyboard(page, picker, search);
    await backCloses(picker);
    assert(await form.isVisible());
    assert.equal(await name.inputValue(), 'صنف لم يُحفظ');
    await form.locator('[name=group]').click();
    await picker.locator('[data-choice-create]').click();
    // Native dialog cancellation may arrive in place of a history event.
    const child = page.locator('#group-overlay');
    const groupName = child.locator('[name=name]');
    await groupName.fill('مجموعة مؤقتة');
    await keyboardViewport(page, 400);
    await expectKeyboardDismissed(child, groupName, () => child.evaluate(el => el.requestClose()));
    await keyboardViewport(page);
    await backCloses(page.locator('#group-inline-form'));
    assert.equal(await name.inputValue(), 'صنف لم يُحفظ');
    await name.click();
    // Some phones resize the whole layout along with the visual viewport.
    await page.setViewportSize({ width: 390, height: 410 });
    await expectKeyboardDismissed(dialog, name, () => page.goBack());
    await page.setViewportSize({ width: 390, height: 844 });
    await backCloses(dialog);

    // Android can consume Back itself, leaving the field focused after
    // hiding the keyboard. The next Back must close the form immediately.
    await quick.click();
    await name.fill('مسودة');
    await keyboardViewport(page, 380);
    await keyboardViewport(page);
    await backCloses(dialog);

    // A manual dismissal may finish asynchronously. Wait for the browser to
    // return to the list entry before pressing Back to leave the page.
    const entry = await page.evaluate(() => navigation.currentEntry.index);
    await quick.click();
    await dialog.locator('.dialog-head [data-action=close-dialog]').click();
    await dialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(index => navigation.currentEntry.index === index, entry);
    await page.goBack();
    await page.waitForURL(dashboard);
    await add.waitFor({ state: 'detached' });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('.sidebar [data-value=items]').click();
    await add.waitFor();
    await profile.click();
    await menu.waitFor();
    await page.goBack();
    await page.waitForURL(dashboard);
    await add.waitFor({ state: 'detached' });
  });

itemBrowserTest('رجوع الجوال في الإدارة يغلق البحث والمحرر المرتبط قبل نموذج المزرعة',
  'mobile-admin-overlays', async ({ page, origin, post }) => {
    const { transact } = await import('../lib/database.mjs');
    const { issueAdminSetup } = await import('../lib/admin-auth.mjs');
    await post('admin/setup', { code: await transact(issueAdminSetup), username: 'platform', password: 'Test-admin-12345' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + '/admin', { waitUntil: 'domcontentloaded' });
    await page.locator('footer [data-action=password]').click();
    await page.locator('#admin-password').waitFor();
    await expectSheet(page.locator('#adm-dialog'));
    await page.goBack();
    await page.locator('#adm-dialog').waitFor({ state: 'hidden' });
    const list = page.url();
    await page.locator('[data-action=create]').click();
    const name = page.locator('#adm-farmName');
    await expectInputOnDemand(name);
    await name.fill('مسودة المزرعة');
    const email = page.locator('#adm-email');
    await keyboardViewport(page, 350, 62);
    await expectAboveKeyboard(name);
    // Next/previous on the keyboard changes focus without another resize.
    await email.evaluate(el => el.focus({ preventScroll: true }));
    await expectAboveKeyboard(email);
    await name.evaluate(el => el.focus({ preventScroll: true }));
    await expectAboveKeyboard(name);
    // With very little room, the title and buttons must scroll out of the way.
    await keyboardViewport(page, 170);
    await expectAboveKeyboard(name);
    await keyboardViewport(page);
    await expectSheet(page.locator('#adm-dialog'));
    const editor = page.url();
    await page.locator('#adm-plan').click();
    await expectSheet(page.locator('#choice-popup'));
    await page.locator('#choice-popup [data-choice-advanced]').click();
    await expectSheet(page.locator('#choice-advanced'));
    await expectInputOnDemand(page.locator('#choice-advanced-query'));
    await page.locator('[data-advanced-filters]').click();
    const lastFilter = page.locator('#advanced-fields input').last();
    await lastFilter.focus();
    await keyboardViewport(page, 280);
    await expectAboveKeyboard(lastFilter);
    await expectKeyboardDismissed(page.locator('#choice-advanced'), lastFilter, () => page.mouse.click(10, 8));
    await keyboardViewport(page);
    await page.locator('#choice-advanced select').click();
    await expectSheet(page.locator('#choice-popup'));
    await page.goBack();
    await page.locator('#choice-popup').waitFor({ state: 'detached' });
    assert(await page.locator('#choice-advanced').isVisible());
    await page.goBack();
    await page.locator('#choice-advanced').waitFor({ state: 'detached' });
    assert.equal(page.url(), editor);
    await page.locator('#adm-plan').selectOption('monthly');
    await page.locator('[data-record-link=adm-plan]').click();
    await page.locator('#adm-linked-plan #plan-form').waitFor();
    await expectSheet(page.locator('#adm-linked-plan'));
    await page.goBack();
    await page.locator('#adm-linked-plan').waitFor({ state: 'detached' });
    assert.equal(await name.inputValue(), 'مسودة المزرعة');
    assert.equal(page.url(), editor);
    await name.click();
    await backHidesKeyboard(page, page.locator('#adm-dialog'), name);
    await page.goBack();
    await page.waitForURL(list);
    await name.waitFor({ state: 'hidden' });

    await page.locator('[data-action=create]').click();
    await expectSheet(page.locator('#adm-dialog'));
    await name.fill('مسودة جديدة');
    await tapBackdropWhileEditing(page, page.locator('#adm-dialog'), name);
    assert.equal(page.url(), editor);
    await page.mouse.click(12, 12);
    await page.waitForURL(list);
    await name.waitFor({ state: 'hidden' });
  });

itemBrowserTest('رجوع الجوال يغلق قائمة الرسم وقائمة اختيار الحسابات مع الاحتفاظ بالاختيارات',
  'mobile-accounting-menus', async ({ page, origin }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + '/accounts/dashboard?mode=demo', { waitUntil: 'domcontentloaded' });
    const chart = page.locator('[data-dashboard-chart] [data-dash-menu]').first();
    await chart.locator('summary').click();
    await chart.locator('div').waitFor();
    const dashboard = page.url();
    await page.goBack();
    await chart.locator('div').waitFor({ state: 'hidden' });
    assert.equal(page.url(), dashboard);

    await page.goto(origin + '/accounts/general-ledger?desk=professional&mode=demo', { waitUntil: 'domcontentloaded' });
    await page.locator('.gl-options > summary').click();
    const accounts = page.locator('details[data-gl-multi=account]');
    await accounts.locator('summary').click();
    await expectSheet(accounts.locator('#choice-popup'));
    const search = accounts.locator('[data-gl-find]');
    assert.equal(await search.evaluate(el => el.matches(':focus')), false);
    const first = accounts.locator('input[type=checkbox]').first();
    await first.check();
    await expectInputOnDemand(search);
    await search.fill('غير موجود إطلاقًا');
    assert(await first.isHidden());
    await search.fill('');
    assert(await first.isChecked());
    const report = page.url();
    await page.goBack();
    await first.waitFor({ state: 'hidden' });
    assert.equal(page.url(), report);
    assert(await accounts.locator('summary').isVisible());
    assert(await first.isChecked());
  });
