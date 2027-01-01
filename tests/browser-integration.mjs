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
import { checkAccounting } from './accounting-browser.mjs';
import './stock-browser.mjs';
import './stock-logistics-browser.mjs';
import './stock-warehouse-browser.mjs';
import './stock-reports-browser.mjs';
import './stock-setup-browser.mjs';
import './stock-tracking-browser.mjs';
import './stock-bundles-browser.mjs';
import './stock-pricing-browser.mjs';
import './stock-carriers-browser.mjs';
import './stock-pickups-browser.mjs';
import './stock-parties-browser.mjs';
import './stock-delivery-browser.mjs';
import './stock-quality-browser.mjs';
import './stock-allocations-browser.mjs';
import './stock-voucher-browser.mjs';
import './stock-production-browser.mjs';
import './stock-shop-floor-browser.mjs';
import './stock-operators-browser.mjs';
import './stock-payroll-browser.mjs';
import './stock-combined-assemblies-browser.mjs';
import './stock-contractor-settings-browser.mjs';
import './stock-plan-sourcing-browser.mjs';
import './stock-subcontract-rejections-browser.mjs';
import './stock-approvals-browser.mjs';
import './stock-approval-branches-browser.mjs';
import './stock-approval-bulk-browser.mjs';
import './stock-workflow-scripts-browser.mjs';
import './stock-trade-orders-browser.mjs';
import './stock-trade-currency-browser.mjs';
import './stock-custom-fields-browser.mjs';
import './stock-frappe-sync-browser.mjs';
import './stock-attachments-browser.mjs';
import './stock-wide-fields-browser.mjs';
import './stock-native-fields-browser.mjs';
import './stock-installment-settlement-browser.mjs';
import './stock-direct-invoices-browser.mjs';
import './stock-workflow-python-browser.mjs';
import './stock-contract-returns-browser.mjs';
import './stock-dimension-posting-browser.mjs';
import './stock-inventory-dimensions-browser.mjs';
import './stock-fulfilment-dimensions-browser.mjs';
import './stock-subassemblies-browser.mjs';
import './stock-outputs-browser.mjs';
import './stock-consolidated-browser.mjs';
import './stock-fulfilment-browser.mjs';
import './stock-repack-browser.mjs';
import './stock-tracking-suggest-browser.mjs';
import './stock-supply-browser.mjs';
import './stock-standard-cost-browser.mjs';
import './stock-shipping-sync-browser.mjs';
import './stock-carrier-settings-browser.mjs';
import './stock-orders-browser.mjs';
import './stock-products-browser.mjs';
import './stock-landed-cost-browser.mjs';
import './accounting-connections-browser.mjs';
import './accounting-professional-browser.mjs';
import './accounting-company-browser.mjs';
import './accounting-fiscal-browser.mjs';
import './accounting-center-browser.mjs';
import './accounting-dimension-browser.mjs';
import './accounting-category-browser.mjs';
import './accounting-budget-documents-browser.mjs';
import './accounting-budget-variance-browser.mjs';
import './accounting-cost-center-allocation-browser.mjs';
import './accounting-monthly-distribution-browser.mjs';
import './monthly-targets-browser.mjs';
import './accounting-dashboard-browser.mjs';
import './accounting-chart-browser.mjs';
import './accounting-sales-draft-browser.mjs';
import './accounting-sales-tax-templates-browser.mjs';
import './accounting-sales-bulk-browser.mjs';
import './accounting-purchase-invoice-browser.mjs';
import './accounting-purchase-tax-templates-browser.mjs';
import './accounting-item-tax-templates-browser.mjs';
import './accounting-tax-rules-browser.mjs';
import './accounting-withholding-categories-browser.mjs';
import './accounting-journal-categories-browser.mjs';
import './accounting-payment-categories-browser.mjs';
import './accounting-payments-browser.mjs';
import './accounting-quick-pay-browser.mjs';
import './accounting-journal-browser.mjs';
import './accounting-gl-browser.mjs';
import './accounting-trial-browser.mjs';
import './accounting-profit-browser.mjs';
import './accounting-balance-browser.mjs';
import './accounting-cash-browser.mjs';
import './accounting-receivable-browser.mjs';
import './accounting-payable-browser.mjs';
import './accounting-customer-browser.mjs';
import './accounting-supplier-browser.mjs';
import './accounting-bank-entry-browser.mjs';
import './accounting-bank-accounts-browser.mjs';
import './accounting-bank-import-browser.mjs';
import './accounting-bank-rules-browser.mjs';
import './accounting-bank-review-browser.mjs';
import './accounting-bank-clearance-browser.mjs';
import './accounting-bank-transaction-browser.mjs';
import './accounting-bank-reconciliation-reports-browser.mjs';
import './accounting-bank-reconciliation-browser.mjs';
import './accounting-cheque-register-browser.mjs';
import './accounting-cheque-print-browser.mjs';
import './accounting-cheque-templates-browser.mjs';
import './accounting-clearance-summary-browser.mjs';
import './monthly-report-browser.mjs';
import './audit-document-edit-browser.mjs';
import './default-item-unit-browser.mjs';
import './item-accounting-browser.mjs';
import './item-flock-browser.mjs';
import './item-sale-packaging-browser.mjs';
import './sale-packaging-browser.mjs';
import './number-input-browser.mjs';
import './choice-search-browser.mjs';
import './button-progress-browser.mjs';
import './user-menu-browser.mjs';
import './sidebar-browser.mjs';
import './mobile-overlays-browser.mjs';
import './expense-items-browser.mjs';
import './invoice-items-browser.mjs';
import './sale-egg-units-browser.mjs';
import './asset-items-browser.mjs';

// Run the built Next.js pages on the real NestJS HTTP server. Never point a
// browser that creates accounts at the running installation or its database.
test('Next.js وNestJS وTypeORM من متصفحات المالك والموظف ومدير النظام', { timeout: 300000 }, async (t) => {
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
  delete env.FARM_BANK_CONNECTIONS;
  delete env.FARM_ZATCA_UNITS;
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
    async function open(route, storageState, options = {}) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, storageState, ...options });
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
    function checkRoute(page, path, params = {}) {
      const url = new URL(page.url());
      assert.equal(url.origin, origin);
      assert.equal(url.pathname, path);
      for (const [key, value] of Object.entries(params)) assert.equal(url.searchParams.get(key), value, key);
    }
    async function expectLogin(page, next) {
      await page.waitForURL(origin + '/login' + (next ? '?' + new URLSearchParams({ next }) : ''));
      const form = page.locator(loginSelector);
      await form.waitFor();
      assert.deepEqual(
        await form.locator('[name]').evaluateAll((fields) => fields.map((field) => field.name).sort()),
        ['password', 'rememberMe', 'username'],
      );
      assert.equal(await form.locator('input[type=checkbox][name=rememberMe]').isChecked(), false);
      assert.equal(await page.locator('#admin-login, #admin-setup, .admin-login-link, a[href="/admin"]').count(), 0);
    }
    async function fillFields(form, fields) {
      for (const [name, value] of Object.entries(fields)) {
        const field = form.locator('[name="' + name + '"]');
        if (typeof value === 'boolean') await field.setChecked(value);
        else if (await field.evaluate((el) => el.tagName === 'SELECT')) await field.selectOption(value);
        else await field.fill(value);
      }
    }
    async function hoverPreview(field) {
      const page = field.page();
      await field.blur();
      await page.mouse.move(1, 1);
      await field.hover();
      const card = page.locator('#record-preview');
      await card.waitFor({ timeout: 6000 });
      assert(await card.locator('[data-preview-fields]').isVisible());
      assert(await field.evaluate((el) => document.activeElement !== el));
      return card;
    }
    async function submit(page, selector, fields, endpoint, next) {
      const form = page.locator(selector);
      if (endpoint === 'login') await expectLogin(page, next);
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
        const { rememberMe = false, ...credentials } = response.request().postDataJSON();
        assert.equal(rememberMe, fields.rememberMe ?? false);
        assert.deepEqual(Object.keys(credentials).sort(), [identifier, 'password'].sort());
        assert.equal(credentials[identifier], fields.username);
      }
      return response;
    }
    const nav = (page, value) => page.locator('.sidebar [data-action=nav][data-value="' + value + '"]').click();
    async function farmLogout(page) {
      await page.locator('.userbox > summary').click();
      await page.locator('.user-menu [data-action=logout]').click();
    }
    const tenant = 'nest-browser';
    const password = 'Test-Only-Secret123';
    const email = 'owner@example.test';
    const sessionCookie = async (page, name) => (await page.context().cookies()).find((cookie) => cookie.name === name);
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
      assert.equal(await hasLink('professional'), role === 'owner' || role === 'accountant');
      assert.equal(await hasLink('subscription'), role === 'owner');
    }
    const phone = await open('/login', undefined, {
      viewport: { width: 320, height: 480 }, isMobile: true, hasTouch: true,
    });
    await expectLogin(phone);
    const option = phone.getByRole('checkbox', { name: 'الاحتفاظ بتسجيل الدخول', exact: true });
    const label = phone.locator('.login-remember');
    const bounds = await label.boundingBox();
    assert(bounds && bounds.y >= 0 && bounds.y + bounds.height <= 480 && bounds.height >= 44);
    assert.equal(await phone.locator('#login-duration').count(), 0);
    await label.locator('span').tap();
    assert(await option.isChecked());
    await option.tap();
    assert(!(await option.isChecked()));
    // Hold the session request so even a fast reload exercises the startup screen.
    const sessionGate = Promise.withResolvers();
    await phone.route('**/api/session*', async route => {
      await sessionGate.promise;
      await route.continue();
    }, { times: 1 });
    await phone.reload({ waitUntil: 'domcontentloaded' });
    const startup = phone.getByRole('status');
    try {
      await startup.locator('svg').waitFor();
      assert((await startup.getAttribute('aria-label'))?.trim());
      assert.equal((await startup.innerText()).trim(), '');
      const moving = () => startup.evaluate(element => element.getAnimations({ subtree: true }).length > 0);
      await phone.emulateMedia({ reducedMotion: 'no-preference' });
      assert(await moving());
      await phone.emulateMedia({ reducedMotion: 'reduce' });
      assert(!(await moving()));
    } finally {
      sessionGate.resolve();
    }
    await expectLogin(phone);
    assert.equal(await startup.count(), 0);
    await phone.close();
    const owner = await open('/');
    await expectLogin(owner);
    const remember = owner.locator(loginSelector + ' [name=rememberMe]');
    await remember.check();
    for (const locale of ['en', 'hi', 'ar']) {
      await owner.locator('#language').selectOption(locale);
      await owner.locator('html[lang=' + locale + '] .login-remember').waitFor();
      assert(await remember.isChecked());
    }
    await owner.locator('[data-action=register]').click();
    assert.equal(await owner.locator('#login-form [name=rememberMe]').count(), 0);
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
    await expectFarm(owner, 'owner');
    await nav(owner, 'accounts');
    await owner.locator('[data-action=event][data-value=capital]').click();
    checkRoute(owner, '/accounts');
    const ref = 'CAP-BROWSER';
    await submit(owner, '#event-form', { ref, amount: '1250' }, 'event');
    // The editor closes before the refreshed cash ledger is rendered.
    await owner.locator('.workspace tbody tr').filter({ hasText: ref }).first().waitFor();
    const ledger = await open('/login');
    await expectLogin(ledger);
    const registeredLedger = await ledger.request.post(origin + '/api/register', { headers: { Origin: origin }, data: {
      tenant: 'ledger-browser', username: 'ledgerowner', email: 'ledger@example.test', password,
      farmName: 'مزرعة الحسابات', name: 'المحاسب',
    } });
    assert(registeredLedger.ok());
    await checkAccounting(ledger, origin);
    await ledger.close();
    await owner.reload({ waitUntil: 'domcontentloaded' });
    await owner.locator('.workspace tbody tr').filter({ hasText: ref }).first().waitFor();
    assert.doesNotMatch(await owner.locator('.accounting').innerText(), /ACCT-/);
    t.diagnostic('تم التحقق من الدفاتر والموازنة والتسويات والمرتجعات وصفحات المحاسبة على الجوال.');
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
    assert.equal((await sessionCookie(worker, 'farm_session'))?.expires, -1);
    t.diagnostic('سُجّلت مزرعة، وأُنشئ موظف وطبّق النظام تفضيل اللغة عند الدخول.');

    await owner.locator(preference).selectOption('hi');
    await worker.locator('html[lang=hi] .workspace').waitFor();
    await worker.locator('#language').selectOption('en');
    await owner.waitForFunction((selector) => document.querySelector(selector)?.value === 'en', preference);
    await owner.locator('[data-action=translations]').click();
    const editTranslation = owner.locator('[data-translation-row][data-kind=farm] [data-action=edit-translation]');
    await editTranslation.waitFor();
    checkRoute(owner, '/settings', { view: 'translations' });
    await owner.reload({ waitUntil: 'domcontentloaded' });
    await editTranslation.click();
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
      if (role === 'warehouse') {
        await staff.goto(origin + '/assets', { waitUntil: 'domcontentloaded' });
        await expectFarm(staff, role);
      }
      await nav(staff, 'inventory');
      await staff.locator('.workspace [data-action=event][data-value=purchase]').click();
      const staffItem = staff.locator('#event-form [name=item]');
      await staffItem.selectOption('F01');
      assert.equal(await staff.locator('[data-record-link="f-item"]').isVisible(), role === 'accountant');
      const itemCard = await hoverPreview(staffItem);
      assert.match(await itemCard.locator('[data-preview-code]').innerText(), /F01/);
      const title = (await itemCard.locator('[data-preview-title]').innerText()).trim();
      assert(title && (await staffItem.locator('option:checked').innerText()).includes(title));
      assert.equal(await itemCard.locator('[data-preview-open]').isVisible(), role === 'accountant');
      await itemCard.hover();
      await staff.mouse.move(1, 1);
      await itemCard.waitFor({ state: 'hidden', timeout: 3000 });
      assert.equal(await staffItem.inputValue(), 'F01');
      const clearItem = staff.locator('[data-record-clear="f-item"]');
      assert.match(await clearItem.getAttribute('aria-label'), /Clear selection/);
      await clearItem.click();
      assert.equal(await staff.locator('#event-form [name=item]').inputValue(), '');
      assert.equal(await staff.locator('#event-form [name=uom]').inputValue(), '');
      assert.equal(await clearItem.count(), 0);
      await staff.locator('#event-form [name=item]').click();
      await staff.locator('#choice-search').fill('Not yet in the catalog');
      assert.equal(await staff.locator('#choice-popup [data-choice-create]').isVisible(), role === 'accountant');
      await staff.locator('#choice-popup [data-choice-advanced]').click();
      assert.equal(await staff.locator('#choice-advanced-query').inputValue(), 'Not yet in the catalog');
      assert.equal(await staff.locator('#choice-advanced [data-advanced-create]').isVisible(), role === 'accountant');
      await staff.keyboard.press('Escape');
      assert.equal(await staff.locator('#event-form [name=item]').inputValue(), '');
      await staff.locator('#dialog .dialog-head [data-action=close-dialog]').click();
      await farmLogout(staff);
      await expectLogin(staff);
      await staff.close();
    }
    t.diagnostic('احتفظ المحاسب وأمين المستودع بصلاحياتهما عند فتح صفحة الدخول بجلسة نشطة.');

    const setup = await open('/admin');
    await submit(setup, '#admin-setup', { code, username: 'platform', password }, 'admin/setup');
    await setup.locator('#admin-farms').waitFor();
    await setup.locator('.adm-tools [data-action=logout]').click();
    await expectLogin(setup);
    await setup.goto(origin + '/admin', { waitUntil: 'domcontentloaded' });
    await expectLogin(setup);
    await setup.close();

    for (const [username, name, control] of [
      [email, 'farm_session', '.userbox > summary'],
      ['platform', 'bayyad_admin', '.adm-tools [data-action=logout]'],
    ]) {
      const first = await open('/login');
      await submit(first, loginSelector, { username, password, rememberMe: true }, 'login');
      await first.locator(control).waitFor();
      const cookie = await sessionCookie(first, name);
      assert(cookie?.httpOnly);
      assert(Math.abs(cookie.expires - Date.now() / 1000 - 30 * 86400) < 60);
      await first.close();

      // Reopen with just the persistent cookie, without credentials or local storage.
      const reopened = await open('/login', { cookies: [cookie], origins: [] });
      if (name === 'farm_session') await expectFarm(reopened, 'owner');
      else {
        await reopened.waitForURL(origin + '/admin');
        assert.equal(await reopened.locator('.adm-user').textContent(), username);
      }
      if (name === 'farm_session') await farmLogout(reopened);
      else await reopened.locator(control).click();
      await expectLogin(reopened);
      assert(!(await sessionCookie(reopened, name)), name + ' should be removed on logout');
      await reopened.reload({ waitUntil: 'domcontentloaded' });
      await expectLogin(reopened);
      await reopened.close();
    }

    const admin = await open('/admin/plans');
    await submit(admin, loginSelector, { username: 'platform', password }, 'login', '/admin/plans');
    await admin.locator('#admin-plans').waitFor();
    assert.equal((await sessionCookie(admin, 'bayyad_admin'))?.expires, -1);
    t.diagnostic('كان الدخول مؤقتًا افتراضيًا، واستُعيدت جلسة الثلاثين يومًا للمالك والمدير حتى تسجيل الخروج.');
    checkRoute(admin, '/admin/plans');
    assert.equal(await admin.locator('.adm-user').textContent(), 'platform');
    const farmRow = admin.locator('tr[data-tenant="' + tenant + '"]');
    await admin.goto(origin + '/login', { waitUntil: 'domcontentloaded' });
    await admin.waitForURL(origin + '/admin');
    await farmRow.waitFor();
    t.diagnostic('عاد المدير بعد الخروج إلى شاشة الدخول الموحدة، وفتحت جلسة المدير النشطة لوحة الإدارة تلقائيًا.');
    await admin.locator('[data-action=create]').click();
    await admin.locator('#adm-farmName').fill('مسودة المزرعة');
    await admin.locator('#adm-plan').selectOption('monthly');
    await admin.locator('[data-record-link=adm-plan]').click();
    await admin.locator('#adm-linked-plan #plan-form').waitFor();
    const planPrice = admin.locator('#adm-linked-plan [name=price]');
    await planPrice.fill('');
    await planPrice.pressSequentially('٩٩٫٥٠');
    assert.equal(await planPrice.inputValue(), '99.50');
    await admin.keyboard.press('Escape');
    await admin.locator('#adm-linked-plan').waitFor({ state: 'hidden' });
    assert.equal(await admin.locator('#adm-plan').inputValue(), 'monthly');
    await admin.locator('[data-record-clear=adm-plan]').click();
    assert(await admin.locator('#adm-plan').evaluate((el) => el.validity.valueMissing));
    assert(await admin.locator('#adm-end').isDisabled());
    assert.equal(await admin.locator('#adm-end').inputValue(), '');
    await admin.locator('#adm-plan').click();
    await admin.locator('#choice-popup [data-choice-advanced]').click();
    await admin.locator('#choice-advanced [data-advanced-result=monthly]').click();
    assert.equal(await admin.locator('#adm-plan').inputValue(), 'monthly');
    assert(await admin.locator('#adm-end').isEnabled());
    const planCard = await hoverPreview(admin.locator('#adm-plan'));
    assert.equal((await planCard.locator('[data-preview-title]').innerText()).trim(),
      await admin.locator('#adm-plan option:checked').textContent());
    await admin.keyboard.press('Escape');
    await planCard.waitFor({ state: 'hidden' });
    assert(await admin.locator('#tenant-form').isVisible());
    assert.equal(await admin.locator('#adm-farmName').inputValue(), 'مسودة المزرعة');
    await admin.keyboard.press('Escape');
    await admin.locator('#tenant-form').waitFor({ state: 'hidden' });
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
      await admin.locator('nav a[href][data-action="' + name + '"]').click();
      await admin.locator('#admin-' + name).waitFor();
      checkRoute(admin, '/admin/' + name);
    };
    await adminTab('plans');
    await adminTab('smtp');
    await admin.locator('#smtp-form').waitFor();
    await admin.goBack();
    await admin.locator('#admin-plans').waitFor();
    checkRoute(admin, '/admin/plans');
    await admin.goForward();
    await admin.locator('#smtp-form').waitFor();
    checkRoute(admin, '/admin/smtp');
    await admin.reload({ waitUntil: 'domcontentloaded' });
    await admin.locator('#smtp-form').waitFor();
    checkRoute(admin, '/admin/smtp');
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
    await farmLogout(owner);
    await expectLogin(owner);
    const stockReport = '/reports?tab=stock';
    await owner.goto(origin + stockReport, { waitUntil: 'domcontentloaded' });
    await expectLogin(owner, stockReport);
    await owner.reload({ waitUntil: 'domcontentloaded' });
    const nextState = owner.waitForResponse((r) => new URL(r.url()).pathname === '/api/state');
    await submit(owner, loginSelector, { username: email, password }, 'login', stockReport);
    assert.equal((await (await nextState).json()).report.cash, 125000);
    const stockTab = owner.locator('[data-action=report-tab][data-value=stock].active');
    await stockTab.waitFor();
    checkRoute(owner, '/reports', { tab: 'stock' });
    assert.deepEqual(loginRequests, Array(7).fill('/api/login'));
    await owner.locator('[data-action=report-tab][data-value=journal]').click();
    await owner.locator('#ledgerAccount').waitFor();
    checkRoute(owner, '/reports', { tab: 'journal' });
    await owner.goBack();
    await stockTab.waitFor();
    checkRoute(owner, '/reports', { tab: 'stock' });
    await owner.goForward();
    await owner.locator('#ledgerAccount').waitFor();
    checkRoute(owner, '/reports', { tab: 'journal' });
    await owner.locator('#ledgerAccount').selectOption('111');
    checkRoute(owner, '/reports', { tab: 'journal', account: '111' });
    await owner.reload({ waitUntil: 'domcontentloaded' });
    await owner.locator('#ledgerAccount').waitFor();
    assert.equal(await owner.locator('#ledgerAccount').inputValue(), '111');
    await owner.locator('#ledgerAccount').selectOption('');
    const journalLines = owner.locator('.workspace tbody tr').filter({ hasText: ref });
    assert.equal(await journalLines.count(), 2);
    t.diagnostic('بقي القيد المدين والدائن في دفتر اليومية بعد الدخول بالبريد، ونجح تنزيل سجل التجديد.');
    await nav(owner, 'subscription');
    await owner.locator('[data-renewal=declined] .renewal-reason').filter({ hasText: reason }).waitFor();
    // The same decision banner may already be visible above the previous report.
    await owner.locator('.sidebar [data-value=subscription][aria-current=page]').waitFor();
    checkRoute(owner, '/subscription');
    t.diagnostic('عاد المالك والمدير إلى الروابط المطلوبة بعد الدخول وحُفظت تبويبات التقارير والإدارة عند الرجوع والتقدّم والتحديث.');

    await owner.locator('.sidebar a[href][data-action=nav][data-value=assets]').click();
    await owner.locator('.workspace [data-action=master][data-value=barn]').click();
    await submit(owner, '#master-form', { code: 'H02', name: 'الحظيرة الثانية' }, 'master');
    await owner.locator('.asset-houses').filter({ hasText: 'H02' }).first().waitFor();
    await owner.locator('.workspace [data-action=event][data-value=asset]').click();
    const vehicle = owner.locator('#event-form');
    await vehicle.locator('[name=barn]').selectOption('H02');
    await vehicle.locator('[data-record-link=f-barn]').click();
    assert.equal(await owner.locator('.record-overlay [name=name]').inputValue(), 'الحظيرة الثانية');
    await owner.keyboard.press('Escape');
    assert.equal(await vehicle.locator('[name=barn]').inputValue(), 'H02');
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
    checkRoute(owner, '/assets');
    await owner.reload({ waitUntil: 'domcontentloaded' });
    await registered.waitFor();
    checkRoute(owner, '/assets');
    async function readVehicle() {
      const state = await owner.request.get(origin + '/api/state?month=' + assetMonth);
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
    await owner.locator('#dialog .dialog-head [data-action=close-dialog]').click();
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
    await editVehicle.click();
    assert.equal(await assetEditor.locator('[name=name]').inputValue(), newName);
    assert.equal(await assetEditor.locator('[name=distributionMethod]').inputValue(), 'custom');
    assert.equal(Number(await assetEditor.locator('[name=percent-H01]').inputValue()), 60);
    assert.equal(Number(await assetEditor.locator('[name=percent-H02]').inputValue()), 40);
    await owner.locator('#dialog .dialog-head [data-action=close-dialog]').click();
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
      ['POULTRY-EGGS', 'بيض من إنتاج القطيع', 'مواد أخرى', 'حبة'],
      ['POULTRY-MANURE', 'سماد', 'مواد أخرى', 'كجم'],
    ];
    await visibleRows.first().waitFor();
    assert.equal(await visibleRows.count(), starterItems.length);
    for (const [code, name, group, unit] of starterItems) {
      const row = visibleRows.filter({ has: owner.locator('[data-action=item-edit][data-value="' + code + '"]') });
      assert.deepEqual(await row.locator('a').allTextContents(), [name, group, unit], code);
    }
    t.diagnostic('ظهرت الأصناف الثمانية في المزرعة الجديدة بأسمائها ومجموعاتها ووحدات قياسها.');
    const choicePopup = owner.locator('#choice-popup');
    const choiceSearch = owner.locator('#choice-search');
    const choices = owner.locator('#choice-results [role=option]');
    const createChoice = choicePopup.locator('button[data-choice-create]');
    const advancedButton = choicePopup.locator('[data-choice-advanced]');
    const advanced = owner.locator('#choice-advanced');
    const advancedQuery = advanced.locator('#choice-advanced-query');
    const advancedResults = advanced.locator('[data-advanced-result]');
    async function createFromChoice(control, name, formId) {
      await control.click();
      await choiceSearch.fill(name);
      await createChoice.click();
      assert.equal(await owner.locator(formId + ' [name=name]').inputValue(), name);
    }
    const carton = { code: 'PACK-01', name: 'كرتون بيض', group: 'packing', unit: 'قطعة' };
    await addItem.click();
    const quickUom = owner.locator('#master-form [name=unit]');
    const clearChoice = (id) => owner.locator('[data-record-clear="' + id + '"]');
    await owner.locator('#master-form [name=group]').selectOption('feed');
    assert.equal(await clearChoice('f-unit').count(), 0);
    await clearChoice('f-group').click();
    await clearChoice('f-unit').press('Enter');
    assert.equal(await quickUom.inputValue(), '');
    assert(await quickUom.evaluate((el) => document.activeElement === el && el.validity.valueMissing));
    assert.equal(await owner.locator('#master-form [data-record-link=f-unit]').count(), 0);
    await quickUom.click();
    await quickUom.fill('غرام');
    await choices.first().waitFor();
    await quickUom.press('Enter');
    assert.equal(await quickUom.inputValue(), 'جرام');
    const unitCard = await hoverPreview(quickUom);
    assert.match(await unitCard.locator('[data-preview-title]').innerText(), /جرام/);
    assert.match(await unitCard.locator('[data-preview-code]').innerText(), /gram/);
    await quickUom.click();
    await choicePopup.waitFor();
    assert(await unitCard.isHidden());
    await quickUom.fill('KGM');
    await advancedButton.click();
    assert.equal(await advancedQuery.inputValue(), 'KGM');
    await advancedQuery.press('Escape');
    assert.equal(await quickUom.inputValue(), 'جرام');
    assert(await quickUom.evaluate((el) => document.activeElement === el));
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
    assert.equal(await clearChoice('item-status').count(), 0);
    assert.equal(await itemName(renamed).count(), 0);
    await status.click();
    await choicePopup.waitFor();
    assert.equal(await createChoice.isVisible(), false);
    assert.equal(await advancedButton.isVisible(), false);
    await choiceSearch.press('Escape');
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
    await createFromChoice(quickItem.locator('[name=group]'), 'أدوات التنظيف', '#group-inline-form');
    const inline = await submit(owner, '#group-inline-form', { parent: group.parent, stockGroup: group.stockGroup }, 'master');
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
    const unitCalculator = owner.locator('#dialog #unit-calculator');
    const calcItem = unitCalculator.locator('#calculator-item');
    const calcFrom = unitCalculator.locator('#calculator-from');
    const calcTo = unitCalculator.locator('#calculator-to');
    const calcQuantity = unitCalculator.locator('#calculator-quantity');
    const calcResult = unitCalculator.locator('#calculator-result');
    async function openUnitCalculator() {
      await owner.locator('[data-action=unit-calculator]').click();
      await unitCalculator.waitFor();
    }
    const closeUnitCalculator = () => owner.locator('#dialog .dialog-head [data-action=close-dialog]').click();
    async function calculate(from, to, amount, expected) {
      await calcFrom.selectOption(from);
      await calcTo.selectOption(to);
      await calcQuantity.fill(amount);
      assert.match(await calcResult.innerText(), expected);
    }
    await owner.setViewportSize({ width: 1440, height: 960 });
    await nav(owner, 'units');
    await expectSeededDirectory();
    await owner.keyboard.press('Control+k');
    await choiceSearch.fill('F٠١');
    await choiceSearch.press('Enter');
    assert.equal(await editor.locator('[name=code]').inputValue(), 'F01');
    await owner.locator('.sidebar [data-jump]').click();
    await choiceSearch.fill('وحدات القياس');
    await choiceSearch.press('Enter');
    await owner.locator('#unit-search').waitFor();
    await openUnitCalculator();
    await calcFrom.selectOption('liter');
    await calcFrom.press('k');
    assert.equal(await choiceSearch.inputValue(), 'k');
    await choiceSearch.press('Escape');
    assert.equal(await calcFrom.inputValue(), 'liter');
    const selectBox = await calcFrom.boundingBox();
    await calcFrom.click();
    const searchBox = await choiceSearch.boundingBox();
    assert.equal(await choicePopup.locator('input').count(), 0);
    assert(Math.abs(searchBox.y + searchBox.height / 2 - selectBox.y - selectBox.height / 2) < 4);
    assert(searchBox.x < selectBox.x + selectBox.width && searchBox.x + searchBox.width > selectBox.x);
    await choiceSearch.fill('not-a-real-unit');
    assert.equal(await choices.count(), 0);
    await choiceSearch.fill('KGM');
    await choiceSearch.press('Enter');
    assert.equal(await calcFrom.inputValue(), 'kg');
    assert.equal(await calcTo.locator('option[value=liter]').count(), 0);
    await calcTo.selectOption('pound');
    await calcTo.click();
    await choiceSearch.fill('جِـرَام');
    await choices.filter({ hasText: /(?:^|[^\p{L}])جرام(?:$|[^\p{L}])/u }).click();
    assert.equal(await calcTo.inputValue(), 'gram');
    await calcQuantity.fill('١٫٢٥');
    assert.match(await calcResult.innerText(), /1250\s*جرام/);
    await clearChoice('calculator-to').click();
    assert.equal(await calcTo.inputValue(), '');
    assert.equal(await calcFrom.inputValue(), 'kg');
    assert.equal(await calcResult.innerText(), '—');
    assert.equal(await calcQuantity.inputValue(), '1.25');
    assert(await unitCalculator.locator('#calculator-swap').isDisabled());
    await calcTo.selectOption('gram');
    assert.match(await calcResult.innerText(), /1250\s*جرام/);
    await calcFrom.press('Alt+p');
    await unitCard.waitFor();
    assert.match(await unitCard.locator('[data-preview-code]').innerText(), /kg/);
    assert.match(await unitCard.locator('[data-preview-fields]').innerText(), /KGM/);
    await clearChoice('calculator-from').click();
    assert(await unitCard.isHidden());
    assert.equal(await calcFrom.inputValue(), '');
    assert(await calcTo.isDisabled());
    assert.equal(await calcResult.innerText(), '—');
    await calcFrom.click();
    await choiceSearch.press('Alt+Enter');
    await advanced.waitFor();
    assert.equal(await advancedResults.count(), 10);
    await advanced.locator('[data-advanced-more]').click();
    assert.equal(await advancedResults.count(), 20);
    await advanced.locator('[data-advanced-filters]').click();
    const codeFilter = advanced.locator('[data-advanced-field=code]');
    await codeFilter.fill('liter');
    await advanced.locator('[data-advanced-field=commonCode]').fill('KGM');
    assert.equal(await advancedResults.count(), 0);
    await advanced.locator('[type=reset]').click();
    assert.equal(await codeFilter.inputValue(), '');
    assert.equal(await advancedResults.count(), 10);
    await advanced.locator('[data-advanced-field=commonCode]').fill('KGM');
    await codeFilter.fill('kg');
    await advanced.locator('[data-advanced-search]').click();
    assert.equal(await advancedResults.count(), 1);
    await advanced.locator('[data-advanced-result=kg]').click();
    assert(await calcFrom.evaluate((el) => document.activeElement === el && el.value === 'kg'));
    await calcTo.selectOption('pound');
    await calcTo.click();
    await advancedButton.click();
    await advancedQuery.fill('liter');
    assert.equal(await advanced.locator('[data-advanced-result=liter]').count(), 0);
    await advancedQuery.fill('جِـرَام');
    await advanced.locator('select').selectOption('exact');
    await advanced.locator('[data-advanced-result=gram]').click();
    assert.equal(await calcTo.inputValue(), 'gram');
    assert.match(await calcResult.innerText(), /1250\s*جرام/);
    t.diagnostic('جمع البحث المتقدم بين رمز الوحدة ورمزها المشترك، وحصر النتائج في الوحدات المسموح بتحويلها.');
    await closeUnitCalculator();
    t.diagnostic('اختير الكيلوجرام برمزه المشترك من لوحة المفاتيح والجرام باسمه المشكول من نتائج البحث.');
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
    const recordArrow = (id, page = owner) => page.locator('[data-record-link="' + id + '"]');
    async function followRecord(id, opener = recordArrow(id)) {
      const [record] = await Promise.all([
        owner.context().waitForEvent('page', { timeout: 12000 }), opener.click(),
      ]);
      record.setDefaultTimeout(12000);
      record.on('pageerror', (error) => errors.push(error.message));
      return record;
    }
    const openCategory = recordArrow('unit-category-input');
    assert.equal(await openCategory.getAttribute('href'), '/unit-categories?code=' + categoryCode);
    const selectedCategory = await followRecord('unit-category-input');
    assert.equal(await selectedCategory.locator('#category-form [name=name]').inputValue(), renamedCategory);
    await selectedCategory.close();
    await unitEditor.locator('[name=category]').fill('نص غير مطابق لسجل');
    assert.equal(await openCategory.count(), 0);
    await unitEditor.locator('[name=category]').fill('العدد');
    assert.equal(await openCategory.getAttribute('href'), '/unit-categories?code=count');
    const countCategory = await followRecord('unit-category-input');
    assert.equal(await countCategory.locator('#category-form [name=name]').inputValue(), 'العدد');
    await countCategory.close();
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
    await openUnitCalculator();
    await calcItem.selectOption(eggs);
    await calculate('carton', 'tray', '2', /24\s*طبق/);
    await calcItem.selectOption(feed);
    await calculate('feedBag20', 'gram', '١٫٥', /30000\s*جرام/);
    await closeUnitCalculator();
    t.diagnostic('طبّقت الحاسبة معاملات كل صنف عند التحويل من الكرتون إلى الطبق ومن كيس العلف إلى الجرام.');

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
    const flockSupplier = owner.locator('#event-form [name=party]');
    await flockSupplier.click();
    await choices.filter({ hasText: 'المورد' }).click();
    assert.equal(await flockSupplier.inputValue(), 'المورد');
    const receipt = await submit(owner, '#event-form', { code: flock, barn: 'H01', count: '100', price: '2' }, 'event');
    assert(receipt.request().postDataJSON().event.partyRef);
    const ledgerRows = owner.locator('.workspace tbody tr');
    await ledgerRows.filter({ hasText: flock }).waitFor();
    await nav(owner, 'inventory');
    const stockForm = owner.locator('#event-form');
    const preview = stockForm.locator('#stock-unit-preview');
    async function recordStock(type, item, fields, defaultUnit, stockQuantity, total, beforeSave) {
      const action = type === 'sale' ? '[data-action=sell-stock]' : '[data-action=event][data-value=' + type + ']';
      await owner.locator('.workspace ' + action).click();
      const itemSelect = stockForm.locator('[name=item]');
      if (type === 'purchase') {
        await itemSelect.click();
        await choiceSearch.fill(item.toLowerCase());
        await choiceSearch.press('Enter');
        assert.equal(await itemSelect.inputValue(), item);
      } else await itemSelect.selectOption(item);
      assert.equal(await stockForm.locator('[name=uom]').inputValue(), defaultUnit);
      await fillFields(stockForm, fields);
      assert((await preview.locator('.unit-amount').allTextContents()).includes(stockQuantity));
      if (total) assert.equal(await preview.locator('strong > span.num').textContent(), total);
      await beforeSave?.();
      const response = await submit(owner, '#event-form', {}, 'event');
      // Each save closes the modal before the refreshed inventory has arrived.
      await ledgerRows.filter({ hasText: fields.ref }).waitFor();
      return response.request().postDataJSON().event;
    }
    await recordStock('purchase', eggs, { ref: 'BUY-EGGS', qty: '1', price: '90', party: 'المورد' },
      'كرتون', '360 حبة', '90.00');
    // The selling price is suggested from the base rate and follows the selected unit.
    await recordStock('sale', eggs, { ref: 'TRAY', qty: '1', party: 'العميل' }, 'طبق', '30 حبة', '15.00');
    await recordStock('sale', eggs, { ref: 'SINGLE', uom: 'حبة', qty: '1', party: 'العميل' }, 'طبق', '1 حبة', '0.50');
    const supplierField = stockForm.locator('[name=party]');
    const purchase = await recordStock('purchase', feed, { ref: 'BUY-FEED', qty: '1', price: '40' },
      bag, '20 كجم', '40.00', async () => {
        await supplierField.click();
        await choices.first().waitFor();
        assert.equal(await choices.filter({ hasText: 'العميل' }).count(), 0);
        await supplierField.fill('المور');
        assert.equal(await choices.count(), 1);
        await supplierField.press('Enter');
        assert.equal(await supplierField.inputValue(), 'المورد');
        assert.match(await recordArrow('f-party').getAttribute('href'), /^\/accounts\/suppliers\?party=/);
        await clearChoice('f-party').click();
        assert(await supplierField.evaluate(input => input.validity.valueMissing));
        await supplierField.press('Alt+Enter');
        await advancedQuery.fill('المورد');
        await advancedResults.filter({ hasText: 'المورد' }).click();
        assert.equal(await supplierField.inputValue(), 'المورد');
      });
    await owner.setViewportSize({ width: 390, height: 844 });
    await recordStock('consume', feed, { ref: 'USE-FEED', flock, uom: 'جرام', qty: '1250' }, 'كجم', '1.25 كجم');
    await owner.setViewportSize({ width: 1440, height: 960 });
    const stockState = await (await owner.request.get(origin + '/api/state?month=' + assetMonth)).json();
    const stock = (code) => stockState.inventory.find((row) => row.code === code);
    const partyKey = ref => stockState.invoices.find(row => row.ref === ref).partyKey;
    assert.equal(partyKey(purchase.partyRef), partyKey('BUY-FEED'));
    t.diagnostic('ظهر المورد مرة واحدة دون العملاء، وحُفظ الشراء على حسابه بعد البحث وإعادة الاختيار.');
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

    await owner.locator('.workspace [data-action=event][data-value=sale]').click();
    const customerField = stockForm.locator('[name=party]');
    await customerField.click();
    await choices.first().waitFor();
    assert.equal(await choices.filter({ hasText: 'المورد' }).count(), 0);
    await customerField.fill('العمي');
    assert.equal(await choices.count(), 1);
    await customerField.press('Enter');
    assert.equal(await customerField.inputValue(), 'العميل');
    const statement = new URL(await recordArrow('f-party').getAttribute('href'), origin);
    assert.equal(statement.pathname, '/accounts/customers');
    assert.equal(statement.searchParams.get('party'), partyKey('TRAY'));
    await clearChoice('f-party').click();
    assert(await customerField.evaluate(input => input.validity.valueMissing));
    await customerField.press('Alt+Enter');
    await advancedQuery.fill('العميل');
    await advancedResults.filter({ hasText: 'العميل' }).click();
    for (const product of ['POULTRY-MANURE', 'POULTRY-EGGS', eggs]) {
      await stockForm.locator('[name=item]').selectOption(product);
      assert.equal(await customerField.inputValue(), 'العميل');
    }
    const sale = await submit(owner, '#event-form', { ref: 'LINKED-SALE', item: eggs, qty: '1' }, 'event');
    assert.equal(partyKey(sale.request().postDataJSON().event.partyRef), partyKey('TRAY'));
    await ledgerRows.filter({ hasText: 'LINKED-SALE' }).filter({ hasText: 'العميل' }).first().waitFor();
    t.diagnostic('ظهر العميل مرة واحدة دون الموردين، وبقي مرتبطًا بحسابه عند تغيير المنتج وحفظ البيع.');

    await owner.locator('.workspace [data-action=event][data-value=open_due]').click();
    const direction = stockForm.locator('[name=direction]');
    const dueParty = stockForm.locator('[name=party]');
    for (const [side, name, other, page, ref] of [
      ['ar', 'العميل', 'المورد', 'customers', 'TRAY'],
      ['ap', 'المورد', 'العميل', 'suppliers', 'BUY-FEED'],
    ]) {
      await direction.selectOption(side);
      assert.equal(await dueParty.inputValue(), '');
      assert.equal(await recordArrow('f-party').count(), 0);
      await dueParty.click();
      await choices.first().waitFor();
      assert.equal(await choices.filter({ hasText: other }).count(), 0);
      await choices.filter({ hasText: name }).click();
      const account = await followRecord('f-party');
      await account.locator('.accounting tbody tr').filter({ hasText: ref }).first().waitFor();
      const url = new URL(account.url());
      assert.equal(url.pathname, '/accounts/' + page);
      assert.equal(url.searchParams.get('party'), partyKey(ref));
      await account.close();
      assert.equal(await dueParty.inputValue(), name);
    }
    await direction.selectOption('wages');
    assert.equal(await dueParty.inputValue(), 'المورد');
    const wagesHref = new URL(await recordArrow('f-party').getAttribute('href'), origin);
    assert.equal(wagesHref.pathname, '/accounts/suppliers');
    assert.equal(wagesHref.searchParams.get('party'), partyKey('BUY-FEED'));
    await direction.selectOption('ar');
    assert.equal(await dueParty.inputValue(), '');
    assert.equal(await recordArrow('f-party').count(), 0);
    await owner.locator('#dialog [data-action=close-dialog]').first().click();
    t.diagnostic('احتفظت الذمة بالمستحق عند اختيار الأجور ومسحت الاختيار بين العملاء والموردين، وفتح كل طرف كشف حسابه.');

    async function selectDefaultSupplier(formId) {
      const form = owner.locator(formId);
      const field = form.locator('[name=supplier]');
      assert.equal(await field.inputValue(), supplier);
      await field.click();
      await field.fill('المور');
      await choices.filter({ hasText: 'المورد' }).click();
      const saved = await (await submit(owner, formId, {}, 'master')).json();
      assert.equal(saved.supplier, 'المورد');
      await form.locator('button[type=submit]:enabled').waitFor();
      const url = new URL(await recordArrow('f-supplier').getAttribute('href'), origin);
      assert.equal(url.pathname, '/accounts/suppliers');
      assert.equal(url.searchParams.get('party'), partyKey('BUY-FEED'));
    }
    await owner.goto(origin + '/item-groups?code=' + groupCode, { waitUntil: 'domcontentloaded' });
    await selectDefaultSupplier('#group-form');
    await showLinkedItems();
    await itemName(cleaner.name).click();
    await editor.locator('[data-action=item-tab][data-value=purchasing]').click();
    await selectDefaultSupplier('#item-form');
    t.diagnostic('حُفظ المورد المختار من القائمة للمجموعة وللصنف، وظل الصنف يحتفظ بمورده السابق حتى تعديله.');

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
    await openUnitCalculator();
    await calculate('kelvin', 'fahrenheit', '٢٧٣٫١٥', /32\s*درجة فهرنهايت/);
    await calcTo.click();
    await choiceSearch.fill('celsius');
    assert(await choicePopup.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth;
    }));
    await choiceSearch.press('Escape');
    assert.equal(await choicePopup.isVisible(), false);
    assert(await unitCalculator.isVisible());
    assert(await calcTo.evaluate((el) => document.activeElement === el));
    assert.equal(await calcTo.inputValue(), 'fahrenheit');
    await calcQuantity.fill('-1');
    assert.doesNotMatch(await calcResult.innerText(), /32\s*درجة فهرنهايت/);
    assert(await unitCalculator.evaluate((form) => form.scrollWidth <= form.clientWidth));
    await closeUnitCalculator();
    await visibleRows.first().locator('[data-select-conversion]').check();
    await owner.locator('[data-action=conversion-more]').click();
    assert.equal(await visibleRows.count(), 40);
    assert.equal(await owner.locator('[data-select-conversion]:checked').count(), 1);
    await owner.locator('#conversion-search').fill('ERP-UOM-CNV-00202');
    const formulaText = await visibleRows.locator('td:last-child bdi').innerText();
    assert.match(formulaText, /=/);
    const [formulaFile] = await Promise.all([
      owner.waitForEvent('download'),
      owner.locator('[data-action=conversion-export]').first().click(),
    ]);
    assert((await readFile(await formulaFile.path(), 'utf8')).includes(formulaText));
    await visibleRows.locator('[data-action=conversion-edit]').click();
    const calculator = owner.locator('#conversion-calculator');
    const reading = calculator.locator('#conversion-value');
    const result = calculator.locator('output bdi').first();
    assert.equal(await calculator.locator('button[type=submit]').count(), 0);
    await reading.fill('٠');
    assert.equal(await result.innerText(), '32');
    await reading.fill('١٠٠');
    assert.equal(await result.innerText(), '212');
    await calculator.locator('[data-action=conversion-swap]').click();
    assert.equal(await reading.inputValue(), '212');
    assert.equal(await result.innerText(), '100');
    await reading.fill('−٤٠');
    assert.equal(await reading.inputValue(), '-40');
    assert.equal(await result.innerText(), '-40');
    await reading.fill('-460');
    assert(await reading.evaluate((input) => input.validity.customError));
    await clearChoice('conversion-fromCode').click();
    assert.equal(await calculator.locator('output').innerText(), '');
    assert.equal(await calculator.locator('.conversion-formula').innerText(), '');
    assert(await calculator.locator('[data-action=conversion-swap]').isDisabled());
    assert.equal(await reading.inputValue(), '-460');
    assert(await reading.evaluate((input) => input.validity.valid));
    await fillFields(calculator, { fromCode: 'kelvin', toCode: 'fahrenheit', value: '٢٧٣٫١٥' });
    assert.equal(await result.innerText(), '32');
    assert(await calculator.evaluate((form) => form.scrollWidth <= form.clientWidth));
    await owner.locator('[data-action=conversion-list]').click();
    await owner.locator('#conversion-search').fill('ERP-UOM-CNV-00212');
    await visibleRows.locator('[data-action=conversion-edit]').click();
    await reading.fill('0');
    assert(await reading.evaluate((input) => input.validity.customError));
    await fillFields(calculator, { fromCode: 'kilohertz', value: '2' });
    assert.equal(await result.innerText(), '149.896229');
    await calculator.locator('[data-action=conversion-swap]').click();
    assert.equal(await result.innerText(), '2');
    await owner.locator('[data-action=conversion-list]').click();
    await owner.locator('#conversion-search').fill('ERP-UOM-CNV-00010');
    await visibleRows.locator('[data-action=conversion-edit]').click();
    assert.equal(await owner.locator('#conversion-fromCode').inputValue(), 'ellsUk');
    assert.equal(await owner.locator('#conversion-toCode').inputValue(), 'meter');
    assert.equal(await owner.locator('#conversion-value').inputValue(), '1.143');
    assert(await owner.locator('#conversion-value').evaluate((input) => input.validity.valid));
    await clearChoice('conversion-categoryCode').click();
    for (const name of ['fromCode', 'toCode']) {
      const selector = owner.locator('#conversion-' + name);
      assert.equal(await selector.inputValue(), '');
      assert(await selector.isDisabled());
      assert(await owner.locator('[data-action=unit-inline][data-value=' + name + ']').isDisabled());
    }
    t.diagnostic('حُسبت الحرارة والطول الموجي في الاتجاهين، وصُدّرت المعادلة، وظهر طول الإلّ البريطاني الصحيح.');
    await owner.locator('[data-action=conversion-list]').click();
    await owner.locator('#action-confirm [data-confirm]').click();
    await owner.locator('[data-action=conversion-clear]').click();
    const quickConversion = owner.locator('#conversion-quick');
    await owner.locator('[data-action=conversion-add]').click();
    await createFromChoice(quickConversion.locator('[name=categoryCode]'), 'رزم التغليف', '#category-inline-form');
    const bundleCategory = await (await submit(owner, '#category-inline-form', {}, 'master')).json();
    await owner.locator('#category-inline-form').waitFor({ state: 'hidden' });
    assert.equal(await quickConversion.locator('[name=categoryCode]').inputValue(), bundleCategory.code);
    async function addBundleUnit(field, name) {
      await createFromChoice(quickConversion.locator('[name=' + field + ']'), name, '#unit-inline-form');
      assert.equal(await owner.locator('#unit-inline-form [name=category]').inputValue(), bundleCategory.name);
      const unit = await (await submit(owner, '#unit-inline-form', {}, 'master')).json();
      await owner.locator('#unit-inline-form').waitFor({ state: 'hidden' });
      assert.equal(await quickConversion.locator('[name=' + field + ']').inputValue(), unit.code);
      return unit;
    }
    const bundle = await addBundleUnit('fromCode', 'رزمة ورق');
    const paperUnit = await addBundleUnit('toCode', 'ورقة');
    await quickConversion.locator('[name=value]').fill('٥٠٠');
    await quickConversion.locator('output [data-direction=forward]').filter({ hasText: /500\s*ورقة/ }).waitFor();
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
    await owner.locator('#conversion-search').fill('KGM رِطْل');
    assert.equal(await visibleRows.count(), 1);
    assert.equal(await visibleRows.locator('td:last-child bdi.num').textContent(), '2.204622622');
    await owner.locator('#conversion-search').fill('');
    await owner.locator('#conversion-from').selectOption('kg');
    await owner.locator('#conversion-to').selectOption(poundCode);
    assert.equal(await visibleRows.count(), 1);
    assert.equal(await visibleRows.locator('td:last-child bdi.num').textContent(), '2.204622622');
    await visibleRows.locator('[data-action=conversion-edit]').click();
    assert.match(await conversionForm.locator('[data-direction=forward]').innerText(), /≈\s*2\.204622621848775807/);
    assert.match(await conversionForm.locator('[data-direction=reverse]').innerText(), /=\s*0\.45359237/);
    await openUnitCalculator();
    assert.equal(await calcFrom.inputValue(), 'kg');
    assert.equal(await calcTo.inputValue(), poundCode);
    await calcQuantity.fill('١٠٠٠');
    assert.match(await calcResult.innerText(), /2204\.62262/);
    await unitCalculator.locator('#calculator-swap').click();
    assert.equal(await calcFrom.inputValue(), poundCode);
    assert.equal(await calcTo.inputValue(), 'kg');
    assert.match(await calcResult.innerText(), /453\.59237\s*كجم/);
    assert(await unitCalculator.evaluate((form) => form.scrollWidth <= form.clientWidth));
    await closeUnitCalculator();
    await owner.locator('[data-action=conversion-list]').click();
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
    await openUnitCalculator();
    assert.equal(await calcFrom.inputValue(), mg.code);
    await calcTo.selectOption('gram');
    await calcQuantity.fill('2500');
    assert.match(await calcResult.innerText(), /2\.5\s*جرام/);
    await closeUnitCalculator();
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
    await openUnitCalculator();
    await calculate(mg.code, 'gram', '2500', /(?<![\d.])5\s*جرام/);
    await submit(conversionPage, '#conversion-form', { value: '0.001' }, 'master');
    await oldEditor.waitForElementState('hidden');
    await conversionPage.close();
    assert.equal(await calcQuantity.inputValue(), '2500');
    assert.match(await calcResult.innerText(), /(?<![\d.])5\s*جرام/);
    await closeUnitCalculator();
    assert.equal(await itemFactor.inputValue(), '0.002');
    assert.equal(await editor.locator('[name=code]').inputValue(), customPowder.code);
    t.diagnostic('استخدمت الحاسبة معامل الوحدة العام ثم معامل مسودة الصنف دون فقد التعديلات عند إغلاقها.');
    t.diagnostic('تحدّث اقتراح المعامل في مسودة الصنف من تبويب آخر، واحتفظت المسودة بالمعامل عند تعديله يدويًا.');
    await submit(owner, '#item-form', {}, 'master');
    await owner.waitForURL(origin + '/items?code=' + customPowder.code + '#uom');
    await editor.locator('button[type=submit]:enabled').waitFor();
    assert.equal(await itemFactor.inputValue(), '0.002');

    await nav(owner, 'inventory');
    const milligrams = { uom: mg.name, qty: '2500', price: '0.01', party: 'المورد' };
    await recordStock('purchase', powder.code, { ...milligrams, ref: 'BUY-GLOBAL' }, 'جرام', '2.5 جرام', '25.00');
    await recordStock('purchase', customPowder.code, { ...milligrams, ref: 'BUY-CUSTOM' }, 'جرام', '5 جرام', '25.00');
    const afterPurchases = await (await owner.request.get(origin + '/api/state?month=' + assetMonth)).json();
    assert.equal(afterPurchases.inventory.find((row) => row.code === powder.code).qty, 2500);
    assert.equal(afterPurchases.inventory.find((row) => row.code === customPowder.code).qty, 5000);
    assert.equal(Number(afterPurchases.unitConversions.find((row) => row.code === conversion.code).value), 0.001);
    t.diagnostic('حُسب رصيد الصنف الأول بالمعامل العام دون إضافة صف، وطُبق المعامل اليدوي على الصنف الثاني وحده.');

    await nav(owner, 'items');
    await owner.locator('.item-add summary').click();
    await owner.locator('.item-add [data-action=item-full]').click();
    const temperature = { code: 'THERM-01', name: 'اختبار الحرارة', group: 'other', unit: 'درجة فهرنهايت', standardRate: '10' };
    await fillFields(editor, temperature);
    await editor.locator('[data-action=item-tab][data-value=uom]').click();
    await editor.locator('[data-action=item-add-unit]').click();
    await editor.locator('[name=altUnit]').fill('درجة مئوية');
    assert(await itemFactor.isDisabled());
    assert.match(await editor.locator('.item-equivalent').innerText(), /°F = °C/);
    const thermalItem = await (await submit(owner, '#item-form', {}, 'master')).json();
    assert.deepEqual(thermalItem.uoms, [{ unit: 'درجة مئوية', formula: 'celsius:fahrenheit' }]);
    await owner.waitForURL(origin + '/items?code=' + temperature.code + '#uom');
    await editor.locator('button[type=submit]:enabled').waitFor();
    await nav(owner, 'inventory');
    await recordStock('purchase', temperature.code, {
      uom: 'درجة مئوية', ref: 'BUY-TEMP', qty: '40', price: '2', party: 'المورد',
    }, temperature.unit, '104 درجة فهرنهايت', '80.00');
    await recordStock('sale', temperature.code, {
      uom: 'درجة مئوية', ref: 'SELL-TEMP', qty: '20', party: 'العميل',
    }, temperature.unit, '68 درجة فهرنهايت', '680.00');
    assert.match(await exportCsv('moves'), /"20","درجة مئوية","°F = °C × 9\/5 \+ 32","68","درجة فهرنهايت","-68","36"/);
    t.diagnostic('حُفظت معادلة الحرارة في الصنف وطبّقت حسب الكمية في الشراء والبيع والتكلفة والتصدير.');

    await nav(owner, 'items');
    await addItem.click();
    const fabric = { code: 'CLOTH-01', name: 'قماش اختبار', group: 'other', unit: 'إل بريطاني' };
    await submit(owner, '#master-form', fabric, 'master');
    await itemName(fabric.name).waitFor();
    await nav(owner, 'inventory');
    await recordStock('purchase', fabric.code, {
      uom: 'متر', ref: 'BUY-ELL', qty: '1.143', price: '10', party: 'المورد',
    }, fabric.unit, '1 إل بريطاني', '11.43');
    assert.match(await exportCsv('moves'), /"1.143","متر","ell = m \/ 1.143","1","إل بريطاني"/);
    await recordStock('purchase', 'F01', {
      uom: 'رطل', ref: 'BUY-LB', qty: '1000', price: '0.25', party: 'المورد',
    }, 'كجم', '453.592 كجم', '250.00');
    const poundCsv = await exportCsv('moves');
    assert.match(poundCsv, /"1000","رطل","0.45359237","453.592","كجم".*"45359237\/100000000"/);
    t.diagnostic('تطابقت المعاينة والكمية المحفوظة والنسبة الدقيقة في تصدير شراء العلف بالرطل.');

    await owner.locator('.workspace [data-action=event][data-value=purchase]').click();
    const draftPurchase = { ref: 'UNPOSTED-LINK', qty: '7', party: 'مورد مستلزمات المزرعة' };
    await fillFields(stockForm, draftPurchase);
    await createFromChoice(stockForm.locator('[name=item]'), 'صنف جديد من فاتورة الشراء', '#linked-master-form');
    const itemGroup = owner.locator('#linked-master-form [name=group]');
    await createFromChoice(itemGroup, 'مستلزمات الصيانة', '#group-inline-form');
    const parentPicker = owner.locator('#group-inline-form [name=parent]');
    await createFromChoice(parentPicker, 'أدوات المزرعة', '#group-parent-form');
    const newParent = await (await submit(owner, '#group-parent-form', {}, 'master')).json();
    await owner.locator('#group-parent-form').waitFor({ state: 'hidden' });
    assert.equal(newParent.isGroup, true);
    assert.equal(await parentPicker.inputValue(), newParent.code);
    const subgroup = await (await submit(owner, '#group-inline-form', {}, 'master')).json();
    await owner.locator('#group-inline-form').waitFor({ state: 'hidden' });
    assert.equal(await itemGroup.inputValue(), subgroup.code);
    const itemLink = await (await submit(owner, '#linked-master-form', { code: 'LINKED-01' }, 'master')).json();
    await owner.locator('#linked-master-form').waitFor({ state: 'hidden' });
    assert.equal(await stockForm.locator('[name=item]').inputValue(), itemLink.code);
    assert.equal(await stockForm.locator('[name=uom]').inputValue(), itemLink.unit);
    for (const [field, value] of Object.entries(draftPurchase))
      assert.equal(await stockForm.locator('[name="' + field + '"]').inputValue(), value);
    await stockForm.locator('[name=price]').fill('45');
    const purchaseCard = await hoverPreview(stockForm.locator('[name=item]'));
    const linkedEditor = await followRecord('f-item', purchaseCard.locator('[data-preview-open]'));
    assert(await purchaseCard.isHidden());
    assert.equal(await linkedEditor.locator('#item-form [name=code]').inputValue(), itemLink.code);
    assert.equal(await recordArrow('f-group', linkedEditor).getAttribute('href'),
      '/item-groups?code=' + encodeURIComponent(subgroup.code));
    await submit(linkedEditor, '#item-form', { name: 'صنف معدّل من سهم الشراء' }, 'master');
    await owner.waitForFunction(() =>
      document.querySelector('#event-form [name=item]')?.selectedOptions[0]?.text.includes('صنف معدّل من سهم الشراء'));
    await linkedEditor.close();
    await recordArrow('f-location').click();
    await submit(owner, '.record-overlay #input-text-form', { name: 'المستودع بعد التعديل' }, 'input-text');
    await owner.waitForFunction(() =>
      document.querySelector('#event-form [name=location]')?.selectedOptions[0]?.text.includes('المستودع بعد التعديل'));
    for (const [field, value] of Object.entries({ ...draftPurchase, price: '45', item: itemLink.code }))
      assert.equal(await stockForm.locator('[name="' + field + '"]').inputValue(), value);
    await stockForm.locator('[name=item]').selectOption('F01');
    const newPack = 'عبوة علف 25 كجم';
    await createFromChoice(stockForm.locator('[name=uom]'), newPack, '#unit-inline-form');
    await submit(owner, '#unit-inline-form', { linkedFactor: '٢٥' }, 'master');
    await owner.locator('#unit-inline-form').waitFor({ state: 'hidden' });
    assert.equal(await stockForm.locator('[name=uom]').inputValue(), newPack);
    assert.match(await preview.innerText(), /175\s*كجم/);
    await clearChoice('f-uom').click();
    assert.equal(await stockForm.locator('[name=uom]').inputValue(), '');
    assert(await stockForm.locator('[name=uom]').evaluate((el) => el.validity.valueMissing));
    assert(await preview.isHidden());
    await owner.keyboard.type('KGM');
    await owner.keyboard.press('Enter');
    assert.equal(await stockForm.locator('[name=uom]').inputValue(), 'كجم');
    await clearChoice('f-item').click();
    assert.equal(await stockForm.locator('[name=item]').inputValue(), '');
    assert.equal(await stockForm.locator('[name=uom]').inputValue(), '');
    assert.equal(await stockForm.locator('[name=qty]').inputValue(), draftPurchase.qty);
    assert.equal(await stockForm.locator('[name=party]').inputValue(), draftPurchase.party);
    assert.equal(await stockForm.locator('[name=item] option[value=F01]').count(), 1);
    t.diagnostic('أزيل الاختيار من الحقل وبقي الصنف في القائمة، وحُفظت الكمية وبيانات المورد في المسودة.');
    await owner.locator('#dialog .dialog-head [data-action=close-dialog]').click();
    t.diagnostic('أضيف الصنف من قائمة الشراء دون ترحيل الفاتورة، وظهرت معاينة وحدة جديدة بمعامل عام.');

    await nav(owner, 'units');
    await openUnitCalculator();
    await calcFrom.selectOption('kg');
    await calcQuantity.fill('40');
    await createFromChoice(calcTo, 'عبوة 8 كجم', '#unit-inline-form');
    await submit(owner, '#unit-inline-form', { linkedFactor: '٨' }, 'master');
    await owner.locator('#unit-inline-form').waitFor({ state: 'hidden' });
    assert.match(await calcResult.innerText(), /5\s*عبوة 8 كجم/);
    await unitCalculator.locator('#calculator-swap').click();
    assert.match(await calcResult.innerText(), /320\s*كجم/);
    await closeUnitCalculator();
    t.diagnostic('ارتبطت الوحدة الجديدة بالحاسبة وحُسب التحويل بالاتجاهين دون إعادة الفتح.');

    await nav(owner, 'items');
    await owner.locator('.item-add summary').click();
    await owner.locator('.item-add [data-action=item-full]').click();
    await fillFields(editor, { code: 'UNIT-LINK', name: 'صنف بوحدة شراء خاصة', group: 'other', unit: 'كجم' });
    const itemTab = (key) => editor.locator('[data-action=item-tab][data-value=' + key + ']').click();
    await itemTab('sales');
    await editor.locator('[name=salesUom]').selectOption('جرام');
    await itemTab('details');
    const baseField = editor.locator('[name=unit]');
    await baseField.click();
    await baseField.fill('وحدة للبحث فقط');
    await baseField.press('Escape');
    assert.equal(await baseField.inputValue(), 'كجم');
    assert.equal(await editor.locator('[name=salesUom]').inputValue(), 'جرام');
    await itemTab('purchasing');
    const purchaseUnit = editor.locator('[name=purchaseUom]');
    await purchaseUnit.click();
    await choiceSearch.fill('كيس خاص');
    await advancedButton.click();
    await advanced.locator('[data-advanced-create]').click();
    assert.equal(await owner.locator('#unit-inline-form [name=name]').inputValue(), 'كيس خاص');
    await submit(owner, '#unit-inline-form', {}, 'master');
    await editor.locator('[name=factor]').waitFor();
    assert.equal(await purchaseUnit.inputValue(), 'كيس خاص');
    assert.equal(await editor.locator('[name=factor]').inputValue(), '');
    const linkedItem = await (await submit(owner, '#item-form', { factor: '12' }, 'master')).json();
    assert.equal(linkedItem.purchaseUom, 'كيس خاص');
    assert.equal(linkedItem.salesUom, 'جرام');
    assert.equal(linkedItem.uoms[0].factor, '12');
    t.diagnostic('بقيت وحدة البيع بعد إلغاء البحث، وطلبت وحدة الشراء الجديدة معاملًا خاصًا بالصنف.');

    await editor.locator('button[type=submit]:enabled').waitFor();
    assert.equal(await owner.locator('#mode').count(), 0);
    await owner.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    await nav(owner, 'units');
    await owner.locator('[data-action=unit-more]').click();
    const unitLinks = owner.locator('#item-results a[data-action=unit-edit]');
    assert.equal(await unitLinks.count(), 40);
    assert.equal(new URL(await unitLinks.last().getAttribute('href'), origin).searchParams.get('mode'), null);
    await nav(owner, 'items');
    checkRoute(owner, '/items', { mode: null });
    await owner.locator('#item-code').fill('F01');
    const filteredItem = owner.locator('#item-results a[data-action=item-edit][data-value=F01]');
    const filteredHref = new URL(await filteredItem.getAttribute('href'), origin);
    assert.equal(filteredHref.searchParams.get('mode'), null);
    assert.equal(filteredHref.hash, '#details');
    await addItem.click();
    const unitPage = await followRecord('f-unit');
    await unitPage.locator('#unit-form').waitFor();
    assert.equal(new URL(unitPage.url()).searchParams.has('mode'), false);
    await unitPage.close();
    t.diagnostic('فتح السهم وحدة الصنف وبقيت مسودات المشتريات عند تعديل السجلات المرتبطة.');

    await transact(async ({ manager }) => {
      const entry = await manager
        .getRepository('events')
        .findOneByOrFail({ tenant_id: tenant, mode: 'live', ref });
      assert.equal(entry.type, 'capital');
      assert.equal(await manager.getRepository('events').countBy({ tenant_id: tenant, mode: 'live', ref: draftPurchase.ref }), 0);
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
