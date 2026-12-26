import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('عزل تكليفات ووسوم المبيعات وحفظها عند إعادة ترقيم المسودة واعتمادها', async t => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000', date = '2025-02-01';
  async function api(cookie, path, body, status = 200) {
    const response = await handle(new Request(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
    }));
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(data).slice(0, 250));
    return response.headers.get('set-cookie')?.split(';')[0] ?? data;
  }
  const tenant = 'organize', password = 'Temporary-owner-123';
  const register = tenant => api('', 'register', {
    tenant, farmName: tenant, username: 'owner', name: 'مالك', email: tenant + '@example.test', password,
  }, 201);
  const owner = await register(tenant);
  const other = await register('other-org');
  await api(owner, 'settings', { name: 'المزرعة', start: '2025-01-01' });
  await api(other, 'users', { username: 'other', role: 'accountant', name: 'آخر', password }, 201);
  await api(owner, 'users', { username: 'store', role: 'warehouse', name: 'مخزن', password }, 201);
  await api(owner, 'users', { username: 'books', role: 'accountant', name: 'محاسب', password }, 201);
  const store = await api('', 'login', { tenant, username: 'store', password });
  const books = await api('', 'login', { tenant, username: 'books', password });
  const state = (cookie = owner) => api(cookie, 'state?month=2025-02');
  const path = 'accounting/sales-organize';
  const organize = (body, status = 200) => api(owner, path, body, status);
  const draft = (body, status = 200) => api(owner, 'accounting/sales-draft', body, status);
  const identity = ({ ref, version }) => ({ originalRef: ref, version });
  const item = { item: 'F01', location: 'MAIN', qty: '1', price: '10' };
  const invoice = ref => ({ type: 'sale', date, ref, party: 'عميل', lines: [{ product: 'item', ...item }] });
  const create = ref => draft({ action: 'save', version: 0, event: invoice(ref) }, 201);
  await api(owner, 'event', { event: { ...item, type: 'purchase', date, ref: 'PO', qty: '4', party: 'مورد' } }, 201);
  await api(owner, 'event', { event: invoice('S') }, 201);
  const initial = await create('D');
  const entries = ['S', 'D'].map(ref => ({ ref, version: 0 }));
  const assign = { entries, assignee: 'books', tags: 'عاجل, مراجعة' };
  const before = await state(books);
  assert.deepEqual(before.salesAssignees, [{ username: 'books', name: 'محاسب' }, { username: 'owner', name: 'مالك' }]);
  await api(store, path, assign, 403);
  await api(other, path, { entries, tags: 'تعديل' }, 400);
  await api(owner, path + '?mode=demo', assign, 400);
  for (const body of [
    { entries }, { ...assign, entries: [] }, { ...assign, entries: [entries[0], entries[0]] },
    { ...assign, entries: [{ ref: 'PO', version: 0 }] }, { ...assign, entries: [{ ref: 'S' }] },
    { ...assign, assignee: 'other' }, { ...assign, assignee: 'store' }, { ...assign, assignee: null },
    { ...assign, tags: ['وسم'] }, { ...assign, tags: 'أ'.repeat(161) },
  ]) await organize(body, 400);
  assert.deepEqual(await api(books, path, assign), { count: 2 });
  const organized = await state();
  assert.deepEqual(organized.trial, before.trial);
  assert.deepEqual(organized.salesDrafts, before.salesDrafts);
  assert.deepEqual(organized.events, before.events);
  assert.equal(organized.salesOrganization.length, 2);
  const row = ref => organized.salesOrganization.find(r => r.ref === ref);
  for (const ref of ['S', 'D']) {
    assert(row(ref).version > 0);
    assert.equal(row(ref).assignee, 'books');
    assert.equal(row(ref).tags, assign.tags);
  }
  assert.deepEqual((await api(other, 'state')).salesOrganization, []);
  assert.deepEqual((await api(owner, 'state?mode=demo')).salesOrganization, []);
  assert.deepEqual((await api(owner, 'state?month=2025-01')).salesOrganization, [row('D')]);
  const warehouse = await state(store);
  assert.equal(warehouse.salesOrganization, undefined);
  assert.equal(warehouse.salesAssignees, undefined);

  await organize({ entries: [row('S'), entries[1]], tags: 'تعديل' }, 409);
  assert.deepEqual((await state()).salesOrganization, organized.salesOrganization);
  const clear = { entries: [row('S')], assignee: '' };
  const concurrent = await Promise.all([owner, books].map(cookie => handle(new Request(origin + '/api/' + path, {
    method: 'POST', body: JSON.stringify(clear),
    headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
  }))));
  assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 409]);
  const partial = (await state()).salesOrganization.find(r => r.ref === 'S');
  assert.equal(partial.assignee, '');
  assert.equal(partial.tags, assign.tags);
  await organize({ entries: [partial], tags: '' });
  const cleared = (await state()).salesOrganization.find(r => r.ref === 'S');
  assert.equal(cleared.tags, '');
  assert(cleared.version > partial.version);
  await organize({ entries: [entries[0]], tags: 'قديم' }, 409);

  const renamed = await draft({ action: 'save', ...identity(initial), event: invoice('D2') });
  const checkMoved = async ref => {
    const rows = (await state()).salesOrganization.filter(r => r.ref !== 'S');
    assert.deepEqual(rows, [{ ...row('D'), ref }]);
  };
  await checkMoved('D2');
  await draft({ action: 'submit', ...identity(renamed), event: invoice('S2') }, 201);
  await checkMoved('S2');
  const disposable = await create('D');
  await organize({ entries: [entries[1]], tags: 'مسودة' });
  await draft({ action: 'delete', ...identity(disposable) });
  await create('D');
  await checkMoved('S2');

  await api(owner, 'void', { ref: 'S2', reason: 'إلغاء' });
  assert.deepEqual((await state()).salesOrganization, [cleared]);
  await organize({ entries: [{ ref: 'S2', version: 0 }], tags: 'تعديل' }, 400);
  await api(owner, 'user-status', { username: 'books', active: false });
  assert.deepEqual((await state()).salesAssignees, [{ username: 'owner', name: 'مالك' }]);
  await organize({ entries: [cleared], assignee: 'books' }, 400);
});
