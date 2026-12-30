import assert from 'node:assert/strict';
import test from 'node:test';
import referenceLedger from './fixtures/reference-ledger.json' with { type: 'json' };
import { buildMonthlyReport } from '../lib/monthly-report.mjs';

test('Cost follows the cycle from rearing through production, sales and egg inventory', () => {
  const feb = buildMonthlyReport(referenceLedger, '2026-02');
  const flock = feb.flocks[0];
  assert.equal(flock.initialCount, 1000);
  assert.equal(flock.openingBirds, 980);
  assert.equal(flock.received, 0);
  assert.equal(flock.mortality, 15);
  assert.equal(flock.rearing.opening, 1304855);
  assert.equal(flock.rearing.additions, 503998);
  assert.equal(flock.rearing.parts.chicks, 0);
  assert.equal(flock.rearing.closing, 1808853);

  const { summary, flocks: [f], sections, cash, incomeRows } = buildMonthlyReport(referenceLedger, '2026-06');
  assert.equal(summary.phase, 'إنتاج');
  assert.equal(f.rearing.opening, 3371133);
  assert.equal(f.rearing.transferred, 3371133);
  assert.equal(f.rearing.closing, 0);
  assert.equal(f.rearing.additions, 0);
  assert.equal(f.costs.flockLoad, 214614);
  assert.equal(summary.productionCost, 1169183);
  assert.equal(f.collected, 24600);
  assert.equal(f.rejected, 600);
  assert.equal(f.produced, 24000);
  assert.equal(f.sold, 21000);
  assert.equal(f.waste, 120);
  assert.equal(f.closingQty, 2880);
  assert.equal(summary.eggQty, f.closingQty);
  assert.equal(f.cogs, 1023035);
  assert.equal(f.loss, 5846);
  assert.equal(summary.eggValue, 140302);
  assert.equal(f.closingValue + f.cogs + f.loss, f.productionCost);
  assert.equal(summary.result, 506119);
  assert.equal(incomeRows.reduce((net, row) => net + (row.group === 'income' ? row.amount : -row.amount), 0), summary.result);
  assert.equal(summary.unitCost, 1169183 / 24000 / 100);
  assert.equal(summary.trayCost, summary.unitCost * 30);
  assert.equal(summary.sales, 1540000);
  assert.equal(summary.receivables, 800000);
  assert.equal(summary.suppliers, 240000);
  assert.equal(summary.wagesDue, 30000);
  assert.equal(cash.receipts, 760000);
  assert.equal(cash.opening + cash.receipts - cash.payments, summary.cash);
  const cells = sections.flatMap(section => section.tables.flatMap(t => t.rows.flat()));
  for (const value of ['0.48715958', '14.61', '1,403.02', '24,000', '10,230.35']) assert.ok(cells.includes(value));
  for (const { tables } of sections) {
    for (const { headers, rows, total } of tables) {
      for (const row of total ? [...rows, total] : rows) {
        assert.equal(row.length, headers.length);
        assert.ok(row.every(cell => typeof cell === 'string'));
      }
    }
  }
});

const farm = events => ({
  name: 'مزرعة', start: '2026-04-01', barns: [{ code: 'H', name: 'حظيرة' }],
  items: [{ code: 'F', name: 'علف', unit: 'كجم', group: 'feed' }],
  locations: [{ code: 'M', name: 'مخزن' }, { code: 'S', name: 'صومعة' }],
  events: events.map((e, i) => ({ date: '2026-04-01', ref: String(i), ...e })),
});

test('Opening balances, internal transfers and corrections do not inflate purchases, usage or cash flows', () => {
  const data = farm([
    { type: 'open_cash', amount: 800 },
    { type: 'journal', note: 'نقل داخلي', lines: [
      { account: '111', credit: 400 }, { account: '10101', debit: 400 },
    ] },
    { type: 'open_stock', item: 'F', location: 'M', qty: 100, amount: 200 },
    { type: 'open_flock', code: 'A', barn: 'H', count: 60, amount: 300, producing: 'no' },
    { type: 'purchase', item: 'F', location: 'M', qty: 100, price: 4, party: 'مورد' },
    { type: 'transfer', item: 'F', location: 'M', to: 'S', qty: 50 },
    { type: 'consume', item: 'F', flock: 'A', location: 'S', qty: '30.125' },
    { type: 'waste', item: 'F', location: 'M', qty: 10, note: 'تلف' },
    { type: 'adjust', item: 'F', location: 'M', qty: 145, note: 'جرد' },
    { type: 'mortality', flock: 'A', count: '5', voided: true, voidReason: 'تصحيح' },
    { type: 'capital', amount: 99, date: '2026-05-01' },
  ]);
  data.customAccounts = [{ code: '10101', name: 'صندوق ثانٍ', group: 'asset', isGroup: false, cash: true }];
  const { materials: [i], flocks: [f], cash, notes } = buildMonthlyReport(data, '2026-04');
  assert.equal(f.openingBirds, 60);
  assert.equal(f.received, 0);
  assert.equal(f.mortality, 0);
  assert.equal(f.rearing.opening, 30000);
  assert.equal(f.rearing.additions, 9038);
  assert.equal(i.opening, 100000);
  assert.equal(i.openingValue, 20000);
  assert.equal(i.purchased, 100000);
  assert.equal(i.consumed, 30125);
  assert.equal(i.waste, 10000);
  assert.equal(i.adjustments, 5000);
  assert.equal(i.qty, 164875);
  assert.equal(i.value, 49462);
  assert.equal(i.locations.find(l => l.code === 'M').outgoing, 50000);
  assert.equal(i.locations.find(l => l.code === 'S').incoming, 50000);
  assert.deepEqual(cash, { opening: 80000, closing: 80000, receipts: 0, payments: 0, categories: [] });
  assert.ok(notes.some(([, message]) => message.includes('تصحيح')));
});

test('A new cycle in the same barn never inherits the previous cycle’s eggs or costs', () => {
  const data = farm([
    { type: 'open_flock', code: 'OLD', barn: 'H', count: 10, amount: 300, producing: 'yes',
      accumulated: 0, residual: 0, lastDay: '2026-04-30' },
    { type: 'daily', flock: 'OLD', collected: 1, eggPack: 30, rejected: 2, dead: 1, waste: 0 },
    { type: 'dispose', flock: 'OLD', amount: 0, party: '', note: 'انتهاء الدورة' },
    { type: 'flock', code: 'NEW', barn: 'H', count: 20, price: 3, party: 'مورد', date: '2026-04-02' },
    { type: 'sale', flock: 'OLD', product: 'eggs', qty: 1, pack: 12, eggUom: 'دزينة', price: 12, party: 'عميل', date: '2026-04-03' },
  ]);
  const { flocks: [old, current], summary, sections } = buildMonthlyReport(data, '2026-04');
  const packages = sections.flatMap(section => section.tables).find(t => t.headers.includes('تكلفة العبوة'));
  assert.deepEqual(packages.rows, [['OLD', 'دزينة', '12', '4.29']]);
  assert.equal(old.disposed, 9);
  assert.equal(old.mortality, 1);
  assert.equal(old.closingQty, 16);
  assert.equal(current.closingQty, 0);
  assert.equal(old.costs.flockLoad, 1000);
  assert.equal(current.costs.flockLoad, 0);
  assert.equal(current.rearing.closing, 6000);
  assert.equal(summary.rearingCost, 6000);
  assert.equal(summary.birds, 20);
});

test('Custom pack cost rounds half a halala once, exactly like the sales posting', () => {
  const lastDay = '2026-04-30';
  const data = farm([
    { type: 'open_flock', code: 'A', barn: 'H', count: 16, amount: '1.98', producing: 'yes',
      accumulated: 0, residual: 0, lastDay },
    { type: 'daily', flock: 'A', collected: 16, rejected: 0, dead: 0, waste: 0 },
    { type: 'sale', flock: 'A', product: 'eggs', qty: 1, pack: 12, eggUom: 'دزينة', price: 3, party: 'عميل' },
  ]);
  data.start = lastDay;
  for (const event of data.events) event.date = lastDay;
  const { summary, sections } = buildMonthlyReport(data, '2026-04');
  const packs = sections.flatMap(s => s.tables).find(t => t.headers.includes('تكلفة العبوة'));
  assert.equal(summary.cogs, 149);
  assert.deepEqual(packs.rows, [['A', 'دزينة', '12', '1.49']]);
});
