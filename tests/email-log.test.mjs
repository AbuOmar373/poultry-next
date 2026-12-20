import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { localMailbox } from './fixtures/smtp.mjs';

function clearMail() {
  for (const key of Object.keys(process.env)) if (key.startsWith('SMTP_')) delete process.env[key];
}

test('سجل البريد وإعادة الإرسال من لوحة مدير النظام', { timeout: 45000 }, async (t) => {
  clearMail();
  process.env.FARM_SMTP_KEY = randomBytes(32).toString('base64');
  process.env.FARM_SMTP_ALLOW_LOCAL = '1';
  const transact = await isolate(t);
  const { issueAdminSetup } = await import('../lib/admin-auth.mjs');
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const auth = { user: 'sender@example.test', password: randomBytes(32).toString('hex') };
  const farm = {
    tenant: 'mail-farm',
    farmName: 'Mail farm',
    email: 'owner@example.test',
    name: 'Owner',
    username: 'owner',
    password: 'Owner-example-123',
  };
  const replacement = 'New-owner-password-123';
  let beforeAck;
  const inbox = await localMailbox(t, auth, () => beforeAck?.());
  const draft = {
    version: 0,
    host: '127.0.0.1',
    port: Number(process.env.SMTP_PORT),
    secure: false,
    enabled: false,
    from: 'draft@example.test',
    ...auth,
  };
  // Remove the fixture's environment defaults so the first test uses only its draft.
  clearMail();

  function checkPrivacy(data) {
    const json = JSON.stringify(data);
    for (const secret of [
      auth.password,
      process.env.FARM_SMTP_KEY,
      farm.password,
      replacement,
      'wrong-smtp-password',
    ])
      assert.ok(!json.includes(secret));
    assert.doesNotMatch(json, /535 Login failed|550 Invalid recipient|AUTH PLAIN/);
    for (const message of inbox) {
      if (message.code) assert.ok(!json.includes(message.code));
      if (message.text) assert.ok(!json.includes(JSON.stringify(message.text).slice(1, -1)));
    }
  }

  async function request(endpoint, cookie, body, status = 200, options = {}) {
    const deferred = [];
    const response = await handle(
      new Request(origin + '/api/' + endpoint, {
        method: body ? 'POST' : 'GET',
        headers: {
          Cookie: cookie,
          Origin: options.origin ?? origin,
          'Content-Type': 'application/json',
          'X-Farm-Language': options.language ?? 'en',
        },
        body: JSON.stringify(body),
      }),
      (job) => deferred.push(job),
    );
    const data = await response.json();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    checkPrivacy(data);
    assert.equal(response.status, status, endpoint + ' ' + response.status + ' ' + (data.error || ''));
    if (options.queue) options.queue.push(...deferred);
    else for (const job of deferred) await job();
    return { data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }

  const { cookie: owner } = await request('register', '', farm, 201);
  const setup = { username: 'operator', password: 'Admin-example-123', code: await transact(issueAdminSetup) };
  const { cookie: admin } = await request('admin/setup', '', setup, 201);
  const path = 'admin/email-log';
  const retryPath = path + '/resend';
  const list = async (query = '', language) =>
    (await request(path + query, admin, undefined, 200, { language })).data;
  const resend = async (id, status) => (await request(retryPath, admin, { id }, status)).data;
  const send = (recipient, status, extra) =>
    request('admin/smtp/test', admin, { ...draft, recipient, ...extra }, status);
  const savedFrom = 'saved@example.test';
  async function save(enabled, password = auth.password) {
    const { data } = await request('admin/smtp', admin, { ...draft, from: savedFrom, password, enabled });
    draft.version = data.settings.version;
  }

  await t.test('يقصر القراءة والإرسال على مدير النظام ويتحقق من المصدر والطلب', async () => {
    for (const cookie of ['', owner]) {
      await request(path, cookie, undefined, 401);
      await request(retryPath, cookie, { id: 1 }, 401);
    }
    await request(retryPath, admin, { id: 1 }, 403, { origin: 'https://example.invalid' });
    for (const query of ['?status=invalid', '?type=invalid', '?page=-2'])
      await request(path + query, admin, undefined, 400);
    await request(retryPath, admin, {}, 400);
    for (const id of ['1', 0, -1, 2.5, 2147483648, null]) await resend(id, 400);
    await resend(1, 404);
    assert.equal((await list()).total, 0);
  });

  const recipient = 'review@example.test';
  await t.test('يحفظ فشل الاختبار ويعرض السبب بلغات الواجهة ويعيد الإرسال بالإعدادات المحفوظة', async () => {
    await send(recipient, 502, { password: 'wrong-smtp-password' });
    const {
      rows: [failed],
      total,
    } = await list('?status=failed');
    assert.equal(total, 1);
    assert.equal(failed.type, 'test');
    assert.equal(failed.recipient, recipient);
    assert.ok(failed.createdAt && !failed.sentAt && failed.reason);
    assert.match(failed.reason, /[A-Za-z]/);
    assert.match((await list('', 'ar')).rows[0].reason, /\p{Script=Arabic}/u);
    assert.match((await list('', 'hi')).rows[0].reason, /\p{Script=Devanagari}/u);
    await resend(failed.id, 503);
    await save(false);
    await request(retryPath, admin, { id: failed.id, recipient: farm.email }, 400);
    assert.equal(inbox.length, 0);
    assert.equal((await resend(failed.id)).ok, true);
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].sender, savedFrom);
    assert.equal(inbox[0].recipient, recipient);
    const {
      rows: [retry, original],
      total: count,
    } = await list();
    assert.equal(count, 2);
    assert.equal(retry.retryOf, failed.id);
    assert.equal(retry.status, 'sent');
    assert.ok(Date.parse(retry.sentAt) >= Date.parse(retry.createdAt) && !retry.reason);
    assert.equal(original.id, failed.id);
    assert.equal(original.status, 'failed');
    assert.equal(original.reason, failed.reason);
  });

  await t.test('يسجل فشل المحاولة الجديدة عند رفض الخادم لعنوان المستلم', async () => {
    await send('rejected@example.invalid', 502);
    const original = (await list('?recipient=rejected')).rows[0];
    await resend(original.id, 502);
    const { rows, total } = await list('?recipient=rejected&status=failed&type=test');
    assert.equal(total, 2);
    assert.equal(rows[0].retryOf, original.id);
    assert.ok(rows[0].reason);
  });

  async function whileResending(id, check) {
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const start = inbox.length;
    beforeAck = () => {
      beforeAck = undefined;
      entered.resolve();
      return release.promise;
    };
    const flight = resend(id);
    try {
      await Promise.race([entered.promise, flight.then(() => assert.fail('لم ينتظر رد خادم البريد'))]);
      await check();
    } finally {
      release.resolve();
      await flight;
    }
    assert.equal(inbox.length, start + 1);
    assert.equal((await list('?status=pending')).total, 0);
  }

  await t.test('تظهر المحاولة الجارية ويرفض طلبًا متزامنًا قبل اكتمال الإرسال', async () => {
    const original = (await list('?status=sent')).rows[0];
    await whileResending(original.id, async () => {
      const {
        rows: [pending],
        total,
      } = await list('?status=pending');
      assert.equal(total, 1);
      assert.equal(pending.retryOf, original.id);
      assert.equal(pending.canResend, false);
      await resend(pending.id, 409);
      await resend(original.id, 409);
    });
  });

  const forgot = (email, status, queue) => request('forgot-password', '', { email }, status, { queue });
  await t.test('يسجّل الاستعادة الفعلية فقط ويستبدل الرمز ويعيد إرسال إشعار التغيير', async () => {
    const { email } = farm;
    await forgot(email, 503);
    await save(true);
    await forgot('unknown@example.test');
    assert.equal((await list('?type=reset')).total, 0);
    const queue = [];
    await forgot(email, 200, queue);
    const pending = (await list('?type=reset&status=pending')).rows[0];
    assert.equal(pending.recipient, email);
    for (const job of queue) await job();
    const old = inbox.at(-1).code;
    assert.match(old, /^\d{8}$/);
    await forgot(email);
    assert.equal((await list('?type=reset')).total, 1);
    await save(false);
    await resend(pending.id, 503);
    await save(true);
    await resend(pending.id);
    const fresh = inbox.at(-1).code;
    assert.match(fresh, /^\d{8}$/);
    assert.notEqual(fresh, old);
    const reset = (code, status) => request('reset-password', '', { email, code, password: replacement }, status);
    await reset(old, 400);
    await reset(fresh, 200);
    const changed = (await list('?type=changed&status=sent')).rows[0];
    assert.equal(changed.recipient, email);
    await save(false);
    await resend(changed.id, 503);
    await save(true);
    const start = inbox.length;
    await resend(changed.id);
    assert.equal(inbox.length, start + 1);
    assert.equal(inbox.at(-1).recipient, email);
    assert.ok(inbox.at(-1).text && !inbox.at(-1).code);
    assert.match(inbox.at(-1).text, /copy/i);
    assert.equal((await list('?type=changed')).rows[0].retryOf, changed.id);
  });

  await t.test('لا يعيد رسائل حساب إلى عنوان انتقل إلى مالك مزرعة أخرى', async () => {
    const { cookie } = await request('login', '', { email: farm.email, password: replacement });
    await request('email', cookie, { current: replacement, email: 'new@example.test' });
    await request('register', '', { ...farm, tenant: 'new-farm' }, 201);
    const start = inbox.length;
    const { rows } = await list('?recipient=owner');
    assert.ok(rows.some((row) => row.type === 'reset') && rows.some((row) => row.type === 'changed'));
    for (const row of rows) {
      assert.equal(row.canResend, false);
      await resend(row.id, 409);
    }
    assert.equal(inbox.length, start);
  });

  await t.test('يسجّل تعذّر إرسال رمز الاستعادة ويتيح إعادة المحاولة بعد إصلاح الإعدادات', async () => {
    await save(true, 'wrong-smtp-password');
    const { data } = await forgot(farm.email);
    assert.deepEqual(data, { ok: true });
    const failed = (await list('?type=reset&status=failed')).rows[0];
    assert.ok(failed.reason);
    await save(true);
    await resend(failed.id);
    assert.equal(inbox.at(-1).recipient, farm.email);
    assert.match(inbox.at(-1).code, /^\d{8}$/);
    assert.equal((await list('?type=reset&status=sent')).rows[0].retryOf, failed.id);
  });

  await t.test('يمنع إصدار رمزين متزامنين للحساب نفسه من محاولتين مختلفتين', async () => {
    const query = '?type=reset&recipient=owner';
    const before = (await list(query)).rows;
    const [recent, earlier] = before;
    assert.ok(recent.canResend && earlier.canResend);
    await whileResending(recent.id, async () => {
      assert.ok((await list(query)).rows.every((row) => !row.canResend));
      await resend(earlier.id, 409);
    });
    const [retry, ...after] = (await list(query)).rows;
    assert.equal(retry.retryOf, recent.id);
    assert.equal(retry.canResend, true);
    // Older entries for a different account that used this address stay disabled.
    assert.deepEqual(after, before);
  });

  await t.test('يرفض إعادة الإرسال لحساب في مزرعة أوقفها المدير', async () => {
    const original = (await list('?type=reset&status=sent')).rows[0];
    assert.equal(original.canResend, true);
    const { data } = await request('admin/tenants', admin);
    const { tenant, version } = data.tenants.find((row) => row.tenant === 'new-farm');
    await request('admin/status', admin, { tenant, version, active: false });
    assert.equal((await list('?type=reset&status=sent')).rows[0].canResend, false);
    await resend(original.id, 409);
  });

  await t.test('يعرض محاولة انقطعت قبل الإرسال دون إعادة المحاولة تلقائيًا', async (t) => {
    const queue = [];
    const start = inbox.length;
    await forgot('new@example.test', 200, queue);
    assert.ok(queue.length);
    const pending = (await list('?status=pending')).rows[0];
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 6 * 60000 });
    assert.equal((await list('?status=pending')).total, 0);
    const failed = (await list('?status=failed')).rows[0];
    assert.equal(failed.id, pending.id);
    assert.ok(failed.reason && !failed.sentAt && failed.canResend);
    assert.equal(inbox.length, start);
  });

  await t.test('يصفّي المستلمين ويرتب الأحدث أولًا ويقسم النتائج دون تكرار أو تسريب بيانات حساسة', async () => {
    for (let i = 0; i < 13; i++) await send('page-' + i + '@example.test');
    assert.equal((await list('?recipient=page_')).total, 0);
    const query = '?recipient=PAGE-&status=sent&type=test&page=';
    const first = await list(query + '1');
    const second = await list(query + '2');
    assert.equal(first.total, 13);
    assert.equal(first.pageSize, 12);
    assert.equal(first.page, 1);
    assert.equal(first.rows.length, 12);
    assert.equal(second.page, 2);
    assert.equal(second.rows.length, 1);
    assert.deepEqual(
      [...first.rows, ...second.rows].map((row) => row.recipient),
      Array.from({ length: 13 }, (_, i) => 'page-' + (12 - i) + '@example.test'),
    );
    const raw = await transact((db) => db.prepare('SELECT * FROM email_log').all(), false);
    assert.equal(raw.length, (await list()).total);
    checkPrivacy(raw);
  });
});
