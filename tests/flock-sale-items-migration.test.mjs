import assert from 'node:assert/strict';
import test from 'node:test';
import { DataSource } from 'typeorm';
import { ormOptions, runMigrations } from '../lib/database.mjs';
import { FlockSaleItems1798416000000 } from '../lib/migrations.mjs';
import { isolate } from './fixtures/isolate.mjs';

test('ترحيل أصناف القطيع يحفظ الأصناف الموجودة وفواتير البيض السابقة في كل مزرعة', async t => {
  const transact = await isolate(t);
  const options = ormOptions();
  const step = options.migrations.indexOf(FlockSaleItems1798416000000);
  assert.ok(step > 0);
  const old = await new DataSource({ ...options, migrations: options.migrations.slice(0, step) }).initialize();
  t.after(() => old.destroy());
  await runMigrations(old);
  const date = '2026-01-01';
  const scopes = ['main', 'north'].map(tenant_id => ({ tenant_id, mode: 'live' }));
  for (const scope of scopes) {
    await old.getRepository('tenants').insert({ id: scope.tenant_id, created: date });
    await old.getRepository('datasets').insert({ ...scope, name: 'مزرعتي', start: date, closed_through: '' });
    const sale = { ref: 'SALE', date, type: 'sale', party: 'عميل', product: 'eggs', flock: 'F01', qty: '2', pack: '30', price: '10' };
    await old.getRepository('events').insert({
      ...scope, ref: sale.ref, date, type: sale.type, author: 'owner', created: date, payload: JSON.stringify(sale),
    });
  }
  const history = () => old.getRepository('events').find({ order: { seq: 'ASC' } });
  const before = await history();
  assert.ok(before.some(row => row.type === 'sale' && JSON.parse(row.payload).product === 'eggs'));
  const masters = old.getRepository('masters');
  const key = (scope, code) => ({ ...scope, kind: 'item', code });
  const read = async (scope, code) => JSON.parse((await masters.findOneByOrFail(key(scope, code))).payload);
  const collision = { tenant_id: 'north', mode: 'live' };
  const userItem = { code: 'POULTRY-EGGS', name: 'بيض مشترى', group: 'other', unit: 'صندوق', standardRate: '57' };
  await masters.insert({ ...key(collision, userItem.code), payload: JSON.stringify(userItem) });

  assert.equal((await runMigrations())[0].name, FlockSaleItems1798416000000.name);
  assert.deepEqual(await runMigrations(), []);
  // A previous application image can still start against the upgraded catalog.
  assert.deepEqual(await runMigrations(old), []);
  for (const scope of scopes) {
    const eggs = await read(scope, 'POULTRY-EGGS');
    const manure = await read(scope, 'POULTRY-MANURE');
    assert.equal(manure.unit, 'كجم');
    assert.equal(manure.flockProduct, 'manure');
    const existing = scope.tenant_id === collision.tenant_id && scope.mode === collision.mode;
    if (existing) assert.deepEqual(eggs, userItem);
    else {
      assert.equal(eggs.flockProduct, 'eggs');
      assert.equal(eggs.unit, 'حبة');
      assert.equal(eggs.salesUom, 'طبق');
      assert.deepEqual(eggs.uoms, [{ unit: 'طبق', factor: '30' }, { unit: 'كرتون', factor: '360' }]);
    }
    for (const item of existing ? [manure] : [eggs, manure]) {
      assert.equal(item.linkedToFlock, true);
      assert.equal(item.isStockItem, true);
      assert.equal(item.isSalesItem, true);
      assert.equal(item.isPurchaseItem, false);
      assert.ok(item.created && item.created === item.modified);
    }
  }

  // Reapply the seeding step directly, independently of TypeORM's migration ledger.
  const custom = scopes[0];
  const edited = await read(custom, 'POULTRY-EGGS');
  edited.name = 'بيض صغير';
  edited.uoms[0].factor = '24';
  edited.disabled = true;
  await masters.update(key(custom, edited.code), { payload: JSON.stringify(edited) });
  const catalog = () => masters.find({ order: { tenant_id: 'ASC', mode: 'ASC', kind: 'ASC', code: 'ASC' } });
  const expected = await catalog();
  await transact(({ runner }) => new FlockSaleItems1798416000000().up(runner));
  assert.deepEqual(await catalog(), expected);
  assert.deepEqual(await read(custom, edited.code), edited);
  assert.deepEqual(await history(), before);
});
