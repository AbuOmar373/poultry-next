import { loadReferenceFarm } from './fixtures/reference-farm.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const dir = mkdtempSync(path.join(tmpdir(), 'poultry-api-'));
process.env.FARM_DATA_DIR = dir;
const testUrl = process.env.FARM_TEST_POSTGRES;
delete process.env.DATABASE_URL;
let admin, schema;
if (testUrl) {
  const { Client } = await import('pg');
  admin = new Client({ connectionString: testUrl });
  await admin.connect();
  schema = 'poultry_test_' + process.pid + '_' + Date.now();
  await admin.query('CREATE SCHEMA ' + schema);
  const url = new URL(testUrl);
  url.searchParams.set('options', '-c search_path=' + schema);
  process.env.DATABASE_URL = url.href;
}
const { handle } = await import('../lib/server.mjs');
const { closeDatabase } = await import('../lib/database.mjs');
test('API: المصادقة، فصل التجربة، الحفظ، منع التكرار، الصلاحيات، الإقفال', async (t) => {
  t.after(async () => {
    await closeDatabase();
    if (admin) {
      await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
      await admin.end();
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const base = 'http://localhost:3000';
  let cookie = '';
  async function request(p, body, token = cookie, origin = base, language) {
    const method = body === undefined ? 'GET' : 'POST';
    const r = await handle(
      new Request(base + '/api/' + p, {
        method,
        headers: {
          Cookie: token,
          Origin: origin,
          'Content-Type': 'application/json',
          ...(language ? { 'X-Farm-Language': language } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
    return { status: r.status, data: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] };
  }
  assert.equal((await request('state')).status, 401);
  const ownerCredentials = { username: 'owner', password: 'Test-only-password-123' };
  const setup = await request('setup', { ...ownerCredentials, name: 'مالك' }, '', base, 'en');
  assert.equal(setup.status, 201);
  assert.equal(setup.data.user.language, 'en');
  cookie = setup.cookie;
  await loadReferenceFarm();
  const s = await request('state?mode=demo&month=2026-06');
  assert.equal(s.status, 200);
  assert.equal(s.data.report.result, 506119);
  assert.equal(s.data.trialTotal, 32639316);
  assert.equal((await request('close', { mode: 'demo', month: '2026-06', confirmed: true })).status, 200);
  assert.equal(
    (
      await request('event', {
        mode: 'demo',
        event: { type: 'capital', ref: 'LOCK', date: '2026-06-30', amount: '5' },
      })
    ).status,
    400,
  );
  assert.equal((await request('reopen', { mode: 'demo', reason: 'اختبار' })).status, 200);
  const live = await request('state?mode=live');
  assert.equal(live.data.report.cash, 0);
  assert.equal(live.data.events.length, 0);
  const date = live.data.start;
  const e = { mode: 'live', event: { type: 'capital', ref: 'CAP', date, amount: '1000' } };
  assert.equal((await request('event', e)).status, 201);
  assert.equal((await request('event', e)).data.alreadySaved, true);
  assert.equal((await request('event', { ...e, event: { ...e.event, amount: '2000' } })).status, 400);
  assert.equal((await request('state?mode=live')).data.report.cash, 100000);
  const workerCredentials = { username: 'worker', password: 'Worker-test-password-123' };
  const added = await request('users', { ...workerCredentials, name: 'عامل', role: 'worker' }, cookie, base, 'en');
  assert.equal(added.status, 201);
  assert.equal(added.data.language, null);
  const listedUser = async (username) => (await request('users')).data.users.find((u) => u.username === username);
  assert.equal((await listedUser('worker')).language, null);
  const worker = await request('login', workerCredentials, '', base, 'hi');
  assert.equal(worker.status, 200);
  assert.equal(worker.data.user.language, 'hi');
  const ws = await request('state?mode=live', undefined, worker.cookie);
  assert.equal(ws.status, 200);
  assert.equal(ws.data.report.cash, undefined);
  assert.equal(ws.data.journal, undefined);
  assert.equal((await request('event', e, worker.cookie)).status, 403);
  assert.equal((await request('backup?mode=live', undefined, worker.cookie)).status, 403);
  assert.equal((await request('event', e, cookie, 'http://evil.invalid')).status, 403);
  assert.equal((await request('void', { mode: 'live', ref: 'CAP', reason: 'اختبار إلغاء موثق' })).status, 200);
  const exported = await request('backup?mode=live');
  assert.equal(exported.data.dataset.events[0].voided, true);
  assert.equal((await request('state?mode=live')).data.report.cash, 0);

  await t.test('يحدد المالك لغة الحساب عند إنشائه ويعدلها دون إنهاء الجلسة', async () => {
    const credentials = { username: 'keeper', password: 'Test-keeper-password' };
    const account = { ...credentials, name: 'أمين المستودع', role: 'warehouse' };
    assert.equal((await request('users', { ...account, language: 'fr' })).status, 400);
    assert.equal(await listedUser('keeper'), undefined);
    const created = await request('users', { ...account, language: 'hi' });
    assert.equal(created.status, 201);
    assert.equal(created.data.language, 'hi');
    assert.equal((await listedUser('keeper')).language, 'hi');

    const first = await request('login', credentials, '', base, 'ar');
    assert.equal(first.data.user.language, 'hi');
    const edit = { username: 'keeper', language: 'ar' };
    assert.equal((await request('user-language', edit, '')).status, 401);
    assert.equal((await request('user-language', edit, worker.cookie)).status, 403);
    assert.equal((await request('users', undefined, worker.cookie)).status, 403);
    assert.equal((await request('user-language', { ...edit, username: 'missing' })).status, 400);
    assert.equal((await request('user-language', { ...edit, language: 'fr' })).status, 400);
    assert.equal((await listedUser('keeper')).language, 'hi');

    const changed = await request('user-language', edit);
    assert.equal(changed.status, 200);
    assert.deepEqual(changed.data, edit);
    assert.equal((await listedUser('keeper')).language, 'ar');
    assert.equal((await request('session', undefined, first.cookie)).data.user.language, 'ar');
    const next = await request('login', credentials, '', base, 'hi');
    assert.equal(next.data.user.language, 'ar');
    assert.equal((await request('language', { language: 'en' }, next.cookie)).status, 200);
    assert.equal((await listedUser('keeper')).language, 'en');
    assert.equal((await listedUser('owner')).language, 'en');
    assert.equal((await listedUser('worker')).language, 'hi');
  });

  await t.test('تتغيّر لغة الحساب في جلساته ويصل إشعار منفصل للمالك', { timeout: 10000 }, async (t) => {
    const endpoint = base + '/api/language-events';
    assert.equal((await handle(new Request(endpoint))).status, 401);

    async function subscribe(token) {
      const controller = new AbortController();
      const response = await handle(
        new Request(endpoint, {
          headers: { Cookie: token, Accept: 'text/event-stream' },
          signal: controller.signal,
        }),
      );
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /^text\/event-stream/);
      const reader = response.body.getReader();
      t.after(() => reader.cancel());
      async function expectFrame(frame) {
        const { value, done } = await reader.read();
        assert.equal(done, false);
        assert.equal(new TextDecoder().decode(value), frame);
      }
      const changed = () => expectFrame('data: changed\n\n');
      await changed();
      return {
        changed,
        usersChanged: () => expectFrame('event: user-languages\ndata: changed\n\n'),
        cancel: () => reader.cancel(),
        async abort() {
          controller.abort();
          // Closing drains any queued frames. An unrelated update would appear here.
          assert.equal((await reader.read()).done, true);
        },
      };
    }

    const secondLogin = await request('login', workerCredentials, '', base, 'en');
    const secondOwner = await request('login', ownerCredentials, '', base, 'hi');
    const owners = [await subscribe(cookie), await subscribe(secondOwner.cookie)];
    const first = await subscribe(worker.cookie);
    const second = await subscribe(secondLogin.cookie);
    const edit = { username: 'worker', language: 'ar' };
    assert.equal((await request('user-language', { ...edit, language: 'fr' })).status, 400);
    assert.equal((await request('language', { language: 'fr' }, worker.cookie)).status, 400);
    assert.equal((await request('user-language', edit)).status, 200);
    await Promise.all([first.changed(), second.changed(), ...owners.map((stream) => stream.usersChanged())]);
    assert.equal((await request('session', undefined, worker.cookie)).data.user.language, 'ar');

    await second.cancel();
    assert.equal((await request('language', { language: 'hi' }, secondLogin.cookie)).status, 200);
    await Promise.all([first.changed(), ...owners.map((stream) => stream.usersChanged())]);
    assert.equal((await request('session', undefined, worker.cookie)).data.user.language, 'hi');
    assert.equal((await listedUser('worker')).language, 'hi');
    assert.equal((await request('session', undefined, cookie)).data.user.language, 'en');
    assert.equal((await request('session', undefined, secondOwner.cookie)).data.user.language, 'en');

    // An owner's own changes use the ordinary frame. A stray admin notification
    // from a rejected write above would also fail this check.
    for (const language of ['ar', 'en']) {
      assert.equal((await request('language', { language })).status, 200);
      await Promise.all(owners.map((stream) => stream.changed()));
    }
    // The worker must not have received any of the owner's updates.
    await first.abort();
    await Promise.all(owners.map((stream) => stream.abort()));
  });

  await t.test('تُحفظ لغة كل مستخدم على حدة وتُستعاد عند الدخول من جهاز آخر', async () => {
    const sessionLanguage = async (token) => (await request('session', undefined, token)).data.user.language;
    assert.equal(await sessionLanguage(cookie), 'en');
    assert.equal(await sessionLanguage(worker.cookie), 'hi');
    assert.equal((await request('state?mode=demo')).data.name, 'Egg farm — demo');
    assert.match((await request('state?mode=demo', undefined, worker.cookie)).data.name, /उदाहरण/);
    assert.equal((await request('language', { language: 'ar' }, '')).status, 401);
    for (const language of ['fr', '', null, ['en'], undefined]) {
      assert.equal((await request('language', { language }, worker.cookie)).status, 400);
    }
    assert.equal(await sessionLanguage(worker.cookie), 'hi');

    // A client-supplied username must never select the account being updated.
    const saved = await request('language', { username: 'owner', language: 'ar' }, worker.cookie);
    assert.equal(saved.status, 200);
    assert.equal(saved.data.language, 'ar');
    assert.equal(await sessionLanguage(worker.cookie), 'ar');
    assert.equal(await sessionLanguage(cookie), 'en');

    assert.equal((await request('logout', {}, worker.cookie)).status, 200);
    const reconnected = await request('login', workerCredentials, '', base, 'en');
    assert.equal(reconnected.data.user.language, 'ar');
    const changed = await request(
      'password',
      {
        current: workerCredentials.password,
        password: 'New-worker-password-123',
      },
      reconnected.cookie,
      base,
      'hi',
    );
    assert.equal(changed.status, 200);
    assert.equal(changed.data.user.language, 'ar');
    assert.equal(await sessionLanguage(changed.cookie), 'ar');

    const owner = await request('login', ownerCredentials, '', base, 'hi');
    assert.equal(owner.data.user.language, 'en');
    assert.equal((await request('language', { language: 'hi' }, owner.cookie)).data.language, 'hi');
    assert.equal(await sessionLanguage(cookie), 'hi');
    assert.equal(await sessionLanguage(changed.cookie), 'ar');
  });
});
