import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, FarmError } from '../lib/engine.mjs';
import { isolate } from './fixtures/isolate.mjs';

const start = '2024-06-01';
const barns = ['H01', 'H02', 'H03'].map((code) => ({ code, name: code }));
const report = (events, month = '2024-07') => compute({ start, barns, events, items: [], locations: [] }, month);
const purchase = {
  type: 'asset', ref: 'BUY', date: start, code: 'A', name: 'أصل', category: 'equipment',
  amount: '610', residual: '0', lifeMonths: '2', readyNow: 'yes', party: 'مورد',
  allocationScope: 'multiple', allocations: [{ barn: 'H01', weight: 6000 }, { barn: 'H02', weight: 4000 }],
};
const edit = {
  type: 'asset_edit', ref: 'EDIT', previousRef: 'BUY', asset: 'A', date: '2024-07-16',
  category: 'equipment', lifeMonths: '2', residual: '0', allocationScope: 'single', barn: 'H03',
};
const amounts = (shares) => Object.fromEntries(shares.map((s) => [s.barn, [s.periodDepreciation, s.accumulated]]));

test('ينتقل الإهلاك إلى الحظيرة الجديدة من يوم التعديل وتبقى حصص القطعان السابقة', () => {
  const flocks = barns.map(({ code }, i) => ({
    type: 'open_flock', date: start, ref: 'OPEN' + i, code: 'F' + i, barn: code,
    count: '50', amount: '300', producing: 'yes', lastDay: '2024-12-31',
  }));
  const events = [...flocks, purchase, edit];
  const july = report(events);
  const [a] = july.assets;
  // 61 days at 10 per day. July 1–15 still use 60/40, July 16–31 go to H03.
  assert.deepEqual(amounts(a.priorAllocations), { H01: [9000, 27000], H02: [6000, 18000] });
  assert.deepEqual(amounts(a.allocations), { H03: [16000, 16000] });
  assert.deepEqual(july.report.flocks.map((f) => f.costs.depreciation), [9000, 6000, 16000]);
  assert.equal(july.balances['139'], -61000);
  assert.deepEqual(july.history[0], report([...flocks, purchase], '2024-06').report);
  const [august] = report(events, '2024-08').assets;
  assert.deepEqual(amounts(august.priorAllocations), { H01: [0, 27000], H02: [0, 18000] });
  assert.deepEqual(amounts(august.allocations), { H03: [0, 16000] });
});

test('تغيير النسب بين الحظائر نفسها لا يعيد توزيع الإهلاك السابق', () => {
  const revised = {
    ...edit, barn: undefined, allocationScope: 'multiple',
    allocations: [{ barn: 'H01', weight: 2500 }, { barn: 'H02', weight: 7500 }],
  };
  const [a] = report([purchase, revised]).assets;
  assert.deepEqual(amounts(a.allocations), { H01: [13000, 31000], H02: [18000, 30000] });
  assert.equal(a.accumulated, 61000);
});

test('يتغير عمر الأصل الافتتاحي وتكلفته ومتبقيه مع صون مجمع الافتتاح والإهلاك السابق', () => {
  const opening = { ...purchase, type: 'open_asset', amount: '671', accumulated: '61' };
  const revised = { ...edit, date: '2024-07-01', amount: '681', residual: '10', lifeMonths: '3' };
  const july = report([opening, revised]);
  const [a] = july.assets;
  assert.equal(a.end, '2024-09-01');
  assert.equal(a.openingAccumulated, 6100);
  assert.equal(a.accumulated, 51600);
  assert.deepEqual(amounts(a.allocations), { H03: [15500, 15500] });
  assert.equal(july.balances['302'], -62000);
  assert.equal(july.invoices.length, 0);
  assert.equal(report([opening, revised], '2024-08').assets[0].accumulated, 67100);
  assert.throws(() => report([opening, { ...revised, amount: '370' }]), FarmError);
});

test('يتغير مرجع نسخة الأصل عند إضافة تكلفة الإنشاء والجاهزية والتعديل', () => {
  const events = [{ ...purchase, readyNow: 'no' }];
  const asset = () => report(events).assets[0];
  assert.equal(asset().versionRef, 'BUY');
  events.push({ type: 'asset_add', ref: 'ADD', date: '2024-06-10', asset: 'A', amount: '40', party: 'مورد' });
  assert.equal(asset().versionRef, 'ADD');
  events.push({ type: 'asset_ready', ref: 'READY', date: '2024-07-01', asset: 'A' });
  assert.equal(asset().versionRef, 'READY');
  events.push({ ...edit, previousRef: 'READY', name: 'معدات جديدة' });
  assert.equal(asset().versionRef, 'EDIT');
  assert.equal(asset().cost, 65000);
  assert.equal(asset().name, 'معدات جديدة');
});

test('تحتفظ الحظيرة بحصتها عند إزالتها ثم إعادتها ولا يتكرر إهلاك يوم التعديل', () => {
  const restored = { ...edit, ref: 'RETURN', previousRef: edit.ref, date: '2024-07-21', barn: 'H01' };
  const again = { ...restored, ref: 'AGAIN', previousRef: restored.ref, barn: 'H02' };
  const [a] = report([purchase, edit, restored, again]).assets;
  assert.deepEqual(amounts(a.allocations), { H02: [17000, 29000] });
  assert.deepEqual(amounts(a.priorAllocations), { H01: [9000, 27000], H03: [5000, 5000] });
  assert.equal(a.accumulated, 61000);
  assert.equal(a.versionRef, 'AGAIN');
  const renamed = { type: 'asset_edit', ref: 'NAME', previousRef: 'AGAIN', date: '2024-07-29', asset: 'A', name: 'آلة' };
  const after = report([purchase, edit, restored, again, renamed]);
  assert.equal(after.assets[0].name, 'آلة');
  assert.deepEqual(after.assets[0].allocations, a.allocations);
  assert.deepEqual(after.assets[0].priorAllocations, a.priorAllocations);
});

test('تتسلسل إضافات الإنشاء والتعديلات في اليوم نفسه ولا تبدأ الجاهزية بعمر غير صالح', () => {
  const building = { ...purchase, readyNow: 'no' };
  const change = { ...edit, date: start, residual: '610', lifeMonths: '0' };
  const add = { type: 'asset_add', ref: 'COST', asset: 'A', date: start, amount: '100', party: 'مقاول' };
  const activate = { type: 'asset_ready', ref: 'READY', asset: 'A', date: start };
  assert.throws(() => report([building, change, add, activate]), FarmError);
  const fix = { ...change, previousRef: add.ref, ref: 'LIFE', lifeMonths: '2' };
  const [a] = report([building, change, add, fix, activate]).assets;
  assert.equal(a.versionRef, activate.ref);
  assert.equal(a.cost, 71000);
  assert.equal(a.accumulated, 10000);
  assert.deepEqual(amounts(a.allocations), { H03: [5082, 10000] });
  assert.throws(() => report([purchase, { ...edit, lifeMonths: '999999999999' }]), FarmError);
  assert.throws(() => report([purchase, { ...edit, lifeMonths: '1' }]), FarmError);
});

test('يحمي الخادم الحسابات المقفلة ويثبت التوزيع حتى طلب تحديث الحظائر صراحةً', async (t) => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie, path, body, status = 200) {
    const response = await handle(new Request(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }));
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + (data.error ?? ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? data;
  }
  const owner = await api('', 'register', {
    tenant: 'edits', farmName: 'مزرعة', username: 'owner', name: 'مالك',
    email: 'edits@example.test', password: 'Temporary-owner-123',
  }, 201);
  const addBarn = (code) => api(owner, 'master', { kind: 'barn', value: { code, name: code } }, 201);
  const save = (event, status = 201) => api(owner, 'event', { event }, status);
  const state = (month) => api(owner, 'state?month=' + month);
  await api(owner, 'settings', { start, name: 'مزرعة' });
  await addBarn('H02');
  await save({ ...purchase, allocationScope: 'farm', allocations: undefined });
  await save({ type: 'capital', ref: 'CASH', date: start, amount: '450' });
  await save({ type: 'pay', ref: 'PAID', date: '2024-06-20', invoice: 'BUY', amount: '450' });
  await api(owner, 'close', { month: '2024-06', confirmed: true });
  const june = await state('2024-06');
  assert.equal(june.assets[0].versionRef, 'BUY');
  assert.equal(june.invoices[0].balance, 16000);
  await addBarn('H03');
  const worker = { username: 'worker', password: 'Temporary-worker-123' };
  await api(owner, 'users', { ...worker, role: 'worker', name: 'عامل' }, 201);
  await api(await api('', 'login', worker), 'event', { event: edit }, 403);
  await save({ ...edit, date: '2024-06-30' }, 400);
  await save({ ...edit, date: '2024-07-01', amount: '400' }, 400); // Below the paid amount.
  await save({ ...edit, residual: '200' }, 400); // More than the remaining book value on July 16.
  await save({ ...edit, barn: 'H99' }, 400);
  await save({ ...edit, barn: undefined, allocationScope: 'multiple', allocations: [
    { barn: 'H01', weight: 6000 }, { barn: 'H02', weight: 3000 },
  ] }, 400);

  const revised = {
    ...edit, date: '2024-07-01', name: 'سيارة المزرعة', category: 'vehicle', amount: '920',
    lifeMonths: '3', allocationScope: 'farm', barn: undefined, note: 'تصحيح التكلفة',
  };
  await save(revised);
  await save({ ...revised, ref: 'STALE' }, 409);
  const first = await state('2024-07');
  assert.deepEqual(amounts(first.assets[0].allocations), { H01: [15500, 30500], H02: [15500, 30500] });
  const refresh = {
    ...revised, ref: 'REFRESH', date: '2024-07-08', previousRef: 'EDIT', refreshFarm: true,
    name: undefined, amount: undefined,
  };
  await save(refresh);
  await save({ ...revised, ref: 'BACKDATED', previousRef: refresh.ref, date: '2024-07-07' }, 400);
  await api(owner, 'void', { ref: 'BUY', reason: 'لا يُلغى مستند مقفل' }, 403);
  await addBarn('H04');
  assert.equal((await save(refresh)).alreadySaved, true);
  assert.equal((await save(revised)).alreadySaved, true);
  const july = await state('2024-07');
  const [a] = july.assets;
  assert.equal(a.name, 'سيارة المزرعة');
  assert.equal(a.versionRef, 'REFRESH');
  assert.deepEqual(amounts(a.allocations), { H01: [11500, 26500], H02: [11500, 26500], H03: [8000, 8000] });
  assert.equal(july.balances['133'], 0);
  assert.equal(july.balances['134'], 92000);
  assert.equal(july.balances['139'], -61000);
  assert.equal(july.balances['211'], -47000);
  assert.deepEqual(july.invoices, [{ ...june.invoices[0], total: 92000, balance: 47000 }]);
  assert.equal(july.netAssets, july.liabilities + july.equity);
  assert.equal(july.events.filter((e) => e.type === 'asset_edit').length, 2);
  assert.deepEqual(july.history[0], june.report);
  const closed = await state('2024-06');
  for (const key of ['assets', 'journal', 'trial', 'balances', 'invoices', 'report', 'history', 'records', 'events'])
    assert.deepEqual(closed[key], june[key], key);
});
