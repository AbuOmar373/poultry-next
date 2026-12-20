import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export async function isolate(t) {
  delete process.env.DATABASE_URL;
  process.env.FARM_TRANSLATION = 'glossary';
  const { closeDatabase, transact } = await import('../../lib/database.mjs');
  if (!process.env.FARM_TEST_POSTGRES) {
    const dir = mkdtempSync(path.join(tmpdir(), 'poultry-test-'));
    process.env.FARM_DATA_DIR = dir;
    t.after(async () => {
      await closeDatabase();
      rmSync(dir, { recursive: true, force: true });
    });
    return transact;
  }
  const { Client } = await import('pg');
  const connection = new Client({ connectionString: process.env.FARM_TEST_POSTGRES });
  await connection.connect();
  const schema = 'poultry_test_' + process.pid + '_' + Date.now();
  await connection.query('CREATE SCHEMA ' + schema);
  t.after(async () => {
    try {
      await closeDatabase();
      await connection.query('DROP SCHEMA ' + schema + ' CASCADE');
    } finally {
      await connection.end();
    }
  });
  const url = new URL(process.env.FARM_TEST_POSTGRES);
  url.searchParams.set('options', '-c search_path=' + schema);
  process.env.DATABASE_URL = url.href;
  const row = await transact((db) => db.prepare('SELECT current_schema() AS name').get(), false);
  assert.equal(row.name, schema);
  return transact;
}
