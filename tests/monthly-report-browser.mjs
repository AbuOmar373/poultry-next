import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { chromiumPath } from '../lib/renewal-export.mjs';
import { isolate } from './fixtures/isolate.mjs';
import { loadReferenceFarm } from './fixtures/reference-farm.mjs';

test('معاينة يناير وإقفاله وتنزيل PDF ومراجعة إصداراته بعد إعادة الفتح', { timeout: 150000 }, async t => {
  const transact = await isolate(t);
  const env = {
    ...process.env, DATABASE_URL: process.env.DATABASE_URL ?? '', FARM_PUBLIC_ORIGIN: '',
    FARM_SECURE_COOKIE: '0', NEXT_TELEMETRY_DISABLED: '1',
  };
  delete env.FARM_TEST_POSTGRES;
  delete env.FARM_BANK_CONNECTIONS;
  delete env.FARM_ZATCA_UNITS;
  const server = spawn(process.execPath, ['backend/dist/main.js', '--port', '0'], {
    env, stdio: ['ignore', 'pipe', 'inherit'],
  });
  let browser;
  try {
    let origin;
    for await (const line of createInterface({ input: server.stdout })) {
      origin = line.match(/http:\/\/127\.0\.0\.1:[1-9]\d*/)?.[0];
      if (origin) break;
    }
    assert(origin, 'تعذّر تشغيل خادم الاختبار');
    browser = await chromium.launch({ executablePath: await chromiumPath(), headless: true });
    const errors = [];
    async function openPage() {
      const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, locale: 'ar-SA' });
      page.setDefaultTimeout(25000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('response', r => {
        if (!r.ok() && new URL(r.url()).pathname.startsWith('/api/')) errors.push(r.url() + ' ' + r.status());
      });
      return page;
    }
    const page = await openPage();
    const post = async (path, data, target = page) => {
      const response = await target.request.post(origin + '/api/' + path, { headers: { Origin: origin }, data });
      assert(response.ok(), path + ' ' + response.status());
    };
    await post('setup', { username: 'owner', name: 'المالك', password: 'Temporary-owner-123' });
    await loadReferenceFarm();
    await page.goto(origin + '/reports?month=2026-01&tab=close', { waitUntil: 'domcontentloaded' });
    assert.equal(await page.locator('#mode').count(), 0);
    assert.equal(await page.locator('#month').inputValue(), '2026-01');

    const action = version => page.locator(`[data-action=monthly-view][data-value="${version}"]:visible`).first();
    async function view(version, status, balance) {
      await action(version).click();
      const viewer = page.locator('#dialog[open] iframe.monthly-viewer');
      const document = viewer.contentFrame().locator('html[dir=rtl]');
      await document.getByText('الملخص التنفيذي', { exact: true }).waitFor();
      assert.equal(await viewer.getAttribute('sandbox'), '');
      const weights = await document.evaluate(async el => {
        const fonts = await el.ownerDocument.fonts.ready;
        return [...fonts].filter(face => face.status === 'loaded' && face.family.includes('IBM Plex Sans Arabic'))
          .map(face => face.weight).sort();
      });
      assert.deepEqual(weights, ['400', '700']);
      assert(await document.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      const body = await document.innerText();
      assert.match(body, status);
      assert.ok(body.includes(balance));
      assert.match(body, /13,048\.55/);
      assert.match(body, /غير منطبقة/);
      await page.locator('#dialog .dialog-head [data-action=close-dialog]').click();
    }
    async function approve(version) {
      await page.locator('#closeConfirm').check();
      page.once('dialog', dialog => dialog.accept());
      const [response] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === '/api/close'),
        page.locator('[data-action=close-period]').click(),
      ]);
      assert.equal(new URL(response.url()).searchParams.get('mode'), null);
      assert.partialDeepStrictEqual(await response.json(), {
        closedThrough: '2026-01-31', report: { status: 'current', version, pdfStatus: 'ready' },
      });
      await page.locator('.monthly-edition [role=status]').filter({ hasText: /تم إقفال الفترة.+PDF جاهز/ }).waitFor();
      await action(version).waitFor();
      assert.equal(new URL(await action(version).getAttribute('href'), origin).searchParams.has('mode'), false);
    }
    async function download(link) {
      const url = new URL(await link.getAttribute('href'), origin);
      assert.equal(url.searchParams.has('mode'), false);
      const [file] = await Promise.all([link.page().waitForEvent('download'), link.click()]);
      assert.equal(file.suggestedFilename(), `bayyad-2026-01-v${url.searchParams.get('version')}.pdf`);
      const data = await readFile(await file.path());
      assert.equal(data.subarray(0, 5).toString(), '%PDF-');
      return data;
    }
    await view('', /مسودة/, '84,400.00');
    await approve(1);
    await view(1, /المعتمد حاليًا/, '84,400.00');
    const oldPdf = await download(page.locator('a.monthly-download[download]:visible').first());

    await page.locator('[data-action=reopen]').click();
    await page.locator('#reopen-form [name=reason]').fill('تصحيح التمويل');
    await page.locator('#reopen-form button[type=submit]').click();
    await action('').waitFor();
    await view(1, /أُعيد فتح الفترة/, '84,400.00');
    await post('event', { event: { type: 'capital', ref: 'FIX', date: '2026-01-31', amount: 5 } });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await view('', /مسودة/, '84,405.00');
    await approve(2);
    await page.setViewportSize({ width: 390, height: 844 });
    await view(2, /المعتمد حاليًا/, '84,405.00');
    const archive = page.locator('details.monthly-history');
    if (!(await archive.evaluate(el => el.open))) await archive.locator('summary').click();
    await view(1, /استُبدلت/, '84,400.00');
    assert.deepEqual(await download(archive.locator('a.monthly-download[download]').last()), oldPdf);

    // A separate pre-upgrade dataset can reconstruct January without
    // triggering a new close or attributing that approval to today's owner.
    const historical = await openPage();
    await post('register', { tenant: 'archive-browser', username: 'archiveowner', name: 'المالك',
      email: 'archive@example.test', password: 'Temporary-owner-123', farmName: 'مزرعة قائمة' }, historical);
    await post('settings', { name: 'مزرعة قائمة', start: '2026-01-01' }, historical);
    await post('event', { event: { type: 'capital', ref: 'OPEN', date: '2026-01-01', amount: 100 } }, historical);
    await transact(db => db.prepare(
      "UPDATE datasets SET closed_through='2026-01-31' WHERE tenant_id='archive-browser' AND mode='live'",
    ).run());
    await historical.goto(origin + '/reports?month=2026-01&tab=close', { waitUntil: 'domcontentloaded' });
    await historical.locator('[data-action=monthly-reconstruct]').click();
    const edition = historical.locator('[data-action=monthly-view][data-value="1"]:visible').first();
    const link = await edition.getAttribute('href');
    const response = await historical.request.get(new URL(link, origin).href);
    assert.match(response.headers()['content-type'], /text\/html/);
    assert.match(response.headers()['cache-control'], /no-store/);
    const html = await response.text();
    assert.match(html, /أُعيد تكوين هذا التقرير/);
    assert.match(html, /غير محفوظ/);
    assert.doesNotMatch(html, /اعتمد الإقفال|84,400\.00/);
    assert.notDeepEqual(await download(historical.locator('a.monthly-download[download]')), oldPdf);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    if (server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit');
      server.kill();
      const force = setTimeout(() => server.kill('SIGKILL'), 8000);
      await exited;
      clearTimeout(force);
    }
  }
});
