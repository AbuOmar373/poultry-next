import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('تصل تعديلات الترجمات إلى الجلسات النشطة حسب لغة كل مستخدم', { timeout: 15000 }, async (t) => {
  process.env.FARM_TRANSLATION = 'glossary';
  delete process.env.DATABASE_URL;
  const testUrl = process.env.FARM_TEST_POSTGRES;
  if (testUrl) {
    const { Client } = await import('pg');
    const admin = new Client({ connectionString: testUrl });
    await admin.connect();
    const schema = 'poultry_live_translations_test_' + process.pid + '_' + Date.now();
    await admin.query('CREATE SCHEMA ' + schema);
    t.after(async () => {
      try {
        await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
      } finally {
        await admin.end();
      }
    });
    const url = new URL(testUrl);
    url.searchParams.set('options', '-c search_path=' + schema);
    process.env.DATABASE_URL = url.href;
  } else {
    const dir = mkdtempSync(path.join(tmpdir(), 'poultry-live-translations-'));
    process.env.FARM_DATA_DIR = dir;
    const { database } = await import('../lib/database.mjs');
    t.after(() => {
      database().close();
      rmSync(dir, { recursive: true, force: true });
    });
  }

  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const sessions = new Map();
  async function request(endpoint, body, { as = 'owner', mode = 'live', status = 200 } = {}) {
    const response = await handle(
      new Request(origin + '/api/' + endpoint + '?mode=' + mode, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Cookie: sessions.get(as) ?? '', Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    const data = await response.json();
    assert.equal(response.status, status, endpoint + ' ' + (data.error ?? ''));
    if (endpoint === 'setup' || endpoint === 'login')
      sessions.set(as, response.headers.get('set-cookie').split(';')[0]);
    return data;
  }
  async function subscribe(as) {
    const response = await handle(
      new Request(origin + '/api/language-events', { headers: { Cookie: sessions.get(as) } }),
    );
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    t.after(() => reader.cancel());
    async function expectFrame(frame) {
      const { value, done } = await reader.read();
      assert.equal(done, false, as);
      assert.equal(new TextDecoder().decode(value), frame, as);
    }
    await expectFrame('data: changed\n\n');
    return {
      updated: (scope) => expectFrame('event: translations\ndata: ' + scope + '\n\n'),
      async closed() {
        assert.equal((await reader.read()).done, true);
      },
    };
  }
  async function row(kind, key, mode = 'live') {
    const { rows } = await request('translations', undefined, { mode });
    return rows.find((r) => r.kind === kind && r.key === key && r.field === 'name');
  }
  const edit = ({ kind, key, field, version }, values, options) =>
    request('translations', { kind, key, field, version, values }, options);
  const state = (as, mode) => request('state', undefined, { as, mode });
  const password = 'Translations-live-123';
  await request('setup', { username: 'owner', name: 'المالك', password }, { status: 201 });
  for (const [role, language] of [
    ['accountant', 'en'],
    ['worker', 'hi'],
  ]) {
    const login = { username: role, password };
    await request('users', { ...login, role, name: 'سعيد', language }, { status: 201 });
    await request('login', login, { as: role });
  }
  await request('login', { username: 'worker', password }, { as: 'second' });
  const value = { code: 'B99', name: 'الحظيرة الشمالية' };
  await request('master', { kind: 'barn', value }, { status: 201 });
  const tabs = await Promise.all(['owner', 'accountant', 'worker', 'worker', 'second'].map(subscribe));
  const received = (scope) => Promise.all(tabs.map((tab) => tab.updated(scope)));

  const barn = await row('barn', value.code);
  await edit(barn, { en: 'North house' });
  await received('live');
  const current = await row('barn', value.code);
  await edit(current, { en: 'North house' });
  await edit(current, { en: '' }, { status: 400 });
  await edit(barn, { en: 'Stale' }, { status: 409 });
  await edit(current, { en: 'Denied' }, { as: 'guest', status: 401 });
  await edit(current, { en: 'Denied' }, { as: 'worker', status: 403 });

  // The next frame must be global. A duplicate or a rejected edit would have queued a live frame.
  await edit(await row('user', 'worker'), { hi: 'शेड कर्मचारी' });
  await received('global');
  assert.equal((await state('worker', 'demo')).userName, 'शेड कर्मचारी');

  // Read as soon as the event arrives, even if the editor is still awaiting its POST.
  await Promise.all([
    received('live').then(async () => {
      assert.equal((await state('worker')).barns[0].name, 'दक्षिणी शेड');
      assert.equal((await state('accountant')).barns[0].name, 'North house');
      assert.equal((await state('owner')).barns[0].name, 'الحظيرة الجنوبية');
    }),
    edit(current, { ar: 'الحظيرة الجنوبية' }),
  ]);
  const revoked = tabs.pop();
  await request('logout', {}, { as: 'second' });
  await edit(await row('barn', 'H01', 'demo'), { hi: 'पहला शेड' }, { mode: 'demo' });
  await Promise.all([received('demo'), revoked.closed()]);
  assert.equal((await state('worker', 'demo')).barns.find((b) => b.code === 'H01').name, 'पहला शेड');
  assert.equal((await state('worker')).barns[0].name, 'दक्षिणी शेड');
});
