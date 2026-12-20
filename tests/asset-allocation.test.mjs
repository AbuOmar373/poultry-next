import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, FarmError } from '../lib/engine.mjs';
import { isolate } from './fixtures/isolate.mjs';

const start = '2024-06-01';
const barns = ['H01', 'H02', 'H03'].map((code) => ({ code, name: code }));
const report = (events, month = '2024-06') => compute({ start, barns, events, items: [], locations: [] }, month);
const shares = (...weights) => weights.map((weight, i) => ({ barn: barns[i].code, weight }));
const asset = {
  type: 'asset',
  date: start,
  ref: 'BUY',
  code: 'A',
  name: 'أصل',
  party: 'مورد',
  category: 'equipment',
  amount: '600',
  lifeMonths: '1',
  readyNow: 'yes',
};
const period = (a) => Object.fromEntries(a.allocations.map((x) => [x.barn, x.periodDepreciation]));

test('يبقى الأصل القديم مطابقًا لتخصيص حظيرة واحدة', () => {
  const legacy = { ...asset, barn: 'H02' };
  const old = report([legacy]);
  const current = report([{ ...legacy, allocationScope: 'single' }]);
  assert.deepEqual(current.journal, old.journal);
  assert.equal(old.assets[0].allocationScope, 'single');
  assert.equal(old.assets[0].barn, 'H02');
  assert.deepEqual(period(old.assets[0]), { H02: 60000 });
  assert.equal(old.balances['516'], 60000);
});

test('تتوزع تكلفة السيارة بنسبها على الإنتاج والتربية وأيام خلو الحظيرة', () => {
  const flock = { type: 'open_flock', date: start, count: '50', amount: '300' };
  const r = report([
    { ...flock, ref: 'OF1', code: 'F1', barn: 'H01', producing: 'yes', lastDay: '2024-12-31' },
    { ...flock, ref: 'OF2', code: 'F2', barn: 'H02', producing: 'no' },
    { type: 'ready', ref: 'READY', date: '2024-06-16', flock: 'F2', lastDay: '2024-12-31' },
    { ...asset, category: 'vehicle', allocationScope: 'multiple', allocations: shares(6000, 2500, 1500) },
  ]);
  assert.deepEqual(period(r.assets[0]), { H01: 36000, H02: 15000, H03: 9000 });
  const [first, second] = r.report.flocks;
  assert.equal(first.costs.depreciation, 36000);
  assert.equal(second.rearingParts.depreciation, 7500);
  assert.equal(second.costs.depreciation, 7500);
  assert.equal(r.balances['516'], 9000);
  assert.equal(r.balances['139'], -60000);
  assert.equal(r.netAssets, r.liabilities + r.equity);
});

test('يتطابق توزيع إهلاك الأصل الافتتاحي حتى آخر هللة دون إعادة إهلاك الرصيد السابق', () => {
  const opening = {
    ...asset,
    type: 'open_asset',
    category: 'building',
    allocationScope: 'farm',
    amount: '100.01',
    accumulated: '2.10',
    residual: '4.05',
    lifeMonths: '3',
  };
  let previous = 210;
  for (const month of ['2024-06', '2024-07', '2024-08', '2024-09']) {
    const r = report([opening], month);
    const a = r.assets[0];
    const amounts = Object.values(period(a));
    assert.equal(amounts.length, 3);
    assert.ok(amounts.every((v) => Number.isSafeInteger(v) && v >= 0));
    assert.equal(
      amounts.reduce((sum, v) => sum + v, 0),
      a.accumulated - previous,
    );
    const totals = a.allocations.map((x) => x.accumulated);
    assert.equal(
      totals.reduce((sum, v) => sum + v, 0),
      a.accumulated - 210,
    );
    assert.ok(Math.max(...totals) - Math.min(...totals) <= 1);
    assert.equal(r.balances['139'], -a.accumulated);
    assert.equal(r.balances['516'], a.accumulated - 210);
    if (month >= '2024-08') assert.equal(a.accumulated, 9596);
    previous = a.accumulated;
  }
});

test('لا تُهلك الأرض وتدخل التكلفة الإضافية في إهلاك الأصل المشترك عند الجاهزية فقط', () => {
  const events = [
    { ...asset, category: 'other', allocationScope: 'multiple', allocations: shares(1, 1), readyNow: 'no' },
    {
      ...asset,
      category: 'land',
      ref: 'LAND',
      code: 'L',
      allocationScope: 'farm',
      residual: '600',
      lifeMonths: '0',
    },
    { type: 'asset_add', ref: 'ADD', date: '2024-06-20', asset: 'A', party: 'مورد', amount: '40' },
    { type: 'asset_ready', ref: 'READY', date: '2024-07-01', asset: 'A' },
  ];
  const june = report(events);
  assert.equal(june.balances['130'], 64000);
  assert.equal(june.balances['139'], 0);
  const july = report(events, '2024-07');
  assert.equal(july.balances['130'], 0);
  assert.equal(july.balances['139'], -64000);
  assert.deepEqual(period(july.assets.find((a) => a.code === 'A')), { H01: 32000, H02: 32000 });
  assert.equal(july.assets.find((a) => a.code === 'L').accumulated, 0);
});

test('يرفض التوزيع على حظائر متكررة أو غير موجودة والنسب غير الصالحة', () => {
  for (const allocations of [
    [],
    shares(1),
    shares(0, 10000),
    shares(-1, 10001),
    shares(50.5, 9949.5),
    shares(5000, 4999),
    [...shares(1), { barn: 'H01', weight: 1 }],
    [...shares(1), { barn: 'H99', weight: 1 }],
  ]) {
    assert.throws(() => report([{ ...asset, allocationScope: 'multiple', allocations }]), FarmError);
  }
  assert.throws(() => report([{ ...asset, allocationScope: 'unknown', barn: 'H01' }]), FarmError);
});

test('يحفظ الخادم توزيع المزرعة وقت التسجيل ويحمي الفترات المقفلة وصلاحيات الحسابات', async (t) => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie, path, body, status = 200) {
    const response = await handle(
      new Request(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + (data.error ?? ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? data;
  }
  const owner = await api(
    '',
    'register',
    {
      tenant: 'shared',
      farmName: 'مزرعة',
      username: 'owner',
      name: 'علي',
      email: 'shared@example.test',
      password: 'Temporary-owner-123',
    },
    201,
  );
  const addBarn = (code) => api(owner, 'master', { kind: 'barn', value: { code, name: code } }, 201);
  const state = (cookie) => api(cookie, 'state?month=2024-06');
  const purchase = { event: { ...asset, allocationScope: 'farm' } };
  await api(owner, 'settings', { start, name: 'مزرعة' });
  await addBarn('H02');
  await api(owner, 'event', { event: { ...purchase.event, allocations: shares(1) } }, 400);
  await api(owner, 'event', { event: { ...purchase.event, allocations: shares(6000, 4000) } }, 400);
  await api(owner, 'event', purchase, 201);
  const before = await state(owner);
  assert.deepEqual(period(before.assets[0]), { H01: 30000, H02: 30000 });
  const replay = { event: { ...purchase.event, allocations: shares(1, 1).reverse() } };
  assert.equal((await api(owner, 'event', replay, 201)).alreadySaved, true);
  await addBarn('H03');
  assert.equal((await api(owner, 'event', purchase, 201)).alreadySaved, true);
  await api(owner, 'close', { month: '2024-06', confirmed: true });
  await addBarn('H04');
  const after = await state(owner);
  assert.deepEqual(after.assets, before.assets);
  assert.deepEqual(after.journal, before.journal);
  const credentials = { username: 'worker', password: 'Temporary-worker-123' };
  await api(owner, 'users', { ...credentials, role: 'worker', name: 'محمد' }, 201);
  const worker = await api('', 'login', credentials);
  await api(worker, 'event', purchase, 403);
  await api(worker, 'master', { kind: 'barn', value: { code: 'H05', name: 'H05' } }, 403);
  assert.equal((await state(worker)).assets, undefined);
});
