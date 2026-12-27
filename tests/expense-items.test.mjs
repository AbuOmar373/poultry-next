import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('ربط بند التكلفة بصنف خدمة اختياري وقراءة الاستحقاقات السابقة', async t => {
  const transact = await isolate(t);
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
    tenant: 'expense-items', username: 'owner', password: 'Temporary-owner-123',
    farmName: 'المزرعة', name: 'المالك', email: 'expense-items@example.test',
  }, 201);
  await request('settings', { name: 'المزرعة', start: date });
  const state = language => request('state?month=2025-01', undefined, 200, language);
  const create = value => request('master', { kind: 'item', value }, 201);
  const link = (serviceItem, name = serviceItem, status = 201) => request('master', {
    kind: 'costItem', value: { name, group: 'services', source: 'service', active: true, serviceItem },
  }, status);
  const expense = { type: 'expense', date, party: 'المستحق', admin: 'yes', wages: 'no', amount: 10 };
  const post = (ref, fields, status = 201, language) =>
    request('event', { event: { ...expense, ref, ...fields } }, status, language);
  function checkExpense(data, ref, code, label) {
    const event = data.events.find(row => row.ref === ref);
    assert.equal(event.expenseItem, code);
    assert.equal(event.item, undefined);
    assert.equal(event.category, label);
    assert.equal(data.records.find(row => row.ref === ref).detail, label);
    assert.equal(data.invoices.find(row => row.ref === ref).account, '211');
  }

  await t.test('يحفظ اسم بند التكلفة وترجمته مستقلاً عن صنف الخدمة ويقبل تكرار الطلب بعد تغيير الصنف', async () => {
    const service = { code: 'SERVICE', name: 'صيانة المولد', group: 'other', unit: 'قطعة', isStockItem: false };
    await create(service);
    const translate = name => request('input-text', { kind: 'item', key: service.code, fields: { name } }, 200, 'en');
    await translate('Generator maintenance');
    const costItem = await link(service.code, 'صيانة المعدات');
    const before = await state();
    const fields = { costItemId: costItem.id, category: 'اسم غير مطابق' };
    await post('MAINT', fields, 201, 'en');
    await request('master', {
      kind: 'item', originalCode: service.code, value: { ...service, name: 'إصلاح المولد', disabled: true },
    });
    await translate('Generator repair');
    assert.equal((await post('MAINT', fields, 201, 'en')).alreadySaved, true);
    await post('DISABLED', fields, 400);
    const after = await state();
    checkExpense(after, 'MAINT', service.code, 'صيانة المعدات');
    checkExpense(await state('en'), 'MAINT', service.code, 'Equipment maintenance');
    assert.deepEqual(after.inventory, before.inventory);
    assert.deepEqual(after.materialMoves, before.materialMoves);
  });

  await t.test('لا يقبل صنفًا مخزنيًا ويحافظ على المستند وترجماته إذا تغير نوع الخدمة لاحقًا', async () => {
    const trays = (await state()).items.find(row => row.code === 'P01');
    const setStock = isStockItem => request('master', {
      kind: 'item', originalCode: trays.code, value: {
        code: trays.code, name: trays.name, group: trays.group, unit: trays.unit, isStockItem,
      },
    });
    await post('STOCK', { expenseItem: trays.code }, 400);
    await link(trays.code, trays.name, 400);
    await setStock(false);
    const fields = { costItemId: (await link(trays.code, trays.name)).id };
    const before = await state();
    await post('TRAYS', fields);
    const after = await state();
    checkExpense(after, 'TRAYS', 'P01', 'أطباق بيض فارغة');
    checkExpense(await state('en'), 'TRAYS', 'P01', 'Empty egg trays');
    checkExpense(await state('hi'), 'TRAYS', 'P01', 'अंडों की खाली ट्रे');
    assert.deepEqual(after.inventory, before.inventory);
    assert.deepEqual(after.materialMoves, before.materialMoves);
    await setStock(true);
    assert.equal((await post('TRAYS', fields)).alreadySaved, true);
    await post('NEW-TRAYS', fields, 400);
    checkExpense(await state('en'), 'TRAYS', 'P01', 'Empty egg trays');
  });

  await t.test('يقبل خدمة شراء فقط ويرفض الأصول وخدمات البيع والقوالب والمنتهي والمرجع من وضع آخر', async () => {
    const item = { group: 'other', unit: 'قطعة', isStockItem: false };
    await create({ ...item, code: 'BUY', name: 'نقل', isSalesItem: false });
    await post('PURCHASE-SERVICE', { costItemId: (await link('BUY')).id });
    await create({ ...item, code: 'ASSET', name: 'مولد', isFixedAsset: true, assetCategory: 'equipment' });
    await create({ ...item, code: 'SALE', name: 'توصيل', isPurchaseItem: false });
    await create({ ...item, code: 'CUSTOMER', name: 'خدمة العميل', isPurchaseItem: false, isCustomerProvidedItem: true });
    await create({ ...item, code: 'BASE', name: 'قالب', hasVariants: true });
    await create({ ...item, code: 'LIMIT', name: 'مؤقت', endOfLife: date });
    const limited = await link('LIMIT');
    await post('LAST-DAY', { costItemId: limited.id });
    await post('EXPIRED', { date: '2025-01-02', costItemId: limited.id }, 400);
    for (const key of ['BASE', 'UNKNOWN', 'ASSET', 'SALE', 'CUSTOMER', 'F01'])
      await link(key, key, 400);
    await create({ ...item, code: 'LIVE', name: 'فعلي' });
    const live = await link('LIVE');
    const demo = await request('state?mode=demo');
    await request('event?mode=demo', {
      event: { ...expense, ref: 'OTHER-MODE', date: demo.start, costItemId: live.id },
    }, 400);
  });

  await t.test('يبقى البند النصي القديم كما هو ويُرفض المصروف من دون بند', async () => {
    await post('MISSING', {}, 400);
    await post('FREE-TEXT', { category: 'صيانة قديمة' }, 400);
    await post('ITEM-ONLY', { expenseItem: 'BUY' }, 400);
    const { normalizeEvent } = await import('../lib/engine.mjs');
    for (const fields of [
      { ref: 'LEGACY', category: 'صيانة قديمة' },
      { ref: 'LEGACY-SERVICE', expenseItem: 'SERVICE', category: 'صيانة سابقة' },
    ]) {
      const legacy = normalizeEvent({ ...expense, ...fields });
      await transact(({ manager }) => manager.getRepository('events').insert({
        tenant_id: 'expense-items', mode: 'live', ref: fields.ref, date, type: 'expense',
        payload: JSON.stringify(legacy), author: 'owner', created: new Date().toISOString(),
      }), true);
      assert.equal((await post(fields.ref, fields)).alreadySaved, true);
    }
    checkExpense(await state(), 'LEGACY', undefined, 'صيانة قديمة');
    checkExpense(await state(), 'LEGACY-SERVICE', 'SERVICE', 'صيانة سابقة');
  });
});
