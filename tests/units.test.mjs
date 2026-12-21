import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('إدارة وحدات القياس وربط الأصناف والحركات', { timeout: 20000 }, async (t) => {
  const transact = await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const sessions = new Map();
  async function request(path, body, { as = 'owner', status = 200, mode = 'live', lang = 'ar' } = {}) {
    const response = await handle(new Request(origin + '/api/' + path + '?mode=' + mode, {
      method: body ? 'POST' : 'GET',
      headers: {
        Cookie: sessions.get(as) ?? '', Origin: origin,
        'Content-Type': 'application/json', 'X-Farm-Language': lang,
      },
      body: JSON.stringify(body),
    }));
    const result = await response.json();
    assert.equal(response.status, status, path + ' ' + (result.error ?? ''));
    if (['setup', 'register', 'login'].includes(path))
      sessions.set(as, response.headers.get('set-cookie').split(';')[0]);
    return result;
  }
  const password = 'Farm-unit-password';
  await request('setup', { username: 'owner', name: 'المالك', password }, { status: 201 });
  for (const role of ['accountant', 'worker']) {
    const login = { username: role, password };
    await request('users', { ...login, name: role, role }, { status: 201 });
    await request('login', login, { as: role });
  }
  const state = (opts) => request('state', undefined, opts);
  const unit = async (code, opts) => (await state(opts)).units.find((u) => u.code === code);
  const create = (kind, value, opts) => request('master', { kind, value }, { status: 201, ...opts });
  const edit = (kind, value, opts) => request('master', { kind, originalCode: value.code, value }, opts);
  const invalid = { status: 400 };
  const conflict = { status: 409 };
  const en = { lang: 'en' };
  const hi = { lang: 'hi' };
  const worker = { as: 'worker' };
  const denied = { ...worker, status: 403 };
  const date = (await state()).start;
  const purchase = (ref, item, qty, uom) => ({
    type: 'purchase', ref, item, qty, uom, date, price: '10', party: 'مورد', location: 'MAIN',
  });
  const save = (event, opts) => request('event', { event }, { status: 201, ...opts });

  await t.test('الوحدات الأساسية والترجمة والتحقق والصلاحيات وإشعار الجلسات', async () => {
    const kg = await unit('kg', en);
    assert.equal(kg.name, 'kg');
    assert.equal(kg.category, 'Mass');
    assert(kg.builtIn && kg.enabled && kg.used);
    assert.equal((await unit('liter')).used, false);
    assert(kg.aliases.includes('كجم'));
    assert.equal((await unit('kg', hi)).name, 'किग्रा');
    await edit('unit', { ...kg, name: 'New mass' }, invalid);
    for (const value of [
      { name: 'KG' }, { name: 'किलोग्राम' }, { name: 'صندوق' }, { name: '' }, { name: 'a'.repeat(31) },
      { name: 'Bag', commonCode: '1234' }, { name: 'Bag', wholeUnit: 1 }, { name: 'Bag', enabled: 'false' },
    ]) await create('unit', value, invalid);
    await create('unit', { name: 'Bag' }, denied);
    await edit('unit', kg, denied);
    const stream = await handle(new Request(origin + '/api/language-events', {
      headers: { Cookie: sessions.get('worker') },
    }));
    const reader = stream.body.getReader();
    await reader.read();
    const updated = await edit('unit', { ...kg, symbol: 'KG', description: 'Feed' }, { ...en, as: 'accountant' });
    assert.equal(new TextDecoder().decode((await reader.read()).value), 'event: translations\ndata: live\n\n');
    await reader.cancel();
    assert.deepEqual(await unit('kg', en), updated);
    assert.equal((await unit('kg', worker)).symbol, 'KG');
    await edit('unit', kg, conflict);
    assert.equal((await unit('kg', { mode: 'demo' })).symbol, 'kg');
    const { audit } = await request('audit', undefined, en);
    assert(audit.some((e) => e.actor === 'accountant' && e.detail === 'Unit of measure kg · Edited'));
  });

  await t.test('إعادة تسمية وحدة أساسية وبديلة مع حفظ المستندات والترجمات اليدوية', async () => {
    const bag = await create('unit', { name: 'شوال', symbol: 'ش', commonCode: 'BG', category: 'Packing' });
    assert.equal(bag.category, 'التعبئة');
    assert.equal(bag.used, false);
    await create('unit', { name: ' شوال ' }, invalid);
    const item = { code: 'A', name: 'علف', group: 'other', unit: bag.name };
    await create('item', item);
    await request('input-text', { kind: 'item', key: item.code, fields: { unit: 'Sack' } }, en);
    await create('item', {
      ...item, code: 'B', unit: 'kg', weightUom: bag.name, uoms: [{ unit: bag.name, factor: '20' }],
      purchaseUom: bag.name, salesUom: bag.name,
    });
    const event = purchase('PB', 'B', '1.5', bag.name);
    await save(event);
    await save(purchase('PA', 'A', '1'));
    const before = await state();
    assert((await unit(bag.code)).used);
    await edit('unit', { ...bag, name: 'Box' }, invalid);
    const renamed = await edit('unit', { ...bag, name: 'كيس كبير' });
    assert(renamed.used && renamed.modified > bag.modified && renamed.created === bag.created);
    const after = await state();
    const a = after.items.find((entry) => entry.code === item.code);
    const b = after.items.find((entry) => entry.code === 'B');
    assert.equal(a.unitCode, bag.code);
    assert.equal(a.unit, renamed.name);
    assert.equal((await state(en)).items.find((entry) => entry.code === item.code).unit, 'Sack');
    assert.equal((await state(worker)).items.find((entry) => entry.code === item.code).unitCode, bag.code);
    for (const label of [b.uoms[0].unit, b.purchaseUom, b.salesUom, b.weightUom]) assert.equal(label, renamed.name);
    for (const key of ['events', 'journal', 'report', 'materialMoves']) assert.deepEqual(after[key], before[key]);
    await edit('item', before.items.find((entry) => entry.code === b.code), conflict);
    assert.equal((await save(event)).alreadySaved, true);
    await save({ ...event, ref: 'OLD' }, invalid);
    await save({ ...event, ref: 'NEW', uom: renamed.name });
    assert.equal((await state()).inventory.find((i) => i.code === 'B').qty, 60000);
  });

  await t.test('التحقق من العدد الصحيح قبل التحويل وبعده وتعطيل الوحدة دون المساس بالماضي', async () => {
    const item = {
      code: 'EG', group: 'other', unit: 'Each', uoms: [{ unit: 'طبق', factor: '30' }], purchaseUom: 'طبق',
    };
    const egg = (ref, qty, uom = 'طبق') => purchase(ref, item.code, qty, uom);
    await create('item', item, en);
    await save(egg('EG0', '0.01'));
    const each = await edit('unit', { ...await unit('each'), wholeUnit: true });
    await save(egg('EG1', '0.01'), invalid);
    await save(egg('EG2', '0.5'));
    const tray = await edit('unit', { ...await unit('tray'), wholeUnit: true });
    assert.match((await save(egg('EG3', '0.5'), { ...invalid, ...en })).error, /whole number for Tray/);
    await save(egg('EG4', '1'));
    const off = await edit('unit', { ...tray, enabled: false });
    const before = await state();
    assert((await save(egg('EG0', '0.01'))).alreadySaved);
    assert.match((await save(egg('EG5', '1'), { ...invalid, ...hi })).error, /ट्रे/);
    await create('item', { ...item, code: 'EG2' }, invalid);
    await create('item', { code: 'EG3', group: 'other', unit: 'Tray' }, invalid);
    await edit('item', { ...item, salesUom: 'طبق' }, invalid);
    await edit('item', { ...item, brand: 'Local' });
    await edit('unit', { ...off, enabled: true });
    await edit('unit', { ...each, enabled: false });
    await save(egg('EG6', '1'), invalid);
    await save(egg('EG7', '1', ''), invalid);
    assert.deepEqual((await state()).journal, before.journal);
  });

  await t.test('تبقى تسمية عبوة بيض القطيع كما صدرت بعد إعادة تسميتها أو تعطيلها', async () => {
    const pack = await create('unit', { name: 'طبق صغير' });
    const flock = 'F';
    await save({
      type: 'open_flock', date, ref: 'OF', code: flock, barn: 'H01', count: '100',
      amount: '0', producing: 'yes', lastDay: date, eggUom: 'Ignored',
    });
    await save({ type: 'open_egg', date, ref: 'OE', flock, qty: '2', amount: '0', eggPack: '30', eggUom: 'Tray' });
    await save({
      type: 'daily', date, ref: 'OD', flock, collected: '2', eggPack: '12', eggUom: pack.name,
      dead: '0', waste: '0', rejected: '0',
    });
    await save({ type: 'egg_waste', date, ref: 'OW', flock, qty: '1', eggPack: '12', eggUom: pack.name, note: 'كسر' });
    const sale = {
      type: 'sale', date, ref: 'OS', flock, product: 'eggs', qty: '1', pack: '12',
      eggUom: pack.name, party: 'عميل', price: '6',
    };
    for (const eggUom of ['Unknown', 'a'.repeat(31), {}]) await save({ ...sale, eggUom }, invalid);
    await save(sale);
    const off = await edit('unit', { ...pack, enabled: false });
    await save({ ...sale, ref: 'OS2' }, invalid);
    await edit('unit', { ...off, name: 'عبوة صغيرة', enabled: true });
    assert((await save(sale)).alreadySaved);
    await save({ ...sale, ref: 'OS2' }, invalid);
    const snapshot = await state(hi);
    assert.equal(snapshot.report.eggQty, 60);
    const label = (ref) => snapshot.events.find((e) => e.ref === ref).eggUom;
    assert.deepEqual(['OF', 'OE', 'OD', 'OW', 'OS'].map(label), [undefined, 'Tray', pack.name, pack.name, pack.name]);
  });

  await t.test('الوحدات النصية القديمة والجديدة وعزل المزارع وأوضاع التشغيل', async () => {
    const legacy = { code: 'OLD', name: 'ذرة', group: 'other', unit: 'حاوية' };
    await transact((db) => db.prepare(
      "INSERT INTO masters(tenant_id,mode,kind,code,payload) VALUES('main','live','item',?,?)",
    ).run(legacy.code, JSON.stringify(legacy)));
    const old = (await state()).units.find((u) => u.name === legacy.unit);
    assert(old.used && !old.builtIn && !old.modified);
    await edit('unit', { ...old, name: 'حاوية كبيرة' });
    assert.equal((await unit(old.code)).name, 'حاوية كبيرة');
    await create('item', { ...legacy, code: 'AUTO', unit: 'Bottle' });
    const auto = (await state()).units.find((u) => u.name === 'Bottle');
    assert(auto.used && auto.created && auto.enabled);
    await create('unit', { name: 'bottle' }, invalid);
    assert.equal(await unit(auto.code, { mode: 'demo' }), undefined);
    await request('register', {
      tenant: 'other-units', farmName: 'مزرعة أخرى', username: 'owner', name: 'مالك',
      email: 'other-units@example.test', password,
    }, { as: 'other', status: 201 });
    assert.equal(await unit(auto.code, { as: 'other' }), undefined);
    await edit('unit', auto, { as: 'other', ...invalid });
    assert((await unit('each', { as: 'other' })).enabled);
  });

  await t.test('لا يستبدل تعديل متزامن إعدادات الوحدة الأحدث', async () => {
    const current = await create('unit', { name: 'رزمة' });
    const attempts = await Promise.all(['رزمة صغيرة', 'رزمة كبيرة'].map((name) =>
      handle(new Request(origin + '/api/master?mode=live', {
        method: 'POST',
        headers: { Cookie: sessions.get('owner'), Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'unit', originalCode: current.code, value: { ...current, name } }),
      })),
    ));
    assert.deepEqual(attempts.map((response) => response.status).sort(), [200, 409]);
    assert.deepEqual(await unit(current.code), await attempts.find((response) => response.ok).json());
  });
});
