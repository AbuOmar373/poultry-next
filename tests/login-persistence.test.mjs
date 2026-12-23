import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('مدة تسجيل الدخول تخص الجهاز الذي اختارها', async (t) => {
  const transact = await isolate(t);
  const { issueAdminSetup } = await import('../lib/admin-auth.mjs');
  const { handle } = await import('../lib/server.mjs');
  const origin = 'https://farm.example.test';
  async function api(path, body, cookie = '', status = 200) {
    const response = await handle(
      new Request(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify(body),
      }),
    );
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + (data.error ?? ''));
    const header = response.headers.get('set-cookie');
    return { data, header, cookie: header?.split(';')[0] };
  }

  const owner = { username: 'owner', password: 'Owner-test-123' };
  const admin = { username: 'operator', password: 'Admin-test-123' };
  const email = 'owner@example.test';
  await api('register', { ...owner, email, tenant: 'orchard', name: 'علي', farmName: 'البستان' }, '', 201);
  await api('admin/setup', { ...admin, code: await transact(issueAdminSetup) }, '', 201);

  for (const [role, account] of Object.entries({ user: owner, admin })) {
    await t.test(role === 'user' ? 'مالك المزرعة' : 'مدير النظام', async (t) => {
      const platform = role === 'admin';
      const prefix = platform ? 'admin/' : '';
      const name = platform ? 'bayyad_admin' : 'farm_session';
      const path = platform ? '/api/admin' : '/';
      const started = Date.now();
      t.mock.timers.enable({ apis: ['Date'], now: started });

      const session = async (cookie) => (await api(prefix + 'session', undefined, cookie)).data[role];
      const login = async (credentials, endpoint = 'login') => {
        const { header, cookie, data } = await api(endpoint, credentials);
        assert.equal(data[role].username, account.username);
        assert.ok(header.startsWith(name + '='));
        const attributes = header.split('; ').slice(1);
        for (const attr of ['Path=' + path, 'HttpOnly', 'SameSite=Strict']) assert.ok(attributes.includes(attr));
        const expiry = attributes.filter((attr) => /^(Max-Age|Expires)=/i.test(attr));
        assert.deepEqual(expiry, credentials.rememberMe === true ? ['Max-Age=2592000'] : []);
        return cookie;
      };
      const implicit = await login(account);
      const temporary = await login({ ...account, rememberMe: false });
      const stringFlag = await login({ ...account, rememberMe: 'false' }, prefix + 'login');
      const remembered = await login({ ...account, rememberMe: true });
      const otherDevice = platform
        ? await login({ ...admin, rememberMe: true }, 'admin/login')
        : await login({ email, password: owner.password, rememberMe: true });

      // Resend the original cookies directly to test expiry on the server independently of the browser.
      const hour = 3_600_000;
      t.mock.timers.setTime(started + 12 * hour - 1);
      assert.equal((await session(implicit)).username, account.username);
      assert.equal((await session(temporary)).username, account.username);
      t.mock.timers.tick(1);
      assert.equal(await session(implicit), null);
      assert.equal(await session(temporary), null);
      assert.equal(await session(stringFlag), null);

      t.mock.timers.setTime(started + 24 * hour);
      assert.equal((await session(otherDevice)).username, account.username);
      const logout = await api(prefix + 'logout', {}, otherDevice);
      assert.ok(logout.header.startsWith(name + '=; Path=' + path + ';'));
      assert.match(logout.header, /; Max-Age=0(?:;|$)/);
      assert.equal(await session(otherDevice), null);

      t.mock.timers.setTime(started + 30 * 24 * hour - 1);
      assert.equal((await session(remembered)).username, account.username);
      t.mock.timers.tick(1);
      assert.equal(await session(remembered), null);
    });
  }
});
