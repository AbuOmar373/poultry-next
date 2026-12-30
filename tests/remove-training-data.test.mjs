import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { DataSource } from 'typeorm';
import { openBankFields, protectBankFields } from '../lib/bank-account-private.mjs';
import { ormOptions, runMigrations } from '../lib/database.mjs';
import { RemoveTrainingData1798502400000 } from '../lib/migrations.mjs';
import { isolate } from './fixtures/isolate.mjs';

const day = '2026-01-01';
const tenants = ['main', 'north'];
const account = (tenant, mode) => ({ tenant, mode, ref: 'BANK' });

async function seed(db) {
  const add = (name, row) => db.getRepository(name).insert(row);
  await add('system_admins', { username: 'root', salt: 's', hash: 'h', language: 'ar' });
  await add('admin_sessions', { username: 'root', hash: 'admin', expires: 2000000000000 });
  for (const tenant_id of tenants) {
    await add('tenants', { id: tenant_id, created: day });
    await add('users', { tenant_id, username: 'owner', role: 'owner', name: 'المالك', salt: 's', hash: 'h' });
    await add('sessions', { tenant_id, username: 'owner', hash: tenant_id, expires: 2000000000000 });
    await add('input_texts', { tenant_id, mode: 'global', kind: 'user', record_key: 'owner',
      field: 'name', language: 'en', value: 'Owner', origin: 'manual' });
    // Legacy audit scopes must be retained even when no longer used for new records.
    await add('audit', { tenant_id, mode: 'global', actor: 'owner', action: 'user', time: day, detail: 'history' });
    for (const mode of ['demo', 'live']) {
      const scope = { tenant_id, mode };
      const marker = tenant_id + '-' + mode;
      await add('datasets', { ...scope, name: marker, start: day, closed_through: '2026-01-31' });
      const bank = protectBankFields(account(tenant_id, mode), { statementPassword: marker });
      await add('masters', { ...scope, kind: 'bankAccount', code: 'BANK', payload: JSON.stringify(bank) });
      await add('events', { ...scope, ref: 'SALE', type: 'sale', date: day, created: day, author: 'owner',
        payload: JSON.stringify({ ref: 'SALE', note: 'demo', party: marker }) });
      await add('audit', { ...scope, actor: 'owner', action: 'event', time: day, detail: marker });
      await add('input_texts', { ...scope, kind: 'event', record_key: 'SALE', field: 'party',
        language: 'en', value: marker, origin: 'source' });
      await add('bank_feed', { ...scope, connection_id: 'C', row_id: 'R', cash_account: '111',
        date: day, amount: '11', description: marker });
      await add('tax_documents', { ...scope, uuid: 'U', ref: 'SALE', date: day, kind: 'sale', status: 'cleared',
        icv: 1, unit_id: 'UNIT', invoice_hash: marker, payload: '{}', xml: marker, response: '{}', updated: day });
      await add('monthly_reports', { ...scope, month: '2026-01', version: 1, farm: marker, created_at: day,
        reconstructed: 0, snapshot: JSON.stringify({ marker }), status: 'current',
        pdf_status: 'ready', pdf_base64: Buffer.from(marker).toString('base64') });
    }
  }
}

async function snapshot(db) {
  const results = {};
  for (const { tableName } of db.entityMetadatas) {
    const rows = await db.getRepository(tableName).find();
    results[tableName] = rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  return results;
}

test('إزالة بيانات التدريب من جميع المزارع تمنع إعادة إنشائها وتحفظ السجلات الفعلية والحسابات', async t => {
  const transact = await isolate(t);
  const options = ormOptions();
  const step = options.migrations.indexOf(RemoveTrainingData1798502400000);
  assert.ok(step > 0);
  const old = await new DataSource({ ...options, migrations: options.migrations.slice(0, step) }).initialize();
  t.after(() => old.destroy());
  process.env.FARM_BANK_ACCOUNT_KEY = randomBytes(32).toString('base64');
  t.after(() => { delete process.env.FARM_BANK_ACCOUNT_KEY; });
  await runMigrations(old);
  await seed(old);
  const before = await snapshot(old);

  // Simulate a failed activation after removing all rows and adding all guards.
  await assert.rejects(transact(async ({ runner }) => {
    await new RemoveTrainingData1798502400000().up(runner);
    throw new Error('rollback');
  }), /rollback/);
  assert.deepEqual(await snapshot(old), before);

  const applied = await runMigrations();
  assert.equal(applied[0].name, RemoveTrainingData1798502400000.name);
  assert.deepEqual(await runMigrations(), []);
  assert.deepEqual(await runMigrations(old), []);
  const after = await snapshot(old);
  for (const { tableName, columns } of old.entityMetadatas) {
    const rows = before[tableName];
    assert.deepEqual(after[tableName], rows.filter(row => row.mode !== 'demo'), tableName);
    if (!columns.some(c => c.databaseName === 'mode')) continue;
    const removed = rows.filter(row => row.mode === 'demo');
    assert.equal(removed.length, tenants.length, tableName);
    const table = old.getRepository(tableName);
    await assert.rejects(table.insert(removed[0]), /live_only/i, tableName);
    await assert.rejects(table.update({ tenant_id: 'main', mode: 'live' }, { mode: 'demo' }), /live_only/i, tableName);
  }
  for (const row of after.masters) {
    const fields = openBankFields(account(row.tenant_id, 'live'), JSON.parse(row.payload));
    assert.equal(fields.statementPassword, row.tenant_id + '-live');
  }
  await old.getRepository('input_texts').insert({ tenant_id: 'main', mode: 'global', kind: 'user',
    record_key: 'owner', field: 'name', language: 'hi', value: 'मालिक', origin: 'manual' });
});
