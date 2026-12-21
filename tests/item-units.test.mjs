import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

const date = '2024-06-30';
const origin = 'http://localhost:3000';
const bag = { unit: 'كيس', factor: '20' };
const gram = { unit: 'جرام', factor: '0.001' };
const feed = {
  code: 'FEED', name: 'علف بياض', group: 'feed', unit: 'كجم', uoms: [bag, gram], purchaseUom: bag.unit,
};
const eggs = {
  code: 'EGGS', name: 'بيض مشترى', group: 'other', unit: 'حبة', wholeUnit: true,
  uoms: [{ unit: 'كرتون', factor: '360' }, { unit: 'طبق', factor: '30' }],
  purchaseUom: 'كرتون', salesUom: 'طبق',
};
const byRef = (rows, ref) => rows.find((row) => row.ref === ref);
const byCode = (rows, code) => rows.find((row) => row.code === code);

test('تحويل وحدات الأصناف ومطابقة القيود مع المخزون', async (t) => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');

  async function farm(tenant, roles = []) {
    const sessions = new Map();
    async function api(path, body, status = 200, role = 'owner') {
      const response = await handle(new Request(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { Origin: origin, Cookie: sessions.get(role) ?? '', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }));
      const result = await response.json();
      assert.equal(response.status, status, [path, body?.event?.ref, result.error].filter(Boolean).join(' '));
      if (path === 'register' || path === 'login')
        sessions.set(body.username, response.headers.get('set-cookie').split(';')[0]);
      return result;
    }
    const password = 'Test-unit-conversions';
    await api('register', {
      tenant, farmName: tenant, email: tenant + '@example.test', username: 'owner', name: 'مالك', password,
    }, 201);
    await api('settings', { start: date, name: tenant });
    for (const role of roles) {
      await api('users', { role, name: role, username: role, password }, 201);
      await api('login', { tenant, username: role, password });
    }
    const save = (event, status = 201, role) => api('event', { event: { date, ...event } }, status, role);
    const state = (role, month = '2024-06') => api('state?month=' + month, undefined, 200, role);
    const create = (value, kind = 'item') => api('master', { kind, value }, 201);
    const edit = (value) => api('master', { kind: 'item', originalCode: value.code, value });
    async function openFlock() {
      await save({
        type: 'open_flock', ref: 'F', code: 'A', barn: 'H01', count: '100', amount: '0',
        producing: 'yes', lastDay: '2024-07-31',
      });
    }
    async function produceEggs() {
      await openFlock();
      await save({ type: 'daily', ref: 'D', flock: 'A', collected: '50', rejected: '0', waste: '0', dead: '0' });
    }
    return { api, save, state, create, edit, openFlock, produceEggs };
  }

  await t.test('شراء علف بادئ مباشرة من أصناف المزرعة الجديدة وتعديل اسمه دون تغيير المخزون', async () => {
    const { save, state, edit } = await farm('starter-feed');
    const item = 'F01';
    const initial = await state();
    assert.equal(byCode(initial.inventory, item).qty, 0);
    assert.equal(byCode(initial.items, item).unitCode, 'kg');
    await save({ type: 'purchase', ref: 'START', item, location: 'MAIN', qty: '5', price: '2', party: 'المورد' });
    const purchased = await state();
    const starter = byCode(purchased.items, item);
    assert.equal(starter.used, true);
    assert.equal(byCode(purchased.inventory, item).qty, 5000);
    assert.equal(purchased.balances['121'], 1000);
    const name = 'علف بادئ محلي';
    await edit({ ...starter, name });
    const renamed = await state();
    assert.equal(byCode(renamed.inventory, item).name, name);
    assert.equal(byCode(renamed.inventory, item).qty, 5000);
    assert.deepEqual(renamed.journal, purchased.journal);
  });

  await t.test('شراء كيس ٢٠ كجم ونقل نصفه وصرف العلف بالجرام مع تثبيت المعامل وقت الحركة', async () => {
    const { save, state, create, edit, produceEggs } = await farm('feed-units', ['warehouse', 'worker']);
    const privateUnit = { unit: 'مكيال', factor: '2' };
    await create({ ...feed, uoms: [...feed.uoms, privateUnit] });
    await create({ code: 'SILO', name: 'صومعة' }, 'location');
    await produceEggs();
    const purchase = {
      type: 'purchase', ref: 'P', item: feed.code, location: 'MAIN', qty: '1', uom: bag.unit,
      expectedFactor: '20', price: '38', freight: '2', party: 'المورد',
    };
    const consume = {
      type: 'consume', ref: 'C', item: feed.code, location: 'SILO', qty: '1251', uom: gram.unit, flock: 'A',
    };
    await save(purchase, 403, 'worker');
    await save({ ...purchase, factor: '99', stockQty: '999' }, 201, 'warehouse');
    await save({
      type: 'transfer', ref: 'T', item: feed.code, location: 'MAIN', to: 'SILO', qty: '0.5', uom: bag.unit,
    }, 201, 'warehouse');
    await save(consume, 201, 'worker');
    const before = await state();
    const stock = byCode(before.inventory, feed.code);
    assert.deepEqual(stock.locations, { MAIN: 10000, SILO: 8749 });
    assert.equal(stock.qty, 18749);
    assert.equal(stock.value, 3750);
    assert.equal(before.report.payables, 4000);
    const [flock] = before.report.flocks;
    assert.equal(flock.feedQty, 1251);
    assert.equal(flock.feedPerBird, 12.51);
    assert.equal(flock.costs.feed, 250);
    assert.equal(before.report.eggValue, 250);
    assert.deepEqual(before.events.filter((e) => e.item).map((e) => [e.ref, e.uom, e.qty, e.factor, e.stockQty]), [
      ['P', bag.unit, '1', '20', '20'], ['T', bag.unit, '0.5', '20', '10'], ['C', gram.unit, '1251', '0.001', '1.251'],
    ]);
    assert.deepEqual(before.materialMoves.map((m) => [m.ref, m.qty, m.value]), [
      ['P', 20000, 4000], ['T', 10000, 0], ['C', -1251, -250],
    ]);
    const worker = await state('worker');
    assert.deepEqual(byCode(worker.items, feed.code).uoms, [...feed.uoms, privateUnit]);
    assert.equal(byCode(worker.inventory, feed.code).qty, stock.qty);
    assert.equal(byCode(worker.inventory, feed.code).value, undefined);
    assert.equal(byRef(worker.events, 'P'), undefined);
    assert.equal(byRef((await state('warehouse')).events, 'P').price, undefined);

    await edit({ ...feed, uoms: [{ ...bag, factor: '25' }] });
    assert.equal((await save(purchase)).alreadySaved, true);
    assert.equal((await save(consume)).alreadySaved, true);
    await save({ ...purchase, qty: '2' }, 400);
    await save({ ...purchase, ref: 'STALE' }, 400);
    await save({ ...consume, uom: privateUnit.unit, ref: 'REMOVED' }, 400);
    const replay = await state();
    for (const key of ['journal', 'report', 'inventory', 'events', 'materialMoves'])
      assert.deepEqual(replay[key], before[key], key);
    await save({ ...purchase, ref: 'P2', expectedFactor: '25', date: '2024-07-01' });
    const july = await state('owner', '2024-07');
    assert.equal(byCode(july.inventory, feed.code).qty, stock.qty + 25000);
    assert.deepEqual(july.history[0], before.report);
  });

  await t.test('بيع بيض مشترى بالطبق والحبة وتحصيل الفاتورة دون خلطه بإنتاج القطيع', async () => {
    const { api, save, state, create, edit, produceEggs } = await farm('egg-units', ['accountant', 'warehouse']);
    await produceEggs();
    await create(eggs);
    const stock = { item: eggs.code, location: 'MAIN' };
    await save({ ...stock, type: 'open_stock', ref: 'O', qty: '1', uom: 'كرتون', amount: '72' });
    await save({ ...stock, type: 'purchase', ref: 'P', qty: '1', uom: 'كرتون', price: '108', party: 'المورد' });
    const tray = {
      ...stock, type: 'sale', product: 'item', ref: 'T', party: 'عميل', qty: '2', uom: 'طبق', price: '12',
    };
    await save(tray, 403, 'warehouse');
    for (const invalid of [
      { qty: '25' }, { qty: '0.01' }, { uom: '', qty: '0.5' }, { uom: 'كيس' }, { location: 'UNKNOWN' }, { qty: '0' },
    ])
      await save({ ...tray, ...invalid }, 400);
    await save({ ...tray, stockQty: '1', factor: '0.5' }, 201, 'accountant');
    const single = { ...tray, ref: 'S', uom: '', qty: '1', price: '0.50' };
    await save(single);
    assert.equal((await save({ ...single, uom: undefined })).alreadySaved, true);
    await save({ type: 'receive', ref: 'R', invoice: 'T', amount: '10' });
    await save({ type: 'receive', ref: 'OVER', invoice: 'T', amount: '14.01' }, 400);
    const sold = await state();
    const { report, balances } = sold;
    // 720 eggs cost 180 SAR. Two 30-egg trays and one loose egg cost 15.25 SAR.
    assert.equal(byCode(sold.inventory, eggs.code).qty, 659000);
    assert.equal(byCode(sold.inventory, eggs.code).value, 16475);
    assert.equal(balances['125'], 16475);
    assert.equal(report.itemSales, 2450);
    assert.equal(report.itemCogs, 1525);
    assert.equal(report.result, 925);
    assert.equal(balances['405'], -2450);
    assert.equal(balances['518'], 1525);
    assert.equal(report.sales, 0);
    assert.equal(report.cogs, 0);
    assert.equal(report.eggQty, 50);
    assert.equal(report.flocks[0].sold, 0);
    assert.equal(report.receivables, 1450);
    assert.equal(report.cash, 1000);
    assert.equal(byRef(sold.invoices, 'T').balance, 1400);
    assert.equal(byRef(sold.materialMoves, 'T').qty, -60000);
    assert.equal(byRef(sold.materialMoves, 'T').value, -1500);
    assert.equal(sold.netAssets, sold.liabilities + sold.equity);
    const warehouse = await state('warehouse');
    assert.equal(warehouse.report.itemSales, undefined);
    assert.equal(warehouse.report.itemCogs, undefined);
    assert.equal(byRef(warehouse.events, 'T'), undefined);
    assert(warehouse.materialMoves.every((m) => m.value == null && m.balanceValue == null));
    await save({ ...tray, ref: 'PART', qty: '0.1' });
    const partial = await state();
    assert.equal(byRef(partial.events, 'PART').stockQty, '3');
    assert.equal(byRef(partial.invoices, 'PART').total, 120);
    assert.equal(byCode(partial.inventory, eggs.code).qty, 656000);
    await api('void', { ref: 'PART', reason: 'إرجاع ثلاث حبات' });
    await edit({ ...eggs, isSalesItem: false });
    await save({ ...tray, ref: 'NOT-FOR-SALE' }, 400);
    assert.equal((await save(tray)).alreadySaved, true);
    await api('void', { ref: 'T', reason: 'مرتبط بتحصيل' }, 400);
    await api('void', { ref: 'S', reason: 'إرجاع الحبة' });
    const restored = await state();
    assert.equal(byCode(restored.inventory, eggs.code).qty, 660000);
    assert.equal(restored.report.result, 900);
    assert.equal(restored.report.receivables, 1400);
    const next = await state('owner', '2024-07');
    assert.equal(next.report.itemSales, 0);
    assert.equal(next.report.itemCogs, 0);
    assert.equal(next.report.receivables, 1400);
  });

  await t.test('تسعير زيادة الجرد بوحدة الإدخال ورفض الكسور الأصغر من دقة المخزون', async () => {
    const { create, save, state } = await farm('count-units');
    await create({ ...feed, uoms: [...feed.uoms, { unit: 'ميكروجرام', factor: '0.000000001' }] });
    const count = {
      item: feed.code, location: 'MAIN', type: 'adjust', ref: 'A', note: 'جرد', qty: '1.5', uom: bag.unit, price: '40',
    };
    await save(count);
    const waste = { type: 'waste', item: feed.code, location: 'MAIN', ref: 'W', qty: '250', uom: gram.unit, note: 'تالف' };
    for (const invalid of [{ qty: '0.1' }, { qty: '1.001' }, { uom: 'ميكروجرام', qty: '999999' }, { uom: {} }])
      await save({ ...waste, ...invalid, date: '2024-07-01' }, 400);
    await save({ ...waste, date: '2024-07-01' });
    await save({ ...waste, date: '2024-07-01', ref: 'MICRO', uom: 'ميكروجرام', qty: '1000000' });
    await save({ ...count, date: '2024-07-01', ref: 'RECOUNT', qty: '1' });
    const july = await state('owner', '2024-07');
    assert.deepEqual(july.materialMoves.map((m) => [m.qty, m.value]), [
      [30000, 6000], [-250, -50], [-1, 0], [-9749, -1950],
    ]);
    assert.equal(july.balances['121'], 4000);
    assert.equal(byCode(july.inventory, feed.code).qty, 20000);
    assert.equal(july.report.result, -2000);
  });

  await t.test('عبوات بيض القطيع مع بقاء المرفوض والتالف في اليومية بالحبة', async () => {
    const { openFlock, save, state } = await farm('flock-packs');
    await openFlock();
    await save({ type: 'open_egg', ref: 'O', flock: 'A', qty: '1', eggPack: '360', amount: '36' });
    const daily = {
      type: 'daily', ref: 'D', flock: 'A', collected: '2', eggPack: '30', rejected: '5', waste: '2', dead: '0',
    };
    for (const eggPack of ['0', '1.5', '-1']) await save({ ...daily, eggPack }, 400);
    await save({ ...daily, rejected: '61' }, 400);
    await save(daily);
    assert.equal((await save(daily)).alreadySaved, true);
    const waste = { type: 'egg_waste', ref: 'W', flock: 'A', qty: '1', eggPack: '30', note: 'كسر' };
    await save({ ...waste, qty: '14' }, 400);
    await save(waste);
    await save({ type: 'sale', ref: 'S', product: 'eggs', flock: 'A', qty: '2', pack: '30', price: '12', party: 'عميل' });
    const { report, dailyRecords, events } = await state();
    assert.equal(byRef(events, 'D').collected, '2');
    assert.equal(byRef(events, 'D').eggPack, '30');
    assert.equal(dailyRecords[0].collected, 60);
    assert.equal(dailyRecords[0].good, 55);
    assert.equal(dailyRecords[0].waste, 2);
    const [flock] = report.flocks;
    assert.equal(flock.openingQty, 360);
    assert.equal(flock.waste, 32);
    assert.equal(flock.sold, 60);
    assert.equal(report.eggQty, 323);
    assert.equal(report.eggValue + report.cogs + report.wasteCost, 3600);
    assert.equal(report.sales, 2400);
    assert.equal(report.itemSales, 0);
    assert.equal(report.itemCogs, 0);
  });
});
