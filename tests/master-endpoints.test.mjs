import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('مسارات التعريفات المتخصصة تتشارك السجلات والصلاحيات مع مسار master', async (t) => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const sessions = new Map();
  async function api(path, body, status, { as = 'owner', lang = 'ar' } = {}) {
    const response = await handle(new Request(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        Cookie: sessions.get(as) ?? '', Origin: origin,
        'Content-Type': 'application/json', 'X-Farm-Language': lang,
      },
      body: JSON.stringify(body),
    }));
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + (data.error ?? ''));
    if (['setup', 'login', 'register'].includes(path)) sessions.set(as, response.headers.get('set-cookie').split(';')[0]);
    return data;
  }

  const password = 'Master-data-tests-123';
  await api('setup', { username: 'owner', password, name: 'المالك' }, 201);
  await api('users', { username: 'worker', password, role: 'worker', name: 'العامل' }, 201);
  await api('login', { username: 'worker', password }, 200, { as: 'worker' });
  for (const path of ['master', 'barns', 'items', 'locations', 'accounts', 'item-groups', 'units',
    'unit-categories', 'unit-conversions']) {
    await api(path, {}, 403, { as: 'worker' });
  }

  const barn = { code: 'H07', name: 'الحظيرة السابعة' };
  await api('barns', barn, 400, { lang: 'unknown' });
  await api('barns', { ...barn, tenant: 'other' }, 401);
  await api('master', { kind: 'unknown', value: barn }, 400);
  await api('master', { kind: 'barn', value: [] }, 400);
  assert.deepEqual(await api('barns', { ...barn, kind: 'location' }, 201), barn);
  await api('master', { kind: 'barn', value: barn }, 400);
  await api('barns', { ...barn, originalCode: barn.code }, 400);
  const other = { as: 'other' };
  await api('register', {
    tenant: 'other-master', farmName: 'مزرعة أخرى', username: 'other', name: 'مالك',
    email: 'other-master@example.test', password,
  }, 201, other);
  assert.deepEqual(await api('master', { kind: 'barn', value: barn }, 201, other), barn);

  const location = await api('locations', { code: 'S02', name: 'مستودع التعبئة' }, 201);
  const group = await api('item-groups', {
    name: 'أطباق خاصة', parent: 'all', isGroup: false, stockGroup: 'packing', defaultLocation: location.code,
  }, 201);
  const item = await api('items', { code: 'PACK7', name: 'طبق خاص', group: group.code, unit: 'طبق' }, 201);
  assert.equal(item.defaultLocation, location.code);
  const edited = await api('master', {
    kind: 'item', originalCode: item.code, value: { ...item, disabled: true },
  }, 200);
  assert.equal(edited.disabled, true);
  await api('items', { ...item, originalCode: item.code }, 409);
  const updated = await api('items', { ...edited, originalCode: item.code, disabled: false }, 200);
  assert.equal(updated.created, item.created);
  assert.equal(updated.disabled, false);

  const category = await api('unit-categories', { name: 'اختبار التحويل' }, 201);
  const from = await api('units', { name: 'عبوة تجريبية', categoryCode: category.code }, 201);
  const to = await api('master', {
    kind: 'unit', value: { name: 'قطعة تجريبية', categoryCode: category.code },
  }, 201);
  const conversion = await api('unit-conversions', {
    fromCode: from.code, toCode: to.code, categoryCode: category.code, value: '6',
  }, 201);
  assert.equal(conversion.value, '6');
  const account = await api('accounts', { code: '160', name: 'البنوك', group: 'asset', isGroup: true }, 201);
  await api('master', { kind: 'account', value: account }, 400);

  const live = await api('state', undefined, 200);
  const second = await api('state', undefined, 200, other);
  assert.ok(live.barns.some((row) => row.code === barn.code));
  assert.ok(!live.locations.some((row) => row.code === barn.code));
  assert.ok(live.items.some((row) => row.code === item.code));
  assert.ok(!second.items.some((row) => row.code === item.code));
  assert.ok(!second.unitConversions.some((row) => row.code === conversion.code));
});
