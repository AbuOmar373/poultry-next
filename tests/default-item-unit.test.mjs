import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('الوحدة الافتراضية للأصناف الجديدة في كل مزرعة ووضع عمل', async t => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  let owner = '';
  async function request(path, body, { cookie = owner, mode = 'live', language = 'ar', status = 200 } = {}) {
    const response = await handle(new Request(origin + '/api/' + path + '?mode=' + mode, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-Farm-Language': language },
    }));
    const result = await response.json();
    assert.equal(response.status, status, [path, body?.kind, result.error].filter(Boolean).join(' '));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  const register = tenant => request('register', {
    tenant, username: 'owner', password: 'Temporary-owner-123', farmName: tenant,
    name: 'مالك', email: tenant + '@example.test',
  }, { status: 201, cookie: '' });
  const state = options => request('state', undefined, options);
  const create = (kind, value, options) => request('master', { kind, value }, { status: 201, ...options });
  const edit = ({ code, modified, name }, changes, options) =>
    request('master', { kind: 'unit', originalCode: code, value: { name, modified, ...changes } }, options);
  async function expectDefault(code, options) {
    const data = await state(options);
    assert.equal(data.defaultItemUnitCode, code);
    assert(data.units.some(unit => unit.code === code && unit.enabled));
    return data;
  }

  owner = await register('default-units');
  await expectDefault('kg');
  await create('item', { code: 'OLD', name: 'صنف سابق', group: 'other', unit: 'لتر' });
  const original = (await state()).items.find(item => item.code === 'OLD');
  const none = await create('unit', { name: 'بدون', commonCode: 'C62', wholeUnit: true });
  assert.equal(none.defaultItemUnitCode, none.code);

  await t.test('تُختار «بدون» تلقائيًا مع بقاء الأعلاف بالكيلوجرام وإمكانية اختيار وحدة أخرى', async () => {
    await expectDefault(none.code);
    await expectDefault(none.code, { language: 'en' });
    const group = await create('itemGroup', { name: 'أعلاف محلية', stockGroup: 'feed', parent: 'all', isGroup: false });
    await create('item', { code: 'AUTO', group: 'other' });
    await create('item', { code: 'FEED', group: 'feed', unit: none.name }, { status: 400 });
    await create('item', { code: 'FEED', group: 'feed' });
    await create('item', { code: 'SUBFEED', group: group.code });
    await create('item', { code: 'NEW', group: 'other', unit: 'قطعة' });
    const { items } = await state();
    assert.equal(items.find(item => item.code === 'AUTO').unitCode, none.code);
    assert.equal(items.find(item => item.code === 'FEED').unitCode, 'kg');
    assert.equal(items.find(item => item.code === 'SUBFEED').unitCode, 'kg');
    assert.equal(items.find(item => item.code === 'NEW').unitCode, 'piece');
  });

  await t.test('لا تنتقل الوحدة المختارة بين التدريب والعمل الفعلي أو بين المزارع', async () => {
    const other = { cookie: await register('other-default-units') };
    const demo = { mode: 'demo' };
    for (const options of [other, demo]) {
      await expectDefault('kg', options);
      const automatic = await create('unit', { name: 'بدون' }, options);
      await edit(automatic, { name: 'وحدة عامة' }, options);
      await expectDefault(automatic.code, options);
      const local = await create('unit', { name: 'وحدة محلية', defaultForItems: true }, options);
      await expectDefault(local.code, options);
      await expectDefault(none.code);
    }
  });

  await t.test('يبقى الاختيار الصريح برمز الوحدة بعد إعادة التسمية ويتغير عند اختيار بديل', async () => {
    const custom = await create('unit', { name: 'وحدة محلية', defaultForItems: true });
    await expectDefault(custom.code);
    const renamed = await edit(custom, { name: 'وحدة محلية معدلة' });
    assert.equal(renamed.code, custom.code);
    await create('item', { code: 'ALTERNATIVE', group: 'other' }, { language: 'hi' });
    const afterRename = await expectDefault(custom.code, { language: 'hi' });
    assert.equal(afterRename.items.find(item => item.code === 'ALTERNATIVE').unitCode, custom.code);
    await edit(custom, { defaultForItems: false }, { status: 409 });
    const { units } = await expectDefault(custom.code);
    await edit(units.find(unit => unit.code === 'piece'),
      { defaultForItems: true, expectedDefaultItemUnitCode: none.code }, { status: 409 });
    await expectDefault(custom.code);
    await edit(units.find(unit => unit.code === none.code),
      { defaultForItems: true, expectedDefaultItemUnitCode: custom.code });
    const alternative = (await expectDefault(none.code)).units.find(unit => unit.code === custom.code);
    await edit(alternative, { defaultForItems: false });
    await expectDefault(none.code);
  });

  await t.test('إلغاء الاختيار أو تعطيل الوحدة يحافظ على بديل مفعّل وعلى الأصناف المحفوظة', async () => {
    await create('unit', { name: 'قيمة خاطئة', defaultForItems: 'true' }, { status: 400 });
    await create('unit', { name: 'غير مفعلة', enabled: false, defaultForItems: true }, { status: 400 });
    const temporary = await create('unit', { name: 'مؤقتة', defaultForItems: true });
    await expectDefault(temporary.code);
    await edit(temporary, { enabled: false });
    const { units } = await expectDefault(none.code);
    const cleared = await edit(units.find(unit => unit.code === none.code), { defaultForItems: false });
    await expectDefault('kg');
    const selected = await edit(cleared, { defaultForItems: true });
    await expectDefault(none.code);
    await edit(selected, { enabled: false });
    const data = await expectDefault('kg');
    assert.deepEqual(data.items.find(item => item.code === 'OLD'), original);
    assert.equal(data.items.find(item => item.code === 'AUTO').unitCode, none.code);
  });
});
