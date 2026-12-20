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
    async function submit(page, selector, fields, endpoint) {
      const form = page.locator(selector);
      if (endpoint === 'login') await expectLogin(page);
      for (const [name, value] of Object.entries(fields)) {
        const field = form.locator('[name="' + name + '"]');
        if (await field.evaluate((el) => el.tagName === 'SELECT')) await field.selectOption(value);
        else await field.fill(value);
      }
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
    const assetMonth = (await vehicle.locator('[name=date]').inputValue()).slice(0, 7);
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
    const state = await owner.request.get(origin + '/api/state?mode=live&month=' + assetMonth);
    assert.equal(state.status(), 200);
    const asset = (await state.json()).assets.find((item) => item.code === assetCode);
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
