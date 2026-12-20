import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('الدخول الموحّد لمدير النظام وحسابات المزرعة', async (t) => {
  const transact = await isolate(t);
  const { issueAdminSetup } = await import('../lib/admin-auth.mjs');
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(path, body, status = 200, headers = {}) {
    const response = await handle(
      new Request(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
      }),
    );
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + (data.error ?? ''));
    const header = response.headers.get('set-cookie');
    if (status >= 400) assert.equal(header, null);
    if (path === 'login' && status === 200) {
      assert.match(
        header,
        data.admin ? /^bayyad_admin=[\w-]{43}; Path=\/api\/admin;/ : /^farm_session=[\w-]{43}; Path=\/;/,
      );
      assert.match(header, /HttpOnly; SameSite=Strict/);
      assert.deepEqual(Object.keys(data), [data.admin ? 'admin' : 'user']);
    }
    return { ...data, cookie: header?.split(';')[0] };
  }
  const platform = { username: 'operator', password: 'Platform-only-123' };
  const owner = { username: platform.username, password: 'Owner-only-123' };
  const register = (tenant, credentials) =>
    api(
      'register',
      { ...credentials, tenant, email: tenant + '@example.test', name: 'Ali', farmName: 'Farm ' + tenant },
      201,
      { 'X-Farm-Language': 'en' },
    );
  await register('first', owner);
  const code = await transact(issueAdminSetup);
  await api('admin/setup', { ...platform, code }, 201, { 'X-Farm-Language': 'hi' });

  await t.test('يحدّد الخادم الحساب واللغة عند تشابه الأسماء ويفصل الجلستين', async () => {
    const manager = await api('login', { ...platform, username: ' OPERATOR ' });
    assert.deepEqual(manager.admin, { username: platform.username, language: 'hi' });
    const farm = await api('login', { ...owner, role: 'admin' });
    assert.equal(farm.user.tenant, 'first');
    assert.equal(farm.user.role, 'owner');
    assert.equal(farm.user.language, 'en');
    const adminHeaders = { Cookie: manager.cookie };
    const farmHeaders = { Cookie: farm.cookie };
    assert.deepEqual((await api('admin/session', undefined, 200, adminHeaders)).admin, manager.admin);
    assert.equal((await api('session', undefined, 200, farmHeaders)).user.tenant, 'first');
    await api('state', undefined, 401, adminHeaders);
    await api('admin/tenants', undefined, 401, farmHeaders);
  });

  await t.test('لا تكشف رسالة الخطأ وجود حساب المدير ولا يمنح تحديد الدور صلاحياته', async () => {
    const wrong = { username: platform.username, password: 'Invalid-password-123' };
    const unknown = await api('login', { ...wrong, username: 'unknown' }, 400);
    assert.deepEqual(await api('login', wrong, 400), unknown);
    assert.deepEqual(await api('login', { ...wrong, accountType: 'admin' }, 400), unknown);
  });

  await t.test('عند تطابق بيانات الحسابين ينتظر الاختيار ويعيد التحقق قبل إصدار الجلسة', async () => {
    await register('second', platform);
    const sessionCounts = () =>
      transact(
        async ({ manager }) => [
          await manager.getRepository('admin_sessions').count(),
          await manager.getRepository('sessions').count(),
        ],
        false,
      );
    const before = await sessionCounts();
    const conflict = await api('login', platform, 409);
    assert.equal(conflict.chooseAccount, true);
    assert.deepEqual(await sessionCounts(), before);
    for (const accountType of ['admin', 'farm']) {
      await api('login', { ...platform, accountType, password: 'Invalid-password-123' }, 400);
    }
    assert.deepEqual(await sessionCounts(), before);
    assert.equal((await api('login', { ...platform, accountType: 'admin' })).admin.username, 'operator');
    assert.equal((await api('login', { ...platform, accountType: 'farm' })).user.tenant, 'second');
    const byEmail = await api('login', { email: 'second@example.test', password: platform.password });
    assert.equal(byEmail.user.tenant, 'second');
  });
});
