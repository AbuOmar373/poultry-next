import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { localMailbox } from './fixtures/smtp.mjs';

test('بريد حساب المزرعة واستعادة كلمة المرور', { timeout: 45000 }, async (t) => {
  // Never inherit deployment mail credentials. The test will configure its own
  // loopback server after checking the unconfigured response.
  for (const key of Object.keys(process.env)) if (key.startsWith('SMTP_')) delete process.env[key];
  const transact = await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(path, body, expected = 200, cookie = '') {
    const deliveries = [];
    const response = await handle(
      new Request(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
      (send) => deliveries.push(send),
    );
    const data = await response.json();
    // Flush post-response work before counting messages, including when
    // asserting that a duplicate or unknown address received nothing.
    for (const send of deliveries) await send();
    assert.ok(
      [expected].flat().includes(response.status),
      path + ' ' + response.status + ' ' + (data.error ?? ''),
    );
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { data, status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const session = async (cookie) => (await api('session', undefined, 200, cookie)).data.user;
  const setEmail = (cookie, current, email, expected) => api('email', { current, email }, expected, cookie);
  const forgot = async (email, expected) => (await api('forgot-password', { email }, expected)).data;
  const reset = (email, code, expected) => api('reset-password', { email, code, password: replacement }, expected);
  const legacy = { name: 'سعيد', username: 'owner', password: 'Legacy-password-123' };
  const replacement = 'New-password-432';
  const password = 'Owner-password-123';
  const address = 'owner+farm@example.test';
  const farm = {
    tenant: 'palm-farm',
    username: legacy.username,
    password,
    name: 'خالد',
    farmName: 'مزرعة النخيل',
  };
  const main = await api('setup', legacy, 201);

  await t.test('يُلزم التسجيل ببريد صالح وفريد ويتراجع عن الإنشاء عند تعذّر ربطه', async () => {
    for (const email of [
      undefined,
      null,
      '',
      'x@',
      'a@b',
      'a..b@example.test',
      'a@bad-.test',
      'a@example.test\r\nBcc: b@example.test',
    ]) {
      await api('register', { ...farm, email }, 400);
    }
    const result = await api('register', { ...farm, email: '  ' + address.toUpperCase() + '  ' }, 201);
    assert.equal(result.data.user.email, address);
    assert.equal((await session(result.cookie)).email, address);
    await api('register', { ...farm, tenant: 'second-farm', email: address.toUpperCase() }, 400);
    const absent = await transact(
      (db) => db.prepare("SELECT id FROM tenants WHERE id='second-farm'").get(),
      false,
    );
    assert.equal(absent, undefined);
  });

  await t.test('لا يمكن لمزرعتين متزامنتين حجز البريد نفسه', async () => {
    const unique = 'shared@example.test';
    const results = await Promise.all(
      ['alpha-farm', 'beta-farm'].map((tenant, index) =>
        api('register', { ...farm, tenant, email: index ? unique.toUpperCase() : unique }, [201, 400]),
      ),
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 400]);
    const accepted = results.find((r) => r.status === 201);
    const signed = await api('login', { email: unique, password });
    assert.equal(signed.data.user.tenant, accepted.data.user.tenant);
  });

  const byName = await api('login', { tenant: farm.tenant, username: farm.username, password });
  const byEmail = await api('login', { email: address.toUpperCase(), password });
  await t.test('يحدّد البريد المزرعة الصحيحة عند تشابه الأسماء ويبقى دخول الحسابات القديمة متاحًا', async () => {
    assert.equal(byEmail.data.user.tenant, farm.tenant);
    assert.equal(byEmail.data.user.email, address);
    assert.deepEqual(byName.data.user, byEmail.data.user);
    const alias = await api('login', { username: address, password });
    assert.deepEqual(alias.data.user, byEmail.data.user);
    await api('login', { tenant: 'main', email: address, password }, 400);
    const login = await api('login', { username: legacy.username, password: legacy.password });
    assert.equal(login.data.user.tenant, 'main');
    await api('login', { email: address, password: legacy.password }, 400);
    await api('login', { email: 'unknown@example.test', password }, 400);
  });

  const oldEmail = 'legacy@example.test';
  await t.test('يربط صاحب الحساب بريده بكلمة المرور الحالية ولا يتأثّر بالرفض أو اختلاف المزرعة', async () => {
    await setEmail('', legacy.password, oldEmail, 401);
    await setEmail(main.cookie, password, oldEmail, 400);
    await setEmail(main.cookie, legacy.password, address, 400);
    await setEmail(main.cookie, legacy.password, 'invalid', 400);
    assert.ok(!(await session(main.cookie)).email);
    const saved = await setEmail(main.cookie, legacy.password, oldEmail.toUpperCase());
    assert.equal(saved.data.email, oldEmail);
    assert.equal((await session(main.cookie)).email, oldEmail);
    await setEmail(main.cookie, legacy.password, address.toUpperCase(), 400);
    assert.equal((await session(main.cookie)).email, oldEmail);
    const login = await api('login', { email: oldEmail, password: legacy.password });
    assert.equal(login.data.user.tenant, 'main');
    assert.equal((await session(byEmail.cookie)).email, address);
  });

  await t.test('عند غياب إعداد البريد لا يكشف الرد وجود الحساب', async () => {
    assert.deepEqual(await forgot(address, 503), await forgot('missing@example.test', 503));
  });

  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const inbox = await localMailbox(t);
  async function issue(email) {
    const start = inbox.length;
    assert.deepEqual(await forgot(email.toUpperCase()), { ok: true });
    assert.equal(inbox.length, start + 1);
    const message = inbox.at(-1);
    assert.equal(message.recipient, email);
    assert.match(message.code, /^\d{8}$/);
    return message.code;
  }
  const minute = 60000;
  await t.test('طلب الاستعادة يرسل رمزًا واحدًا وإعادة التعيين تُبطل جلسات الحساب المستهدف فقط', async () => {
    assert.deepEqual(await forgot('missing@example.test'), { ok: true });
    assert.equal(inbox.length, 0);
    const code = await issue(address);
    assert.deepEqual(await forgot(address), { ok: true });
    assert.equal(inbox.length, 1);
    const record = await transact(
      (db) => db.prepare('SELECT * FROM password_resets WHERE tenant_id=?').get(farm.tenant),
      false,
    );
    assert.ok(record);
    assert.ok(!Object.values(record).includes(code));
    assert.equal((await session(byName.cookie)).tenant, farm.tenant);
    await reset(oldEmail, code, 400);
    await api('reset-password', { email: address, code, password: 'short' }, 400);
    const results = await Promise.all([reset(address, code, [200, 400]), reset(address, code, [200, 400])]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
    assert.ok(results.every((r) => !r.cookie));
    await reset(address, code, 400);
    for (const previous of [byName, byEmail]) assert.equal(await session(previous.cookie), null);
    assert.equal((await session(main.cookie)).tenant, 'main');
    await api('login', { email: address, password }, 400);
    assert.equal((await api('login', { email: address, password: replacement })).data.user.tenant, farm.tenant);
    assert.equal(inbox.length, 2);
    assert.equal(inbox[1].recipient, address);
    assert.ok(inbox[1].text && !inbox[1].code);
    assert.ok(inbox.every((m) => !m.text.includes(password) && !m.text.includes(replacement)));
  });

  await t.test('تنتهي صلاحية الرمز بعد عشر دقائق أو خمس محاولات غير صحيحة', async () => {
    const expired = await issue(oldEmail);
    t.mock.timers.tick(10 * minute + 1);
    await reset(oldEmail, expired, 400);
    const code = await issue(oldEmail);
    const wrong = code === '00000000' ? '00000001' : '00000000';
    for (let i = 0; i < 5; i++) await reset(oldEmail, wrong, 400);
    await reset(oldEmail, code, 400);
    assert.equal((await session(main.cookie)).tenant, 'main');
  });

  await t.test('تغيير البريد أو كلمة المرور يُبطل الرمز السابق حتى عند إرجاع العنوان', async () => {
    t.mock.timers.tick(minute + 1);
    const code = await issue(oldEmail);
    const current = 'current@example.test';
    await setEmail(main.cookie, legacy.password, current);
    await api('login', { email: oldEmail, password: legacy.password }, 400);
    await reset(current, code, 400);
    await setEmail(main.cookie, legacy.password, oldEmail);
    await reset(oldEmail, code, 400);
    t.mock.timers.tick(minute + 1);
    const beforeChange = await issue(oldEmail);
    const changed = await api('password', { current: legacy.password, password: replacement }, 200, main.cookie);
    await reset(oldEmail, beforeChange, 400);
    assert.equal((await session(changed.cookie)).email, oldEmail);
  });

  await t.test('لا يتيح البريد تجاوز تعطيل حساب الفريق أو استعادة رمز سابق بعد تفعيله', async () => {
    const email = 'worker@example.test';
    const owner = await api('login', { email: address, password: replacement });
    const worker = { username: 'staff', password: 'Worker-account-123' };
    await api('users', { ...worker, name: 'سعيد', role: 'worker' }, 201, owner.cookie);
    const staff = await api('login', { ...worker, tenant: farm.tenant });
    await setEmail(staff.cookie, worker.password, email);
    const code = await issue(email);
    const toggle = (active) => api('user-status', { username: worker.username, active }, 200, owner.cookie);
    await toggle(false);
    t.mock.timers.tick(minute + 1);
    await api('login', { email, password: worker.password }, 400);
    await reset(email, code, 400);
    assert.deepEqual(await forgot(email), { ok: true });
    await toggle(true);
    await reset(email, code, 400);
    const returned = await api('login', { email, password: worker.password });
    assert.equal(returned.data.user.role, 'worker');
    assert.equal(inbox.filter((m) => m.recipient === email && m.code).length, 1);
  });
});
