import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('ربط شراء الأصل ورصيده الافتتاحي بصنف أصل ثابت', async t => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000', date = '2025-01-01';
  let cookie = '';
  async function request(path, body, status = 200, language = 'ar') {
    const response = await handle(new Request(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-Farm-Language': language },
    }));
    const result = await response.json();
    assert.equal(response.status, status, [path, body?.event?.ref, result.error].filter(Boolean).join(' '));
    if (path === 'register') cookie = response.headers.get('set-cookie').split(';')[0];
    return result;
  }
  await request('register', {
    tenant: 'asset-items', username: 'owner', password: 'Temporary-owner-123',
    farmName: 'المزرعة', name: 'المالك', email: 'asset-items@example.test',
  }, 201);
  await request('settings', { name: 'المزرعة', start: date });
  const state = language => request('state?month=2025-01', undefined, 200, language);
  const fixed = { group: 'other', unit: 'قطعة', isStockItem: false, isFixedAsset: true, assetCategory: 'equipment' };
  const create = fields => request('master', { kind: 'item', value: { ...fixed, ...fields } }, 201);
  const base = { date, barn: 'H01', amount: 1200, lifeMonths: 12 };
  const purchase = { ...base, type: 'asset', party: 'المورد', readyNow: 'yes' };
  const opening = { ...base, type: 'open_asset', accumulated: 120, residual: 0 };
  const post = (event, status = 201, language) => request('event', { event }, status, language);
  function check(data, event, name, category) {
    const saved = data.events.find(row => row.ref === event.ref);
    const asset = data.assets.find(row => row.code === event.code);
    for (const row of [saved, asset]) {
      assert.equal(row.code, event.code);
      assert.equal(row.assetItem, event.assetItem);
      assert.equal(row.name, name);
      assert.equal(row.category, category);
    }
    assert.equal(saved.item, undefined);
  }

  await t.test('يحفظ اسم الصنف وترجمته ونوعه ويحافظ على استقلال رمز كل أصل واسمه المخصص', async () => {
    const item = { code: 'GEN', name: 'مولد كهربائي' };
    await create(item);
    const translate = name => request('input-text', { kind: 'item', key: item.code, fields: { name } }, 200, 'en');
    await translate('Generator');
    const before = await state();
    const buy = { ...purchase, ref: 'BUY', code: 'G1', assetItem: item.code };
    const open = { ...opening, ref: 'OPEN', code: 'G2', assetItem: item.code };
    const custom = { ...purchase, ref: 'BACKUP', code: 'G3', assetItem: item.code,
      name: 'مولد احتياطي للحظيرة', category: 'equipment' };
    await post(open);
    await post(buy, 201, 'en');
    await post(custom);
    await request('master', { kind: 'item', originalCode: item.code,
      value: { ...fixed, ...item, name: 'مولد متنقل', assetCategory: 'other', disabled: true } });
    await translate('Mobile generator');
    assert.equal((await post(buy, 201, 'en')).alreadySaved, true);
    assert.equal((await post(open)).alreadySaved, true);
    await post({ ...buy, ref: 'DISABLED', code: 'G4' }, 400);
    const after = await state();
    const english = await state('en');
    for (const event of [buy, open]) {
      check(after, event, item.name, 'equipment');
      check(english, event, 'Generator', 'equipment');
    }
    check(after, custom, custom.name, 'equipment');
    assert.deepEqual(after.inventory, before.inventory);
    assert.deepEqual(after.materialMoves, before.materialMoves);
  });

  await t.test('يرفض الصنف غير المناسب أو المنتهي وتغيير نوع الأصل المرتبط بالصنف', async () => {
    await create({ code: 'SERVICE', name: 'خدمة', isFixedAsset: false });
    await create({ code: 'TEMPLATE', name: 'قالب', hasVariants: true });
    await create({ code: 'LIMIT', name: 'مضخة', endOfLife: date });
    await post({ ...opening, ref: 'LAST', code: 'PUMP', assetItem: 'LIMIT' });
    const fields = { code: 'INVALID', name: 'معدات', category: 'equipment' };
    for (const assetItem of ['P01', 'SERVICE', 'TEMPLATE', 'UNKNOWN']) {
      await post({ ...opening, ...fields, ref: 'INVALID-' + assetItem, assetItem }, 400);
    }
    await post({ ...purchase, ...fields, ref: 'EXPIRED', assetItem: 'LIMIT', date: '2025-01-02' }, 400);
    await post({ ...purchase, ...fields, ref: 'MISMATCH', assetItem: 'LIMIT', category: 'vehicle' }, 400);
    assert(!(await state()).assets.some(row => row.code === fields.code));
  });

  await t.test('يبقى تسجيل الأصل باسمه ونوعه دون ربط بصنف متاحًا', async () => {
    const event = { ...purchase, ref: 'MANUAL', code: 'A', name: 'مبنى المزرعة', category: 'building' };
    await post(event);
    check(await state(), event, event.name, event.category);
  });
});
