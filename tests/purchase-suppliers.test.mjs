import assert from 'node:assert/strict';
import test from 'node:test';
import { invoiceParties } from '../app/accounts/_components/parties/statements.js';
import { isolate } from './fixtures/isolate.mjs';

test('لا يتداخل اسم مورد مع اسم مماثل يميزه مرجع الفاتورة', () => {
  const invoices = ['Supplier', 'Supplier', 'Supplier · PO-0'].map((party, index) => ({
    party, partyKey: 'S' + index, side: 'ap', ref: 'PO-' + index, balance: 0,
  }));
  const choices = invoiceParties({ invoices }, 'ap');
  assert.equal(new Set(choices.map(row => row.name)).size, 3);
  assert.equal(choices.find(row => row.name === 'Supplier · PO-0').key, 'S2');
});

test('يفصل حساب العميل عن حساب المورد ويحفظ اسم المورد الافتراضي حتى قبل أول فاتورة له', () => {
  const invoices = ['ar', 'ap'].map(side => ({ party: 'Shared', partyKey: 'A', side, ref: side + '-1' }));
  const accounts = invoiceParties({ invoices }, 'both');
  assert.deepEqual(accounts.map(row => row.name), ['Shared · ap-1', 'Shared · ar-1']);
  assert.equal(invoiceParties({ invoices }, 'ap', { key: 'A', name: 'Shared' })[0].name, 'Shared');
  assert.equal(invoiceParties({ invoices }, 'ap', { key: 'B', name: 'Shared' })[0].name, 'Shared · ap-1');
});

test('تحفظ فواتير البيع والشراء هوية الطرف من فاتورة أو دفعة مقدمة حتى عند تطابق الأسماء المترجمة', async (t) => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie, path, body, status = 200, language = 'ar') {
    const response = await handle(new Request(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-Farm-Language': language },
    }));
    const result = await response.json();
    assert.equal(response.status, status, [path, body?.partyRef, result.error].filter(Boolean).join(' '));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  const tenant = 'purchase-suppliers', password = 'Temporary-owner-123', date = '2025-01-01';
  const owner = await api('', 'register', {
    tenant, username: 'owner', password, farmName: tenant, name: 'مالك', email: tenant + '@example.test',
  }, 201);
  await api(owner, 'settings', { name: 'المزرعة', start: date });
  const post = (type, ref, fields) => api(owner, 'event', { event: { type, ref, date, ...fields } }, 201);
  const stock = { item: 'F01', location: 'MAIN', qty: 1, price: 10 };
  const product = { ...stock, product: 'item' };
  await post('purchase', 'PO', { ...stock, qty: 5, party: 'مورد الأعلاف' });
  await post('sale', 'SO', { ...product, party: 'متجر النور' });
  await post('advance', 'IN', { direction: 'ar', party: 'متجر الندى', cashAccount: '111', amount: 20 });
  await post('advance', 'OUT', { direction: 'ap', party: 'مورد الحبوب', cashAccount: '111', amount: 10 });
  for (const [key, party] of [['PO', 'Supplier'], ['OUT', 'Supplier'], ['SO', 'Customer'], ['IN', 'Customer']])
    await api(owner, 'input-text', { kind: 'event', key, fields: { party } }, 200, 'en');

  const state = (cookie, language) => api(cookie, 'state?month=2025-01', undefined, 200, language);
  const initial = await state(owner, 'en');
  assert.deepEqual(invoiceParties(initial, 'ap').map(row => row.name), ['Supplier · OUT', 'Supplier · PO']);
  assert.deepEqual(invoiceParties(initial, 'ar').map(row => row.name), ['Customer · IN', 'Customer · SO']);
  const submit = (path, fields) => (ref, partyRef, status = 201, cookie = owner) =>
    api(cookie, path, { ...fields, ref, date, partyRef, party: 'Wrong name' }, status, 'en');
  const purchase = submit('purchases', stock);
  const sale = submit('sales', product);
  for (const source of ['SO', 'IN', 'UNKNOWN']) await purchase('INVALID', source, 400);
  for (const source of ['PO', 'OUT', 'UNKNOWN']) await sale('INVALID', source, 400);
  await purchase('P1', 'PO');
  assert.equal((await purchase('P1', 'PO')).alreadySaved, true);
  await purchase('P2', 'OUT');
  await api(owner, 'sales', { ...product, date, ref: 'S1', partyRef: 'SO' }, 201, 'en');
  assert.equal((await sale('S1', 'SO')).alreadySaved, true);
  await sale('S2', 'IN');

  for (const language of ['ar', 'en']) {
    const saved = await state(owner, language);
    const invoice = ref => saved.invoices.find(row => row.ref === ref);
    const advance = ref => saved.collections.advances.find(row => row.ref === ref);
    assert.deepEqual(['P1', 'P2', 'S1', 'S2'].map(ref => invoice(ref).party), language === 'ar'
      ? ['مورد الأعلاف', 'مورد الحبوب', 'متجر النور', 'متجر الندى']
      : ['Supplier', 'Supplier', 'Customer', 'Customer']);
    for (const [side, original, deposit, fromBill, fromAdvance] of [
      ['ap', 'PO', 'OUT', 'P1', 'P2'],
      ['ar', 'SO', 'IN', 'S1', 'S2'],
    ]) {
      assert.equal(invoiceParties(saved, side).length, 2);
      assert.equal(invoice(fromBill).partyKey, invoice(original).partyKey);
      assert.equal(invoice(fromAdvance).partyKey, advance(deposit).key);
      assert.notEqual(invoice(fromBill).partyKey, invoice(fromAdvance).partyKey);
    }
  }

  await api(owner, 'users', { role: 'warehouse', name: 'المستودع', username: 'store', password }, 201);
  const warehouse = await api('', 'login', { tenant, username: 'store', password });
  await purchase('DENIED', 'PO', 403, warehouse);
  const visible = await state(warehouse, 'ar');
  assert.equal(visible.invoices, undefined);
  assert.deepEqual(invoiceParties(visible, 'ap'), []);
  assert.deepEqual(invoiceParties(visible, 'ar'), []);
  assert(visible.events.every(row => !('party' in row) && !('partyRef' in row)));
});
