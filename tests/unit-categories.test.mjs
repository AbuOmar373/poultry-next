import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('فئات وحدات القياس ومراجع الوحدات', { timeout: 20000 }, async (t) => {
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
  const password = 'Unit-category-password';
  await request('setup', { username: 'owner', name: 'المالك', password }, { status: 201 });
  for (const role of ['accountant', 'warehouse']) {
    const login = { username: role, password };
    await request('users', { ...login, name: role, role }, { status: 201 });
    await request('login', login, { as: role });
  }
  const state = (opts) => request('state', undefined, opts);
  const byCode = (rows, code) => rows.find((x) => x.code === code);
  const category = async (code, opts) => byCode((await state(opts)).unitCategories, code);
  const create = (kind, value, opts) => request('master', { kind, value }, { status: 201, ...opts });
  const edit = (kind, value, opts) => request('master', { kind, originalCode: value.code, value }, opts);
  const invalid = { status: 400 }, stale = { status: 409 }, denied = { as: 'warehouse', status: 403 };
  const en = { lang: 'en' }, demo = { mode: 'demo' };

  await t.test('الفئات الافتراضية باللغات الثلاث وحماية الأسماء والصلاحيات', async () => {
    const { unitCategories, units } = await state(en);
    assert.deepEqual(unitCategories.map((c) => c.name), [
      'Count', 'Packing', 'Electric Current', 'Area', 'Electrical Charge', 'Length', 'Pressure', 'Volume',
      'Energy', 'Power', 'Mass', 'Temperature', 'Density', 'Frequency and Wavelength', 'Time', 'Force',
      'Speed', 'Magnetic Induction', 'Agriculture',
    ]);
    assert(unitCategories.every((c) => c.builtIn && c.modified === ''));
    for (const unit of units) assert.equal(byCode(unitCategories, unit.categoryCode)?.name ?? '', unit.category);
    assert.equal((await category('count')).name, 'العدد');
    assert.equal((await category('time')).name, 'الزمن');
    assert.equal((await category('magneticInduction')).name, 'كثافة الفيض المغناطيسي');
    assert.equal((await category('volume', { lang: 'hi', as: 'warehouse' })).name, 'आयतन');
    for (const name of ['', 'A'.repeat(81), '  ELECTRIC   current ', 'العدد', 'आयतन', 'bad\0name'])
      await create('unitCategory', { name }, invalid);
    await create('unitCategory', { name: 'ممنوع' }, denied);
    await edit('unitCategory', { ...await category('mass'), name: 'ممنوع' }, denied);
    await request('master', { kind: 'unitCategory', originalCode: 'mass', value: { code: 'new', name: 'X' } }, invalid);
  });

  await t.test('قبول رمز الفئة أو نصها مع دعم تعديل أحدهما من نموذج قديم', async () => {
    const custom = await create('unitCategory', { name: 'موسمية' }, { as: 'accountant' });
    assert(!custom.builtIn && !custom.used && custom.created === custom.modified);
    await create('unitCategory', { name: ' موسمية ' }, invalid);
    await create('unit', { name: 'Bad', categoryCode: 'missing' }, invalid);
    await create('unit', { name: 'Bad', categoryCode: 'count', category: 'Volume' }, invalid);
    const unit = await create('unit', { name: 'عبوة موسمية', categoryCode: custom.code });
    assert.equal(unit.category, custom.name);
    assert((await category(custom.code)).used);
    const renamed = await edit('unitCategory', { ...custom, name: 'عبوات موسمية' });
    assert.equal(renamed.code, custom.code);
    assert.equal(renamed.created, custom.created);
    assert(renamed.used);
    await edit('unit', unit, stale);
    const linked = byCode((await state()).units, unit.code);
    assert.equal(linked.category, renamed.name);
    const changed = await edit('unit', { ...linked, category: 'Volume' });
    assert.equal(changed.categoryCode, 'volume');
    assert.equal(changed.category, 'الحجم');
    const moved = await edit('unit', { ...changed, categoryCode: 'length' }, en);
    assert.equal(moved.category, 'Length');
    await edit('unit', { ...moved, category: 'Power', categoryCode: 'area' }, invalid);
    const unlinked = await edit('unit', { ...moved, category: '' });
    assert.equal(unlinked.categoryCode, '');
    const plain = await edit('unit', { ...unlinked, category: 'مستلزمات جديدة' });
    assert.equal((await category(plain.categoryCode)).name, plain.category);
    assert.equal((await create('unit', { name: 'لفة', category: 'مستلزمات   جديدة' })).categoryCode, plain.categoryCode);
  });

  await t.test('تحديث المراجع عند إعادة تسمية فئة افتراضية دون تغيير قيود المخزون', async () => {
    const bag = await create('unit', { name: 'جوال علف', category: 'Mass', symbol: 'B', wholeUnit: true });
    await create('item', {
      code: 'FEED', group: 'feed', unit: 'kg', uoms: [{ unit: bag.name, factor: '20' }], purchaseUom: bag.name,
    });
    const date = (await state()).start;
    await request('event', { event: {
      type: 'purchase', ref: 'BUY', date, item: 'FEED', qty: '2', uom: bag.name, price: '50',
      party: 'مورد', location: 'MAIN',
    } }, { status: 201 });
    const before = await state();
    const mass = byCode(before.unitCategories, 'mass');
    const stream = (await send('language-events', undefined, { as: 'warehouse' })).body.getReader();
    await stream.read();
    const next = await edit('unitCategory', { ...mass, name: 'الأوزان' }, { as: 'accountant' });
    assert.equal(new TextDecoder().decode((await stream.read()).value), 'event: translations\ndata: live\n\n');
    await stream.cancel();
    assert(next.builtIn && next.used && next.code === 'mass');
    assert.equal((await category('mass', en)).name, next.name);
    assert.equal((await category('mass', demo)).name, mass.name);
    const after = await state();
    for (const code of ['kg', 'gram', bag.code]) {
      const unit = byCode(after.units, code);
      assert.equal(unit.categoryCode, mass.code);
      assert.equal(unit.category, next.name);
      assert(unit.modified > byCode(before.units, code).modified);
    }
    assert.equal(byCode(after.units, bag.code).symbol, 'B');
    assert.equal(byCode(after.units, bag.code).wholeUnit, true);
    for (const key of ['items', 'events', 'inventory', 'materialMoves', 'report', 'journal'])
      assert.deepEqual(after[key], before[key]);
    await edit('unitCategory', mass, stale);
    await edit('unit', bag, stale);
    assert.equal((await create('unit', { name: 'جرام دقيق', category: 'Mass' })).category, next.name);
    const { audit } = await request('audit', undefined, en);
    assert(audit.some((row) => row.actor === 'accountant' && row.detail === 'Unit of measure category mass · Edited'));
  });

  await t.test('الفئات النصية القديمة وتعارض التعديل وعزل المزرعة والوضع', async () => {
    const old = { name: 'جردل', code: 'OLD', category: 'أوعية قديمة', enabled: true, wholeUnit: false };
    await transact((db) => db.prepare(
      "INSERT INTO masters(tenant_id,mode,kind,code,payload) VALUES('main','live','unit',?,?)",
    ).run(old.code, JSON.stringify(old)));
    const prior = await category(byCode((await state()).units, old.code).categoryCode);
    assert(prior.used && !prior.builtIn && !prior.modified);
    const attempts = await Promise.all(['محلية', 'مستوردة'].map((name) =>
      send('master', { kind: 'unitCategory', originalCode: prior.code, value: { ...prior, name } })));
    assert.deepEqual(attempts.map((response) => response.status).sort(), [200, 409]);
    const saved = await attempts.find((response) => response.ok).json();
    assert.deepEqual(await category(prior.code), saved);
    assert.equal(byCode((await state()).units, old.code).category, saved.name);
    await request('register', {
      tenant: 'category-test', farmName: 'مزرعة أخرى', username: 'owner', name: 'مالك',
      email: 'category-test@example.test', password,
    }, { as: 'other', status: 201 });
    for (const scope of [demo, { as: 'other' }]) {
      assert.equal(await category(saved.code, scope), undefined);
      await edit('unitCategory', saved, { ...scope, ...invalid });
      await create('unit', { name: 'A', categoryCode: saved.code }, { ...scope, ...invalid });
    }
  });
});
