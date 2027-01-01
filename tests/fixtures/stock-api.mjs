import assert from 'node:assert/strict';

export const start = '2025-01-01';
export const feed = { item: 'F01', location: 'MAIN' };
export const date = '2025-01-10';

export async function stockFixture(tenant) {
  const { handle } = await import('../../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const sessions = new Map();
  async function api(path, body, status = 200, as = 'owner') {
    const response = await handle(new Request(origin + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type':'application/json', Cookie:sessions.get(as) ?? '', Origin:origin },
      body: JSON.stringify(body),
    }));
    const result = await response.json();
    assert.equal(response.status, status, path + ' ' + (result.error ?? JSON.stringify(result).slice(0, 100)));
    if (response.headers.has('set-cookie')) sessions.set(as, response.headers.get('set-cookie').split(';')[0]);
    return result;
  }
  const password = 'Temporary-stock-123';
  await api('register', { tenant, farmName:'المزرعة', email:tenant+'@example.test', username:'owner', name:'المالك', password }, 201);
  await api('settings', { start, name:'مزرعة المخازن' });
  await api('locations', { code:'SILO', name:'الصومعة' }, 201);
  async function staff(role) {
    await api('users', { username: role, name: role, password, role }, 201);
    await api('login', { tenant, username: role, password }, 200, role);
  }
  const command = (kind, code, version, values, status, as) =>
    api('inventory/document', { kind, code, version, values }, status, as);
  const request = (...args) => command('stock-request', ...args);
  const post = (event, status = 201, as) => api('event', { event:{ date, ...event } }, status, as);
  const state = (as, month = '2025-01') => api('state?month=' + month, undefined, 200, as);
  return { api, staff, request, command, post, state };
}
