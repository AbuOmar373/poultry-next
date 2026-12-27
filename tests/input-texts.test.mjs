import { loadReferenceFarm } from './fixtures/reference-farm.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDatabase } from '../lib/database.mjs';

test('نصوص المدخلات حسب لغة الموقع', async (t) => {
  delete process.env.DATABASE_URL;
  const testUrl = process.env.FARM_TEST_POSTGRES;
  if (testUrl) {
    const { Client } = await import('pg');
    const admin = new Client({ connectionString: testUrl });
    await admin.connect();
    const schema = 'poultry_texts_test_' + process.pid + '_' + Date.now();
    await admin.query('CREATE SCHEMA ' + schema);
    t.after(async () => {
      try {
        await closeDatabase();
        await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
      } finally {
        await admin.end();
      }
    });
    const url = new URL(testUrl);
    url.searchParams.set('options', '-c search_path=' + schema);
    process.env.DATABASE_URL = url.href;
  } else {
    const dir = mkdtempSync(path.join(tmpdir(), 'poultry-texts-'));
    process.env.FARM_DATA_DIR = dir;
    t.after(async () => {
      await closeDatabase();
      rmSync(dir, { recursive: true, force: true });
    });
  }

  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const sessions = new Map();
  async function request(endpoint, language, body, { as = 'owner', status = 200, mode = 'live' } = {}) {
    const response = await handle(
      new Request(origin + '/api/' + endpoint + '?mode=' + mode, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Cookie: sessions.get(as) ?? '',
          Origin: origin,
          'Content-Type': 'application/json',
          ...(language ? { 'X-Farm-Language': language } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
    const result = await response.json();
    assert.equal(response.status, status, endpoint + ' ' + (result.error ?? ''));
    if (response.ok && ['setup', 'login'].includes(endpoint))
      sessions.set(result.user.username, response.headers.get('set-cookie').split(';')[0]);
    return result;
  }
  const edit = (language, kind, key, fields, options) =>
    request('input-text', language, { kind, key, fields }, options);
  const state = (language, options) => request('state', language, undefined, options);
  const password = 'Test-input-texts-123';
  await request('setup', 'ar', { username: 'owner', name: 'المالك', password }, { status: 201 });
  const { start } = await state('ar');
  await loadReferenceFarm();

  await t.test('لغة اسم المستخدم مستقلة عن تفضيله، والاسم مشترك بين وضعي التشغيل', async () => {
    for (const [role, name] of [
      ['accountant', 'Accountant'],
      ['worker', 'Worker'],
    ]) {
      const credentials = { username: role, password };
      await request('users', 'en', { ...credentials, name, role, language: 'hi' }, { status: 201 });
      await request('login', 'ar', credentials);
    }
    await edit('hi', 'user', 'accountant', { name: 'लेखाकार' }, { mode: 'demo' });
    const listed = async (language) =>
      (await request('users', language)).users.find((u) => u.username === 'accountant');
    assert.equal((await listed('en')).name, 'Accountant');
    assert.equal((await listed('hi')).name, 'लेखाकार');
    assert.equal((await listed('ar')).name, 'محاسب');
    const { user } = await request('session', undefined, undefined, { as: 'accountant' });
    assert.equal(user.language, 'hi');
    assert.equal(user.name, 'लेखाकार');
    const login = await request('login', 'ar', { username: 'accountant', password });
    assert.equal(login.user.name, 'लेखाकार');
  });

  await request('settings', 'ar', { name: 'مزرعة النخيل', start });
  await edit('ar', 'barn', 'H01', { name: 'الحظيرة' });
  const item = { code: 'H01', name: 'أطباق', unit: 'حزمة', group: 'packing' };
  for (const [kind, value] of [
    ['item', item],
    ['location', { code: 'H01', name: 'المخزن' }],
    ['item', { code: 'CUSTOM-FEED', name: 'علف', unit: 'kg', group: 'feed' }],
  ]) {
    await request('master', 'ar', { kind, value }, { status: 201 });
  }
  const purchase = {
    type: 'purchase',
    ref: 'INV',
    date: start,
    party: 'المورد',
    note: 'توصيل',
    item: item.code,
    location: 'H01',
    qty: '5',
    price: '8',
  };
  const security = await request('master', 'ar', {
    kind: 'costItem', value: { name: 'الحراسة', group: 'services', source: 'service', active: true },
  }, { status: 201 });
  const expense = {
    type: 'expense',
    ref: 'EXP',
    date: start,
    party: 'الحارس',
    costItemId: security.id,
    admin: 'yes',
    amount: '20',
  };
  for (const event of [purchase, expense]) await request('event', 'ar', { event }, { status: 201 });
  const before = await state('ar');
  const original = (await request('backup', 'ar')).dataset;

  await t.test('تعديل ترجمة واحدة يحافظ على سائر اللغات وعلى القيم المحاسبية والنصوص الأصلية', async () => {
    await request('settings', 'en', { name: 'Palm Farm', start });
    await edit('en', 'barn', 'H01', { name: 'North barn' });
    await edit('en', 'location', 'H01', { name: 'Stockroom' });
    await edit('en', 'item', 'H01', { name: 'Trays', unit: 'bundle' });
    await edit('en', 'item', 'H01', { name: 'Egg trays' });
    await edit('ar', 'event', 'INV', { note: 'توصيل صباحي' });
    await edit('en', 'event', 'INV', { party: 'Supplier', note: 'Delivery' });
    await edit('en', 'event', 'EXP', { category: 'Security' });
    // No language header uses the authenticated account's current preference.
    await edit(undefined, 'item', 'H01', { name: 'ट्रे' }, { as: 'accountant' });
    await edit(undefined, 'event', 'INV', { party: 'आपूर्तिकर्ता' }, { as: 'accountant' });

    const [ar, en, hi] = await Promise.all([state('ar'), state('en'), state(undefined, { as: 'accountant' })]);
    assert.equal(ar.name, 'مزرعة النخيل');
    assert.equal(en.name, 'Palm Farm');
    assert.equal(en.barns[0].name, 'North barn');
    assert.equal(en.locations.find((l) => l.code === 'H01').name, 'Stockroom');
    assert.equal(en.records.find((e) => e.ref === 'EXP').detail, 'Security');
    for (const [data, name, unit, party, note] of [
      [ar, item.name, item.unit, purchase.party, 'توصيل صباحي'],
      [en, 'Egg trays', 'bundle', 'Supplier', 'Delivery'],
      [hi, 'ट्रे', 'बंडल', 'आपूर्तिकर्ता', 'सुबह की डिलीवरी'],
    ]) {
      assert.equal(data.items.find((i) => i.code === 'H01').name, name);
      assert.equal(data.inventory.find((i) => i.code === 'H01').unit, unit);
      assert.equal(data.records.find((e) => e.ref === 'INV').detail, name);
      assert.equal(data.records.find((e) => e.ref === 'INV').note, note);
      assert.equal(data.events.find((e) => e.ref === 'INV').party, party);
      assert.equal(data.invoices.find((e) => e.ref === 'INV').party, party);
      assert.deepEqual(data.report, before.report);
      assert.deepEqual(data.balances, before.balances);
      assert.equal(data.trialTotal, before.trialTotal);
    }
    const repeat = await request('event', 'ar', { event: purchase }, { status: 201 });
    assert.equal(repeat.alreadySaved, true);
    await request('event', 'en', { event: { ...purchase, party: 'Other' } }, { status: 400 });
    const { dataset, inputTexts } = await request('backup', 'en');
    assert.deepEqual(dataset, original);
    assert.ok(Array.isArray(inputTexts));
    const names = inputTexts.filter((x) => x.kind === 'item' && x.record_key === 'H01' && x.field === 'name');
    assert.deepEqual(names.map((x) => [x.language, x.value]).sort(), [
      ['ar', item.name],
      ['en', 'Egg trays'],
      ['hi', 'ट्रे'],
    ]);
    assert.ok(inputTexts.some((x) => x.kind === 'event' && x.language === 'ar' && x.value === purchase.party));
  });

  await t.test('فصل التجربة عن البيانات الفعلية ومنع تعديل المستند المقفل أو الملغى', async () => {
    const demo = { mode: 'demo' };
    await edit('en', 'barn', 'H01', { name: 'Demo barn' }, demo);
    await edit('en', 'event', 'AS-001', { name: 'Demo site' }, demo);
    await edit('en', 'event', 'AS-001', { category: 'equipment' }, { ...demo, status: 400 });
    const sample = await state('en', demo);
    assert.equal(sample.assets.find((a) => a.code === 'A001').name, 'Demo site');
    assert.equal(sample.barns[0].name, 'Demo barn');
    assert.equal((await state('en')).barns[0].name, 'North barn');
    await request('close', 'en', { month: '2026-06', confirmed: true }, demo);
    await edit('en', 'event', 'AS-001', { name: 'Locked' }, { ...demo, status: 400 });
    await request('void', 'ar', { ref: 'EXP', reason: 'اختبار إلغاء' });
    await edit('en', 'event', 'EXP', { category: 'Voided' }, { status: 400 });
  });

  await t.test('رفض تجاوز الصلاحيات وتعديل المعرّفات والأرقام والوحدات الثابتة واللغات غير المدعومة', async () => {
    await edit('en', 'item', 'H01', { name: 'Denied' }, { as: 'guest', status: 401 });
    await edit('en', 'item', 'H01', { name: 'Denied' }, { as: 'worker', status: 403 });
    await edit('en', 'event', 'INV', { party: 'Denied' }, { as: 'worker', status: 403 });
    await edit('en', 'user', 'owner', { name: 'Denied' }, { as: 'accountant', status: 403 });
    await request('settings', 'en', { name: 'Denied', start }, { as: 'accountant', status: 403 });
    const worker = await state('en', { as: 'worker' });
    assert.equal(worker.invoices, undefined);
    assert.equal(worker.inputTexts, undefined);
    assert.ok(!JSON.stringify(worker).includes('Supplier'));
    await edit('fr', 'item', 'H01', { name: 'Denied' }, { status: 400 });
    for (const [kind, key, fields] of [
      ['item', 'H01', { name: 'Denied', code: 'OTHER' }],
      ['item', 'H01', { name: '  ' }],
      ['item', 'H01', { unit: 'kg' }],
      ['item', 'H01', { unit: 'x'.repeat(31) }],
      ['item', 'CUSTOM-FEED', { unit: 'bag' }],
      ['barn', 'missing', { name: 'Missing' }],
      ['barn', 'H01', {}],
      ['event', 'INV', { party: 'Denied', price: '1' }],
      ['event', 'INV', { ref: 'OTHER' }],
      ['event', 'INV', { note: 'x'.repeat(501) }],
      ['event', 'INV', { category: 'Other' }],
      ['event', 'INV', { name: 'Unsupported' }],
      ['user', 'owner', { role: 'worker' }],
    ]) {
      await edit('en', kind, key, fields, { status: 400 });
    }
    const unchanged = await state('en');
    assert.equal(unchanged.invoices.find((e) => e.ref === 'INV').party, 'Supplier');
    assert.equal(unchanged.items.find((i) => i.code === 'H01').name, 'Egg trays');
  });
});
