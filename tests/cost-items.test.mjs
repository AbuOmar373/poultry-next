import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('دليل بنود التكلفة والاستحقاق والاستقلال عن حركة المخزون', async t => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000', password = 'Temporary-owner-123';
  const start = '2025-01-01', date = '2025-03-01';
  const tenant = 'cost-card';
  let owner = '';
  async function api(path, body, status = 200, cookie = owner, language = 'ar') {
    const response = await handle(new Request(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-Farm-Language': language },
    }));
    const result = await response.json();
    assert.equal(response.status, status, [path, body?.event?.ref, result.error].filter(Boolean).join(' '));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  const register = tenant => api('register', {
    tenant, name: 'المالك', farmName: 'المزرعة', username: 'owner', password, email: tenant + '@example.test',
  }, 201, '');
  owner = await register(tenant);
  await api('settings', { name: 'المزرعة', start });
  const state = cookie => api('state?month=2025-03', undefined, 200, cookie);
  const post = (type, ref, fields, status = 201) => api('event', { event: { date, type, ref, ...fields } }, status);
  const create = (value, status = 201, cookie) => api('master', { kind: 'costItem', value }, status, cookie);
  const edit = (item, fields, status = 200) => api('master', {
    kind: 'costItem', originalCode: item.code, value: { ...item, ...fields },
  }, status);
  const service = { name: 'تنظيف الحظيرة', source: 'service', group: 'services', active: true, sortOrder: 2 };
  const expense = { flock: 'F1', party: 'المورد', amount: '200', costItemId: 'electricity' };
  const purchase = { party: expense.party, supplierBill: 'INV-1', lines: [
    { item: 'F01', location: 'MAIN', qty: '1500', price: '2' },
    { item: 'F01', location: 'MAIN', qty: '2500', price: '2' },
  ] };
  const wage = { ...expense, costItemId: 'wages', amount: '1200', party: 'العمال', wages: 'no', category: 'اسم مرسل' };
  let custom;
  await t.test('الإنشاء يولّد رمزًا ومعرّفًا ثابتين ولا يؤثر في الدفاتر أو المخزون', async () => {
    const before = await state();
    const other = await create({ ...service, name: 'أجور إضافية', source: 'wages', group: 'wages' });
    custom = await create(service);
    assert.ok(custom.id && custom.code);
    assert.notEqual(custom.id, other.id);
    assert.notEqual(custom.code, other.code);
    const after = await state();
    assert.equal(after.costItems[0].id, other.id);
    assert.equal(after.costItems.length, before.costItems.length + 2);
    for (const key of ['items', 'events', 'journal', 'invoices', 'materialMoves', 'inventory', 'balances'])
      assert.deepEqual(after[key], before[key]);
    await create({ ...service, group: 'materials' }, 400);
    await create({ ...service, id: 'wages', code: 'CI-9999' }, 400);
    await create({ ...service, source: 'consumption', group: 'materials' }, 400);
    await edit(custom, { id: other.id }, 400);
    await edit(custom, { source: 'wages', group: 'wages' }, 400);
    const updated = await edit(custom, { sortOrder: 1 });
    await edit(custom, { active: false }, 409);
    assert.equal(updated.id, custom.id);
    assert.equal(updated.code, custom.code);
    custom = updated;
  });

  await t.test('شراء العلف يزيد المخزون ولا يُحمّل القطيع إلا عند الاستهلاك', async () => {
    await post('capital', 'CAP', { date: start, amount: '5000' });
    await post('flock', 'CHICKS', { date: start, barn: 'H01', code: 'F1', party: 'مفرخ', count: 100, price: 3 });
    await post('purchase', 'FEED', purchase);
    const bought = await state();
    assert.equal(bought.report.stockValue, 800000);
    assert.equal(bought.costCards[0].opening, 30000);
    assert.equal(bought.costCards[0].additions, 0);
    assert.deepEqual(bought.materialMoves.map(m => [m.ref, m.lineNo]), [['FEED', 1], ['FEED', 2]]);
    const consume = { item: 'F01', location: 'MAIN', flock: 'F1', qty: 1350 };
    await post('consume', 'USE', consume);
    await post('consume', 'EXCESS', { ...consume, qty: 2651 }, 400);
    const data = await state();
    const feed = data.inventory.find(row => row.code === 'F01');
    assert.deepEqual([feed.qty, feed.value], [2650000, 530000]);
    const [card] = data.costCards;
    assert.equal(card.additions, 270000);
    assert.equal(card.closing, 300000);
    assert.deepEqual(card.items.map(i => [i.costItemId, i.rearing, i.moves[0].ref]), [['feed', 270000, 'USE']]);
  });

  await t.test('أهلية البند ومرجع المورد تمنع التكرار ولا تعتمد على تشابه القيم', async () => {
    const before = await state();
    for (const costItemId of ['chicks', 'feed', 'medicine', 'packing', 'depreciation', 'flockLoad', 'unknown'])
      await post('expense', 'INVALID-' + costItemId, { ...expense, costItemId }, 400);
    await api('ledger/expense', { date, ref: 'INVALID-LEDGER', ...expense, costItemId: 'feed' }, 400);
    await post('expense', 'DUPLICATE', { ...expense, supplierBill: purchase.supplierBill }, 400);
    await post('expense', 'DUPLICATE-LINE', { ...expense, invoice: 'FEED', lineNo: 1 }, 400);
    assert.deepEqual((await state()).journal, before.journal);
    await post('expense', 'WAGES', wage);
    await api('ledger/expense', { date, ref: 'POWER', ...expense, wages: 'yes', supplierBill: 'INV-2' }, 201);
    await post('purchase', 'DUPLICATE-PURCHASE', { ...purchase, supplierBill: 'INV-2' }, 400);
    await post('expense', 'SAME-SOURCE', { ...expense, supplierBill: 'INV-2', amount: 500 }, 400);
    const accrued = await state();
    assert.equal(accrued.report.payables - before.report.payables, 140000);
    assert.equal(accrued.costCards[0].additions - before.costCards[0].additions, 140000);
    assert.equal(accrued.invoices.find(i => i.ref === 'WAGES').account, '212');
    assert.equal(accrued.invoices.find(i => i.ref === 'POWER').account, '211');
    const document = accrued.events.find(row => row.ref === 'WAGES');
    assert.equal(document.category, 'أجور عمال المزرعة');
    assert.equal(document.wages, 'yes');
    assert.equal(document.expenseItem, undefined);
    assert.equal(accrued.costCards[0].items.find(row => row.costItemId === 'electricity').rearing, 20000);
    const wages = accrued.costItems.find(row => row.id === 'wages');
    await edit(wages, { name: 'أجور معطّلة', active: false });
    await edit(wages, { remove: true, version: wages.version + 1 }, 400);
    assert.equal((await post('expense', 'WAGES', wage)).alreadySaved, true);
    await post('expense', 'NEW-WAGES', wage, 400);
    await post('pay', 'PAY-WAGES', { invoice: 'WAGES', amount: wage.amount });
    await post('pay', 'PAY-POWER', { invoice: 'POWER', amount: expense.amount });
    const paid = await state();
    assert.equal(paid.report.payables, before.report.payables);
    assert.equal(paid.report.cash, before.report.cash - 140000);
    assert.deepEqual(paid.costCards, accrued.costCards);
    assert.deepEqual(paid.events.find(row => row.ref === 'WAGES'), document);
    await post('expense', 'OTHER-BILL', { ...expense, supplierBill: 'INV-3', admin: 'yes' });
    const final = await state();
    assert.equal(final.costCards[0].admin, 20000);
    assert.equal(final.costCards[0].additions, paid.costCards[0].additions);
    assert.equal(final.balances['513'], 20000);
  });

  await t.test('عزل المزارع والصلاحيات المالية', async () => {
    const other = await register('other-cost-card');
    await api('settings', { name: 'أخرى', start }, 200, other);
    assert(!(await state(other)).costItems.some(row => row.id === custom.id));
    await api('ledger/expense', { date, ref: 'FOREIGN', admin: 'yes', amount: 10,
      party: 'مورد', costItemId: custom.id }, 400, other);
    for (const role of ['warehouse', 'worker', 'accountant']) {
      await api('users', { username: role, name: role, password, role }, 201);
      const token = await api('login', { tenant, username: role, password });
      const data = await state(token);
      const finance = role === 'accountant';
      assert.equal(!!data.costItems, finance);
      assert.equal(!!data.costCards, finance);
      await create({ ...service, name: 'خدمات الحظيرة' }, finance ? 201 : 403, token);
      await api('ledger/expense', { date, ref: 'SERVICE', ...expense, costItemId: custom.id }, finance ? 201 : 403, token);
    }
  });
});
