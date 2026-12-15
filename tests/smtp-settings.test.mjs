import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { localMailbox } from './fixtures/smtp.mjs';

function clearMail() {
  for (const key of Object.keys(process.env)) if (key.startsWith('SMTP_')) delete process.env[key];
}

test('إعداد خادم بريد النظام واختبار الإرسال وتفعيل الاستعادة', { timeout: 30000 }, async (t) => {
  clearMail();
  process.env.FARM_SMTP_KEY = randomBytes(32).toString('base64');
  process.env.FARM_SMTP_ALLOW_LOCAL = '1';
  const transact = await isolate(t);
  // isolate() supplies a temporary data directory only in SQLite mode.
  if (process.env.FARM_TEST_POSTGRES) {
    const dir = mkdtempSync(path.join(tmpdir(), 'poultry-mail-'));
    process.env.FARM_DATA_DIR = dir;
    t.after(() => rmSync(dir, { recursive: true, force: true }));
  }
  const { issueAdminSetup } = await import('../lib/admin-auth.mjs');
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const auth = { user: 'sender@example.test', password: randomBytes(32).toString('hex') };
  const recipient = 'review@example.test';
  const email = 'owner@example.test';

  async function request(endpoint, cookie, body, status = 200, source = origin) {
    const deferred = [];
    const response = await handle(
      new Request(origin + '/api/' + endpoint, {
        method: body ? 'POST' : 'GET',
        headers: { Cookie: cookie, Origin: source, 'Content-Type': 'application/json', 'X-Farm-Language': 'en' },
        body: JSON.stringify(body),
      }),
      (job) => deferred.push(job),
    );
    for (const job of deferred) await job();
    const data = await response.json();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.ok(!JSON.stringify(data).includes(auth.password));
    if (data.settings) {
      assert.ok(!Object.hasOwn(data.settings, 'password'));
      assert.ok(!Object.hasOwn(data.settings, 'pass'));
    }
    assert.equal(response.status, status, endpoint + ' ' + response.status + ' ' + (data.error || ''));
    return { data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }

  const farm = {
    tenant: 'mail-farm',
    farmName: 'Mail farm',
    email,
    name: 'Owner',
    username: 'owner',
    password: 'Owner-example-123',
  };
  const { cookie: owner } = await request('register', '', farm, 201);
  const setup = {
    username: 'operator',
    password: 'Admin-example-123',
    code: await transact(issueAdminSetup),
  };
  const { cookie: admin } = await request('admin/setup', '', setup, 201);
  const get = async () => (await request('admin/smtp', admin)).data.settings;
  const save = async (body, status) => (await request('admin/smtp', admin, body, status)).data.settings;
  const send = async (body, status) =>
    (await request('admin/smtp/test', admin, { recipient, ...body }, status)).data;
  const forgot = (status) => request('forgot-password', '', { email }, status);

  await t.test('تفصل صلاحيات البريد عن مالك المزرعة وترفض الكتابة من مصدر آخر', async () => {
    for (const cookie of ['', owner]) {
      await request('admin/smtp', cookie, undefined, 401);
      await request('admin/smtp', cookie, {}, 401);
      await request('admin/smtp/test', cookie, {}, 401);
    }
    for (const endpoint of ['admin/smtp', 'admin/smtp/test'])
      await request(endpoint, admin, {}, 403, 'https://example.invalid');
    const empty = await get();
    assert.equal(empty.source, 'none');
    assert.equal(empty.enabled, false);
    assert.equal(empty.hasPassword, false);
    await forgot(503);
  });

  // The only mail server used here listens on a random loopback port.
  const inbox = await localMailbox(t, auth);
  const defaults = await get();
  const draft = {
    version: defaults.version,
    host: '127.0.0.1',
    port: Number(process.env.SMTP_PORT),
    secure: false,
    from: 'accounts@example.test',
    enabled: false,
    ...auth,
  };
  await t.test('تظهر تهيئة البيئة دون كلمة المرور عند غياب إعدادات محفوظة', () => {
    assert.equal(defaults.source, 'environment');
    assert.equal(defaults.enabled, true);
    assert.equal(defaults.hasPassword, true);
    assert.equal(defaults.host, draft.host);
    assert.equal(defaults.port, draft.port);
    assert.equal(defaults.from, process.env.SMTP_FROM);
    assert.equal(defaults.user, auth.user);
  });

  await t.test('يرفض عنوانًا أو منفذًا غير صالح أو أكثر من مستلم دون إرسال', async () => {
    for (const invalid of [
      { port: 0 },
      { port: 65536 },
      { port: 1.5 },
      { host: '' },
      { host: 'smtp://127.0.0.1' },
      { host: '127.0.0.1\ninvalid' },
      { from: 'invalid' },
      { from: email + '\r\nBcc: ' + recipient },
      { secure: 'false' },
      { enabled: 'true' },
      { user: '' },
    ])
      await save({ ...draft, ...invalid }, 400);
    for (const address of ['', 'invalid', recipient + ',' + email, recipient + '\r\nBcc: ' + email])
      await send({ ...draft, recipient: address }, 400);
    assert.equal(inbox.length, 0);
    assert.deepEqual(await get(), defaults);
  });

  await t.test('الاختبار يستخدم بيانات المسودة دون حفظها ويكشف فشل المصادقة', async () => {
    const denied = await send({ ...draft, password: 'incorrect' }, 502);
    assert.ok(denied.error && !denied.error.includes('incorrect'));
    assert.equal(inbox.length, 0);
    assert.equal((await send(draft)).ok, true);
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].sender, draft.from);
    assert.equal(inbox[0].recipient, recipient);
    assert.ok(inbox[0].text && !inbox[0].code && !inbox[0].text.includes(auth.password));
    assert.deepEqual(await get(), defaults);
  });

  const saved = await save(draft);
  const keep = { ...draft, version: saved.version, password: '' };
  await t.test('يحفظ إعدادات معطلة ومشفرة وبأولوية على إعدادات البيئة', async () => {
    assert.equal(saved.source, 'database');
    assert.equal(saved.hasPassword, true);
    assert.equal(saved.enabled, false);
    assert.ok(saved.version > draft.version);
    assert.deepEqual(await get(), saved);
    const row = await transact((db) => db.prepare('SELECT * FROM smtp_settings').get(), false);
    assert.ok(row);
    assert.ok(row.password_cipher && !JSON.stringify(saved).includes(row.password_cipher));
    assert.ok(!JSON.stringify(row).includes(auth.password));
    assert.ok(!JSON.stringify(row).includes(process.env.FARM_SMTP_KEY));
    await forgot(503);
    assert.equal(inbox.length, 1);
    clearMail();
    assert.deepEqual(await get(), saved);
  });

  await t.test('لا يرسل للخادم المحلي دون تصريح صريح ولا يعيد كلمة المرور عند تغيّر المفتاح', async () => {
    const key = process.env.FARM_SMTP_KEY;
    try {
      delete process.env.FARM_SMTP_ALLOW_LOCAL;
      await send(keep, 400);
      process.env.FARM_SMTP_ALLOW_LOCAL = '1';
      process.env.FARM_SMTP_KEY = randomBytes(32).toString('base64');
      await send(keep, 400);
      await save(keep, 400);
      assert.deepEqual(await get(), saved);
      assert.equal(inbox.length, 1);
    } finally {
      process.env.FARM_SMTP_ALLOW_LOCAL = '1';
      process.env.FARM_SMTP_KEY = key;
    }
  });

  await t.test('ترفض الإعدادات القديمة ولا تُستخدم كلمة المرور المحفوظة مع وجهة أخرى', async () => {
    await save(draft, 409);
    await send(draft, 409);
    for (const change of [
      { user: 'new' },
      { host: 'localhost' },
      { port: draft.port === 465 ? 587 : 465 },
      { secure: true },
    ])
      await save({ ...keep, ...change }, 400);
    await send({ ...keep, user: 'new' }, 400);
    assert.equal(inbox.length, 1);
    assert.deepEqual(await get(), saved);
  });

  await t.test('ينجح الاختبار بكلمة المرور المحفوظة ويصل رمز الاستعادة فور التفعيل', async () => {
    assert.equal((await send(keep)).ok, true);
    assert.equal(inbox.length, 2);
    assert.equal(inbox[1].recipient, recipient);
    assert.deepEqual(await get(), saved);
    const enabled = await save({ ...keep, enabled: true });
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.hasPassword, true);
    await forgot(200);
    assert.equal(inbox.length, 3);
    assert.equal(inbox[2].recipient, email);
    assert.equal(inbox[2].sender, draft.from);
    assert.match(inbox[2].code, /^\d{8}$/);
    const disabled = await save({ ...keep, version: enabled.version, user: '' });
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.hasPassword, false);
    assert.deepEqual(await get(), disabled);
    await forgot(503);
    assert.equal(inbox.length, 3);
  });
});
