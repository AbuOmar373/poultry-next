import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { chromiumPath } from '../lib/renewal-export.mjs';
import { isolate } from './fixtures/isolate.mjs';

// Run the built Next.js pages on the real NestJS HTTP server. Never point a
// browser that creates accounts at the running installation or its database.
test('Next.js وNestJS وTypeORM من متصفحات المالك والموظف ومدير النظام', { timeout: 180000 }, async (t) => {
  const transact = await isolate(t);
  const dir = await mkdtemp(join(tmpdir(), 'bayyad-web-'));
  const env = {
    ...process.env,
    DATABASE_URL: process.env.DATABASE_URL ?? '',
    FARM_PUBLIC_ORIGIN: '',
    FARM_SECURE_COOKIE: '0',
    FARM_DATA_DIR: process.env.FARM_TEST_POSTGRES ? dir : process.env.FARM_DATA_DIR,
    NEXT_TELEMETRY_DISABLED: '1',
  };
  delete env.FARM_TEST_POSTGRES;
  let server, browser;
  try {
    execFileSync(process.execPath, [resolve('scripts/admin-setup.mjs')], { cwd: dir, env, timeout: 30000 });
    const code = (await readFile(join(dir, '.admin-setup.txt'), 'utf8')).trim();
    server = spawn(process.execPath, ['backend/dist/main.js', '--port', '0'], {
      env,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const lines = createInterface({ input: server.stdout });
    let origin;
    for await (const line of lines) {
      origin = line.match(/http:\/\/127\.0\.0\.1:[1-9]\d*/)?.[0];
      if (origin) break;
    }
    assert(origin, 'تعذّر تشغيل خادم الاختبار');
    const executablePath = await chromiumPath();
    assert(executablePath, 'Set FARM_CHROMIUM_PATH to an installed Chromium executable.');
    browser = await chromium.launch({ headless: true, executablePath, timeout: 30000 });
    const errors = [];
    const endpoints = new Set();
    const loginRequests = [];
    async function open(route) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
      page.setDefaultTimeout(18000);
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('request', (request) => {
        const path = new URL(request.url()).pathname;
        if (request.method() === 'POST' && path.endsWith('/login')) loginRequests.push(path);
      });
      page.on('response', (response) => {
        const path = new URL(response.url()).pathname;
        if (response.status() >= 400) errors.push(path + ' ' + response.status());
        if (path.startsWith('/api/')) endpoints.add(response.request().method() + ' ' + path);
      });
      await page.goto(origin + route, { waitUntil: 'domcontentloaded' });
      return page;
    }
    const loginSelector = '#login-form[data-step=login]';
    async function expectLogin(page) {
      await page.waitForURL(origin + '/login');
      const form = page.locator(loginSelector);
      await form.waitFor();
      assert.deepEqual(
        await form.locator('[name]').evaluateAll((fields) => fields.map((field) => field.name).sort()),
        ['password', 'username'],
      );
      assert.equal(await page.locator('#admin-login, #admin-setup, .admin-login-link, a[href="/admin"]').count(), 0);
    }
    async function fillFields(form, fields) {
      for (const [name, value] of Object.entries(fields)) {
        const field = form.locator('[name="' + name + '"]');
        if (await field.evaluate((el) => el.tagName === 'SELECT')) await field.selectOption(value);
        else await field.fill(value);
      }
    }
    async function submit(page, selector, fields, endpoint) {
      const form = page.locator(selector);
      if (endpoint === 'login') await expectLogin(page);
      await fillFields(form, fields);
      const [response] = await Promise.all([
        page.waitForResponse(
          (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/' + endpoint,
        ),
        form.locator('button[type=submit]').click(),
      ]);
      assert(response.ok(), endpoint + ' ' + response.status());
      if (endpoint === 'login') {
        const identifier = fields.username.includes('@') ? 'email' : 'username';
        const credentials = response.request().postDataJSON();
        assert.deepEqual(Object.keys(credentials).sort(), [identifier, 'password'].sort());
        assert.equal(credentials[identifier], fields.username);
      }
      return response;
    }
    const nav = (page, value) => page.locator('.sidebar [data-action=nav][data-value="' + value + '"]').click();
    const tenant = 'nest-browser';
    const password = 'Test-Only-Secret123';
    const email = 'owner@example.test';
    async function expectFarm(page, role) {
      await page.waitForURL(origin + '/');
      await page.locator('.sidebar [data-value=dashboard][aria-current=page]').waitFor();
      assert.equal(await page.locator('#tenant-code').textContent(), tenant);
      const hasLink = (id) => page.locator('.sidebar [data-value="' + id + '"]').isVisible();
      assert.equal(await hasLink('inventory'), true);
      assert.equal(await hasLink('items'), role === 'owner' || role === 'accountant');
      assert.equal(await hasLink('item-groups'), role === 'owner' || role === 'accountant');
      assert.equal(await hasLink('units'), role === 'owner' || role === 'accountant');
      assert.equal(await hasLink('unit-categories'), role === 'owner' || role === 'accountant');
      assert.equal(await hasLink('unit-conversions'), role === 'owner' || role === 'accountant');
      assert.equal(await hasLink('assets'), role === 'owner' || role === 'accountant');
      assert.equal(await hasLink('accounts'), role === 'owner' || role === 'accountant');
      assert.equal(await hasLink('subscription'), role === 'owner');
    }
    const owner = await open('/');
    await expectLogin(owner);
    await owner.locator('[data-action=register]').click();
    await submit(
      owner,
      '#login-form[data-step=register]',
      {
        tenant,
        farmName: 'مزرعة النور',
        name: 'سعيد',
        username: 'owner',
        email,
        password,
      },
      'register',
    );
    await owner.locator('.workspace').waitFor();
    assert.equal(await owner.locator('#tenant-code').textContent(), tenant);
    await nav(owner, 'accounts');
    await owner.locator('[data-action=event][data-value=capital]').click();
    const ref = 'CAP-BROWSER';
    await submit(owner, '#event-form', { ref, amount: '1250' }, 'event');
    // The editor closes before the refreshed cash ledger is rendered.
    await owner.locator('.workspace tbody tr').filter({ hasText: ref }).first().waitFor();
    await nav(owner, 'settings');
    await owner.locator('[data-action=add-user]').click();
    await submit(
      owner,
      '#user-form',
      { username: 'worker', name: 'علي', password, role: 'worker', language: 'en' },
      'users',
    );
    const preference = 'select[data-user-language=worker]';
    await owner.locator(preference).waitFor();
    const worker = await open('/login');
    await submit(worker, loginSelector, { username: 'worker', password }, 'login');
    await worker.locator('html[lang=en][dir=ltr] .workspace').waitFor();
    await expectFarm(worker, 'worker');
    t.diagnostic('سُجّلت مزرعة، وأُنشئ موظف وطبّق النظام تفضيل اللغة عند الدخول.');

    await owner.locator(preference).selectOption('hi');
    await worker.locator('html[lang=hi] .workspace').waitFor();
    await worker.locator('#language').selectOption('en');
    await owner.waitForFunction((selector) => document.querySelector(selector)?.value === 'en', preference);
    await owner.locator('[data-action=translations]').click();
    await owner.locator('[data-translation-row][data-kind=farm] [data-action=edit-translation]').click();
    const translated = 'New Dawn Farm';
    await submit(owner, '#translation-form', { en: translated }, 'translations');
    await worker.locator('.titleline').filter({ hasText: translated }).waitFor();
    assert.equal(await owner.locator('.titleline').innerText(), 'مزرعة النور');
    t.diagnostic('تزامنت اللغة في الاتجاهين وظهر النص المعدّل في جلسة الموظف دون إعادة تحميل.');

    for (const role of ['warehouse', 'accountant']) {
      const created = await owner.context().request.post(origin + '/api/users', {
        headers: { Origin: origin },
        data: { username: role, name: role, password, role, language: 'en' },
      });
      assert.equal(created.status(), 201, role);
      const staff = await open('/login');
      await submit(staff, loginSelector, { username: role, password }, 'login');
      await expectFarm(staff, role);
      await staff.goto(origin + '/login', { waitUntil: 'domcontentloaded' });
      await expectFarm(staff, role);
      await staff.locator('.top-actions [data-action=logout]').click();
      await expectLogin(staff);
      await staff.close();
    }
    t.diagnostic('احتفظ المحاسب وأمين المستودع بصلاحياتهما عند فتح صفحة الدخول بجلسة نشطة.');

    const setup = await open('/admin');
    await submit(setup, '#admin-setup', { code, username: 'platform', password }, 'admin/setup');
    await setup.locator('#admin-farms').waitFor();
    await setup.locator('.adm-tools [data-action=logout]').click();
    await expectLogin(setup);
    await setup.close();

    const admin = await open('/admin');
    await submit(admin, loginSelector, { username: 'platform', password }, 'login');
    await admin.waitForURL(origin + '/admin');
    const farmRow = admin.locator('tr[data-tenant="' + tenant + '"]');
    await farmRow.waitFor();
    assert.equal(await admin.locator('.adm-user').textContent(), 'platform');
    await admin.goto(origin + '/login', { waitUntil: 'domcontentloaded' });
    await admin.waitForURL(origin + '/admin');
    await farmRow.waitFor();
    t.diagnostic('عاد المدير بعد الخروج إلى شاشة الدخول الموحدة، وفتحت جلسة المدير النشطة لوحة الإدارة تلقائيًا.');
    await nav(owner, 'subscription');
    await owner.locator('[data-action=request-renewal]').click();
    await owner.locator('#renewal-form input[value=monthly]').check();
    await submit(owner, '#renewal-form', {}, 'renewal-request');
    const review = farmRow.locator('.adm-review');
    await review.waitFor({ timeout: 10000 });
    await review.click();
    await admin.locator('[data-action=decline]').click();
    const reason = 'يرجى مراجعة اسم المزرعة';
    await submit(admin, '#decline-form', { reason }, 'admin/decline');
    await owner
      .locator('[data-renewal=declined] .renewal-reason')
      .filter({ hasText: reason })
      .waitFor({ timeout: 10000 });
    t.diagnostic('ظهر طلب التجديد لدى الإدارة ووصل القرار وسببه إلى المالك دون تحديث الصفحة.');
    const adminTab = async (name) => {
      await admin.locator('nav [data-action="' + name + '"]').click();
      await admin.locator('#admin-' + name).waitFor();
    };
    await adminTab('plans');
    await adminTab('smtp');
    await admin.locator('#smtp-form').waitFor();
    await Promise.all([
      admin.waitForResponse((r) => new URL(r.url()).pathname === '/api/admin/email-log'),
      adminTab('email-log'),
    ]);
    await adminTab('renewal-history');
    await admin.locator('.adm-history-reason').filter({ hasText: reason }).waitFor();
    const [download] = await Promise.all([
      admin.waitForEvent('download'),
      admin.locator('[data-action=renewal-xlsx]').click(),
    ]);
    assert.match(download.suggestedFilename(), /\.xlsx$/);
    assert.equal(await download.failure(), null);
    await owner.locator('.top-actions [data-action=logout]').click();
    const nextState = owner.waitForResponse((r) => new URL(r.url()).pathname === '/api/state');
    await submit(owner, loginSelector, { username: email, password }, 'login');
    assert.equal((await (await nextState).json()).report.cash, 125000);
    await expectFarm(owner, 'owner');
    assert.deepEqual(loginRequests, Array(5).fill('/api/login'));
    await nav(owner, 'reports');
    await owner.locator('[data-action=report-tab][data-value=journal]').click();
    await owner.locator('#ledgerAccount').waitFor();
    const journalLines = owner.locator('.workspace tbody tr').filter({ hasText: ref });
    assert.equal(await journalLines.count(), 2);
    t.diagnostic('بقي القيد المدين والدائن في دفتر اليومية بعد الدخول بالبريد، ونجح تنزيل سجل التجديد.');
    await nav(owner, 'subscription');
    await owner.locator('[data-renewal=declined] .renewal-reason').filter({ hasText: reason }).waitFor();

    await nav(owner, 'assets');
    await owner.locator('.workspace [data-action=master][data-value=barn]').click();
    await submit(owner, '#master-form', { code: 'H02', name: 'الحظيرة الثانية' }, 'master');
    await owner.locator('.asset-houses').filter({ hasText: 'H02' }).first().waitFor();
    await owner.locator('.workspace [data-action=event][data-value=asset]').click();
    const vehicle = owner.locator('#event-form');
    await vehicle.locator('[name=category]').selectOption('vehicle');
    await vehicle.locator('[name=allocationScope]').selectOption('multiple');
    for (const barn of ['H01', 'H02'])
      await vehicle.locator('input[type=checkbox][data-barn-code="' + barn + '"]').check();
    const assetDate = await vehicle.locator('[name=date]').inputValue();
    const assetMonth = assetDate.slice(0, 7);
    const assetCode = 'CAR-01';
    await submit(
      owner,
      '#event-form',
      { code: assetCode, name: 'سيارة توزيع', party: 'المورد', amount: '12000', lifeMonths: '12' },
      'event',
    );
    const registered = owner.locator('.asset-register').filter({ hasText: assetCode }).first();
    await registered.waitFor();
    await owner.reload({ waitUntil: 'domcontentloaded' });
    await nav(owner, 'assets');
    await registered.waitFor();
    async function readVehicle() {
      const state = await owner.request.get(origin + '/api/state?mode=live&month=' + assetMonth);
      assert.equal(state.status(), 200);
      return (await state.json()).assets.find((item) => item.code === assetCode);
    }
    const asset = await readVehicle();
    assert.equal(asset.category, 'vehicle');
    assert.equal(asset.allocationScope, 'multiple');
    assert.deepEqual(asset.allocations.map((part) => part.barn).sort(), ['H01', 'H02']);
    const [first, second] = asset.allocations.map((part) => part.periodDepreciation);
    assert(first > 0 && second > 0 && Math.abs(first - second) <= 1);
    assert.equal(first + second, asset.accumulated);
    await registered.locator('[data-action=asset-allocation]').click();
    const breakdown = owner.locator('.allocation-details tbody tr:not(.total)');
    await breakdown.first().waitFor();
    assert.equal(await breakdown.count(), 2);
    for (const row of await breakdown.all()) assert.match(await row.innerText(), /50[%٪]/);
    await owner.locator('dialog [data-action=close-dialog]').click();
    t.diagnostic('أضيفت حظيرة وسيارة من الشاشة نفسها وتوزّع إهلاك السيارة بين الحظيرتين بالتساوي.');

    const editVehicle = owner.locator('[data-action=edit-asset][data-value="' + assetCode + '"]');
    const editSelector = '#event-form[data-type=asset_edit]';
    const assetEditor = owner.locator(editSelector);
    await editVehicle.click();
    assert.equal(await assetEditor.locator('[name=name]').inputValue(), 'سيارة توزيع');
    assert.equal(await assetEditor.locator('[name=category]').inputValue(), 'vehicle');
    assert.equal(await assetEditor.locator('[name=allocationScope]').inputValue(), 'multiple');
    assert.equal(await assetEditor.locator('[name=distributionMethod]').inputValue(), 'equal');
    for (const barn of ['H01', 'H02'])
      assert(await assetEditor.locator('[data-barn-code="' + barn + '"]').isChecked());
    const newName = 'سيارة نقل البيض';
    const saved = await submit(
      owner,
      editSelector,
      { name: newName, date: assetDate, distributionMethod: 'custom', 'percent-H01': '60', 'percent-H02': '40' },
      'event',
    );
    const edit = saved.request().postDataJSON().event;
    assert.equal(edit.type, 'asset_edit');
    assert.equal(edit.asset, assetCode);
    assert(asset.versionRef);
    assert.equal(edit.previousRef, asset.versionRef);
    assert.equal(edit.date, assetDate);
    assert.equal(edit.name, newName);
    assert.deepEqual(Object.fromEntries(edit.allocations.map(({ barn, weight }) => [barn, weight])), {
      H01: 6000,
      H02: 4000,
    });
    await registered.filter({ hasText: newName }).waitFor();
    await owner.reload({ waitUntil: 'domcontentloaded' });
    await nav(owner, 'assets');
    await editVehicle.click();
    assert.equal(await assetEditor.locator('[name=name]').inputValue(), newName);
    assert.equal(await assetEditor.locator('[name=distributionMethod]').inputValue(), 'custom');
    assert.equal(Number(await assetEditor.locator('[name=percent-H01]').inputValue()), 60);
    assert.equal(Number(await assetEditor.locator('[name=percent-H02]').inputValue()), 40);
    await owner.locator('dialog [data-action=close-dialog]').first().click();
    const updated = await readVehicle();
    assert.equal(updated.accumulated, asset.accumulated);
    assert.equal(updated.allocations.reduce((sum, part) => sum + part.periodDepreciation, 0), first + second);
    const h01 = updated.allocations.find((part) => part.barn === 'H01');
    assert(Math.abs(h01.periodDepreciation - (first + second) * 0.6) <= 1);
    t.diagnostic('حُفظ اسم السيارة وتوزيع ٦٠٪ و٤٠٪ بعد إعادة فتح النموذج مع ثبات إجمالي الإهلاك.');

    await nav(owner, 'items');
    const addItem = owner.locator('.workspace [data-action=master][data-value=item]');
    const itemName = (name) => owner.locator('.workspace').getByText(name, { exact: true });
    const visibleRows = owner.locator('#item-results tbody tr');
    const starterItems = [
      ['F01', 'علف بادئ', 'أعلاف', 'كجم'],
      ['F02', 'علف نامي', 'أعلاف', 'كجم'],
      ['F03', 'علف بياض', 'أعلاف', 'كجم'],
      ['M01', 'مستلزم بيطري', 'أدوية', 'عبوة'],
      ['P01', 'أطباق بيض فارغة', 'تعبئة', 'طبق'],
      ['L01', 'فرشة', 'مواد أخرى', 'كجم'],
    ];
    await visibleRows.first().waitFor();
    assert.equal(await visibleRows.count(), starterItems.length);
    for (const [code, name, group, unit] of starterItems) {
      const row = visibleRows.filter({ has: owner.locator('[data-action=item-edit][data-value="' + code + '"]') });
      assert.deepEqual(await row.locator('a').allTextContents(), [name, group, unit], code);
    }
    t.diagnostic('ظهرت الأصناف الستة في المزرعة الجديدة بأسمائها ومجموعاتها ووحدات قياسها.');
    const carton = { code: 'PACK-01', name: 'كرتون بيض', group: 'packing', unit: 'قطعة' };
    await addItem.click();
    await submit(owner, '#master-form', carton, 'master');
    await itemName(carton.name).click();
    const editor = owner.locator('#item-form');
    assert.equal(await editor.locator('[name=code]').inputValue(), carton.code);
    await editor.locator('[name=disabled]').check();
    const renamed = 'كرتون بيض صغير';
    await submit(owner, '#item-form', { name: renamed }, 'master');
    await editor.locator('button[type=submit]:enabled').waitFor();
    await owner.locator('[data-action=item-list]').click();
    const status = owner.locator('#item-status');
    assert.equal(await status.inputValue(), '0');
    assert.equal(await itemName(renamed).count(), 0);
    await status.selectOption('1');
    await itemName(renamed).waitFor();

    await owner.setViewportSize({ width: 390, height: 844 });
    await addItem.click();
    const draft = { ...carton, code: 'PACK-02', name: 'طبق بيض' };
    await fillFields(owner.locator('#master-form'), draft);
    await owner.locator('dialog [data-action=item-full]').click();
    for (const [field, value] of Object.entries(draft))
      assert.equal(await editor.locator('[name="' + field + '"]').inputValue(), value);
    assert(await editor.evaluate((form) => form.scrollWidth <= form.clientWidth));
    const barcode = '0123456789012';
    await owner.locator('[data-action=item-tab][data-value=inventory]').click();
    await editor.locator('[name=barcode]').fill(barcode);
    await owner.locator('[data-action=item-tab][data-value=details]').click();
    await submit(owner, '#item-form', {}, 'master');
    await owner.waitForURL(origin + '/items?code=' + draft.code + '#details');
    await editor.locator('button[type=submit]:enabled').waitFor();
    await owner.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(await editor.locator('[name=name]').inputValue(), draft.name);
    await owner.locator('[data-action=item-tab][data-value=inventory]').click();
    assert.equal(await editor.locator('[name=barcode]').inputValue(), barcode);
    t.diagnostic('حُفظ صنف سريعًا وعُدّل وعُطّل، وانتقلت مسودة صنف آخر إلى النموذج الكامل على الهاتف وحُفظت.');
    await owner.locator('[data-action=item-tab][data-value=details]').click();
    await editor.locator('[name=hasVariants]').check();
    await submit(owner, '#item-form', {}, 'master');
    await editor.locator('[data-action=item-variant]').click();
    assert.equal(await editor.locator('[name=variantOf]').inputValue(), draft.code);
    await submit(owner, '#item-form', { code: 'PACK-03', name: 'طبق صغير' }, 'master');
    await owner.waitForURL(origin + '/items?code=PACK-03#details');
    await editor.locator('button[type=submit]:enabled').waitFor();
    await editor.locator('[data-action=item-list]').click();
    await owner.locator('#item-variantOf').selectOption(draft.code);
    await itemName('طبق صغير').waitFor();
    assert.equal(await visibleRows.count(), 1);
    await owner.locator('.item-add summary').click();
    await owner.locator('[data-action=item-import]').click();
    const sheet = Array.from({ length: 21 }, (_, i) => 'LOT-' + i + '\tدفعة ' + i + '\tpacking\tقطعة');
    await owner.locator('#item-import-text').fill(sheet.join('\n'));
    await owner.locator('[data-action=import-save]').click();
    const more = owner.locator('[data-action=item-more]');
    await more.waitFor({ timeout: 30000 }).catch(async (error) => {
      t.diagnostic(JSON.stringify({ errors, url: owner.url(), rows: await visibleRows.count(),
        status: await owner.locator('#item-import [role=status], #item-import [role=alert], .toast').allTextContents() }));
      throw error;
    });
    assert.equal(await visibleRows.count(), 20);
    await visibleRows.first().locator('input').check();
    await more.click();
    assert.equal(await visibleRows.count(), starterItems.length + sheet.length + 2); // Template and variant are active.
    assert.equal(await owner.locator('#item-results tbody input:checked').count(), 1);
    assert.equal(await more.count(), 0);
    await owner.setViewportSize({ width: 1440, height: 960 });
    await owner.locator('#item-code').fill(barcode);
    assert.equal(await visibleRows.count(), 1);
    await itemName(draft.name).waitFor();
    t.diagnostic('حُفظ متغيّر لقالب واستُوردت ٢١ مادة وتحقّق ترقيم النتائج والبحث بالباركود وبقاء التحديد.');

    await nav(owner, 'item-groups');
    await owner.locator('.workspace [data-action=group-add]').first().click();
    const group = { name: 'مستلزمات النظافة', parent: 'all', stockGroup: 'other' };
    await owner.locator('#group-quick [name=isGroup]').uncheck();
    const groupResponse = await submit(owner, '#group-quick', group, 'master');
    const { code: groupCode } = await groupResponse.json();
    assert(groupCode);
    const editGroup = owner.locator('[data-action=group-edit][data-value="' + groupCode + '"]').first();
    const groupEditor = owner.locator('#group-form');
    const showLinkedItems = async () => {
      await owner.locator('[data-action=group-items]').click();
      await owner.waitForURL(origin + '/items?disabled=0&group=' + groupCode);
      assert.equal(await owner.locator('#item-group').inputValue(), groupCode);
    };
    await editGroup.click();
    assert.equal(await groupEditor.locator('[name=name]').inputValue(), group.name);
    const supplier = 'مصنع المنظفات';
    await submit(owner, '#group-form', { supplier }, 'master');
    await groupEditor.locator('button[type=submit]:enabled').waitFor();
    await showLinkedItems();
    assert.equal(await visibleRows.count(), 0);
    await addItem.click();
    const quickItem = owner.locator('#master-form');
    assert.equal(await quickItem.locator('[name=group]').inputValue(), groupCode);
    const cleaner = { code: 'CLEAN-01', name: 'منظف الأرضيات', unit: 'لتر' };
    const linked = await (await submit(owner, '#master-form', cleaner, 'master')).json();
    assert.equal(linked.itemGroup, groupCode);
    assert.equal(linked.group, group.stockGroup);
    assert.equal(linked.supplier, supplier);
    await itemName(cleaner.name).waitFor();

    await visibleRows.getByRole('link', { name: group.name, exact: true }).click();
    await owner.waitForURL(origin + '/item-groups?code=' + groupCode);
    const groupLabel = 'مواد التنظيف والتعقيم';
    await submit(owner, '#group-form', { name: groupLabel }, 'master');
    await groupEditor.locator('button[type=submit]:enabled').waitFor();
    await owner.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(await groupEditor.locator('[name=name]').inputValue(), groupLabel);
    assert.equal(await groupEditor.locator('[name=supplier]').inputValue(), supplier);
    await showLinkedItems();
    await visibleRows.filter({ hasText: cleaner.name }).filter({ hasText: groupLabel }).waitFor();
    assert.equal(await visibleRows.count(), 1);
    t.diagnostic('حُفظ المورد الافتراضي في الصنف، وبقي مرتبطًا بمجموعته بعد تغيير اسمها وإعادة تحميل الصفحة.');

    await addItem.click();
    const pendingItem = { code: 'TOOLS-01', name: 'فرشاة تنظيف', unit: 'قطعة' };
    await fillFields(quickItem, pendingItem);
    await quickItem.locator('[data-action=group-inline]').click();
    const inline = await submit(owner, '#group-inline-form', { ...group, name: 'أدوات التنظيف' }, 'master');
    const inlineGroup = await inline.json();
    await owner.locator('#group-inline-form').waitFor({ state: 'hidden' });
    assert.equal(await quickItem.locator('[name=group]').inputValue(), inlineGroup.code);
    for (const [field, value] of Object.entries(pendingItem))
      assert.equal(await quickItem.locator('[name="' + field + '"]').inputValue(), value);
    await submit(owner, '#master-form', {}, 'master');
    await itemName(pendingItem.name).waitFor();
    t.diagnostic('أضيفت مجموعة من نافذة الصنف مع الاحتفاظ بالمسودة واختيار المجموعة الجديدة تلقائيًا.');

    // Build a parent in the full editor on a phone and move the existing leaf into it.
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.locator('.item-groups-link').click();
    await owner.locator('[data-action=group-add]').click();
    const parentName = 'مستلزمات المزرعة';
    await owner.locator('#group-quick [name=isGroup]').check();
    await owner.locator('#group-quick [name=name]').fill(parentName);
    await owner.locator('[data-action=group-full]').click();
    assert.equal(await groupEditor.locator('[name=name]').inputValue(), parentName);
    assert(await groupEditor.locator('[name=isGroup]').isChecked());
    const parent = await (await submit(owner, '#group-form', {}, 'master')).json();
    await owner.waitForURL(origin + '/item-groups?code=' + parent.code);
    await groupEditor.locator('[data-action=group-tree]').click();
    await editGroup.click();
    await submit(owner, '#group-form', { parent: parent.code }, 'master');
    await groupEditor.locator('button[type=submit]:enabled').waitFor();
    await groupEditor.locator('[data-action=group-tree]').click();
    const parentRow = owner.locator('[data-group="' + parent.code + '"]');
    await parentRow.locator('[data-action=group-toggle]').click();
    assert.equal(await editGroup.count(), 0);
    await owner.locator('#group-search').fill(groupLabel);
    await editGroup.waitFor();
    assert(await parentRow.isVisible());
    await owner.locator('#group-search').fill('');
    await parentRow.locator('[data-action=group-child]').click();
    assert.equal(await owner.locator('#group-quick [name=parent]').inputValue(), parent.code);
    await owner.locator('#dialog [data-action=close-dialog]').click();
    assert(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await parentRow.locator('[data-action=group-items]').click();
    await itemName(cleaner.name).waitFor();
    assert.equal(await visibleRows.count(), 1);
    await addItem.click();
    assert.equal(await quickItem.locator('[name=group] option[value="' + parent.code + '"]').count(), 0);
    await quickItem.locator('[data-action=group-inline]').click();
    assert.equal(await owner.locator('#group-inline-form [name=parent]').inputValue(), parent.code);
    await owner.locator('#group-inline-form [data-action=close-dialog]').click();
    assert(await quickItem.isVisible());
    await owner.locator('#dialog [data-action=close-dialog]').click();
    t.diagnostic('حُفظت المجموعة الرئيسية من الهاتف، وظهر الصنف عند تصفية القائمة بفرعه الرئيسي دون إمكان ربطه به مباشرة.');

    async function expectSeededDirectory() {
      const status = await owner.locator('.item-pagination [role=status]').innerText();
      const [shown, total] = status.match(/\d+/g).map(Number);
      assert.equal(shown, 20);
      assert.equal(await visibleRows.count(), shown);
      assert(total > 230, status);
    }
    await owner.setViewportSize({ width: 1440, height: 960 });
    await nav(owner, 'units');
    await expectSeededDirectory();
    await owner.locator('#unit-category').selectOption('mass');
    const unitSearch = owner.locator('#unit-search');
    const matchingUnit = visibleRows.locator('[data-action=unit-edit]');
    await unitSearch.fill('Pound');
    const poundCode = await matchingUnit.getAttribute('data-value');
    assert(poundCode);
    await unitSearch.fill('Tonne');
    const tonne = await matchingUnit.innerText();
    assert(tonne);
    await owner.locator('[data-action=unit-clear]').click();
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.locator('[data-action=unit-add]').click();
    const unitDraft = { name: 'رزمة تغليف', category: 'التعبئة' };
    await fillFields(owner.locator('#unit-quick'), unitDraft);
    await owner.locator('[data-action=unit-full]').click();
    const unitEditor = owner.locator('#unit-form');
    for (const [field, value] of Object.entries(unitDraft))
      assert.equal(await unitEditor.locator('[name="' + field + '"]').inputValue(), value);
    assert(await unitEditor.evaluate((form) => form.scrollWidth <= form.clientWidth));
    await unitEditor.locator('[name=wholeUnit]').check();
    const unitDetails = { symbol: 'رزم', commonCode: 'XRT', description: 'رزمة أغطية للتعبئة' };
    const unitResponse = await submit(owner, '#unit-form', unitDetails, 'master');
    const unitCode = (await unitResponse.json()).code;
    assert(unitCode);
    await owner.waitForURL(origin + '/units?code=' + encodeURIComponent(unitCode));
    await unitEditor.locator('button[type=submit]:enabled').waitFor();
    await owner.locator('[data-action=unit-list]').click();
    await owner.locator('#unit-search').fill(unitDraft.name);
    const editUnit = owner.locator('[data-action=unit-edit]').filter({ hasText: unitDraft.name });
    await editUnit.waitFor();
    assert(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await editUnit.click();
    for (const [field, value] of Object.entries(unitDetails))
      assert.equal(await unitEditor.locator('[name="' + field + '"]').inputValue(), value);
    assert(await unitEditor.locator('[name=wholeUnit]').isChecked());
    assert(await unitEditor.locator('[name=enabled]').isChecked());
    await unitEditor.locator('[name=enabled]').uncheck();
    const unitDescription = 'رزمة أغطية للتعبئة اليدوية';
    await submit(owner, '#unit-form', { description: unitDescription }, 'master');
    await unitEditor.locator('button[type=submit]:enabled').waitFor();
    await owner.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(await unitEditor.locator('[name=description]').inputValue(), unitDescription);
    assert.equal(await unitEditor.locator('[name=enabled]').isChecked(), false);
    t.diagnostic('انتقلت مسودة الوحدة إلى النموذج الكامل على الهاتف، وحُفظ الوصف وحالة التعطيل بعد إعادة التحميل.');

    await owner.locator('[data-action=unit-list]').click();
    await owner.locator('.item-add summary').click();
    await owner.locator('[data-action=unit-import]').click();
    const packs = Array.from({ length: 12 }, (_, i) => 'ربطة ' + (i + 1) + '\tالتعبئة\t1');
    await owner.locator('#unit-import-text').fill(['uom_name\tcategory\tmust_be_whole_number', ...packs].join('\n'));
    await owner.locator('#unit-import [data-action=import-save]').click();
    // The default catalog already has multiple pages before the import.
    await visibleRows.getByRole('link', { name: 'ربطة 12', exact: true }).waitFor();
    const moreUnits = owner.locator('[data-action=unit-more]');
    assert.equal(await visibleRows.count(), 20);
    await visibleRows.first().locator('input').check();
    await moreUnits.click();
    assert((await visibleRows.count()) > 20);
    assert.equal(await owner.locator('[data-select-unit]:checked').count(), 1);
    const [unitsFile] = await Promise.all([
      owner.waitForEvent('download'),
      owner.locator('#unit-selection [data-action=unit-export]').click(),
    ]);
    const unitCsv = await readFile(await unitsFile.path(), 'utf8');
    assert.equal(unitCsv.split('\r\n').length, 2);
    assert.match(unitCsv, /ربطة /);

    await owner.setViewportSize({ width: 1440, height: 960 });
    await nav(owner, 'unit-categories');
    await owner.waitForURL(origin + '/unit-categories');
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.locator('[data-action=category-add]').click();
    const categoryName = 'عبوات الشحن';
    await owner.locator('#category-quick [name=name]').fill(categoryName);
    await owner.locator('[data-action=category-full]').click();
    const categoryEditor = owner.locator('#category-form');
    const categoryInput = categoryEditor.locator('[name=name]');
    assert(await categoryInput.isEditable());
    assert.equal(await categoryInput.inputValue(), categoryName);
    assert(await categoryEditor.evaluate((form) => form.scrollWidth <= form.clientWidth));
    const category = await (await submit(owner, '#category-form', {}, 'master')).json();
    assert(category.code);
    await owner.waitForURL(origin + '/unit-categories?code=' + encodeURIComponent(category.code));
    await categoryEditor.locator('[name=name][readonly]').waitFor();
    await owner.locator('[data-action=category-list]').click();
    const categorySearch = owner.locator('#category-search');
    const editCategory = (name) => owner.locator('[data-action=category-edit]').filter({ hasText: name });
    await categorySearch.fill(categoryName);
    await editCategory(categoryName).waitFor();
    assert(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await owner.locator('[data-action=category-add]').click();
    const looseCategory = 'حاويات المواد السائبة';
    await submit(owner, '#category-quick', { name: looseCategory }, 'master');
    await editCategory(looseCategory).waitFor();
    await owner.locator('#category-usage').selectOption('unused');
    assert.equal(await editCategory(looseCategory).count(), 1);
    await owner.locator('#category-usage').selectOption('used');
    assert.equal(await editCategory(looseCategory).count(), 0);

    await owner.setViewportSize({ width: 1440, height: 960 });
    await nav(owner, 'units');
    await owner.locator('[data-action=unit-add]').click();
    const quickUnit = owner.locator('#unit-quick');
    const categoryField = quickUnit.locator('[name=category]');
    const suggestedCategories = await categoryField.evaluate((input) =>
      Array.from(input.list.options, (option) => option.value),
    );
    assert(suggestedCategories.includes(categoryName));
    const boxName = 'صندوق نقل البيض';
    const boxCategory = 'صناديق النقل';
    await quickUnit.locator('[name=name]').fill(boxName);
    await quickUnit.locator('[data-action=category-inline]').click();
    const inlineCategory = await (await submit(owner, '#category-inline-form', { name: boxCategory }, 'master')).json();
    assert(inlineCategory.code);
    await owner.locator('#category-inline-form').waitFor({ state: 'hidden' });
    assert.equal(await quickUnit.locator('[name=name]').inputValue(), boxName);
    assert.equal(await categoryField.inputValue(), boxCategory);
    await submit(owner, '#unit-quick', {}, 'master');
    await visibleRows.filter({ hasText: boxName }).filter({ hasText: boxCategory }).waitFor();

    await nav(owner, 'unit-categories');
    assert.equal(await visibleRows.count(), 20);
    await visibleRows.first().locator('input').check();
    await owner.locator('[data-action=category-more]').click();
    assert((await visibleRows.count()) > 20);
    assert.equal(await owner.locator('[data-select-category]:checked').count(), 1);
    await categorySearch.fill(boxCategory);
    await editCategory(boxCategory).click();
    const categoryCode = encodeURIComponent(inlineCategory.code);
    await owner.waitForURL(origin + '/unit-categories?code=' + categoryCode);
    assert.equal(await categoryInput.inputValue(), boxCategory);
    assert.equal(await categoryInput.isEditable(), false);
    await owner.locator('[data-action=category-rename]').click();
    const renamedCategory = 'صناديق نقل البيض';
    await submit(owner, '#category-rename-form', { name: renamedCategory }, 'master');
    await owner.locator('#category-rename-form').waitFor({ state: 'hidden' });
    await owner.waitForFunction(
      (name) => document.querySelector('#category-form [name=name]')?.value === name,
      renamedCategory,
    );
    await owner.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(await categoryInput.inputValue(), renamedCategory);
    await categoryEditor.locator('[data-action=category-units]').click();
    await owner.waitForURL(origin + '/units?category=' + categoryCode);
    assert.equal(await owner.locator('#unit-category').inputValue(), inlineCategory.code);
    await visibleRows.filter({ hasText: boxName }).filter({ hasText: renamedCategory }).waitFor();
    assert.equal(await visibleRows.count(), 1);
    await owner.locator('[data-action=unit-add]').click();
    assert.equal(await categoryField.inputValue(), renamedCategory);
    await owner.locator('#dialog [data-action=close-dialog]').click();
    await editCategory(renamedCategory).click();
    await categoryEditor.locator('[data-action=category-new-unit]').click();
    assert.equal(await unitEditor.locator('[name=category]').inputValue(), renamedCategory);
    const openCategory = owner.locator('#unit-open-category');
    assert.equal(await openCategory.getAttribute('href'), '/unit-categories?code=' + categoryCode);
    await openCategory.click();
    assert.equal(await categoryInput.inputValue(), renamedCategory);
    await owner.goBack();
    await unitEditor.locator('[name=category]').fill('العدد');
    assert.equal(await openCategory.getAttribute('href'), '/unit-categories?code=count');
    owner.once('dialog', (dialog) => dialog.dismiss());
    await openCategory.click();
    assert.equal(await unitEditor.locator('[name=category]').inputValue(), 'العدد');
    owner.once('dialog', (dialog) => dialog.accept());
    await owner.goBack();
    await categoryEditor.locator('[data-action=category-items]').click();
    await owner.waitForURL(origin + '/items?disabled=all&unitCategory=' + categoryCode);
    assert.equal(await owner.locator('#item-unitCategory').inputValue(), inlineCategory.code);
    assert.equal(await visibleRows.count(), 0);
    t.diagnostic('حُفظت فئة من الهاتف، وأُضيفت أخرى من مسودة الوحدة وبقيت الوحدة مرتبطة بها بعد تغيير اسم الفئة.');

    await nav(owner, 'items');
    await addItem.click();
    const itemDraft = { code: 'COVERS-01', name: 'غطاء طبق البيض', group: 'packing' };
    await fillFields(quickItem, itemDraft);
    await quickItem.locator('[data-action=unit-inline][data-value=unit]').click();
    const extraUnit = { name: 'حزمة أغطية', category: 'التعبئة' };
    await fillFields(owner.locator('#unit-inline-form'), extraUnit);
    await owner.locator('#unit-inline-form [data-action=unit-full]').click();
    await owner.locator('#unit-inline-form [name=wholeUnit]').check();
    const extraCode = (await (await submit(owner, '#unit-inline-form', {}, 'master')).json()).code;
    await owner.locator('#unit-inline-form').waitFor({ state: 'hidden' });
    for (const [field, value] of Object.entries({ ...itemDraft, unit: extraUnit.name }))
      assert.equal(await quickItem.locator('[name="' + field + '"]').inputValue(), value);
    await owner.locator('#dialog [data-action=item-full]').click();
    assert.equal(await editor.locator('[name=unit]').inputValue(), extraUnit.name);
    await fillFields(editor, { unit: 'قطعة' });
    await editor.locator('[data-action=item-tab][data-value=uom]').click();
    await editor.locator('[data-action=item-add-unit]').click();
    const suggestedUnits = await editor.locator('[name=altUnit]').evaluate((field) =>
      Array.from((field.list || field).options, (option) => option.value),
    );
    assert(suggestedUnits.includes(extraUnit.name));
    assert(!suggestedUnits.includes(unitDraft.name));
    await fillFields(editor, { altUnit: extraUnit.name, factor: '12' });
    const equivalent = editor.locator('#item-uoms .item-equivalent');
    assert.equal(await equivalent.textContent(), '1 ' + extraUnit.name + ' = 12 قطعة');
    await submit(owner, '#item-form', {}, 'master');
    await owner.waitForURL(origin + '/items?code=' + itemDraft.code + '#uom');
    await editor.locator('button[type=submit]:enabled').waitFor();
    await owner.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(await editor.locator('[name=altUnit]').inputValue(), extraUnit.name);
    assert.equal(await equivalent.textContent(), '1 ' + extraUnit.name + ' = 12 قطعة');
    await editor.locator('[data-action=item-list]').click();
    t.diagnostic('اختيرت الوحدة الجديدة تلقائيًا في مسودة الصنف، ثم حُفظت كوحدة بديلة تعادل ١٢ قطعة في المخزون.');

    await nav(owner, 'units');
    await owner.locator('#unit-search').fill(extraUnit.name);
    await owner.locator('[data-action=unit-edit][data-value="' + extraCode + '"]').click();
    await owner.locator('[data-action=unit-items]').click();
    assert.equal(await owner.locator('#item-unit').inputValue(), extraCode);
    assert.equal(await visibleRows.count(), 1);
    assert.match(await visibleRows.innerText(), /غطاء طبق البيض/);
    await nav(owner, 'inventory');
    await owner.locator('.workspace [data-action=event][data-value=purchase]').click();
    const packsForm = owner.locator('#event-form');
    await fillFields(packsForm, { item: 'F01', uom: tonne, qty: '0.05' });
    assert((await packsForm.locator('#stock-unit-preview .unit-amount').allTextContents()).includes('50 كجم'));
    await fillFields(packsForm, { item: itemDraft.code, uom: extraUnit.name, qty: '0.5' });
    assert.equal(await packsForm.locator('[name=qty]').evaluate((el) => el.validity.customError), true);
    await packsForm.locator('[name=qty]').fill('2');
    assert.match(await packsForm.locator('#stock-unit-preview').innerText(), /24\s*قطعة/);
    await owner.locator('#dialog [data-action=close-dialog]').first().click();
    await nav(owner, 'items');

    async function createWithUnits(fields, preset, purchaseUom, salesUom) {
      await owner.locator('.item-add summary').click();
      await owner.locator('.item-add [data-action=item-full]').click();
      await fillFields(editor, fields);
      await editor.locator('[data-action=item-tab][data-value=uom]').click();
      await editor.locator('[data-action=item-unit-preset][data-value=' + preset + ']').click();
      assert.equal(await editor.locator('[name=wholeUnit]').isChecked(), preset === 'eggs');
      assert.equal(await editor.locator('[name=purchaseUom]').inputValue(), purchaseUom);
      assert.equal(await editor.locator('[name=salesUom]').inputValue(), salesUom);
      await submit(owner, '#item-form', {}, 'master');
      await owner.waitForURL(origin + '/items?code=' + fields.code + '#uom');
      await editor.locator('button[type=submit]:enabled').waitFor();
      await editor.locator('[data-action=item-list]').click();
    }
    const eggs = 'EGGS-01';
    const feed = 'FEED-01';
    const bag = 'كيس علف 20 كجم';
    await createWithUnits(
      { code: eggs, name: 'بيض مشترى', group: 'other', standardRate: '0.50' }, 'eggs', 'كرتون', 'طبق',
    );
    await createWithUnits({ code: feed, name: 'علف بياض', group: 'feed' }, 'feed', bag, '');

    const categoryFilter = owner.locator('#item-unitCategory');
    await categoryFilter.selectOption('mass');
    assert.equal(await visibleRows.filter({ hasText: feed }).count(), 1);
    assert.equal(await visibleRows.filter({ hasText: eggs }).count(), 0);
    assert.equal(await owner.locator('#item-unit option[value=tray]').count(), 0);
    await owner.locator('#item-unit').selectOption('gram');
    await categoryFilter.selectOption('packing');
    assert.equal(await owner.locator('#item-unit').inputValue(), '');
    for (const code of [eggs, feed, itemDraft.code]) assert.equal(await visibleRows.filter({ hasText: code }).count(), 1);
    await owner.setViewportSize({ width: 390, height: 844 });
    assert.equal((await owner.locator('#item-unit').boundingBox()).y, (await owner.locator('#item-variantOf').boundingBox()).y);
    assert(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await owner.setViewportSize({ width: 1440, height: 960 });
    t.diagnostic('تُظهر فئة التعبئة الأصناف ذات العبوات البديلة، وتبقى الكتلة مرتبطة بالعلف فقط من بين المثالين.');

    await nav(owner, 'flocks');
    await owner.locator('.workspace [data-action=event][data-value=flock]').click();
    const flock = 'F-BROWSER';
    await submit(owner, '#event-form', { code: flock, barn: 'H01', count: '100', price: '2', party: 'المورد' }, 'event');
    const ledgerRows = owner.locator('.workspace tbody tr');
    await ledgerRows.filter({ hasText: flock }).waitFor();
    await nav(owner, 'inventory');
    const stockForm = owner.locator('#event-form');
    const preview = stockForm.locator('#stock-unit-preview');
    async function recordStock(type, item, fields, defaultUnit, stockQuantity, total) {
      const action = type === 'sale' ? '[data-action=sell-stock]' : '[data-action=event][data-value=' + type + ']';
      await owner.locator('.workspace ' + action).click();
      await stockForm.locator('[name=item]').selectOption(item);
      assert.equal(await stockForm.locator('[name=uom]').inputValue(), defaultUnit);
      await fillFields(stockForm, fields);
      assert((await preview.locator('.unit-amount').allTextContents()).includes(stockQuantity));
      if (total) assert.equal(await preview.locator('strong > span.num').textContent(), total);
      await submit(owner, '#event-form', {}, 'event');
      // Each save closes the modal before the refreshed inventory has arrived.
      await ledgerRows.filter({ hasText: fields.ref }).waitFor();
    }
    await recordStock('purchase', eggs, { ref: 'BUY-EGGS', qty: '1', price: '90', party: 'المورد' },
      'كرتون', '360 حبة', '90.00');
    // The selling price is suggested from the base rate and follows the selected unit.
    await recordStock('sale', eggs, { ref: 'TRAY', qty: '1', party: 'العميل' }, 'طبق', '30 حبة', '15.00');
    await recordStock('sale', eggs, { ref: 'SINGLE', uom: 'حبة', qty: '1', party: 'العميل' }, 'طبق', '1 حبة', '0.50');
    await recordStock('purchase', feed, { ref: 'BUY-FEED', qty: '1', price: '40', party: 'المورد' },
      bag, '20 كجم', '40.00');
    await owner.setViewportSize({ width: 390, height: 844 });
    await recordStock('consume', feed, { ref: 'USE-FEED', flock, uom: 'جرام', qty: '1250' }, 'كجم', '1.25 كجم');
    await owner.setViewportSize({ width: 1440, height: 960 });
    const stockState = await (await owner.request.get(origin + '/api/state?mode=live&month=' + assetMonth)).json();
    const stock = (code) => stockState.inventory.find((row) => row.code === code);
    assert.equal(stock(eggs).qty, 329000);
    assert.equal(stock(feed).qty, 18750);
    assert.equal(stockState.report.itemSales, 1550);
    assert.equal(stockState.report.itemCogs, 775);
    assert.equal(stockState.report.eggQty, 0);
    assert.equal(stockState.report.flocks[0].rearingParts.feed, 250);
    async function exportCsv(key) {
      const [file] = await Promise.all([
        owner.waitForEvent('download'),
        owner.locator('[data-action=export][data-value=' + key + ']').click(),
      ]);
      return readFile(await file.path(), 'utf8');
    }
    assert.match(await exportCsv('moves'), /"1250","جرام","0.001","1.25","كجم","-1.25","18.75"/);
    await nav(owner, 'sales');
    const trayRow = ledgerRows.filter({ hasText: 'TRAY' }).filter({ hasText: 'طبق' });
    assert.match(await trayRow.innerText(), /30\s*حبة/);
    assert.match(await exportCsv('sales'), /"1","طبق","30","30","حبة","15","15"/);
    t.diagnostic('اشتُري البيض بالكرتون وبيع بالطبق والحبة، وصُرف العلف بالجرام من كيس وزنه ٢٠ كجم.');

    await nav(owner, 'daily');
    await owner.locator('.workspace [data-action=event][data-value=daily]').click();
    await fillFields(stockForm, { eggUnit: extraCode, eggPack: '12', collected: '3', rejected: '2' });
    assert.equal(await stockForm.locator('[name=eggUnit]').inputValue(), extraCode);
    assert.match(await preview.innerText(), /36\s*بيضة/);
    assert.match(await stockForm.locator('#daily-preview').innerText(), /34/);
    await owner.locator('#dialog [data-action=close-dialog]').first().click();

    await nav(owner, 'units');
    await owner.locator('[data-action=unit-add]').click();
    const mgDraft = { name: 'مليجرام اختبار', category: 'الكتلة' };
    const mg = await (await submit(owner, '#unit-quick', mgDraft, 'master')).json();
    assert.equal(mg.categoryCode, 'mass');
    const editMg = owner.locator('[data-action=unit-edit][data-value="' + mg.code + '"]');
    await editMg.waitFor();
    await nav(owner, 'unit-conversions');
    await owner.waitForURL(origin + '/unit-conversions');
    await owner.setViewportSize({ width: 390, height: 844 });
    await expectSeededDirectory();
    await visibleRows.first().locator('[data-select-conversion]').check();
    await owner.locator('[data-action=conversion-more]').click();
    assert.equal(await visibleRows.count(), 40);
    assert.equal(await owner.locator('[data-select-conversion]:checked').count(), 1);
    await owner.locator('#conversion-search').fill('ERP-UOM-CNV-00202');
    await visibleRows.locator('[data-action=conversion-edit]').click();
    assert(await owner.locator('#conversion-value').isDisabled());
    assert.equal(await owner.locator('#conversion-form button[type=submit]').count(), 0);
    assert.match(await owner.locator('.conversion-equivalent').innerText(), /معادلة خاصة/);
    await owner.locator('[data-action=conversion-list]').click();
    await owner.locator('#conversion-search').fill('ERP-UOM-CNV-00010');
    await visibleRows.locator('[data-action=conversion-edit]').click();
    assert.equal(await owner.locator('#conversion-value').inputValue(), '0');
    assert(await owner.locator('#conversion-value').evaluate((input) => input.validity.customError));
    await owner.locator('[data-action=conversion-list]').click();
    await owner.locator('[data-action=conversion-clear]').click();
    const quickConversion = owner.locator('#conversion-quick');
    await owner.locator('[data-action=conversion-add]').click();
    await quickConversion.locator('[data-action=category-inline]').click();
    const bundleCategory = await (await submit(owner, '#category-inline-form', { name: 'رزم التغليف' }, 'master')).json();
    await owner.locator('#category-inline-form').waitFor({ state: 'hidden' });
    assert.equal(await quickConversion.locator('[name=categoryCode]').inputValue(), bundleCategory.code);
    async function addBundleUnit(field, name) {
      await quickConversion.locator('[data-action=unit-inline][data-value=' + field + ']').click();
      assert.equal(await owner.locator('#unit-inline-form [name=category]').inputValue(), bundleCategory.name);
      const unit = await (await submit(owner, '#unit-inline-form', { name }, 'master')).json();
      await owner.locator('#unit-inline-form').waitFor({ state: 'hidden' });
      assert.equal(await quickConversion.locator('[name=' + field + ']').inputValue(), unit.code);
      return unit;
    }
    const bundle = await addBundleUnit('fromCode', 'رزمة ورق');
    const paperUnit = await addBundleUnit('toCode', 'ورقة');
    await quickConversion.locator('[name=value]').fill('٥٠٠');
    assert.match(await quickConversion.locator('output').innerText(), /500\s*ورقة/);
    const bundleFactor = await (await submit(owner, '#conversion-quick', {}, 'master')).json();
    const bundleRow = visibleRows.filter({ hasText: bundleFactor.code });
    await bundleRow.waitFor();
    await owner.locator('[data-action=conversion-add]').click();
    await fillFields(quickConversion, {
      categoryCode: bundleCategory.code, fromCode: paperUnit.code, toCode: bundle.code, value: '0.002',
    });
    assert(await quickConversion.locator('[name=toCode]').evaluate((input) => input.validity.customError));
    await owner.locator('#dialog [data-action=close-dialog]').click();
    await bundleRow.locator('[data-action=category-edit]').click();
    await categoryEditor.locator('[data-action=category-conversions]').click();
    assert.equal(await owner.locator('#conversion-category').inputValue(), bundleCategory.code);
    assert.equal(await visibleRows.count(), 1);
    await owner.locator('[data-action=conversion-clear]').click();
    t.diagnostic('أضيفت الفئة والوحدتان من مسودة معامل واحد، وحُفظت القيمة بالأرقام العربية ومُنع التكرار المعكوس.');
    await owner.locator('[data-action=conversion-add]').click();
    const conversionDraft = { categoryCode: 'mass', fromCode: mg.code, toCode: 'gram', value: '0.002' };
    await fillFields(owner.locator('#conversion-quick'), conversionDraft);
    await owner.locator('[data-action=conversion-full]').click();
    const conversionForm = owner.locator('#conversion-form');
    for (const [field, value] of Object.entries(conversionDraft))
      assert.equal(await conversionForm.locator('[name="' + field + '"]').inputValue(), value);
    assert(await conversionForm.evaluate((form) => form.scrollWidth <= form.clientWidth));
    const conversion = await (await submit(owner, '#conversion-form', {}, 'master')).json();
    assert.match(conversion.code, /^MAT-UOM-CNV-\d{5}$/);
    const conversionURL = origin + '/unit-conversions?code=' + conversion.code;
    await owner.waitForURL(conversionURL);
    await conversionForm.locator('button[type=submit]:enabled').waitFor();
    await owner.locator('[data-action=conversion-list]').click();
    const editConversion = owner.locator('[data-action=conversion-edit][data-value="' + conversion.code + '"]');
    await owner.locator('#conversion-category').selectOption('mass');
    await owner.locator('#conversion-from').selectOption('kg');
    await owner.locator('#conversion-to').selectOption(poundCode);
    assert.equal(await visibleRows.count(), 1);
    assert.equal(Number(await visibleRows.locator('td:last-child').textContent()), 2.204623);
    await owner.locator('#conversion-to').selectOption('gram');
    await visibleRows.filter({ hasText: 'كجم' }).filter({ hasText: 'جرام' }).waitFor();
    t.diagnostic('ظهرت وحدات ERPNext ومعاملاتها في المزرعة الجديدة، وعادلت ٠٫٠٥ طن من العلف ٥٠ كجم في معاينة الشراء.');
    assert.equal(await editConversion.count(), 0);
    await owner.locator('#conversion-from').selectOption(mg.code);
    await owner.locator('#conversion-search').fill(conversion.code);
    await editConversion.waitFor();
    assert(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await editConversion.click();
    await owner.waitForURL((url) => url.pathname === '/unit-conversions' && url.searchParams.get('code') === conversion.code);
    const conversionValue = conversionForm.locator('[name=value]');
    assert.equal(await conversionForm.locator('#conversion-items').getAttribute('href'), '/items?disabled=all&unitCategory=mass');
    assert.equal(await conversionValue.inputValue(), conversionDraft.value);
    await submit(owner, '#conversion-form', { value: '0.001' }, 'master');
    await conversionForm.locator('button[type=submit]:enabled').waitFor();
    await owner.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(await conversionValue.inputValue(), '0.001');
    await owner.setViewportSize({ width: 1440, height: 960 });
    await nav(owner, 'units');
    await owner.locator('#unit-search').fill(mg.name);
    await editMg.click();
    await unitEditor.locator('[data-action=unit-conversions]').click();
    await owner.waitForURL(origin + '/unit-conversions?unit=' + encodeURIComponent(mg.code));
    await editConversion.waitFor();
    assert.equal(await visibleRows.count(), 1);
    t.diagnostic('انتقل معامل التحويل من الإضافة السريعة إلى النموذج الكامل على الهاتف، وبقي التعديل بعد التحديث وظهر من سجل الوحدة.');

    await nav(owner, 'items');
    await addItem.click();
    const powder = { code: 'POWDER-01', name: 'مسحوق اختبار', group: 'other', unit: 'جرام' };
    const globalItem = await (await submit(owner, '#master-form', powder, 'master')).json();
    assert.equal(globalItem.uoms?.length ?? 0, 0);
    await itemName(powder.name).waitFor();
    await owner.locator('.item-add summary').click();
    await owner.locator('.item-add [data-action=item-full]').click();
    const customPowder = { ...powder, code: 'POWDER-02', name: 'مسحوق بمعامل خاص' };
    await fillFields(editor, customPowder);
    await editor.locator('[data-action=item-tab][data-value=uom]').click();
    await editor.locator('[data-action=item-add-unit]').click();
    await editor.locator('[name=altUnit]').fill(mg.name);
    const itemFactor = editor.locator('[name=factor]');
    await itemFactor.focus();
    assert.equal(await itemFactor.inputValue(), '0.001');
    const [conversionPage] = await Promise.all([
      owner.waitForEvent('popup'),
      editor.locator('#item-conversion-link').click(),
    ]);
    await conversionPage.waitForURL(origin + '/unit-conversions?unit=gram');
    await conversionPage.locator('[data-action=conversion-edit][data-value="' + conversion.code + '"]').click();
    await submit(conversionPage, '#conversion-form', { value: '0.004' }, 'master');
    await owner.waitForFunction(() => document.querySelector('#item-uoms [name=factor]')?.value === '0.004');
    await itemFactor.fill('0.002');
    const oldEditor = await editor.elementHandle();
    await submit(conversionPage, '#conversion-form', { value: '0.001' }, 'master');
    await oldEditor.waitForElementState('hidden');
    await conversionPage.close();
    assert.equal(await itemFactor.inputValue(), '0.002');
    assert.equal(await editor.locator('[name=code]').inputValue(), customPowder.code);
    t.diagnostic('تحدّث اقتراح المعامل في مسودة الصنف من تبويب آخر، واحتفظت المسودة بالمعامل عند تعديله يدويًا.');
    await submit(owner, '#item-form', {}, 'master');
    await owner.waitForURL(origin + '/items?code=' + customPowder.code + '#uom');
    await editor.locator('button[type=submit]:enabled').waitFor();
    assert.equal(await itemFactor.inputValue(), '0.002');

    await nav(owner, 'inventory');
    const milligrams = { uom: mg.name, qty: '2500', price: '0.01', party: 'المورد' };
    await recordStock('purchase', powder.code, { ...milligrams, ref: 'BUY-GLOBAL' }, 'جرام', '2.5 جرام', '25.00');
    await recordStock('purchase', customPowder.code, { ...milligrams, ref: 'BUY-CUSTOM' }, 'جرام', '5 جرام', '25.00');
    const afterPurchases = await (await owner.request.get(origin + '/api/state?mode=live&month=' + assetMonth)).json();
    assert.equal(afterPurchases.inventory.find((row) => row.code === powder.code).qty, 2500);
    assert.equal(afterPurchases.inventory.find((row) => row.code === customPowder.code).qty, 5000);
    assert.equal(Number(afterPurchases.unitConversions.find((row) => row.code === conversion.code).value), 0.001);
    t.diagnostic('حُسب رصيد الصنف الأول بالمعامل العام دون إضافة صف، وطُبق المعامل اليدوي على الصنف الثاني وحده.');

    await transact(async ({ manager }) => {
      const entry = await manager
        .getRepository('events')
        .findOneByOrFail({ tenant_id: tenant, mode: 'live', ref });
      assert.equal(entry.type, 'capital');
      assert.equal(JSON.parse(entry.payload).amount, '1250');
      const account = await manager
        .getRepository('users')
        .findOneByOrFail({ tenant_id: tenant, username: 'worker' });
      assert.equal(account.preferred_language, 'en');
      const record = await manager.getRepository('renewal_requests').findOneByOrFail({ tenant_id: tenant });
      assert.equal(record.status, 'declined');
      assert.equal(record.decline_reason, reason);
      const translation = await manager
        .getRepository('input_texts')
        .findOneByOrFail({ tenant_id: tenant, language: 'en', mode: 'live', kind: 'farm', field: 'name' });
      assert.equal(translation.value, translated);
      assert.equal(translation.origin, 'manual');
    }, false);
    assert(endpoints.has('GET /api/language-events'));
    assert(endpoints.has('GET /api/admin/renewal-events'));
    assert.deepEqual(errors, []);
    t.diagnostic('تم التحقق من الحفظ عبر مستودعات TypeORM. عدد المسارات التي استخدمتها الصفحات ' + endpoints.size);
  } finally {
    await browser?.close();
    if (server?.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'exit');
      server.kill();
      const force = setTimeout(() => server.kill('SIGKILL'), 8000);
      await closed;
      clearTimeout(force);
    }
    await rm(dir, { recursive: true, force: true });
  }
});
