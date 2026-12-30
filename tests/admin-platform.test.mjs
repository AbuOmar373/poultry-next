import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import test from 'node:test';
import { addMonths, nextDay, prevDay } from '../lib/engine.mjs';

test('إدارة المزارع والاشتراكات من حساب مدير النظام', { timeout: 35000 }, async (t) => {
  const transact = await isolate(t);
  const { issueAdminSetup } = await import('../lib/admin-auth.mjs');
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function request(endpoint, cookie = '', body, expected = 200, source = origin) {
    const response = await handle(
      new Request(origin + '/api/' + endpoint, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Cookie: cookie, Origin: source, 'Content-Type': 'application/json', 'X-Farm-Language': 'ar' },
        body: JSON.stringify(body),
      }),
    );
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      await response.body.cancel();
      assert.fail('Unexpected stream for ' + endpoint);
    }
    const data = await response.json();
    assert.ok(
      [expected].flat().includes(response.status),
      endpoint + ' ' + response.status + ' ' + (data.error ?? ''),
    );
    const header = response.headers.get('set-cookie');
    if (header && !endpoint.endsWith('logout')) {
      assert.match(header, /HttpOnly/i);
      assert.match(header, /SameSite=Strict/i);
    }
    return { ...data, status: response.status, cookie: header?.split(';')[0] };
  }

  // Deliberately use the same username for admin and both farm owners.
  const credentials = { username: 'operator', password: 'Platform-admin-123' };
  const farm = {
    tenant: 'farm-one',
    email: 'one@example.test',
    farmName: 'مزرعة النخيل',
    name: 'سعيد',
    username: credentials.username,
    password: 'Farm-only-123',
    language: 'hi',
  };
  const other = { ...farm, tenant: 'farm-two', email: 'two@example.test', farmName: 'مزرعة السلام', name: 'علي' };
  const otherOwner = (await request('register', '', { ...other, plan: 'annual', active: false }, 201)).cookie;
  const ownerCredentials = { tenant: farm.tenant, username: farm.username, password: farm.password };
  const login = (status) => request('login', '', ownerCredentials, status);
  let admin;
  const overview = () => request('admin/tenants', admin);
  const current = async () => (await overview()).tenants.find((item) => item.tenant === farm.tenant);
  const toggle = (row, active, status) =>
    request('admin/status', admin, { tenant: row.tenant, version: row.version, active }, status);
  const change = (row, values, status) =>
    request(
      'admin/subscription',
      admin,
      {
        tenant: row.tenant,
        version: row.version,
        plan: row.plan,
        start: row.start,
        end: row.end,
        cancelled: false,
        ...values,
      },
      status,
    );
  const denied = async (cookie) => {
    assert.equal((await request('session', cookie)).user, null);
    for (const endpoint of ['state', 'state?mode=demo', 'backup', 'language-events'])
      await request(endpoint, cookie, undefined, 401);
    await request('language', cookie, { language: 'en' }, 401);
  };

  await t.test('تنتهي صلاحية رمز إعداد المدير بعد يوم واحد', async (s) => {
    await request('admin/session');
    s.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const code = await transact(issueAdminSetup);
    s.mock.timers.tick(24 * 60 * 60 * 1000);
    await request('admin/setup', '', { ...credentials, code }, 400);
  });

  await t.test('يُستخدم رمز الإعداد مرة واحدة ولا يمنح مالك المزرعة دور مدير النظام', async () => {
    const before = await request('admin/session', otherOwner);
    assert.equal(before.admin, null);
    assert.equal(before.setup, true);
    for (const cookie of ['', otherOwner]) {
      await request('admin/tenants', cookie, undefined, 401);
      for (const endpoint of ['tenants', 'status', 'subscription'])
        await request('admin/' + endpoint, cookie, farm, 401);
    }
    const oldCode = await transact(issueAdminSetup);
    const code = await transact(issueAdminSetup);
    await request('admin/setup', '', { ...credentials, code: oldCode }, 400);
    await request('admin/setup', '', { ...credentials, code, password: 'short' }, 400);
    const setup = await request('admin/setup', '', { ...credentials, code }, 201);
    assert.equal(setup.admin.username, credentials.username);
    admin = setup.cookie;
    assert.ok(admin);
    assert.notEqual(admin.split('=')[0], otherOwner.split('=')[0]);
    assert.equal((await request('admin/session', admin)).setup, false);
    await request('admin/setup', '', { ...credentials, code }, 400);
    await assert.rejects(transact(issueAdminSetup));
    await request('admin/login', '', { ...credentials, password: farm.password }, 400);
    await request('admin/tenants', admin.replace(/=.*/, '=' + otherOwner.split('=')[1]), undefined, 401);
    await request('state', admin, undefined, 401);
    await request('admin/tenants', admin, farm, 403, 'http://example.invalid');
  });

  const { today } = await overview();
  const period = { plan: 'trial', start: today, end: today };
  await t.test('إنشاء مزرعة بأصناف مبدئية دون الدخول بحساب مالكها أو تغيير اشتراك مزرعة أخرى', async () => {
    assert.equal(today, new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date()));
    const initial = await overview();
    assert.deepEqual(
      initial.tenants.map((r) => [r.tenant, r.plan, r.active]),
      [[other.tenant, 'trial', true]],
    );
    const body = { ...farm, ...period };
    await request('admin/tenants', admin, { ...body, email: undefined }, 400);
    await request('admin/tenants', admin, { ...body, email: other.email.toUpperCase() }, 400);
    await request('admin/tenants', admin, { ...body, password: 'short' }, 400);
    await request('admin/tenants', admin, { ...body, plan: 'invalid' }, 400);
    assert.deepEqual((await overview()).tenants, initial.tenants);
    const created = await request('admin/tenants', admin, body, 201);
    assert.equal(created.ok, true);
    assert.equal(created.cookie, undefined);
    const sessionCount = await transact(
      (db) => db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE tenant_id=?').get(farm.tenant),
      false,
    );
    assert.equal(Number(sessionCount.n), 0);
    await request('admin/tenants', admin, body, 400);
    const row = await current();
    assert.equal(row.ownerUsername, farm.username);
    assert.equal(row.farmName, farm.farmName);
    assert.equal(row.ownerName, farm.name);
    assert.equal(row.userCount, 1);
    assert.equal(row.plan, period.plan);
    assert.equal(row.subscriptionStatus, 'active');
    assert.equal(row.active, true);
    const owner = await login();
    assert.equal(owner.user.language, farm.language);
    const byEmail = await request('login', '', { email: farm.email.toUpperCase(), password: farm.password });
    assert.equal(byEmail.user.tenant, farm.tenant);
    assert.equal(byEmail.user.email, farm.email);
    assert.equal(byEmail.user.language, farm.language);
    const state = await request('state', owner.cookie);
    const names = (await request('translations', owner.cookie)).rows;
    for (const kind of ['user', 'farm']) {
      const record = names.find((r) => r.kind === kind && r.field === 'name');
      assert.equal(record.translations.ar.origin, 'source');
      assert.equal(record.translations.hi.origin, 'auto');
    }
    assert.deepEqual(
      state.barns.map((b) => b.code),
      ['H01'],
    );
    assert.deepEqual(
      state.locations.map((l) => l.code),
      ['MAIN'],
    );
    const labels = ({ code, name, group, unit }) => [code, name, group, unit];
    const selfRegistered = await request('state', otherOwner);
    const registered = selfRegistered.items.map(labels);
    assert.deepEqual(registered.map(([code]) => code), ['F01', 'F02', 'F03', 'L01', 'M01', 'P01', 'POULTRY-EGGS', 'POULTRY-MANURE']);
    for (const initial of [state, await request('state?mode=demo', owner.cookie)]) {
      assert.deepEqual(initial.items.map(labels), registered);
      assert.deepEqual(initial.inventory.map(labels), registered);
      assert.deepEqual(initial.costItems, selfRegistered.costItems);
      assert.deepEqual(initial.chartOfAccounts.filter(a => a.cash), selfRegistered.chartOfAccounts.filter(a => a.cash));
      assert.equal(initial.accountingSettings.cashAccount, '111');
      assert.equal(initial.balances['111'], 0);
      assert.equal(initial.balances['1001'], 0);
      assert.deepEqual(initial.costCards, []);
      assert.ok(initial.inventory.every(({ qty, value }) => qty === 0 && value === 0));
      assert.deepEqual(initial.events, []);
      assert.equal(initial.trialTotal, 0);
    }
  });

  if (process.env.FARM_TEST_POSTGRES) {
    await t.test('لا تنتظر إدارة المزرعة اكتمال الكتابة في مزرعة أخرى', async () => {
      const row = await current();
      await transact(
        async () => {
          let timer;
          try {
            const timeout = new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error('Admin blocked by unrelated farm')), 4000);
            });
            await Promise.race([toggle(row, true), timeout]);
          } finally {
            clearTimeout(timer);
          }
        },
        true,
        other.tenant,
      );
    });
  }

  await t.test('يتوقف الوصول عند منتصف الليل بتوقيت الرياض دون تدخل المدير', async (s) => {
    s.mock.timers.enable({ apis: ['Date'], now: Date.parse(today + 'T23:59:00+03:00') });
    const owner = await login();
    await request('state', owner.cookie);
    s.mock.timers.tick(60000);
    await denied(owner.cookie);
    await login(403);
  });

  await t.test(
    'يوقف التعطيل كل الجلسات والبث المباشر وتبقى المزرعة الأخرى متاحة',
    { timeout: 9000 },
    async (s) => {
      const owner = await login();
      const second = await login();
      const stream = await handle(
        new Request(origin + '/api/language-events', {
          headers: { Cookie: owner.cookie },
          signal: s.signal,
        }),
      );
      assert.equal(stream.status, 200);
      const reader = stream.body.getReader();
      s.after(() => reader.cancel());
      assert.equal((await reader.read()).done, false);
      const row = await current();
      await toggle(row, 'false', 400);
      await toggle(row, false);
      assert.equal((await reader.read()).done, true);
      assert.equal(s.signal.aborted, false);
      await toggle(row, true, 409);
      const paused = await current();
      assert.equal(paused.active, false);
      assert.equal(paused.subscriptionStatus, 'active');
      await denied(owner.cookie);
      await denied(second.cookie);
      await login(403);
      await request('login', '', { email: farm.email, password: farm.password }, 403);
      await request('state', otherOwner);
      await toggle(paused, true);
      await denied(owner.cookie);
      await login();
    },
  );

  await t.test('التحقق من تواريخ الاشتراك وتعليق الوصول قبل بدايته وبعد نهايته', async () => {
    const row = await current();
    await change(row, { end: prevDay(today) }, 400);
    await change(row, { start: '2025-02-29' }, 400);
    await change(row, { end: '' }, 400);
    await change(row, { cancelled: 'false' }, 400);
    assert.deepEqual(await current(), row);
    const owner = await login();
    await change(row, { plan: 'custom', start: nextDay(today), end: addMonths(today, 1) });
    const scheduled = await current();
    assert.equal(scheduled.subscriptionStatus, 'scheduled');
    await denied(owner.cookie);
    await login(403);
    await change(scheduled, { start: addMonths(today, -1), end: prevDay(today) });
    assert.equal((await current()).subscriptionStatus, 'expired');
    await login(403);
    await request('state', otherOwner);
  });

  await t.test('تجديد الاشتراك وإلغاؤه ومنع استبدال تعديل متزامن', async () => {
    const expired = await current();
    const renew = { renew: true, start: today };
    const results = await Promise.all([
      change(expired, { ...renew, plan: 'monthly', end: addMonths(today, 1) }, [200, 409]),
      change(expired, { ...renew, plan: 'annual', end: addMonths(today, 12) }, [200, 409]),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const renewed = await current();
    assert.equal(renewed.subscriptionStatus, 'active');
    assert.equal(renewed.plan, results[0].ok ? 'monthly' : 'annual');
    await change(renewed, { renew: true, end: today }, 400);
    const owner = await login();
    await change(renewed, { cancelled: true });
    const cancelled = await current();
    assert.equal(cancelled.subscriptionStatus, 'cancelled');
    assert.equal(cancelled.active, true);
    assert.equal(cancelled.end, renewed.end);
    assert.equal(cancelled.plan, renewed.plan);
    await denied(owner.cookie);
    await login(403);
    await toggle(cancelled, false);
    await change(await current(), { plan: 'unlimited', start: '', end: '' });
    const suspended = await current();
    assert.equal(suspended.active, false);
    assert.equal(suspended.subscriptionStatus, 'active');
    // A new application process reconciles missing plans on startup.
    // It must not undo a suspension or change the current version.
    const { initializeSubscriptions } = await import('../lib/subscriptions.mjs');
    await transact(initializeSubscriptions);
    assert.deepEqual(await current(), suspended);
    await login(403);
    await toggle(suspended, true);
    await denied(owner.cookie);
    await login();
    await request('state', otherOwner);
  });

  await t.test('سجل الإدارة لا يكشف كلمات المرور والجلسات أو تفاصيل حركات المزرعة', async () => {
    const owner = await login();
    await request(
      'event',
      owner.cookie,
      {
        event: { ref: 'PRIVATE-REF', type: 'capital', date: today, amount: '100', note: 'PRIVATE-NOTE' },
      },
      201,
    );
    const info = await overview();
    const activity = info.activity.filter((r) => r.tenant === farm.tenant);
    assert.ok(
      activity.every((entry) => entry.actor === credentials.username && Number.isFinite(Date.parse(entry.time))),
    );
    const actions = activity.map((r) => r.action);
    for (const action of ['create', 'suspend', 'activate', 'subscription', 'cancel', 'renew'])
      assert.ok(actions.includes(action), action);
    assert.equal(actions.filter((action) => action === 'renew').length, 1);
    const text = JSON.stringify(info);
    for (const secret of [credentials.password, farm.password, admin.split('=')[1], owner.cookie.split('=')[1]])
      assert.ok(!text.includes(secret));
    assert.doesNotMatch(text, /PRIVATE-REF|PRIVATE-NOTE|"(hash|salt|password|token|sessions?)":/i);
  });

  await t.test('تفضيل لغة المدير وتدوير الجلسات عند تغيير كلمة المرور وتسجيل الخروج', async () => {
    await request('admin/language', admin, { language: 'hi' });
    const second = await request('admin/login', '', credentials);
    assert.equal(second.admin.language, 'hi');
    const password = 'Updated-platform-123';
    await request('admin/password', admin, { current: farm.password, password }, 400);
    const rotated = await request('admin/password', admin, { current: credentials.password, password });
    await request('admin/tenants', admin, undefined, 401);
    await request('admin/tenants', second.cookie, undefined, 401);
    await request('admin/tenants', rotated.cookie);
    await request('admin/login', '', credentials, 400);
    const latest = await request('admin/login', '', { ...credentials, password });
    await request('admin/logout', latest.cookie, {});
    await request('admin/tenants', latest.cookie, undefined, 401);
    await request('state', otherOwner);
  });
});
