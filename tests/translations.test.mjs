import { loadReferenceFarm } from './fixtures/reference-farm.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('إدارة ترجمات المدخلات من الإعدادات', async (t) => {
  process.env.FARM_TRANSLATION = 'glossary';
  delete process.env.DATABASE_URL;
  const testUrl = process.env.FARM_TEST_POSTGRES;
  if (testUrl) {
    const { Client } = await import('pg');
    const admin = new Client({ connectionString: testUrl });
    await admin.connect();
    const schema = 'poultry_translations_test_' + process.pid + '_' + Date.now();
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
    const dir = mkdtempSync(path.join(tmpdir(), 'poultry-translations-'));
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
  async function request(endpoint, body, { mode = 'live', as = 'owner', lang = 'ar', status = 200 } = {}) {
    const response = await handle(
      new Request(origin + '/api/' + endpoint + '?mode=' + mode, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Cookie: sessions.get(as) ?? '',
          Origin: origin,
          'Content-Type': 'application/json',
          'X-Farm-Language': lang,
        },
        body: JSON.stringify(body),
      }),
    );
    const data = await response.json();
    const reason = endpoint + ' ' + response.status + ' ' + (data.error ?? '');
    if (Array.isArray(status)) assert.ok(status.includes(response.status), reason);
    else assert.equal(response.status, status, reason);
    if (endpoint === 'setup' || endpoint === 'login')
      sessions.set(body.username, response.headers.get('set-cookie').split(';')[0]);
    return data;
  }
  const list = async (options) => (await request('translations', undefined, options)).rows;
  function find(rows, kind, key, field = 'name') {
    const row = rows.find((r) => r.kind === kind && r.key === key && r.field === field);
    assert.ok(row, [kind, key, field].join('/'));
    assert.ok(typeof row.version === 'string' && row.version.length);
    return row;
  }
  const edit = ({ kind, key, field, version }, values, options) =>
    request('translations', { kind, key, field, version, values }, options);
  const password = 'Translation-tests-123';
  await request('setup', { username: 'owner', name: 'صاحب المزرعة', password }, { status: 201 });
  for (const role of ['accountant', 'worker', 'warehouse']) {
    const login = { username: role, password };
    await request('users', { ...login, role, name: 'سعيد', language: 'hi' }, { status: 201 });
    await request('login', login);
  }
  const { start } = await request('state');
  await loadReferenceFarm();
  await request('input-text', { kind: 'barn', key: 'H01', fields: { name: 'الحظيرة الشمالية' } });
  for (const [kind, value] of [
    ['item', { code: 'PACK', name: 'أطباق البيض', group: 'packing', unit: 'صندوق' }],
    ['item', { code: 'FEED', name: 'علف', group: 'feed', unit: 'kg' }],
  ])
    await request('master', { kind, value }, { status: 201 });
  const demo = { mode: 'demo' };
  const accountant = { as: 'accountant' };

  await t.test('الصلاحيات وفصل أسماء العرض العامة عن إعدادات المزرعة', async () => {
    const all = await list();
    const farm = find(all, 'farm', 'live');
    const user = find(all, 'user', 'worker');
    const barn = find(all, 'barn', 'H01');
    for (const as of ['guest', 'worker', 'warehouse']) {
      const denied = { as, status: as === 'guest' ? 401 : 403 };
      await list(denied);
      await edit(barn, { en: 'Denied' }, denied);
    }
    const subset = await list(accountant);
    assert.ok(!subset.some((r) => ['user', 'farm'].includes(r.kind)));
    for (const row of [farm, user]) await edit(row, { en: 'Denied' }, { ...accountant, status: 403 });
    assert.equal((await edit(user, { hi: 'शेड कर्मचारी' })).ok, true);
    assert.equal(find(await list(demo), 'user', 'worker').translations.hi.origin, 'manual');
    const { user: current } = await request('session', undefined, { as: 'worker', lang: 'hi' });
    assert.equal(current.name, 'शेड कर्मचारी');
    assert.equal(current.language, 'hi');
    await edit(farm, { en: 'Green Valley' });
    const state = await request('state', undefined, { lang: 'en' });
    assert.equal(state.name, 'Green Valley');
    assert.equal(state.start, start);
    assert.notEqual(find(await list(demo), 'farm', 'demo').translations.en.value, state.name);
  });

  await t.test('تمييز الأصل والترجمة الآلية والمدمجة واليدوية وحفظ أكثر من لغة في طلب واحد', async () => {
    const row = find(await list(accountant), 'barn', 'H01');
    assert.equal(row.locked, false);
    assert.deepEqual(row.translations.ar, { value: 'الحظيرة الشمالية', origin: 'source' });
    assert.deepEqual(row.translations.en, { value: 'North barn', origin: 'auto' });
    // An unchanged Hindi field sent with the edit must remain eligible for regeneration.
    await edit(
      row,
      { en: 'West house', ar: 'الحظيرة الغربية', hi: row.translations.hi.value },
      {
        ...accountant,
        lang: 'hi',
      },
    );
    const updated = find(await list(), 'barn', 'H01');
    assert.deepEqual(updated.translations.en, { value: 'West house', origin: 'manual' });
    assert.deepEqual(updated.translations.hi, { value: 'पश्चिमी शेड', origin: 'auto' });
    await edit(updated, { ar: 'الحظيرة الجنوبية' });
    assert.equal((await request('state', undefined, { lang: 'en' })).barns[0].name, 'West house');
    const seeded = find(await list(demo), 'barn', 'H01');
    assert.deepEqual(seeded.translations.en, { value: 'Poultry house 1', origin: 'builtin' });
    await edit(seeded, { hi: 'पहला शेड' }, demo);
    const translated = find(await list(demo), 'barn', 'H01').translations;
    assert.deepEqual(translated.hi, { value: 'पहला शेड', origin: 'manual' });
    assert.deepEqual(translated.ar, seeded.translations.ar);
    assert.deepEqual(translated.en, seeded.translations.en);
  });

  await t.test('رفض التعديل الجزئي غير الصالح ومنع استبدال تصحيح أحدث', async () => {
    const all = await list();
    assert.ok(!all.some((r) => r.kind === 'item' && r.key === 'FEED' && r.field === 'unit'));
    const unit = find(all, 'item', 'PACK', 'unit');
    for (const hi of [' ', 'kg', 'x'.repeat(31), null])
      await edit(unit, { ar: 'قطعة', en: 'Rejected', hi }, { status: 400 });
    for (const values of [{}, { fr: 'Boîte' }]) await edit(unit, values, { status: 400 });
    await edit({ ...unit, version: undefined }, { en: 'Rejected' }, { status: 400 });
    assert.deepEqual(find(await list(), 'item', 'PACK', 'unit'), unit);
    await edit(unit, { en: 'Crate', hi: 'पेटी' });
    const conflict = await edit(unit, { en: 'Stale' }, { ...accountant, lang: 'en', status: 409 });
    assert.ok(conflict.error && !/[\u0600-\u06ff]/.test(conflict.error));
    const latest = find(await list(), 'item', 'PACK', 'unit');
    assert.notEqual(latest.version, unit.version);
    assert.deepEqual(latest.translations.en, { value: 'Crate', origin: 'manual' });
    assert.deepEqual(latest.translations.hi, { value: 'पेटी', origin: 'manual' });
  });

  await t.test('عند الحفظ المتزامن تنجح نسخة واحدة فقط دون خلط اللغات', async () => {
    const item = find(await list(), 'item', 'PACK');
    const changes = [
      { en: 'Bulk trays', hi: 'बड़ी ट्रे' },
      { en: 'Small trays', hi: 'छोटी ट्रे' },
    ];
    const results = await Promise.all(
      changes.map((values, i) => edit(item, values, { as: i ? 'accountant' : 'owner', status: [200, 409] })),
    );
    assert.equal(results.filter((r) => r.ok).length, 1);
    const winner = changes[results.findIndex((r) => r.ok)];
    const { translations } = find(await list(), 'item', 'PACK');
    assert.equal(translations.en.value, winner.en);
    assert.equal(translations.hi.value, winner.hi);
  });

  await t.test('إكمال نص مفقود مع ثبات المستند وحماية الفترات المقفلة واستبعاد الملغى', async () => {
    const event = { ref: 'E1', type: 'capital', date: start, amount: '100', note: 'نص تجريبي خارج القاموس' };
    await request('event', { event }, { status: 201 });
    const rows = (await list(accountant)).filter((row) => row.kind === 'event');
    assert.equal(rows.length, 1);
    const note = find(rows, 'event', event.ref, 'note');
    assert.deepEqual(note.translations.en, { value: '', origin: 'missing' });
    await edit({ ...note, field: 'amount' }, { en: '5000' }, { status: 400 });
    await edit(note, { en: 'Capital contribution' }, accountant);
    const state = await request('state', undefined, { lang: 'en' });
    assert.equal(state.events[0].note, 'Capital contribution');
    assert.equal(state.events[0].amount, event.amount);
    assert.equal((await request('backup')).dataset.events[0].note, event.note);
    await request('void', { ref: event.ref, reason: 'اختبار' });
    assert.ok(!(await list()).some((row) => row.kind === 'event' && row.key === event.ref));
    await request('close', { month: '2026-06', confirmed: true }, demo);
    const locked = find(await list(demo), 'event', 'AS-001');
    assert.equal(locked.locked, true);
    await edit(locked, { en: 'Blocked' }, { ...demo, status: 400 });
    assert.deepEqual(find(await list(demo), 'event', 'AS-001'), locked);
  });
});
