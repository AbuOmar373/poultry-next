import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { chromiumPath } from '../lib/renewal-export.mjs';
import { isolate } from './fixtures/isolate.mjs';

test('وحدة الأصناف الجديدة في الإضافة السريعة والكاملة ومن فاتورة الشراء مع استثناء الأعلاف', { timeout: 90000 }, async t => {
  await isolate(t);
  const env = { ...process.env, DATABASE_URL: process.env.DATABASE_URL ?? '', FARM_PUBLIC_ORIGIN: '',
    FARM_SECURE_COOKIE: '0', NEXT_TELEMETRY_DISABLED: '1' };
  delete env.FARM_TEST_POSTGRES;
  delete env.FARM_BANK_CONNECTIONS;
  delete env.FARM_ZATCA_UNITS;
  const server = spawn(process.execPath, ['backend/dist/main.js', '--port', '0'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  let browser;
  try {
    let origin;
    for await (const line of createInterface({ input: server.stdout })) {
      origin = line.match(/http:\/\/127\.0\.0\.1:[1-9]\d*/)?.[0];
      if (origin) break;
    }
    assert(origin);
    browser = await chromium.launch({ headless: true, executablePath: await chromiumPath() });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const post = async (path, data) => {
      const response = await page.request.post(origin + '/api/' + path, { headers: { Origin: origin }, data });
      assert(response.ok(), path + ' ' + response.status());
      return response.json();
    };
    await post('register', { tenant: 'unit-browser', username: 'owner', password: 'Temporary-owner-123',
      name: 'المالك', farmName: 'المزرعة', email: 'unit-owner@example.test' });
    const none = await post('master', { kind: 'unit', value: { name: 'بدون', wholeUnit: true } });
    const visit = path => page.goto(origin + path, { waitUntil: 'domcontentloaded' });
    const quick = page.locator('#master-form');
    const full = page.locator('#item-form');
    const unit = form => form.locator('[name=unit]');
    const group = (form, value) => form.locator('[name=group]').selectOption(value);
    await visit('/items');
    await page.locator('.workspace [data-action=master][data-value=item]').click();
    assert.equal(await unit(quick).inputValue(), 'بدون');
    await group(quick, 'feed');
    assert.equal(await unit(quick).inputValue(), 'كجم');
    assert(!await unit(quick).isEditable());
    await group(quick, 'other');
    assert.equal(await unit(quick).inputValue(), 'بدون');
    await group(quick, 'feed');
    await quick.locator('[data-action=item-full]').click();
    assert.equal(await unit(full).inputValue(), 'كجم');
    await group(full, 'other');
    assert.equal(await unit(full).inputValue(), 'بدون');
    await unit(full).fill('جرام');
    await group(full, 'feed');
    assert.equal(await unit(full).inputValue(), 'كجم');
    await group(full, 'other');
    assert.equal(await unit(full).inputValue(), 'جرام');
    await full.locator('[name=code]').fill('TEST-GRAM');
    await full.locator('button[type=submit]').click();
    await page.locator('#item-form[data-original=TEST-GRAM]').waitFor();

    const checkbox = page.locator('#unit-form [name=defaultForItems]');
    await visit('/units?code=' + encodeURIComponent(none.code));
    assert(await checkbox.isChecked());
    const enabled = page.locator('#unit-form [name=enabled]');
    await enabled.uncheck();
    assert(await checkbox.isDisabled());
    assert(!await checkbox.isChecked());
    await enabled.check();
    assert(await checkbox.isChecked());
    await visit('/units?code=each');
    await checkbox.check();
    await page.locator('#unit-form button[type=submit]').click();
    await page.locator('#unit-form:not([data-dirty]) button[type=submit]:enabled').waitFor();
    await visit('/units');
    await page.locator('#unit-search').fill('حبة');
    const defaultRow = page.locator('#item-results tr').filter({ hasText: 'افتراضية للأصناف' });
    assert.equal(await defaultRow.locator('[data-action=unit-edit]').getAttribute('data-value'), 'each');
    await visit('/items?new=1');
    assert.equal(await unit(full).inputValue(), 'حبة');
    await visit('/items?code=TEST-GRAM');
    assert.equal(await unit(full).inputValue(), 'جرام');

    await visit('/inventory');
    await page.locator('.workspace [data-action=event][data-value=purchase]').click();
    await page.locator('#event-form [name=item]').click();
    await page.locator('#choice-search').fill('صنف مضاف من الشراء');
    await page.locator('#choice-popup [data-choice-create]').click();
    assert.equal(await unit(page.locator('#linked-master-form')).inputValue(), 'حبة');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    if (server.exitCode === null && !server.signalCode) {
      const exited = once(server, 'exit');
      server.kill();
      const force = setTimeout(() => server.kill('SIGKILL'), 4000);
      await exited;
      clearTimeout(force);
    }
  }
});
