import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { freeTrial } from '../lib/subscriptions.mjs';

test('حدود الأشهر التقويمية في أول الشهر وآخره والسنة الكبيسة', () => {
  for (const [start, end] of [
    ['2027-01-01', '2027-03-31'],
    ['2027-08-31', '2027-11-30'],
    ['2027-11-29', '2028-02-28'],
    ['2027-11-30', '2028-02-29'],
    ['2028-02-29', '2028-05-28'],
    ['2028-11-30', '2029-02-28'],
  ]) {
    assert.deepEqual(freeTrial(start), { plan: 'trial', starts_on: start, ends_on: end });
  }
});

test('الأشهر الثلاثة المجانية واختيار الباقة عند التجديد', { timeout: 35000 }, async (t) => {
  const transact = await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const { issueAdminSetup } = await import('../lib/admin-auth.mjs');
  const { initializeSubscriptions } = await import('../lib/subscriptions.mjs');
  const origin = 'http://localhost:3000';
  async function api(path, cookie = '', body, expected = 200) {
    const response = await handle(
      new Request(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    const data = await response.json();
    assert.equal(response.status, expected, path + ' ' + response.status + ' ' + (data.error ?? ''));
    const header = response.headers.get('set-cookie');
    if (expected >= 400 || path === 'expired-renewal') assert.equal(header, null);
    return header ? { ...data, cookie: header.split(';')[0] } : data;
  }

  const tenant = 'trial-farm';
  const owner = { tenant, username: 'owner', password: 'Test-owner-123' };
  const email = { email: 'owner@example.test', password: owner.password };
  const worker = { tenant, username: 'worker', password: 'Test-worker-123' };
  const signUp = { ...owner, ...email, name: 'سعيد', farmName: 'مزرعة التجربة' };
  const forged = { plan: 'unlimited', start: '2000-01-01', end: '2099-12-31', active: false };
  const operator = { username: 'operator', password: 'Test-platform-123' };
  const login = async (body) => (await api('login', '', body)).cookie;
  const checkTrial = (row, start, end) => {
    assert.equal(row.plan, 'trial');
    assert.equal(row.start, start);
    assert.equal(row.end, end);
    assert.equal(row.subscriptionStatus, 'active');
  };
  let admin;
  const farm = async () => (await api('admin/tenants', admin)).tenants.find((row) => row.tenant === tenant);
  const administer = async (action, change) =>
    api('admin/' + action, admin, { tenant, version: (await farm()).version, ...change });
  const expiredRequest = (body, status) => api('expired-renewal', '', body, status);
  const locked = async (credentials) => (await api('login', '', credentials, 403)).expiredSubscription;
  const at = (timestamp) => t.mock.timers.setTime(Date.parse(timestamp));
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-29T21:00:00Z') });

  await t.test('يبدأ حساب التثبيت الأول تجربته بتوقيت الرياض دون وسيلة دفع', async () => {
    assert.equal((await api('session')).setup, true);
    // An old installation may have reserved 'main' before the first sign-up.
    await transact(async (db) => {
      await db.prepare('INSERT INTO tenants(id,created) VALUES(?,?)').run('main', '2025-01-01T00:00:00Z');
      await initializeSubscriptions(db);
    });
    const { cookie } = await api(
      'setup',
      '',
      { username: 'owner', name: 'علي', password: owner.password, ...forged },
      201,
    );
    checkTrial(await api('subscription', cookie), '2026-11-30', '2027-02-28');
  });

  await t.test('تُحسب الأشهر بالتقويم ولا يغيّر المسجّل الخطة أو المدة عند إنشاء المزرعة', async () => {
    at('2027-11-29T21:00:01Z');
    const { cookie } = await api('register', '', { ...signUp, ...forged }, 201);
    const sub = await api('subscription', cookie);
    checkTrial(sub, '2027-11-30', '2028-02-29');
    assert.equal(sub.expiring, false);
    await expiredRequest({ ...owner, plan: 'monthly', version: sub.version }, 403);
    await api('register', '', signUp, 400);
    assert.deepEqual(await api('subscription', cookie), sub);
  });

  await t.test('تبدأ المزارع التي ينشئها المدير بالتجربة ما لم يختر اشتراكًا آخر', async () => {
    at('2027-12-15T21:00:00Z');
    const code = await transact(issueAdminSetup);
    admin = (await api('admin/setup', '', { ...operator, code }, 201)).cookie;
    const managed = { ...signUp, tenant: 'managed', email: 'managed@example.test' };
    await api('admin/tenants', admin, managed, 201);
    const paid = {
      ...signUp,
      tenant: 'paid',
      email: 'paid@example.test',
      plan: 'annual',
      start: '2027-12-16',
      end: '2028-12-15',
    };
    await api('admin/tenants', admin, paid, 201);
    const before = (await api('admin/tenants', admin)).tenants;
    checkTrial(
      before.find((row) => row.tenant === 'managed'),
      '2027-12-16',
      '2028-03-15',
    );
    const annual = before.find((row) => row.tenant === 'paid');
    assert.equal(annual.plan, 'annual');
    assert.equal(annual.end, paid.end);
    assert.equal(before.find((row) => row.tenant === 'main').subscriptionStatus, 'expired');
    const expired = await locked({ tenant: 'main', username: 'owner', password: owner.password });
    assert.equal(expired.renewal, null);
    await transact(initializeSubscriptions);
    assert.deepEqual((await api('admin/tenants', admin)).tenants, before);
  });

  await t.test('يُعتمد الطلب عند تفعيل الباقة الشهرية مباشرةً حتى لو انتهت قبل نهاية التجربة', async () => {
    const cookie = await login({ ...owner, tenant: 'managed' });
    const trial = await api('subscription', cookie);
    const monthly = { plan: 'monthly', start: '2027-12-16', end: '2028-01-15' };
    assert.equal(trial.plan, 'trial');
    assert.ok(monthly.end < trial.end);
    const pending = await api('renewal-request', cookie, { version: trial.version, plan: monthly.plan }, 201);
    assert.equal(pending.renewal.status, 'pending');
    await api('admin/subscription', admin, {
      tenant: trial.tenant,
      version: pending.version,
      ...monthly,
      cancelled: false,
    });
    const updated = (await api('state', cookie)).subscription;
    assert.equal(updated.plan, monthly.plan);
    assert.equal(updated.end, monthly.end);
    assert.equal(updated.renewal.id, pending.renewal.id);
    assert.equal(updated.renewal.status, 'approved');
    assert.equal(updated.decisionUnread, true);
  });

  await t.test('يتبع المستخدم الجديد اشتراك المزرعة ولا يطيل طلب الباقة مدة التجربة', async () => {
    at('2028-02-22T12:00:00+03:00');
    const cookie = await login(owner);
    const sub = await api('subscription', cookie);
    assert.equal(sub.daysRemaining, 7);
    assert.equal(sub.expiring, true);
    await api('users', cookie, { ...worker, name: 'أحمد', role: 'worker' }, 201);
    assert.deepEqual(await api('subscription', cookie), sub);
    const version = sub.version;
    await api('renewal-request', cookie, { version, plan: 'unlimited' }, 400);
    await api('renewal-request', await login(worker), { version, plan: 'annual' }, 403);
    const result = await api('renewal-request', cookie, { version, plan: 'monthly' }, 201);
    checkTrial(result, sub.start, sub.end);
    assert.equal(result.renewal.status, 'pending');
    assert.equal(result.renewal.plan, 'monthly');
    admin = (await api('admin/login', '', operator)).cookie;
    assert.deepEqual((await farm()).renewal, result.renewal);
  });

  let ownerSession, workerSession;
  await t.test('يتوقف الوصول عند منتصف الليل حتى بوجود طلب معلّق وجلسات سارية', async () => {
    at('2028-02-29T23:59:59+03:00');
    ownerSession = await login(email);
    workerSession = await login(worker);
    admin = (await api('admin/login', '', operator)).cookie;
    assert.equal((await api('state', ownerSession)).subscription.daysRemaining, 0);
    await api('state', workerSession);
    t.mock.timers.tick(1000);
    for (const session of [ownerSession, workerSession]) {
      assert.equal((await api('session', session)).user, null);
      for (const path of ['state', 'state?mode=demo', 'backup', 'subscription'])
        await api(path, session, undefined, 401);
      await api('users', session, worker, 401);
    }
    assert.equal(await locked(worker), undefined);
    const expired = await locked(email);
    assert.equal(expired.tenant, tenant);
    assert.equal(expired.plan, 'trial');
    assert.equal(expired.end, '2028-02-29');
    assert.equal(expired.renewal.plan, 'monthly');
    assert.equal(expired.renewal.status, 'pending');
    assert.equal((await farm()).subscriptionStatus, 'expired');
  });

  await t.test('يحق للمالك وحده اختيار باقة بعد الانتهاء دون استعادة الوصول قبل الاعتماد', async () => {
    const reason = 'مراجعة اختيار الباقة';
    await administer('decline', { requestId: (await farm()).renewal.id, reason });
    const expired = await locked(owner);
    assert.equal(expired.renewal.status, 'declined');
    assert.equal(expired.renewal.reason, reason);
    const selection = { version: expired.version, plan: 'annual' };
    await expiredRequest({ ...worker, ...selection }, 403);
    await expiredRequest({ ...owner, ...selection, password: 'Incorrect-123' }, 400);
    for (const plan of [undefined, 'unlimited', 'trial', 'custom']) {
      await expiredRequest({ ...owner, ...selection, plan }, 400);
    }
    const request = await expiredRequest({ ...email, ...selection }, 201);
    assert.equal(request.plan, 'trial');
    assert.equal(request.end, expired.end);
    assert.equal(request.subscriptionStatus, 'expired');
    assert.equal(request.renewal.status, 'pending');
    assert.equal(request.renewal.plan, 'annual');
    assert.equal((await locked(owner)).renewal.status, 'pending');
    await expiredRequest({ ...owner, ...selection, version: request.version }, 409);
    assert.deepEqual((await farm()).renewal, request.renewal);
    await api('state', ownerSession, undefined, 401);
  });

  await t.test('يعيد تجديد الإدارة الدخول دون إحياء الجلسات المنتهية ويحفظ الباقتين في السجل', async () => {
    await administer('subscription', {
      plan: 'annual',
      start: '2028-03-01',
      end: '2029-02-28',
      cancelled: false,
      renew: true,
    });
    for (const session of [ownerSession, workerSession]) await api('state', session, undefined, 401);
    const cookie = await login(email);
    const sub = await api('subscription', cookie);
    assert.equal(sub.plan, 'annual');
    assert.equal(sub.subscriptionStatus, 'active');
    assert.equal(sub.renewal.status, 'approved');
    await api('state', await login(worker));
    const ownerLog = await api('renewal-history', cookie);
    const adminLog = await api('admin/renewal-history?tenant=' + tenant, admin);
    for (const log of [ownerLog, adminLog]) {
      assert.deepEqual(
        log.rows.map((row) => [row.plan, row.status]),
        [
          ['annual', 'approved'],
          ['monthly', 'declined'],
        ],
      );
    }
    const response = await handle(
      new Request(origin + '/api/renewal-history?format=xlsx', {
        headers: { Cookie: cookie, 'X-Farm-Language': 'en' },
      }),
    );
    assert.equal(response.status, 200);
    const { default: ExcelJS } = await import('exceljs');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await response.arrayBuffer());
    const sheet = book.worksheets[0];
    const column = sheet.getRow(5).values.indexOf('Requested plan');
    assert.ok(column > 0);
    assert.equal(sheet.getCell(6, column).value, 'Annual');
    assert.equal(sheet.getCell(7, column).value, 'Monthly');
  });

  await t.test('لا يُستخدم طلب الباقة بعد الانتهاء لتجاوز إيقاف المزرعة أو إلغاء الاشتراك', async () => {
    at('2029-03-01T00:00:00+03:00');
    admin = (await api('admin/login', '', operator)).cookie;
    const blocked = async () => {
      assert.equal(await locked(owner), undefined);
      await expiredRequest({ ...owner, version: (await farm()).version, plan: 'monthly' }, 403);
    };
    await administer('status', { active: false });
    await blocked();
    await administer('status', { active: true });
    await administer('subscription', { cancelled: true });
    await blocked();
  });
});
