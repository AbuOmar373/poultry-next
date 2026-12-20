import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';

async function launch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'poultry-nest-'));
  const env = { ...process.env, FARM_DATA_DIR: dir, FARM_TRANSLATION: 'glossary', FARM_SECURE_COOKIE: '1' };
  delete env.DATABASE_URL;
  delete env.FARM_TEST_POSTGRES;
  delete env.FARM_PUBLIC_ORIGIN;
  let server;
  t.after(async () => {
    if (server?.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'exit');
      server.kill();
      const force = setTimeout(() => server.kill('SIGKILL'), 3000);
      await closed;
      clearTimeout(force);
    }
    await rm(dir, { recursive: true, force: true });
  });

  // The CLI writes its one-time setup code in the current working directory.
  execFileSync(process.execPath, [resolve('scripts/admin-setup.mjs')], { cwd: dir, env, timeout: 20000 });
  const code = (await readFile(join(dir, '.admin-setup.txt'), 'utf8')).trim();
  server = spawn(process.execPath, ['backend/dist/main.js', '--preview', '--port', '0'], {
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: server.stdout });
  for await (const line of lines) {
    const origin = line.match(/http:\/\/127\.0\.0\.1:[1-9]\d*/)?.[0];
    if (origin) return { origin, code };
  }
  assert.fail('توقف خادم NestJS قبل بدء الاستماع');
}

test('جلسات المالك والمدير وإشعارات التجديد عبر خادم NestJS الفعلي', { timeout: 60000 }, async (t) => {
  const { origin, code } = await launch(t);
  const oversized = await fetch(origin + '/api/login', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Farm-Language': 'en' },
    body: JSON.stringify({ note: 'x'.repeat(1024 * 1024) }),
    signal: t.signal,
  });
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).error, 'The request is too large.');

  async function api(endpoint, cookie = '', body, status = 200, source = origin) {
    const response = await fetch(origin + '/api/' + endpoint, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Cookie: cookie, Origin: source, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: t.signal,
    });
    const data = await response.json();
    assert.equal(response.status, status, endpoint + ' ' + (data.error ?? ''));
    assert.match(response.headers.get('cache-control'), /no-store/);
    const header = response.headers.get('set-cookie');
    if (header) {
      assert.match(header, /HttpOnly/i);
      assert.match(header, /SameSite=Strict/i);
      assert.match(header, /; Secure/i);
    }
    return { data, header, cookie: header?.split(';')[0] };
  }

  const farm = {
    tenant: 'nest-farm',
    username: 'owner',
    password: 'Nest-farm-123',
    email: 'owner@example.test',
    name: 'سعيد',
    farmName: 'مزرعة الاختبار',
  };
  const owner = await api('register', '', farm, 201);
  const admin = await api('admin/setup', '', { code, username: 'platform', password: 'Nest-admin-123' }, 201);
  assert.match(owner.header, /^farm_session=[^;]+; Path=\/;/);
  assert.match(admin.header, /^bayyad_admin=[^;]+; Path=\/api\/admin;/);
  await api('admin/tenants', owner.cookie, undefined, 401);
  await api('state', admin.cookie, undefined, 401);
  await api('language', owner.cookie, { language: 'hi' }, 403, 'https://other.example');
  await api('language', owner.cookie, { language: 'hi' });
  assert.equal((await api('session', owner.cookie)).data.user.language, 'hi');
  await api('state?tenant=other', owner.cookie, undefined, 401);
  assert.equal((await api('state?mode=live', owner.cookie)).data.mode, 'live');

  const controller = new AbortController();
  const stream = await fetch(origin + '/api/admin/renewal-events', {
    headers: { Cookie: admin.cookie, Accept: 'text/event-stream' },
    signal: AbortSignal.any([t.signal, controller.signal, AbortSignal.timeout(15000)]),
  });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get('content-type'), /^text\/event-stream/);
  assert.equal(stream.headers.get('x-accel-buffering'), 'no');
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  // HTTP chunks can split a frame or contain several frames.
  let buffer = '';
  async function changed() {
    while (!buffer.includes('\n\n')) {
      const { value, done } = await reader.read();
      assert.equal(done, false);
      buffer += value;
    }
    const end = buffer.indexOf('\n\n') + 2;
    assert.equal(buffer.slice(0, end), 'data: changed\n\n');
    buffer = buffer.slice(end);
  }
  await changed();
  const { version } = (await api('subscription', owner.cookie)).data;
  const request = await api('renewal-request', owner.cookie, { version, plan: 'monthly' }, 201);
  await changed();
  const pending = reader.read();
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });

  // A disconnected event stream must leave the server and both sessions usable.
  const queue = (await api('admin/renewals', admin.cookie)).data;
  assert.deepEqual(queue.pending, [{ tenant: farm.tenant, id: request.data.renewal.id }]);
  const report = await fetch(origin + '/api/renewal-history?format=xlsx', {
    headers: { Cookie: owner.cookie },
    signal: t.signal,
  });
  assert.equal(report.status, 200);
  assert.match(report.headers.get('content-disposition'), /attachment;.*\.xlsx/);
  assert.match(report.headers.get('content-type'), /spreadsheetml\.sheet/);
  assert.deepEqual([...new Uint8Array(await report.arrayBuffer(), 0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  assert.match((await api('logout', owner.cookie, {})).header, /Max-Age=0/);
  await api('state', owner.cookie, undefined, 401);
  assert.equal((await api('admin/session', admin.cookie)).data.admin.username, 'platform');

  await t.test('تستجيب جميع المسارات عبر HTTP وترفض العمليات المحمية بلا جلسة', async () => {
    const { farmActions } = await import('../lib/server.mjs');
    const { platformActions } = await import('../lib/admin-api.mjs');
    const publicForms = new Set([
      'login',
      'setup',
      'register',
      'forgot-password',
      'reset-password',
      'expired-renewal',
      'admin/login',
      'admin/setup',
    ]);
    for (const [prefix, operations] of [
      ['', farmActions],
      ['admin/', platformActions],
    ]) {
      for (const key of Object.keys(operations)) {
        const [method, path] = key.split(' ');
        const endpoint = prefix + path;
        const response = await fetch(origin + '/api/' + endpoint, {
          method,
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: method === 'POST' ? '{}' : undefined,
          signal: t.signal,
        });
        assert.match(response.headers.get('content-type'), /application\/json/, key);
        const payload = await response.json();
        if (path === 'session' || path === 'logout') {
          assert.equal(response.status, 200, endpoint);
          if (path === 'session') assert.equal(payload[prefix ? 'admin' : 'user'], null);
        } else {
          const expected = publicForms.has(endpoint) ? [400, 403, 409] : [401];
          assert(expected.includes(response.status), endpoint + ' ' + response.status);
          assert.equal(typeof payload.error, 'string', endpoint);
        }
      }
    }
  });
});

test('تصل كل عملية إلى متحكم NestJS واحد بالمسار ونطاق الجلسة الصحيحين', async () => {
  const { AppModule } = await import('../backend/dist/app.module.js');
  const { RequestMethod } = await import('@nestjs/common');
  const { METHOD_METADATA, PATH_METADATA, MODULE_METADATA } = await import('@nestjs/common/constants.js');
  const { farmActions } = await import('../lib/server.mjs');
  const { platformActions } = await import('../lib/admin-api.mjs');
  const routes = new Map();
  for (const Controller of Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AppModule)) {
    const prefix = Reflect.getMetadata(PATH_METADATA, Controller);
    const service = {
      farm: (_req, _res, action) => ({ prefix: 'api', action }),
      platform: (_req, _res, action) => ({ prefix: 'api/admin', action }),
    };
    const controller = new Controller(service);
    for (const name of Object.getOwnPropertyNames(Controller.prototype)) {
      const method = Reflect.getMetadata(METHOD_METADATA, controller[name]);
      if (method === undefined) continue;
      const path = Reflect.getMetadata(PATH_METADATA, controller[name]);
      const key = RequestMethod[method] + ' ' + path;
      const selection = controller[name]();
      assert.equal(selection.prefix, prefix);
      assert.equal(typeof selection.action, 'function');
      assert.equal(routes.has(prefix + '/' + key), false);
      routes.set(prefix + '/' + key, selection.action);
    }
  }
  for (const [prefix, actions] of [
    ['api', farmActions],
    ['api/admin', platformActions],
  ]) {
    for (const [key, action] of Object.entries(actions)) {
      assert.equal(routes.get(prefix + '/' + key), action, key);
      routes.delete(prefix + '/' + key);
    }
  }
  assert.equal(routes.size, 0);
});
