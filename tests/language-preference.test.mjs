import test from 'node:test';
import assert from 'node:assert/strict';
import { scryptSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDatabase, getDataSource } from '../lib/database.mjs';
import { handle } from '../lib/server.mjs';

test('Migrating an existing account preserves its credentials and initializes language on successful login', async (t) => {
  delete process.env.DATABASE_URL;
  const dir = mkdtempSync(path.join(tmpdir(), 'poultry-legacy-'));
  process.env.FARM_DATA_DIR = dir;
  t.after(async () => {
    await closeDatabase();
    rmSync(dir, { recursive: true, force: true });
  });
  const db = await getDataSource();
  await db.query(`CREATE TABLE users(
    username TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL,
    salt TEXT NOT NULL, hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
  )`);
  const password = 'Test-legacy-password';
  const hash = scryptSync(password, 'legacy-salt', 64).toString('hex');
  await db.query(
    'INSERT INTO users(username,name,role,salt,hash) VALUES(?,?,?,?,?), (?,?,?,?,?)',
    ['legacy', 'مالك', 'owner', 'legacy-salt', hash, 'second', 'سعيد', 'worker', 'unused', 'unused'],
  );

  const origin = 'http://localhost:3000';
  const session = await handle(new Request(origin + '/api/session'));
  assert.deepEqual(await session.json(), { user: null, setup: false });
  const translations = await db.getRepository('input_texts').find({
    where: { tenant_id: 'main', kind: 'user', record_key: 'second' },
    order: { language: 'ASC' },
  });
  assert.deepEqual(
    translations.map(({ language, value, origin }) => [language, value, origin]),
    [
      ['ar', 'سعيد', 'source'],
      ['en', 'Saeed', 'auto'],
      ['hi', 'सईद', 'auto'],
    ],
  );
  const preference = async () => {
    const account = await db.getRepository('users').findOneByOrFail({ tenant_id: 'main', username: 'legacy' });
    return account.preferred_language;
  };
  assert.equal(await preference(), null);

  const login = (secret, language) =>
    handle(
      new Request(origin + '/api/login', {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          ...(language ? { 'X-Farm-Language': language } : {}),
        },
        body: JSON.stringify({ username: 'legacy', password: secret }),
      }),
    );
  const failed = await login('Incorrect', 'hi');
  assert.equal(failed.ok, false);
  assert.equal(await preference(), null);
  const success = await login(password);
  assert.equal(success.status, 200);
  const { user } = await success.json();
  assert.equal(user.name, 'مالك');
  assert.equal(user.language, 'ar');
  assert.equal(await preference(), 'ar');
});
