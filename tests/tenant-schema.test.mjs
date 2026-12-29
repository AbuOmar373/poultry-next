import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import test from 'node:test';
import { initializeSchema } from '../lib/tenant-schema.mjs';
import { initializeLegacyFarm } from '../lib/store.mjs';

test('ترحيل الجداول القديمة إلى مستأجر مستقل مع الحفاظ على الجلسات والمراجع والتصحيحات', async (t) => {
  const transact = await isolate(t);
  await transact((db) => {
    const id = db.pg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
    return db.exec(`
      CREATE TABLE users(username TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL,
        salt TEXT NOT NULL, hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, preferred_language TEXT);
      CREATE TABLE sessions(hash TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES users(username), expires BIGINT NOT NULL);
      CREATE TABLE datasets(mode TEXT PRIMARY KEY, name TEXT NOT NULL, start TEXT NOT NULL, closed_through TEXT NOT NULL);
      CREATE TABLE masters(mode TEXT NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL, payload TEXT NOT NULL,
        PRIMARY KEY(mode,kind,code));
      CREATE TABLE events(seq ${id}, mode TEXT NOT NULL, ref TEXT NOT NULL, date TEXT NOT NULL,
        type TEXT NOT NULL, payload TEXT NOT NULL, author TEXT NOT NULL, created TEXT NOT NULL,
        voided INTEGER NOT NULL DEFAULT 0, void_reason TEXT NOT NULL DEFAULT '', UNIQUE(mode,ref));
      CREATE INDEX event_date ON events(mode,date,seq);
      CREATE TABLE audit(id ${id}, mode TEXT NOT NULL, action TEXT NOT NULL, actor TEXT NOT NULL,
        time TEXT NOT NULL, detail TEXT NOT NULL);
      CREATE TABLE input_texts(mode TEXT NOT NULL,kind TEXT NOT NULL,record_key TEXT NOT NULL,field TEXT NOT NULL,
        language TEXT NOT NULL,value TEXT NOT NULL,origin TEXT NOT NULL,PRIMARY KEY(mode,language,kind,record_key,field));
      CREATE UNIQUE INDEX input_text_source ON input_texts(mode,kind,record_key,field) WHERE origin='source';

      INSERT INTO users VALUES ('admin','المالك','owner','salt','hash',1,'hi');
      INSERT INTO sessions VALUES ('session','admin',2000000000000);
      INSERT INTO datasets VALUES ('live','Farm','2026-01-01','2026-01-31');
      INSERT INTO masters VALUES ('live','barn','H01','{}');
      INSERT INTO events(mode,ref,date,type,payload,author,created,voided,void_reason)
        VALUES ('live','T01','2026-01-01','capital','{}','admin','2026-01-02',1,'سبب');
      INSERT INTO audit(mode,action,actor,time,detail) VALUES ('live','void','admin','now','history');
      INSERT INTO input_texts VALUES ('live','barn','H01','name','ar','الحظيرة','source'),
        ('live','barn','H01','name','en','House','manual');
    `);
  });

  const tables = ['users', 'sessions', 'datasets', 'masters', 'events', 'audit', 'input_texts'];
  const rows = (tenant = false) =>
    transact(async (db) => {
      const snapshot = {};
      for (const table of tables) {
        const scope = tenant ? " WHERE tenant_id='main'" : '';
        const records = await db.prepare('SELECT * FROM ' + table + scope + ' ORDER BY 1').all();
        snapshot[table] = records
          .map(({ tenant_id, ...record }) => {
            assert.equal(tenant_id, tenant ? 'main' : undefined);
            return record;
          })
          .sort((a, b) => (a.language ?? '').localeCompare(b.language ?? ''));
      }
      return snapshot;
    }, false);

  const before = await rows();
  await assert.rejects(
    transact(async (db) => {
      await initializeSchema(db);
      throw new Error('rollback');
    }),
    /rollback/,
  );
  assert.deepEqual(await rows(), before);
  assert.deepEqual(await transact(initializeSchema), { legacy: true });
  assert.deepEqual(await rows(true), before);

  const execute = (sql) => transact((db) => db.exec(sql));
  await execute("INSERT INTO tenants(id,created) VALUES ('north','now')");
  await assert.rejects(
    execute("INSERT INTO sessions(tenant_id,hash,username,expires) VALUES ('north','bad','admin',1)"),
    /foreign key/i,
  );
  await assert.rejects(
    execute("INSERT INTO masters(mode,kind,code,payload) VALUES ('live','barn','H02','{}')"),
    /not.null/i,
  );
  await execute(`INSERT INTO users(tenant_id,username,name,role,salt,hash) VALUES ('north','admin','Other','owner','s','h');
    INSERT INTO sessions(tenant_id,hash,username,expires) VALUES ('north','other','admin',1);
    INSERT INTO datasets(tenant_id,mode,name,start,closed_through) VALUES ('north','live','Farm 2','2026-01-01','');
    INSERT INTO masters(tenant_id,mode,kind,code,payload) VALUES ('north','live','barn','H01','{}');
    INSERT INTO events(tenant_id,mode,ref,date,type,payload,author,created)
      VALUES ('north','live','T01','2026-01-01','capital','{}','admin','2026-01-02');
    INSERT INTO input_texts(tenant_id,mode,kind,record_key,field,language,value,origin)
      VALUES ('north','live','barn','H01','name','ar','أخرى','source')`);
  await assert.rejects(
    execute("INSERT INTO sessions(tenant_id,hash,username,expires) VALUES ('north','session','admin',1)"),
    /unique/i,
  );
  await assert.rejects(
    execute(`INSERT INTO input_texts(tenant_id,mode,kind,record_key,field,language,value,origin)
      VALUES ('north','live','barn','H01','name','en','Another','source')`),
    /unique/i,
  );
  assert.deepEqual(await transact(initializeSchema), { legacy: false });
  assert.deepEqual(await rows(true), before);

  // An existing farm can already use 1001 for an unrelated ledger. Only
  // the missing training dataset should receive the new payment accounts.
  const existing = { code: '1001', name: 'معدات قديمة', group: 'asset', cash: false };
  await transact(async db => {
    const masters = db.manager.getRepository('masters');
    const key = { tenant_id: 'main', kind: 'account' };
    await masters.insert({ ...key, mode: 'live', code: existing.code, payload: JSON.stringify(existing) });
    await initializeLegacyFarm(db);
    await initializeLegacyFarm(db);
    const periods = await db.manager.getRepository('datasets').find({
      where: { tenant_id: 'main' }, order: { mode: 'ASC' }, select: { mode: true, closed_through: true },
    });
    assert.deepEqual(periods, [
      { mode: 'demo', closed_through: '' },
      { mode: 'live', closed_through: '2026-01-31' },
    ]);
    const accounts = async mode => (await masters.find({ where: { ...key, mode } })).map(row => JSON.parse(row.payload));
    assert.deepEqual(await accounts('live'), [existing]);
    assert.deepEqual((await accounts('demo')).map(a => a.code).sort(), ['1001', '111']);
  });
});
