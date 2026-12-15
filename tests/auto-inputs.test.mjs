import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('ترجمة المدخلات عند الحفظ وحماية التعديلات اليدوية', async (t) => {
  // Exercise the real save path without a model download or a network translator.
  process.env.FARM_TRANSLATION = 'glossary';
  delete process.env.DATABASE_URL;
  const testUrl = process.env.FARM_TEST_POSTGRES;
  if (testUrl) {
    const { Client } = await import('pg');
    const admin = new Client({ connectionString: testUrl });
    await admin.connect();
    const schema = 'poultry_auto_inputs_test_' + process.pid + '_' + Date.now();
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
    const dir = mkdtempSync(path.join(tmpdir(), 'poultry-auto-inputs-'));
    process.env.FARM_DATA_DIR = dir;
    const { database } = await import('../lib/database.mjs');
    t.after(() => {
      database().close();
      rmSync(dir, { recursive: true, force: true });
    });
  }

  // Simulate a deployment that already stores hand-written translations but
  // does not yet have an origin column. Use the live dataset's built-in warehouse.
  const { transact } = await import('../lib/database.mjs');
  await transact((db) =>
    db.exec(`CREATE TABLE input_texts (
      mode TEXT NOT NULL, kind TEXT NOT NULL, record_key TEXT NOT NULL,
      field TEXT NOT NULL, language TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY (mode,language,kind,record_key,field)
    );
    INSERT INTO input_texts VALUES ('live','location','MAIN','name','en','Legacy depot');`),
  );

  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const sessions = new Map();
  async function request(endpoint, language, body, status = 200, as = 'owner', translation) {
    const response = await handle(
      new Request(origin + '/api/' + endpoint + '?mode=live', {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Cookie: sessions.get(as) ?? '',
          Origin: origin,
          'Content-Type': 'application/json',
          'X-Farm-Language': language,
        },
        body: JSON.stringify(body),
      }),
    );
    const data = await response.json();
    assert.equal(response.status, status, endpoint + ' ' + (data.error ?? ''));
    if (translation) assert.equal(response.headers.get('x-farm-translation'), translation);
    if (endpoint === 'setup' || endpoint === 'login')
      sessions.set(body.username, response.headers.get('set-cookie').split(';')[0]);
    return data;
  }
  const states = () => Promise.all(['ar', 'en', 'hi'].map((language) => request('state', language)));
  const edit = (language, kind, key, fields, status, as) =>
    request('input-text', language, { kind, key, fields }, status, as);
  const password = 'Auto-translation-123';
  await request('setup', 'ar', { username: 'owner', name: 'صاحب المزرعة', password }, 201);
  const { start } = await request('state', 'ar');
  await request(
    'users',
    'en',
    { username: 'staff', name: 'Farm manager', role: 'worker', language: 'hi', password },
    201,
  );
  await request('login', 'ar', { username: 'staff', password });

  await t.test('الترقية تحمي الترجمات اليدوية السابقة وتملأ اللغة الناقصة عند التعديل', async () => {
    const legacy = (await request('backup', 'en')).inputTexts.find(
      (row) => row.record_key === 'MAIN' && row.language === 'en',
    );
    assert.equal(legacy.origin, 'manual');
    await edit('ar', 'location', 'MAIN', { name: 'مستودع الأعلاف' });
    assert.deepEqual(
      (await states()).map((s) => s.locations.find((w) => w.code === 'MAIN').name),
      ['مستودع الأعلاف', 'Legacy depot', 'दाने का गोदाम'],
    );
  });

  await t.test('يُترجم الاسم بلغة الإدخال مع بقاء لغة الحساب والصلاحيات مستقلة', async () => {
    const listStaff = async (lang) => (await request('users', lang)).users.find((u) => u.username === 'staff');
    assert.deepEqual(
      (await states()).map((s) => s.userName),
      ['صاحب المزرعة', 'Farm owner', 'फ़ार्म मालिक'],
    );
    assert.equal((await listStaff('ar')).name, 'مدير المزرعة');
    assert.equal((await listStaff('hi')).name, 'फ़ार्म प्रबंधक');
    await edit('ar', 'user', 'staff', { name: 'مدير الفرع' });
    await edit('en', 'user', 'staff', { name: 'Farm owner' });
    assert.equal((await listStaff('ar')).name, 'مدير الفرع');
    assert.equal((await listStaff('hi')).name, 'फ़ार्म मालिक');
    assert.equal((await listStaff('ar')).language, 'hi');
    await edit('en', 'user', 'staff', { name: 'Denied' }, 403, 'staff');
    await request('settings', 'en', { name: 'Denied', start }, 403, 'staff');
  });

  await t.test('تحديث اسم المزرعة يحدّث الترجمة الآلية وحدها', async () => {
    const names = async () => (await states()).map((s) => s.name);
    await request('settings', 'ar', { name: 'مزرعة النخيل', start });
    assert.deepEqual(await names(), ['مزرعة النخيل', 'Al Nakheel Farm', 'अल नखील फ़ार्म']);
    await request('settings', 'en', { name: 'Palm Grove', start });
    assert.deepEqual(await names(), ['مزرعة النخيل', 'Palm Grove', 'अल नखील फ़ार्म']);
    await request('settings', 'ar', { name: 'مزرعة السلام', start });
    assert.deepEqual(await names(), ['مزرعة السلام', 'Palm Grove', 'अल सलाम फ़ार्म']);
  });

  const item = { code: 'PACK', name: 'Egg trays', group: 'packing', unit: 'Box' };
  for (const [lang, kind, value] of [
    ['ar', 'barn', { code: 'N', name: 'الحظيرة الشمالية' }],
    ['en', 'item', item],
    ['hi', 'location', { code: 'WH', name: 'मुख्य गोदाम' }],
  ]) {
    await request('master', lang, { kind, value }, 201);
  }
  await t.test('توليد اللغتين الأخريين من كل لغة موقع مع ثبات رموز التعريفات', async () => {
    const all = await states();
    assert.deepEqual(
      all.map((s) => s.barns.find((b) => b.code === 'N').name),
      ['الحظيرة الشمالية', 'North barn', 'उत्तरी शेड'],
    );
    assert.deepEqual(
      all.map((s) => s.locations.find((w) => w.code === 'WH').name),
      ['المستودع الرئيسي', 'Main warehouse', 'मुख्य गोदाम'],
    );
    assert.deepEqual(
      all.map((s) => s.items.find((i) => i.code === item.code).name),
      ['أطباق البيض', item.name, 'अंडों की ट्रे'],
    );
    assert.deepEqual(
      all.map((s) => s.items.find((i) => i.code === item.code).unit),
      ['صندوق', item.unit, 'डिब्बा'],
    );
    await edit('ar', 'barn', 'N', { name: 'الحظيرة 3' }, 403, 'staff');
    const { inputTexts } = await request('backup', 'ar');
    assert.ok(!inputTexts.some((row) => row.kind === 'user'));
    for (const [kind, key, source] of [
      ['barn', 'N', 'ar'],
      ['item', item.code, 'en'],
      ['location', 'WH', 'hi'],
    ]) {
      const rows = inputTexts.filter((x) => x.kind === kind && x.record_key === key && x.field === 'name');
      assert.deepEqual(rows.map((x) => x.language).sort(), ['ar', 'en', 'hi']);
      for (const row of rows) assert.equal(row.origin, row.language === source ? 'source' : 'auto');
    }
  });

  await t.test('حماية حقل واحد من الفاتورة دون تجميد الحقول الأخرى أو تغيير الحسابات', async () => {
    const event = {
      type: 'purchase',
      ref: 'INV-1',
      date: start,
      item: item.code,
      location: 'WH',
      qty: '2',
      price: '7',
      party: 'مزرعة النخيل',
      note: 'توصيل',
    };
    await request('event', 'ar', { event }, 201);
    const before = await request('state', 'en');
    assert.equal(before.invoices[0].party, 'Al Nakheel Farm');
    assert.equal(before.records[0].note, 'Delivery');
    await edit('hi', 'event', event.ref, { party: 'स्थानीय आपूर्तिकर्ता' });
    await edit('ar', 'event', event.ref, { party: 'مزرعة السلام', note: 'توصيل صباحي' });
    // A client retry must not recreate translations or erase the manual override.
    await request('event', 'ar', { event }, 201);
    const all = await states();
    assert.deepEqual(
      all.map((s) => s.invoices[0].party),
      ['مزرعة السلام', 'Al Salam Farm', 'स्थानीय आपूर्तिकर्ता'],
    );
    assert.deepEqual(
      all.map((s) => s.records[0].note),
      ['توصيل صباحي', 'Morning delivery', 'सुबह की डिलीवरी'],
    );
    for (const s of all) {
      assert.deepEqual(s.balances, before.balances);
      assert.equal(s.trialTotal, before.trialTotal);
      assert.equal(s.invoices[0].ref, event.ref);
    }
    const { dataset, inputTexts } = await request('backup', 'en');
    assert.equal(dataset.events[0].party, event.party);
    assert.equal(dataset.events[0].note, event.note);
    const rows = inputTexts.filter((x) => x.kind === 'event' && x.record_key === event.ref);
    assert.equal(rows.length, 6);
    for (const row of rows) {
      const manual = row.language === 'hi' && row.field === 'party';
      assert.equal(row.origin, row.language === 'ar' ? 'source' : manual ? 'manual' : 'auto');
    }
  });

  await t.test('عند تزامن تعديل الأصل مع تصحيح يدوي تُحفظ القيمتان', async () => {
    await Promise.all([
      edit('ar', 'barn', 'N', { name: 'الحظيرة 3' }),
      edit('hi', 'barn', 'N', { name: 'तीसरा शेड' }),
    ]);
    const names = async () => (await states()).map((s) => s.barns.find((b) => b.code === 'N').name);
    assert.deepEqual(await names(), ['الحظيرة 3', 'Barn 3', 'तीसरा शेड']);
    await edit('ar', 'barn', 'N', { name: 'حظيرة للتجارب الموسمية' });
    assert.deepEqual(await names(), ['حظيرة للتجارب الموسمية', 'حظيرة للتجارب الموسمية', 'तीसरा शेड']);
  });

  await t.test('تعذّر الترجمة لا يمنع حفظ الأصل أو إدخال ترجمة يدوية لاحقًا', async () => {
    const value = { code: 'EXTRA', name: 'حظيرة اختبار خارج القاموس' };
    await request('master', 'ar', { kind: 'barn', value }, 201, 'owner', 'partial');
    const names = async () => (await states()).map((s) => s.barns.find((x) => x.code === value.code).name);
    assert.deepEqual(await names(), [value.name, value.name, value.name]);
    await edit('en', 'barn', value.code, { name: 'Manual name' });
    await edit('ar', 'barn', value.code, { name: 'الحظيرة 3' });
    assert.deepEqual(await names(), ['الحظيرة 3', 'Manual name', 'शेड 3']);
  });

  await t.test('يظهر أحدث نص عند غياب الترجمة ولا يتحول إلى تصحيح يدوي عند حفظ الإعدادات دون تغيير', async () => {
    const name = 'مزرعة تجريبية خارج القاموس';
    await request('settings', 'ar', { name, start });
    assert.equal((await request('state', 'hi')).name, name);
    await request('settings', 'hi', { name, start });
    await request('settings', 'ar', { name: 'مزرعة الدواجن', start });
    assert.deepEqual(
      (await states()).map((s) => s.name),
      ['مزرعة الدواجن', 'Palm Grove', 'पोल्ट्री फ़ार्म'],
    );
    await edit('ar', 'user', 'owner', { name });
    const { users } = await request('users', 'en');
    assert.equal(users.find((u) => u.username === 'owner').name, name);
    assert.equal((await request('state', 'hi')).userName, name);
  });
});
