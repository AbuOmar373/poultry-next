import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { database, transact } from '../lib/database.mjs';
import { initializeSchema } from '../lib/tenant-schema.mjs';

async function isolate(t) {
  delete process.env.DATABASE_URL;
  const url = process.env.FARM_TEST_POSTGRES;
  if (!url) {
    const dir = mkdtempSync(path.join(tmpdir(), 'poultry-tenant-schema-'));
    process.env.FARM_DATA_DIR = dir;
    t.after(() => {
      database().close();
      rmSync(dir, { recursive: true, force: true });
    });
    return;
  }
  const { Client } = await import('pg');
  const client = new Client({ connectionString: url });
  await client.connect();
  const schema = 'poultry_tenant_schema_' + process.pid + '_' + Date.now();
  await client.query('CREATE SCHEMA ' + schema);
  t.after(async () => {
    try {
      await client.query('DROP SCHEMA ' + schema + ' CASCADE');
    } finally {
      await client.end();
    }
  });
  const testUrl = new URL(url);
  testUrl.searchParams.set('options', '-c search_path=' + schema);
  process.env.DATABASE_URL = testUrl.href;
  const row = await transact((db) => db.prepare('SELECT current_schema() AS name').get(), false);
  assert.equal(row.name, schema);
}

test('ترحيل الجداول القديمة إلى مستأجر مستقل مع الحفاظ على الجلسات والمراجع والتصحيحات', async (t) => {
  await isolate(t);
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
});
