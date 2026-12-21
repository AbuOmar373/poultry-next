import assert from 'node:assert/strict';
import test from 'node:test';
import { availableConversions, conversionFactor, conversionValue } from '../public/conversion-factors.js';
import { isolate } from './fixtures/isolate.mjs';

test('أولوية التحويل المباشر والعكسي والوسيط الواحد مع تقريب النتيجة النهائية فقط', () => {
  const data = {
    units: ['A', 'B', 'C', 'D', 'E'].map((code) => ({ code, categoryCode: 'mass', enabled: true })),
    unitConversions: [],
  };
  const add = (code, fromCode, toCode, value) =>
    data.unitConversions.unshift({ code, fromCode, toCode, value, categoryCode: 'mass' });
  const factor = (from, to) => conversionFactor(data, from, to);
  add('01', 'A', 'B', '3.000');
  add('02', 'B', 'C', '2.50');
  add('03', 'C', 'D', '0.333333333');
  assert.equal(factor('A', 'A'), '1');
  assert.equal(factor('A', 'B'), '3');
  assert.equal(factor('B', 'A'), '0.333333333');
  assert.equal(factor('A', 'C'), '7.5');
  assert.equal(factor('C', 'A'), '0.133333333');
  assert.equal(factor('A', 'D'), undefined);
  assert.deepEqual(availableConversions(data, 'A'), [
    { code: 'B', factor: '0.333333333' }, { code: 'C', factor: '0.133333333' },
  ]);
  add('04', 'A', 'D', '2');
  assert.equal(factor('A', 'C'), '6.000000006'); // Common destination D.
  add('05', 'E', 'A', '3');
  add('06', 'E', 'C', '5');
  assert.equal(factor('A', 'C'), '1.666666667'); // Common source E.
  data.units.push({ code: 'F', categoryCode: 'mass', enabled: true });
  add('07', 'F', 'A', '4');
  add('08', 'F', 'C', '5');
  assert.equal(factor('A', 'C'), '1.666666667'); // Earlier document wins.
  data.units[4].enabled = false;
  assert.equal(factor('A', 'C'), '1.25');
  add('09', 'C', 'A', '0.25');
  assert.equal(factor('A', 'C'), '4');
  data.units[2].categoryCode = 'other';
  assert.equal(factor('A', 'C'), undefined);
  assert.equal(conversionValue('000.0100'), '0.01');
  assert.equal(conversionValue(1e-9), '0.000000001');
  for (const invalid of [0, -1, Infinity, NaN, true, {}, '0.0000000001', '1000000000.1', '1e3'])
    assert.equal(conversionValue(invalid), undefined);
});

test('معاملات وحدات القياس العامة وأولويّة معاملات الصنف', { timeout: 20000 }, async (t) => {
  const transact = await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const sessions = new Map();
  const send = (path, body, { as = 'owner', mode = 'live', lang = 'ar' } = {}) =>
    handle(new Request(origin + '/api/' + path + '?mode=' + mode, {
      method: body ? 'POST' : 'GET',
      headers: {
        Cookie: sessions.get(as) ?? '', Origin: origin, 'Content-Type': 'application/json', 'X-Farm-Language': lang,
      },
      body: JSON.stringify(body),
    }));
  async function request(path, body, opts = {}) {
    const response = await send(path, body, opts);
    const data = await response.json();
    assert.equal(response.status, opts.status ?? 200, path + ' ' + (data.error ?? ''));
    if (['setup', 'login', 'register'].includes(path))
      sessions.set(opts.as ?? 'owner', response.headers.get('set-cookie').split(';')[0]);
    return data;
  }
  const password = 'Unit-conversion-password';
  await request('setup', { username: 'owner', name: 'المالك', password }, { status: 201 });
  for (const role of ['accountant', 'warehouse']) {
    const login = { username: role, password };
    await request('users', { ...login, name: role, role }, { status: 201 });
    await request('login', login, { as: role });
  }
  const state = (opts) => request('state', undefined, opts);
  const create = (kind, value, opts) => request('master', { kind, value }, { status: 201, ...opts });
  const edit = (kind, value, opts) => request('master', { kind, originalCode: value.code, value }, opts);
  const unit = async (code, opts) => (await state(opts)).units.find((row) => row.code === code);
  const invalid = { status: 400 }, stale = { status: 409 }, denied = { as: 'warehouse', status: 403 };
  const demo = { mode: 'demo' };
  const kind = 'unitConversion';
  const { start: date, unitConversions: defaults } = await state();
  const [seed] = defaults;
  assert.equal(defaults.length, 235);
  assert.equal(seed.code, 'MAT-UOM-CNV-00001');
  assert.equal(seed.value, '1000');
  const ton = await create('unit', { name: 'طن اختبار', categoryCode: 'mass' });
  const pair = { categoryCode: 'mass', fromCode: ton.code, toCode: 'kg', value: '1000' };

  await t.test('التحقق من الفئة والوحدتين والتكرار والإصدار المتزامن وإشعار الجلسات', async () => {
    await create(kind, pair, denied);
    await edit(kind, seed, denied);
    for (const overrides of [
      { toCode: 'liter' }, { fromCode: 'kg' }, { fromCode: 'missing' }, { categoryCode: 'volume' },
      { fromCode: 'gram' }, { fromCode: 'kg', toCode: 'gram' }, { code: 'X' },
      { value: '0' }, { value: '-1' }, { value: '1.0000000001' }, { value: '' },
    ]) await create(kind, { ...pair, ...overrides }, invalid);
    const stream = (await send('language-events', undefined, { as: 'warehouse' })).body.getReader();
    await stream.read();
    const added = await create(kind, pair, { as: 'accountant' });
    assert.equal(new TextDecoder().decode((await stream.read()).value), 'event: translations\ndata: live\n\n');
    await stream.cancel();
    assert.equal(added.code, 'MAT-UOM-CNV-00002');
    assert.equal(added.created, added.modified);
    assert.equal(conversionFactor(await state({ as: 'warehouse' }), ton.code, 'gram'), '1000000');
    assert.deepEqual((await state(demo)).unitConversions, defaults);
    await edit(kind, added, { ...demo, ...invalid });
    await edit('unit', { ...ton, categoryCode: 'count' }, invalid);
    await create(kind, { ...pair, fromCode: 'kg', toCode: ton.code }, invalid);
    const updates = await Promise.all(['999.1', '998.9'].map((value) =>
      send('master', { kind, originalCode: added.code, value: { ...added, value } })));
    assert.deepEqual(updates.map((r) => r.status).sort(), [200, 409]);
    const current = await updates.find((r) => r.ok).json();
    assert.equal(current.created, added.created);
    assert(current.modified > added.modified);
    const disabled = await edit('unit', { ...ton, enabled: false });
    assert.equal(conversionFactor(await state(), ton.code, 'kg'), undefined);
    await edit(kind, current, invalid);
    await edit('unit', { ...disabled, enabled: true });
    const { audit } = await request('audit', undefined, { lang: 'en' });
    assert(audit.some((row) => row.actor === 'accountant' && row.detail.includes(added.code)));
  });

  await t.test('الملء التلقائي والمعامل الخاص والأسماء المترجمة والعودة للمعامل العام دون تعديل الماضي', async () => {
    const base = { code: 'FEED', group: 'feed', unit: 'kg', salesUom: 'جرام', purchaseUom: 'جرام' };
    const row = { unit: 'جرام', factor: '' };
    const filled = await create('item', { ...base, code: 'FILL', uoms: [row] });
    assert.equal(filled.uoms[0].factor, '0.001');
    await create('item', { ...base, uoms: [{ ...row, factor: '0' }] }, invalid);
    await create('item', { ...base, uoms: [{ unit: 'لتر' }] }, invalid);
    const custom = await create('item', { ...base, uoms: [{ ...row, factor: '0.002' }] });
    const purchase = {
      type: 'purchase', item: base.code, location: 'MAIN', price: '0.01', party: 'مورد', date, qty: '500',
      ref: 'P1', uom: 'Gram', expectedFactor: '0.002',
    };
    const save = (event, opts) => request('event', { event }, { status: 201, ...opts });
    await save(purchase);
    const fallback = await edit('item', { ...custom, uoms: [] });
    assert.equal(fallback.purchaseUom, 'جرام');
    const next = { ...purchase, ref: 'P2', expectedFactor: '0.001', uom: 'ग्राम', factor: '100', stockQty: '50' };
    await save(next);
    const before = await state();
    assert.deepEqual(before.events.map((e) => [e.uom, e.factor, e.stockQty]), [
      ['Gram', '0.002', '1'], ['ग्राम', '0.001', '0.5'],
    ]);
    assert.equal(before.inventory.find((i) => i.code === base.code).qty, 1500);
    await edit(kind, { ...seed, value: '500' });
    await edit(kind, seed, stale);
    assert((await save(purchase)).alreadySaved);
    assert((await save(next)).alreadySaved);
    await save({ ...next, ref: 'STALE' }, invalid);
    const after = await state();
    for (const key of ['events', 'inventory', 'materialMoves', 'report', 'journal']) assert.deepEqual(after[key], before[key]);
    await save({ ...purchase, ref: 'P3' });
    assert.equal((await state()).events.at(-1).stockQty, '1');
    await save({ ...next, ref: 'P4', item: filled.code });
    assert.equal((await state()).events.at(-1).stockQty, '0.5');
    const disabled = await edit('unit', { ...await unit('gram'), enabled: false });
    await save({ ...purchase, ref: 'OFF' }, invalid);
    await edit('item', { ...fallback, brand: 'مزرعة' });
    await edit('unit', { ...disabled, enabled: true });
  });

  await t.test('استثناء الفئات القديمة غير المتطابقة وعزل التحويلات بين المزارع', async () => {
    const gram = { code: 'gram', name: 'جرام', category: 'أخرى', enabled: true, builtIn: true };
    await transact((db) => db.prepare(
      "INSERT INTO masters(tenant_id,mode,kind,code,payload) VALUES('main','demo','unit',?,?)",
    ).run(gram.code, JSON.stringify(gram)));
    assert.deepEqual((await state(demo)).unitConversions,
      defaults.filter((row) => row.fromCode !== 'gram' && row.toCode !== 'gram'));
    await edit('unit', { ...await unit('gram', demo), categoryCode: 'mass' }, demo);
    assert.deepEqual((await state(demo)).unitConversions, defaults);
    await request('register', {
      tenant: 'conversion-test', farmName: 'مزرعة أخرى', username: 'owner', name: 'مالك',
      email: 'conversion-test@example.test', password,
    }, { as: 'other', status: 201 });
    assert.deepEqual((await state({ as: 'other' })).unitConversions, defaults);
    await create(kind, pair, { as: 'other', ...invalid });
  });
});
