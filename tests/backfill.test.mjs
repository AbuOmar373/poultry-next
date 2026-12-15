import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { compute } from '../lib/engine.mjs';

test('ترجمة المدخلات السابقة مع حماية النصوص المحفوظة', async (t) => {
  process.env.FARM_TRANSLATION = 'glossary';
  delete process.env.DATABASE_URL;
  const testUrl = process.env.FARM_TEST_POSTGRES;
  if (testUrl) {
    const { Client } = await import('pg');
    const admin = new Client({ connectionString: testUrl });
    await admin.connect();
    const schema = 'poultry_backfill_test_' + process.pid + '_' + Date.now();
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
    const dir = mkdtempSync(path.join(tmpdir(), 'poultry-backfill-'));
    process.env.FARM_DATA_DIR = dir;
    const { database } = await import('../lib/database.mjs');
    t.after(() => {
      database().close();
      rmSync(dir, { recursive: true, force: true });
    });
  }

  const { transact } = await import('../lib/database.mjs');
  const { withStore } = await import('../lib/store.mjs');
  await withStore(() => {}, false);
  // Insert legacy payloads directly so the normal save path cannot translate them.
  await transact(async (db) => {
    await db.exec(`INSERT INTO tenants(id,created) VALUES ('main','2026-01-01');
      INSERT INTO datasets(tenant_id,mode,name,start,closed_through) VALUES
      ('main','live','مزرعة النخيل','2026-01-01','2026-01-31'),
      ('main','demo','مزرعة البيض — مثال تعليمي','2026-01-01','');
      INSERT INTO users(tenant_id,username,name,role,salt,hash,preferred_language)
      VALUES ('main','staff','مدير المزرعة','worker','unused','unused','hi');`);
    for (const [mode, kind, record] of [
      ['live', 'barn', { code: 'B99', name: 'الحظيرة الشمالية' }],
      ['demo', 'barn', { code: 'B99', name: 'South barn' }],
      ['live', 'item', { code: 'PACK', name: 'Egg trays', group: 'packing', unit: 'Box' }],
      ['live', 'item', { code: 'FEED', name: 'علف', group: 'feed', unit: 'كجم' }],
      ['live', 'location', { code: 'WH', name: 'مستودع الأعلاف' }],
    ]) {
      await db
        .prepare('INSERT INTO masters(tenant_id,mode,kind,code,payload) VALUES(?,?,?,?,?)')
        .run('main', mode, kind, record.code, JSON.stringify(record));
    }
    for (const event of [
      { type: 'capital', ref: 'CLOSED', date: '2026-01-31', amount: '20', note: 'توصيل' },
      { type: 'capital', ref: 'VOID', amount: '12', note: 'توصيل' },
      {
        type: 'expense',
        ref: 'BILL',
        amount: '5',
        admin: 'yes',
        category: 'فاتورة الكهرباء',
        party: 'مزرعة السلام',
        note: 'توصيل',
      },
      {
        type: 'asset',
        ref: 'ASSET',
        amount: '90',
        code: 'A01',
        barn: 'B99',
        name: 'صومعة العلف',
        category: 'equipment',
        party: 'المورد',
        lifeMonths: '12',
      },
    ]) {
      const payload = { date: '2026-02-03', ...event };
      await db
        .prepare(
          `INSERT INTO events(tenant_id,mode,ref,date,type,payload,author,created,voided)
        VALUES ('main','live',?,?,?,?,'staff',?,?)`,
        )
        .run(
          event.ref,
          payload.date,
          event.type,
          JSON.stringify(payload),
          payload.date,
          event.ref === 'VOID' ? 1 : 0,
        );
    }
    // Both legacy translations can be tagged manual. The newer warehouse source
    // takes precedence over its obsolete Arabic payload when filling the gap.
    await db.exec(`INSERT INTO input_texts(tenant_id,mode,kind,record_key,field,language,value,origin) VALUES
      ('main','live','event','BILL','party','ar','مزرعة السلام','manual'),
      ('main','live','event','BILL','party','en','Local supplier','manual'),
      ('main','live','location','WH','name','hi','मुख्य गोदाम','source'),
      ('main','live','location','WH','name','ar','المخزن المركزي','auto'),
      ('main','global','user','staff','name','en','Operations manager','manual');`);
  });

  const { backfillTranslations } = await import('../lib/backfill.mjs');
  const rows = () =>
    transact(
      (db) => db.prepare('SELECT * FROM input_texts ORDER BY mode,kind,record_key,field,language').all(),
      false,
    );
  const raw = () => withStore((s) => s.load('live', true), false);
  const view = (language, mode = 'live') => withStore((s) => s.localizedData(mode, language), false);
  const original = await raw();
  const existing = await rows();

  await t.test('المعاينة تحصي الترجمات الناقصة دون أي كتابة', async () => {
    const preview = await backfillTranslations({ dryRun: true });
    assert.ok(preview.missing > 0);
    assert.deepEqual(await rows(), existing);
    assert.deepEqual(await raw(), original);
  });

  const result = await backfillTranslations();
  const translated = await rows();
  await t.test('إكمال الحقول واللغات الناقصة في وضعي التشغيل وحسابات المستخدمين', async () => {
    assert.ok(result.inserted > 0);
    assert.equal(result.failed, 0);
    for (const previous of existing)
      assert.deepEqual(
        translated.find((row) =>
          ['mode', 'kind', 'record_key', 'field', 'language'].every((k) => row[k] === previous[k]),
        ),
        previous,
      );
    const [ar, en, hi] = await Promise.all(['ar', 'en', 'hi'].map((lang) => view(lang)));
    assert.equal(en.name, 'Al Nakheel Farm');
    assert.equal(hi.name, 'अल नखील फ़ार्म');
    assert.equal(en.barns.find((b) => b.code === 'B99').name, 'North barn');
    assert.equal((await view('ar', 'demo')).barns.find((b) => b.code === 'B99').name, 'الحظيرة الجنوبية');
    assert.equal(ar.items.find((item) => item.code === 'PACK').name, 'أطباق البيض');
    assert.equal(hi.items.find((item) => item.code === 'PACK').unit, 'डिब्बा');
    assert.equal(en.locations.find((x) => x.code === 'WH').name, 'Main warehouse');
    assert.equal(hi.events.find((e) => e.ref === 'BILL').party, 'अल सलाम फ़ार्म');
    const users = await withStore((s) => s.listUsers('hi'), false);
    assert.equal(users[0].name, 'फ़ार्म प्रबंधक');
    assert.equal(users[0].username, 'staff');
    assert.equal(users[0].language, 'hi');
  });

  await t.test('استثناء المستندات المقفلة والملغاة وثبات الأرقام والمراجع والأصول', async () => {
    assert.deepEqual(await raw(), original);
    const live = translated.filter((row) => row.mode === 'live');
    assert.ok(!live.some((row) => row.record_key === 'FEED' && row.field === 'unit'));
    const events = live.filter((row) => row.kind === 'event');
    assert.deepEqual([...new Set(events.map((row) => row.record_key + '.' + row.field))].sort(), [
      'ASSET.name',
      'ASSET.party',
      'BILL.category',
      'BILL.note',
      'BILL.party',
    ]);
    const before = compute(original, '2026-02');
    const after = compute(await view('en'), '2026-02');
    assert.deepEqual(after.balances, before.balances);
    assert.equal(after.trialTotal, before.trialTotal);
    assert.equal(after.assets.find((a) => a.code === 'A01').name, 'Feed silo');
    assert.equal(after.invoices.find((i) => i.ref === 'BILL').party, 'Local supplier');
    assert.equal(after.records.find((e) => e.ref === 'BILL').detail, 'Electricity bill');
    assert.equal(after.records.find((e) => e.ref === 'BILL').note, 'Delivery');
  });

  await t.test('إعادة التشغيل لا تكرر الترجمات أو تستبدلها', async () => {
    assert.equal((await backfillTranslations()).inserted, 0);
    assert.deepEqual(await rows(), translated);
  });

  await t.test('اكتشاف الهندية من النص القديم وترك الترجمات المتعذرة متاحة لإعادة المحاولة', async () => {
    const unmatched = 'गोदाम के पीछे का छोटा शेड';
    await transact(async (db) => {
      const insert = db.prepare(
        `INSERT INTO masters(tenant_id,mode,kind,code,payload) VALUES('main','live','barn',?,?)`,
      );
      for (const [code, name] of [
        ['HI1', 'उत्तरी शेड'],
        ['HI2', unmatched],
      ])
        await insert.run(code, JSON.stringify({ code, name }));
    });
    const partial = await backfillTranslations();
    assert.equal(partial.inserted, 2);
    assert.equal(partial.failed, 2);
    const names = async (lang) =>
      (await view(lang)).barns.filter((b) => b.code.startsWith('HI')).map((b) => b.name);
    assert.deepEqual(await names('en'), ['North barn', unmatched]);
    assert.deepEqual(await names('ar'), ['الحظيرة الشمالية', unmatched]);
    const saved = await rows();
    assert.deepEqual(
      saved
        .filter((row) => row.record_key === 'HI2')
        .map(({ language, origin, value }) => [language, origin, value]),
      [['hi', 'source', unmatched]],
    );
    assert.equal((await backfillTranslations({ dryRun: true })).missing, 2);
  });
});
