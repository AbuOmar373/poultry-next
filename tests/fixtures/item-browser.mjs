import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { chromiumPath } from '../../lib/renewal-export.mjs';
import { isolate } from './isolate.mjs';
import { localMailbox } from './smtp.mjs';

export function itemBrowserTest(title, tenant, run, options = {}) {
  test(title, { timeout: options.timeout ?? 90000 }, t => withItemBrowser(t, tenant, run, options));
}

async function withItemBrowser(t, tenant, run, { mockShipping, mockMailbox, mockFrappe }) {
  await isolate(t);
  let mailbox;
  if (mockMailbox) {
    for (const name of ['SMTP_USER','SMTP_PASS','SMTP_HOST','SMTP_PORT','SMTP_FROM','SMTP_SECURE']) {
      const previous=process.env[name];
      delete process.env[name];
      t.after(()=>{ if (previous===undefined) delete process.env[name]; else process.env[name]=previous; });
    }
    mailbox=await localMailbox(t);
  }
  const env = { ...process.env, DATABASE_URL: process.env.DATABASE_URL ?? '', FARM_PUBLIC_ORIGIN: '',
    FARM_BANK_ACCOUNT_KEY: randomBytes(32).toString('base64'),
    FARM_SECURE_COOKIE: '0', NEXT_TELEMETRY_DISABLED: '1' };
  delete env.FARM_TEST_POSTGRES;
  delete env.FARM_BANK_CONNECTIONS;
  delete env.FARM_ZATCA_UNITS;
  delete env.FARM_SHIPPING_CONNECTIONS;
  delete env.FARM_PAYROLL_CONNECTIONS;
  delete env.FARM_SHIPPING_KEY;
  delete env.FARM_ROUTING_OSRM_URL;
  if (mockShipping) {
    env.FARM_SHIPPING_KEY = randomBytes(32).toString('base64');
    if (mockShipping!=='settings') env.FARM_SHIPPING_CONNECTIONS = JSON.stringify([{
      tenant, mode:'live', provider:'easypost', environment:'test', apiKey:'EZTK-local-fixture-only',
      autoTracking:mockShipping==='automatic',
      from:{name:'Farm',street1:'1 First Rd',city:'Los Angeles',state:'CA',zip:'90001',country:'US',phone:'+12135550100'},
    }]);
    env.NODE_OPTIONS = '--import=' + new URL('./mock-shipping.mjs',import.meta.url).href;
  }
  if (mockFrappe) {
    env.FARM_FRAPPE_KEY=randomBytes(32).toString('base64');
    env.FARM_FRAPPE_ORIGINS='http://127.0.0.1:8080';
    env.NODE_OPTIONS='--import='+new URL('./mock-frappe.mjs',import.meta.url).href;
  }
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
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.origin === origin && url.pathname.startsWith('/api/') && url.searchParams.has('mode'))
        errors.push('Unexpected mode parameter on ' + url.pathname);
    });
    const post = async (path, data) => {
      const response = await page.request.post(origin + '/api/' + path, { headers: { Origin: origin }, data });
      if (!response.ok()) assert.fail(path + ' ' + response.status() + ' ' + await response.text());
    };
    const submit = async (form, path) => {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/' + path),
        form.locator('button[type=submit]').click(),
      ]);
      if (!response.ok()) assert.fail(path + ' ' + response.status() + ' ' + await response.text());
      await form.waitFor({ state: 'hidden' });
      return response.request().postDataJSON();
    };
    await post('register', { tenant, username: 'owner', password: 'Temporary-owner-123',
      name: 'المالك', farmName: 'المزرعة', email: tenant + '@example.test' });
    await run({ page, origin, post, submit, mailbox });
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
}
