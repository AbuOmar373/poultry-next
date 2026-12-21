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
    { code: 'B', factor: '0.333333333', ratio: '1/3' }, { code: 'C', factor: '0.133333333', ratio: '2/15' },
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

  await t.test('تحويل الكمية المدخلة بالمعادلة وحمايتها من التلاعب وثبات السجلات السابقة', async () => {
    const value = {
      code: 'THERM', group: 'other', unit: 'درجة مئوية', purchaseUom: 'Fahrenheit', salesUom: 'Kelvin',
      uoms: [{ unit: 'Fahrenheit', factor: '' }],
    };
    await create('item', { ...value, uoms: [{ unit: 'Fahrenheit', factor: '33.8' }] }, invalid);
    const thermal = await create('item', value);
    assert.deepEqual(thermal.uoms, [{ unit: 'Fahrenheit', formula: 'fahrenheit:celsius' }]);
    const buy = {
      ref: 'TEMP', type: 'purchase', item: value.code, location: 'MAIN', date, party: 'مورد',
      uom: 'درجة فهرنهايت', qty: '77', price: '2', expectedFormula: 'fahrenheit:celsius',
      formula: 'kelvin:celsius', factor: '33.8', stockQty: '999',
    };
    const save = (event, opts) => request('event', { event }, { status: 201, ...opts });
    await save({ ...buy, expectedFormula: 'celsius:fahrenheit' }, invalid);
    await save({ ...buy, expectedFactor: '1' }, invalid);
    await save({ ...buy, qty: '30' }, invalid);
    await save({ ...buy, qty: '32' }, invalid);
    await save(buy);
    const before = await state();
    const event = before.events.find((e) => e.ref === buy.ref);
    assert.equal(event.formula, buy.expectedFormula);
    assert.equal(event.stockQty, '25');
    assert.equal(event.factor, undefined);
    assert.equal(before.materialMoves.find((row) => row.ref === buy.ref).formula, event.formula);
    assert.equal(before.inventory.find((row) => row.code === value.code).value, 15400);
    const disabled = await edit('unit', { ...await unit('fahrenheit'), enabled: false });
    await save({ ...buy, ref: 'OFF-TEMP' }, invalid);
    const retained = await edit('item', { ...thermal, brand: 'A' });
    assert.deepEqual(retained.uoms, thermal.uoms);
    assert((await save(buy)).alreadySaved);
    const after = await state();
    for (const k of ['events', 'materialMoves', 'journal']) assert.deepEqual(after[k], before[k]);
    await edit('unit', { ...disabled, enabled: true });
    await save({ ...buy, ref: 'TEMP-SALE', type: 'sale', product: 'item', uom: 'Kelvin', qty: '278.15',
      expectedFormula: 'kelvin:celsius' });
    assert.equal((await state()).inventory.find((row) => row.code === value.code).qty, 20000);
    await create('item', { code: 'WAVE', group: 'other', unit: 'Wavelength In Kilometres', purchaseUom: 'Kilohertz' });
    await save({ ...buy, ref: 'WAVE-1', item: 'WAVE', uom: 'Kilohertz', qty: '2',
      expectedFormula: 'kilohertz:wavelengthInKilometres' });
    assert.equal((await state()).inventory.find((row) => row.code === 'WAVE').qty, 149896);
    for (const [code, unit, uom, qty, stock] of [
      ['ELL', 'Ells (UK)', 'Meter', '1.143', 1000], ['METRE', 'Meter', 'Ells (UK)', '2', 2286],
    ]) {
      await create('item', { code, group: 'other', unit, purchaseUom: uom });
      await save({ ...buy, ref: 'BUY-' + code, item: code, uom, qty, expectedFormula: undefined });
      assert.equal((await state()).inventory.find((row) => row.code === code).qty, stock);
    }
  });

  await t.test('حفظ النسب الدقيقة للأصناف والكميات والتأكد من تطابق المعاينة وإعادة الحساب', async () => {
    const item = await create('item', {
      code: 'POUND', group: 'other', unit: 'Kg', uoms: [{ unit: 'Pound', factor: '' }], purchaseUom: 'Pound',
    });
    const ratio = '45359237/100000000';
    assert.deepEqual(item.uoms, [{ unit: 'Pound', factor: '0.45359237', ratio }]);
    const purchase = {
      type: 'purchase', item: item.code, location: 'MAIN', date, party: 'مورد', price: '1', qty: '1000',
      ref: 'BUY-LB', uom: 'رطل', expectedFactor: '0.45359237', expectedRatio: ratio, ratio: '1/1',
    };
    const save = (event, opts) => request('event', { event }, { status: 201, ...opts });
    await save({ ...purchase, expectedRatio: '1/1' }, invalid);
    await save({ ...purchase, qty: '0.001' }, invalid);
    await save(purchase);
    const before = await state();
    const event = before.events.find((row) => row.ref === purchase.ref);
    assert.equal(event.stockQty, '453.592');
    assert.equal(event.ratio, ratio);
    const row = before.unitConversions.find((row) => row.toCode === 'pound');
    assert.equal(row.value, '2.204622622');
    const unchanged = await edit(kind, row);
    assert.equal(unchanged.ratio, '100000000/45359237');
    const changed = await edit(kind, { ...unchanged, value: '2' });
    assert.equal(changed.ratio, undefined);
    const saved = await edit('item', { ...item, brand: 'B' });
    assert.equal(saved.uoms[0].ratio, ratio);
    await save({ ...purchase, ref: 'REPEAT-LB' });
    const after = await state();
    assert.equal(after.inventory.find((row) => row.code === item.code).qty, 907184);
    assert.equal(after.events.find((row) => row.ref === purchase.ref).stockQty, event.stockQty);
    const small = await create('item', { code: 'SMALL', group: 'other', unit: 'Tonne',
      purchaseUom: 'Microgram', uoms: [{ unit: 'Microgram', factor: '' }] });
    assert.equal(small.uoms[0].formula, 'ratio:1/1000000000000');
    const micrograms = { ...purchase, item: small.code, uom: 'Microgram', qty: '1000000000', price: '0.001',
      ref: 'SMALL-BUY', expectedFormula: small.uoms[0].formula, expectedFactor: undefined, expectedRatio: undefined };
    await save({ ...micrograms, qty: '999999999' }, invalid);
    await save(micrograms);
    assert.equal((await state()).inventory.find((row) => row.code === small.code).qty, 1);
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

  await t.test('إنشاء الوحدة ومعاملها معًا من حقل مرتبط دون ترك وحدة غير قابلة للتحويل عند الفشل', async () => {
    const draft = { name: 'كيس علف اختباري', categoryCode: 'mass' };
    const link = { toCode: 'kg', value: '20' };
    const before = await state();
    await create('unit', { ...draft, linkedConversion: link }, denied);
    for (const linkedConversion of [null, [], { ...link, value: '0' }, { ...link, toCode: 'liter' }])
      await create('unit', { ...draft, linkedConversion }, invalid);
    const failed = await state();
    assert(!failed.units.some((row) => row.name === draft.name));
    assert.deepEqual(failed.unitConversions, before.unitConversions);

    const saved = await create('unit', { ...draft, linkedConversion: link }, { as: 'accountant' });
    const conversion = saved.linkedConversion;
    assert.equal(conversion.fromCode, saved.code);
    assert.equal(conversion.categoryCode, draft.categoryCode);
    await edit('unit', saved, invalid);
    const data = await state();
    assert.equal(data.units.find((row) => row.code === saved.code).linkedConversion, undefined);
    assert.deepEqual(data.unitConversions.find((row) => row.code === conversion.code), conversion);
    assert.equal(conversionFactor(data, saved.code, 'kg'), '20');
    assert.equal(conversionFactor(data, 'kg', saved.code), '0.05');
    const { audit } = await request('audit', undefined, { lang: 'en' });
    for (const code of [saved.code, conversion.code])
      assert(audit.some((row) => row.actor === 'accountant' && row.detail.includes(code)));
  });
});
