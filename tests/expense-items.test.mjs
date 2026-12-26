import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('ربط بند استحقاق المصروف بقائمة الأصناف', async t => {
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
    tenant: 'expense-items', username: 'owner', password: 'Temporary-owner-123',
    farmName: 'المزرعة', name: 'المالك', email: 'expense-items@example.test',
  }, 201);
  await request('settings', { name: 'المزرعة', start: date });
  const state = language => request('state?month=2025-01', undefined, 200, language);
  const create = value => request('master', { kind: 'item', value }, 201);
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

  await t.test('يحفظ اسم الخدمة وترجمته وقت الاستحقاق ويقبل تكرار الطلب بعد تغيير الصنف', async () => {
    const service = { code: 'SERVICE', name: 'صيانة المولد', group: 'other', unit: 'قطعة', isStockItem: false };
    await create(service);
    const translate = name => request('input-text', { kind: 'item', key: service.code, fields: { name } }, 200, 'en');
    await translate('Generator maintenance');
    const before = await state();
    const fields = { expenseItem: service.code, category: 'اسم غير مطابق' };
    await post('MAINT', fields, 201, 'en');
    await request('master', {
      kind: 'item', originalCode: service.code, value: { ...service, name: 'إصلاح المولد', disabled: true },
    });
    await translate('Generator repair');
    assert.equal((await post('MAINT', fields, 201, 'en')).alreadySaved, true);
    await post('DISABLED', fields, 400);
    const after = await state();
    checkExpense(after, 'MAINT', service.code, service.name);
    checkExpense(await state('en'), 'MAINT', service.code, 'Generator maintenance');
    assert.deepEqual(after.inventory, before.inventory);
    assert.deepEqual(after.materialMoves, before.materialMoves);
  });

  await t.test('يقبل الصنف المخزني بالرمز وحده ويحفظ ترجماته المدمجة دون تحريك المخزون', async () => {
    const before = await state();
    await post('TRAYS', { expenseItem: 'P01' });
    const after = await state();
    checkExpense(after, 'TRAYS', 'P01', 'أطباق بيض فارغة');
    checkExpense(await state('en'), 'TRAYS', 'P01', 'Empty egg trays');
    checkExpense(await state('hi'), 'TRAYS', 'P01', 'अंडों की खाली ट्रे');
    assert.deepEqual(after.inventory, before.inventory);
    assert.deepEqual(after.materialMoves, before.materialMoves);
  });

  await t.test('يرفض القالب والصنف المجهول والمنتهي والمرجع من وضع آخر حتى مع إرسال اسم', async () => {
    const item = { group: 'other', unit: 'قطعة' };
    await create({ ...item, code: 'BASE', name: 'قالب', hasVariants: true });
    await create({ ...item, code: 'LIMIT', name: 'مؤقت', endOfLife: date });
    await post('LAST-DAY', { expenseItem: 'LIMIT' });
    for (const expenseItem of ['BASE', 'UNKNOWN', 'LIMIT'])
      await post('INVALID-' + expenseItem, { date: '2025-01-02', expenseItem, category: 'بند' }, 400);
    await create({ ...item, code: 'LIVE', name: 'فعلي' });
    const demo = await request('state?mode=demo');
    await request('event?mode=demo', {
      event: { ...expense, ref: 'OTHER-MODE', date: demo.start, expenseItem: 'LIVE', category: 'فعلي' },
    }, 400);
  });

  await t.test('يبقى البند النصي القديم كما هو ويُرفض المصروف من دون بند', async () => {
    await post('MISSING', {}, 400);
    await post('LEGACY', { category: 'صيانة قديمة' });
    checkExpense(await state(), 'LEGACY', undefined, 'صيانة قديمة');
  });
});
