import assert from 'node:assert/strict';
import test from 'node:test';
import { entities } from '../lib/entities.mjs';
import { isolate } from './fixtures/isolate.mjs';

test('تطابق كيانات TypeORM جداول التطبيق بعد الترحيل دون تفعيل المزامنة التلقائية', async (t) => {
  const transact = await isolate(t);
  const { withPlatform } = await import('../lib/store.mjs');
  await withPlatform(async ({ manager }) => {
    assert.ok(!manager.connection.options.synchronize);
    const names = entities.map((entity) => entity.options.tableName);
    const tables = await manager.queryRunner.getTables(names);
    assert.equal(tables.length, names.length);
    for (const table of tables) {
      const name = table.name.split('.').at(-1);
      const repository = manager.getRepository(name);
      const metadata = repository.metadata;
      assert.equal(metadata.tableName, name);
      assert.equal(metadata.columns.length, table.columns.length, name);
      for (const column of table.columns) {
        const label = name + '.' + column.name;
        const mapped = metadata.findColumnWithDatabaseName(column.name);
        assert.equal(mapped?.propertyName, column.name, label);
        assert.equal(mapped.type, column.type, label);
        assert.equal(mapped.isPrimary, column.isPrimary, label);
        // SQLite reports INTEGER PRIMARY KEY as nullable in table_info.
        assert.equal(mapped.isNullable, !column.isPrimary && column.isNullable, label);
        if (!mapped.isGenerated)
          assert.equal(manager.connection.driver.normalizeDefault(mapped), column.default, label);
      }
      await repository.find({ take: 1 });
    }
  }, false);

  await t.test('يبقى سجل ترحيلات TypeORM ثابتًا عند إعادة تشغيل الترحيل', async () => {
    const { getDataSource, runMigrations } = await import('../lib/database.mjs');
    const source = await getDataSource();
    const readLedger = () => source.query('SELECT name FROM bayyad_migrations ORDER BY id');
    const before = await readLedger();
    assert.deepEqual(
      before.map((item) => item.name),
      source.migrations.map((step) => step.constructor.name),
    );
    assert.deepEqual(await runMigrations(source), []);
    assert.deepEqual(await readLedger(), before);
  });

  await t.test('تعمل المفاتيح المركبة والقيم الافتراضية والمُعرّفات التلقائية داخل المعاملة نفسها', async () => {
    await transact(async ({ manager, pg }) => {
      const tenants = manager.getRepository('tenants');
      const users = manager.getRepository('users');
      const events = manager.getRepository('events');
      const sessions = manager.getRepository('sessions');
      const created = new Date().toISOString();
      const ids = [];
      for (const tenant_id of ['north', 'south']) {
        await tenants.insert({ id: tenant_id, created });
        await users.insert({ tenant_id, username: 'owner', name: tenant_id, role: 'owner', salt: 's', hash: 'h' });
        const entry = await events.insert({
          tenant_id,
          mode: 'live',
          ref: 'T01',
          date: '2026-01-01',
          type: 'capital',
          payload: '{}',
          author: 'owner',
          created,
        });
        const { seq } = entry.identifiers[0];
        assert.ok(Number.isSafeInteger(seq));
        ids.push(seq);
        const event = await events.findOneByOrFail({ seq, tenant_id });
        assert.equal(event.voided, 0);
        assert.equal(event.void_reason, '');
      }
      assert.notEqual(ids[0], ids[1]);
      await users.update({ tenant_id: 'north', username: 'owner' }, { active: 0 });
      assert.equal((await users.findOneByOrFail({ tenant_id: 'south', username: 'owner' })).active, 1);

      // Session timestamps exceed 32 bits. Preserve the driver's bigint representation.
      const expires = 2_000_000_000_000;
      await sessions.insert({ tenant_id: 'south', username: 'owner', hash: 'session', expires });
      const session = await sessions.findOneByOrFail({ hash: 'session' });
      assert.equal(session.expires, pg ? String(expires) : expires);
    });
  });
});
