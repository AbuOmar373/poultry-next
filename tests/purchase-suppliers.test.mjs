import assert from 'node:assert/strict';
import test from 'node:test';
import { purchaseSuppliers } from '../app/accounts/_components/parties/statements.js';
import { isolate } from './fixtures/isolate.mjs';

test('لا يتداخل اسم مورد مع اسم مماثل يميزه مرجع الفاتورة', () => {
  const invoices = ['Supplier', 'Supplier', 'Supplier · PO-0'].map((party, index) => ({
    party, partyKey: 'S' + index, side: 'ap', ref: 'PO-' + index, balance: 0,
  }));
  const choices = purchaseSuppliers({ invoices });
  assert.equal(new Set(choices.map(row => row.name)).size, 3);
  assert.equal(choices.find(row => row.name === 'Supplier · PO-0').key, 'S2');
});

test('يحفظ شراء المواد هوية المورد من فاتورة أو دفعة مقدمة ولو تطابقت ترجمتاهما', async (t) => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie, path, body, status = 200, language = 'ar') {
    const response = await handle(new Request(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-Farm-Language': language },
    }));
    const result = await response.json();
    assert.equal(response.status, status, path + ' ' + (result.error ?? ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  const tenant = 'purchase-suppliers', password = 'Temporary-owner-123', date = '2025-01-01';
  const owner = await api('', 'register', {
    tenant, username: 'owner', password, farmName: tenant, name: 'مالك', email: tenant + '@example.test',
  }, 201);
  await api(owner, 'settings', { name: 'المزرعة', start: date });
  const post = (type, ref, fields) => api(owner, 'event', { event: { type, ref, date, ...fields } }, 201);
  const stock = { item: 'F01', location: 'MAIN', qty: 1, price: 10 };
  await post('purchase', 'PO', { ...stock, party: 'مورد الأعلاف' });
  await post('open_due', 'AR', { direction: 'ar', party: 'عميل', amount: 10 });
  await post('advance', 'IN', { direction: 'ar', party: 'عميل', cashAccount: '111', amount: 20 });
  await post('advance', 'OUT', { direction: 'ap', party: 'مورد الحبوب', cashAccount: '111', amount: 10 });
  for (const key of ['PO', 'OUT'])
    await api(owner, 'input-text', { kind: 'event', key, fields: { party: 'Supplier' } }, 200, 'en');

  const state = (cookie, language) => api(cookie, 'state?month=2025-01', undefined, 200, language);
  const choices = purchaseSuppliers(await state(owner, 'en'));
  assert.deepEqual(choices.map(row => row.name), ['Supplier · OUT', 'Supplier · PO']);
  const purchase = (ref, partyRef, status = 201, cookie = owner) =>
    api(cookie, 'purchases', { ...stock, ref, date, partyRef, party: 'Wrong supplier' }, status, 'en');
  for (const source of ['AR', 'IN', 'UNKNOWN']) await purchase('INVALID', source, 400);
  await purchase('P1', 'PO');
  assert.equal((await purchase('P1', 'PO')).alreadySaved, true);
  await purchase('P2', 'OUT');

  for (const language of ['ar', 'en']) {
    const { invoices, collections } = await state(owner, language);
    assert.equal(purchaseSuppliers({ invoices, collections }).length, 2);
    const invoice = ref => invoices.find(row => row.ref === ref);
    assert.equal(invoice('P1').party, language === 'ar' ? 'مورد الأعلاف' : 'Supplier');
    assert.equal(invoice('P2').party, language === 'ar' ? 'مورد الحبوب' : 'Supplier');
    assert.equal(invoice('P1').partyKey, invoice('PO').partyKey);
    assert.equal(invoice('P2').partyKey, collections.advances.find(row => row.ref === 'OUT').key);
    assert.notEqual(invoice('P1').partyKey, invoice('P2').partyKey);
  }

  await api(owner, 'users', { role: 'warehouse', name: 'المستودع', username: 'store', password }, 201);
  const warehouse = await api('', 'login', { tenant, username: 'store', password });
  await purchase('DENIED', 'PO', 403, warehouse);
  const visible = await state(warehouse, 'ar');
  assert.equal(visible.invoices, undefined);
  assert.deepEqual(purchaseSuppliers(visible), []);
  assert(visible.events.every(row => !('party' in row) && !('partyRef' in row)));
});
