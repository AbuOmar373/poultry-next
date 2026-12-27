import assert from 'node:assert/strict';
import test from 'node:test';
import { DataSource } from 'typeorm';
import { defaultCostItems } from '../lib/cost-items.mjs';
import { ormOptions, runMigrations } from '../lib/database.mjs';
import { CostItems1798329600000 } from '../lib/migrations.mjs';
import { buildMonthlyReport } from '../lib/monthly-report.mjs';
import { withStore } from '../lib/store.mjs';
import demo from './fixtures/demo.json' with { type: 'json' };
import { isolate } from './fixtures/isolate.mjs';
import { loadReferenceFarm } from './fixtures/reference-farm.mjs';

test('ترحيل بنود التكلفة يحفظ المستندات وإقفالي يناير وفبراير وتخصيص كل مزرعة', async t => {
  const transact = await isolate(t);
  const options = ormOptions();
  const step = options.migrations.indexOf(CostItems1798329600000);
  assert.ok(step > 0);
  const old = await new DataSource({ ...options, migrations: options.migrations.slice(0, step) }).initialize();
  t.after(() => old.destroy());
  await runMigrations(old);
  for (const tenant_id of ['main', 'north']) {
    await old.getRepository('tenants').insert({ id: tenant_id, created: demo.start });
    for (const mode of ['live', 'demo']) {
      await old.getRepository('datasets').insert({
        tenant_id, mode, name: mode === 'demo' ? demo.name : 'مزرعتي', start: demo.start, closed_through: '2026-02-28',
      });
    }
  }
  await loadReferenceFarm();
  const months = ['2026-01', '2026-02'];
  const reports = old.getRepository('monthly_reports');
  for (const month of months) {
    await reports.insert({
      tenant_id: 'main', mode: 'demo', month, version: 1, farm: demo.name,
      created_at: '2026-03-01', closed_at: '2026-03-01', closed_by: 'owner', reconstructed: 0,
      snapshot: JSON.stringify(buildMonthlyReport(demo, month)), status: 'current',
      pdf_status: 'ready', pdf_base64: 'JVBERi0xLjQ=',
    });
  }
  const history = async () => ({
    events: await old.getRepository('events').find({ order: { seq: 'ASC' } }),
    reports: await reports.find({ order: { month: 'ASC' } }),
  });
  const before = await history();
  assert.equal((await runMigrations())[0].name, CostItems1798329600000.name);
  assert.deepEqual(await runMigrations(), []);
  const defaults = defaultCostItems();
  const wages = defaults.find(item => item.id === 'wages');
  const modified = { ...wages, active: false, name: 'أجور سابقة' };
  await transact(async ({ manager, runner }) => {
    await manager.getRepository('masters').update(
      { tenant_id: 'north', mode: 'live', kind: 'costItem', code: wages.code },
      { payload: JSON.stringify(modified) },
    );
    // Check retry safety independently of TypeORM's migration ledger.
    await new CostItems1798329600000().up(runner);
  });
  const load = (signInTenant, mode) => withStore(store => store.load(mode, true), false, undefined, { signInTenant });
  const data = await load('main', 'demo');
  assert.equal(new Set(defaults.map(item => item.id)).size, defaults.length);
  assert.equal(new Set(defaults.map(item => item.code)).size, defaults.length);
  assert.deepEqual(data.costItems, defaults);
  assert.deepEqual((await load('north', 'demo')).costItems, defaults);
  assert.deepEqual((await load('north', 'live')).costItems, defaults.map(item => item.id === wages.id ? modified : item));
  assert.deepEqual(await history(), before);
  assert.equal(data.closedThrough, '2026-02-28');
  assert.deepEqual(months.map(month => buildMonthlyReport(data, month).summary.rearingCost), [1304855, 1808853]);
  for (const { month, snapshot } of before.reports) {
    const result = buildMonthlyReport(data, month);
    const prior = JSON.parse(snapshot);
    assert.deepEqual(result.summary, prior.summary);
    assert.deepEqual(result.trial, prior.trial);
  }
});
