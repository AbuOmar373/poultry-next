import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('تحديد المزرعة عند الدخول دون إدخال رمزها', async (t) => {
  const transact = await isolate(t);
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
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    if (status >= 400 || path === 'expired-renewal') assert.equal(cookie, undefined);
    return { data, cookie };
  }
  const session = async (cookie) => (await api('session', undefined, 200, { Cookie: cookie })).data.user;
  const login = async (identity, tenant, headers) => {
    const { data, cookie } = await api('login', identity, 200, headers);
    assert.match(cookie, /^farm_session=[\w-]{43}$/);
    assert.equal(data.user.tenant, tenant);
    assert.equal((await session(cookie)).tenant, tenant);
    return { user: data.user, cookie };
  };
  const north = { username: 'owner', password: 'North-owner-123' };
  const south = { username: 'owner', password: 'South-owner-123' };
  const register = (tenant, credentials) =>
    api(
      'register',
      { tenant, ...credentials, farmName: 'Farm ' + tenant, name: 'علي', email: tenant + '@example.test' },
      201,
    );
  const first = await register('north', north);
  const second = await register('south', south);

  await t.test('يحدّد تطابق بيانات الدخول وحده المزرعة حتى بوجود جلسة وترويسة سابقتين', async () => {
    await login(north, 'north', { Cookie: second.cookie, 'X-Farm-Tenant': 'south' });
    await login({ ...south, username: ' OWNER ' }, 'south', { Cookie: first.cookie, 'X-Farm-Tenant': 'north' });
    assert.equal((await session(first.cookie)).tenant, 'north');
    assert.equal((await session(second.cookie)).tenant, 'south');
  });

  await t.test('تفشل كلمة المرور الخاطئة والاسم غير المسجل بالرسالة نفسها دون جلسة', async () => {
    const denied = await api('login', { ...north, password: 'Invalid-owner-123' }, 400);
    const unknown = await api('login', { ...north, username: 'not-registered' }, 400);
    assert.deepEqual(denied.data, unknown.data);
    assert.deepEqual(Object.keys(denied.data), ['error']);
  });

  await t.test('يدخل الموظف بلا بريد بلغته المحفوظة ويُمنع بعد تعطيله', async () => {
    const staff = { username: 'employee', password: 'Employee-123' };
    const headers = { Cookie: second.cookie };
    await api('users', { ...staff, name: 'سعيد', role: 'worker', language: 'hi' }, 201, headers);
    const { user, cookie } = await login(staff, 'south', { 'X-Farm-Language': 'en' });
    assert.equal(user.language, 'hi');
    assert.equal(user.role, 'worker');
    await api('user-status', { username: staff.username, active: false }, 200, headers);
    assert.equal(await session(cookie), null);
    await api('login', staff, 400);
  });

  await t.test('عند تطابق الاسم وكلمة المرور لا تُختار مزرعة عشوائيًا ولا تُكشف بيانات الحسابات', async () => {
    await register('west', north);
    const countSessions = () => transact(({ manager }) => manager.getRepository('sessions').count(), false);
    const before = await countSessions();
    const { data } = await api('login', north, 400, { Cookie: first.cookie, 'X-Farm-Tenant': 'north' });
    assert.equal(await countSessions(), before);
    assert.deepEqual(Object.keys(data), ['error']);
    assert.match(data.error, /بريد/);
    assert.doesNotMatch(data.error, /north|south|west|@example\.test/i);
    await login({ email: 'NORTH@example.test', password: north.password }, 'north');
    await login({ username: 'west@example.test', password: north.password }, 'west');
    await login(south, 'south');
  });

  await t.test('يصل المالك إلى تجديد المزرعة المنتهية دون رمز أو جلسة تشغيلية', async () => {
    await transact(({ manager }) =>
      manager
        .getRepository('tenant_subscriptions')
        .update({ tenant_id: 'south' }, { starts_on: '2001-01-01', ends_on: '2001-03-31' }),
    );
    const { expiredSubscription } = (await api('login', south, 403)).data;
    assert.equal(expiredSubscription.tenant, 'south');
    const { data } = await api(
      'expired-renewal',
      { ...south, version: expiredSubscription.version, plan: 'monthly' },
      201,
    );
    assert.equal(data.tenant, 'south');
    assert.equal(data.renewal.status, 'pending');
    assert.equal(await session(second.cookie), null);
    assert.equal((await api('subscription', undefined, 200, { Cookie: first.cookie })).data.renewal, null);
  });

  await t.test('إذا اشتركت 17 مزرعة في اسم المستخدم يظل الدخول بالبريد متاحًا', async () => {
    const credentials = { username: 'manager', password: 'Account-number-17' };
    for (let index = 1; index <= 16; index++) {
      await register('farm-' + index, { ...credentials, password: 'Account-number-' + index });
    }
    await register('farm-17', credentials);
    const { data } = await api('login', credentials, 400);
    assert.match(data.error, /بريد/);
    assert.doesNotMatch(data.error, /farm-|@example\.test/i);
    await login({ email: 'farm-17@example.test', password: credentials.password }, 'farm-17');
  });
});
