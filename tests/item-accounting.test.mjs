import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { assignItemAccounting } from '../lib/item-accounting.mjs';
import { itemAccountAllowed, itemAccountFields } from '../public/item-accounting.js';

const row = {
  company: 'company', priceList: 'Wholesale', discountAccount: '405', inventoryAccount: '125',
  buyingCostCenter: 'PUR', expenseAccount: '513', provisionalAccount: '211',
  purchaseExpenseAccount: '519', purchaseExpenseContraAccount: '513',
  expenseIncludedInValuation: '519', expenseIncludedInValuationContra: '513',
  purchasePriceVarianceAccount: '405', manufacturingVarianceAccount: '519',
  sellingCostCenter: 'SALES', incomeAccount: '405', costOfGoodsSoldAccount: '518',
  deferredExpenseAccount: 'AC1', deferredRevenueAccount: 'AC2',
};

test('تتفق أنواع الحسابات في نموذج الصنف والتحقق عند الحفظ', () => {
  for (const key of itemAccountFields) {
    assert.ok(row[key]);
    for (const status of ['disabled', 'isGroup', 'frozen'])
      assert.equal(itemAccountAllowed(key, { group: 'expense', [status]: true }), false);
  }
  for (const code of ['121', '122', '123', '124', '125'])
    assert.equal(itemAccountAllowed('inventoryAccount', { group: 'asset', code }), true);
  assert.equal(itemAccountAllowed('inventoryAccount', { group: 'asset', code: '111' }), false);
  assert.equal(itemAccountAllowed('expenseAccount', { group: 'asset', accountType: 'Fixed Asset' }), true);
  assert.equal(itemAccountAllowed('incomeAccount', { group: 'asset', accountType: 'Income Account' }), true);
  for (const key of ['purchasePriceVarianceAccount', 'manufacturingVarianceAccount'])
    assert.equal(itemAccountAllowed(key, { group: 'liability' }), true);
});

test('يرفض صفوف الشركات المكررة والمراجع غير الصالحة وكسور الأشهر', () => {
  const data = {
    customAccounts: [
      { code: '580', group: 'expense', isGroup: true, frozen: true },
      { code: '581', group: 'expense', parent: '580' },
      { code: '582', group: 'expense', disabled: true },
    ],
    events: [
      { type: 'cost_center', ref: 'GROUP', isGroup: true },
      { type: 'cost_center', ref: 'OLD', voided: true },
      { type: 'finance_book', ref: 'BOOK' },
    ],
  };
  const save = input => assignItemAccounting({}, { enableDeferredExpense: true, enableDeferredRevenue: true, ...input }, data);
  for (const itemDefaults of [null, {}, [null], [row, row], [{}], [{ company: 'other' }]])
    assert.throws(() => save({ itemDefaults }));
  for (const fields of [
    { inventoryAccount: '111' }, { incomeAccount: '581' }, { expenseAccount: '582' },
    { purchaseExpenseAccount: '405' }, { costOfGoodsSoldAccount: '580' }, { discountAccount: '301' },
    { provisionalAccount: '518' }, { deferredExpenseAccount: 'AC2' }, { deferredRevenueAccount: 'AC1' },
    { buyingCostCenter: 'GROUP' }, { buyingCostCenter: 'BOOK' }, { sellingCostCenter: 'OLD' },
    { sellingCostCenter: 'UNKNOWN' }, { priceList: 'x'.repeat(161) }, { priceList: 'bad\0value' },
    { expenseAccount: 513 }, { balance: '999' },
  ]) assert.throws(() => save({ itemDefaults: [{ company: 'company', ...fields }] }));
  for (const fields of [{ enableDeferredExpense: 1 }, { enableDeferredRevenue: 'yes' },
    { deferredExpenseMonths: '-1' }, { deferredRevenueMonths: '1.5' }])
    assert.throws(() => save(fields));
});

test('تُحفظ إعدادات الصنف للشركة الحالية وتبقى محمية عند التعديل والإلغاء', async t => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000', password = 'Item-defaults-test', sessions = new Map();
  async function api(path, body, status = 200, as = 'owner') {
    const response = await handle(new Request(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { Origin: origin, Cookie: sessions.get(as) ?? '', 'Content-Type': 'application/json' },
    }));
    const result = await response.json();
    assert.equal(response.status, status, path + ' ' + (result.error ?? ''));
    if (path === 'setup' || path === 'login')
      sessions.set(body.username, response.headers.get('set-cookie').split(';')[0]);
    return result;
  }
  await api('setup', { username: 'owner', name: 'مالك', password }, 201);
  for (const role of ['accountant', 'warehouse']) {
    await api('users', { role, name: role, username: role, password }, 201);
    await api('login', { username: role, password });
  }
  const { start: date } = await api('state');
  for (const ref of ['PUR', 'SALES'])
    await api('event', { event: { type: 'cost_center', date, ref, name: ref } }, 201);
  const account = await api('master', { kind: 'account',
    value: { group: 'asset', name: 'Stock', accountType: 'Stock', number: '1505' } }, 201);
  const item = { code: 'EGG', group: 'other', unit: 'حبة' };
  const defaults = { ...row, inventoryAccount: account.code };
  const input = { ...item, itemDefaults: [defaults], enableDeferredExpense: true, deferredExpenseMonths: '0',
    enableDeferredRevenue: true, deferredRevenueMonths: 12 };
  await api('items', input, 403, 'warehouse');
  await api('items?mode=demo', input, 400);
  const created = await api('items', input, 201, 'accountant');
  assert.deepEqual(created.itemDefaults, [defaults]);
  assert.equal(created.deferredExpenseMonths, 0);
  assert.equal(created.deferredRevenueMonths, 12);
  const stored = state => state.items.find(i => i.code === item.code);
  assert.deepEqual(stored(await api('state')).itemDefaults, [defaults]);
  const warehouse = await api('state', undefined, 200, 'warehouse');
  for (const list of [warehouse.items, warehouse.inventory]) {
    const entry = list.find(i => i.code === item.code);
    for (const key of ['itemDefaults', 'enableDeferredExpense', 'enableDeferredRevenue',
      'deferredExpenseMonths', 'deferredRevenueMonths']) assert.equal(entry[key], undefined);
  }
  const edit = (values, status) => api('master', { kind: 'item', originalCode: item.code, value: { ...item, ...values } }, status);
  const oldClient = await edit({ supplier: 'Supplier', defaultLocation: 'MAIN' });
  assert.deepEqual(oldClient.itemDefaults, [defaults]);
  assert.equal(oldClient.deferredRevenueMonths, 12);
  await edit({ modified: created.modified, itemDefaults: [] }, 409);
  const off = await edit({ enableDeferredExpense: false, deferredExpenseMonths: '6', enableDeferredRevenue: false });
  assert.equal(off.defaultLocation, 'MAIN');
  assert.equal(off.supplier, 'Supplier');
  assert.equal(off.deferredExpenseMonths, undefined);
  assert.equal(off.deferredRevenueMonths, undefined);
  const { deferredExpenseAccount, deferredRevenueAccount, ...remaining } = defaults;
  assert.deepEqual(off.itemDefaults, [remaining]);
  const remove = status => api('master', { kind: 'account', originalCode: account.code,
    value: { version: account.version, remove: true } }, status);
  const cancel = status => api('void', { ref: 'PUR', reason: 'تعديل المراكز' }, status);
  await remove(400);
  await cancel(400);
  const cleared = await edit({ itemDefaults: [], defaultLocation: '', supplier: '' });
  assert.deepEqual(cleared.itemDefaults, []);
  assert.equal(cleared.defaultLocation, undefined);
  assert.equal(cleared.supplier, undefined);
  await remove(200);
  await cancel(200);
});
