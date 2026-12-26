import assert from 'node:assert/strict';
import test from 'node:test';
import { DataSource } from 'typeorm';
import { ormOptions, runMigrations } from '../lib/database.mjs';
import { isolate } from './fixtures/isolate.mjs';

test('Adding the archive preserves pre-existing closed datasets without fabricating a report', async t => {
  const transact = await isolate(t);
  const options = ormOptions();
  const step = options.migrations.findIndex(m => m.name === 'MonthlyReports1798224000000');
  assert.ok(step > 0);
  const old = await new DataSource({
    ...options,
    entities: options.entities.filter(e => e.options.tableName !== 'monthly_reports'),
    migrations: options.migrations.slice(0, step),
  }).initialize();
  try {
    await runMigrations(old);
    await old.getRepository('tenants').insert({ id: 'before', created: '2026-01-01' });
    for (const mode of ['live', 'demo']) {
      const scope = { tenant_id: 'before', mode };
      await old.getRepository('datasets').insert({
        ...scope, name: mode, start: '2026-01-01', closed_through: '2026-01-31',
      });
      await old.getRepository('events').insert({
        ...scope, ref: 'CAP', type: 'capital', date: '2026-01-02', author: 'original', created: '2026-01-02',
        payload: JSON.stringify({ ref: 'CAP', type: 'capital', date: '2026-01-02', amount: '25' }),
      });
    }
    const read = async () => ({
      periods: await old.getRepository('datasets').find({ order: { mode: 'ASC' } }),
      events: await old.getRepository('events').find({ order: { seq: 'ASC' } }),
    });
    const before = await read();
    const applied = await runMigrations();
    assert.equal(applied[0].name, options.migrations[step].name);
    assert.deepEqual(await read(), before);
    assert.equal(await transact(db => db.manager.getRepository('monthly_reports').count(), false), 0);
    assert.deepEqual(await runMigrations(), []);
  } finally {
    await old.destroy();
  }
});
