import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { planEnd } from '../lib/plans.mjs';

test('تحسب مدد الباقات يوم البداية وتشمل آخر يوم حتى عند نهاية الشهر والسنة الكبيسة', () => {
  for (const [start, duration, unit, end] of [
    ['2027-12-31', 1, 'day', '2027-12-31'],
    ['2027-12-31', 2, 'day', '2028-01-01'],
    ['2028-02-01', 1, 'month', '2028-02-29'],
    ['2028-08-31', 6, 'month', '2029-02-28'],
    ['2028-02-29', 1, 'year', '2029-02-28'],
    ['2028-02-29', 4, 'year', '2032-02-28'],
  ])
    assert.equal(planEnd(start, { duration, unit }), end);
  assert.throws(() => planEnd('2099-12-31', { duration: 2, unit: 'day' }));
});

test('إدارة باقات الاشتراك واختيارها قبل الانتهاء وبعده', { timeout: 45000 }, async (t) => {
  const transact = await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const { issueAdminSetup } = await import('../lib/admin-auth.mjs');
  const { initializeSubscriptions } = await import('../lib/subscriptions.mjs');
  const origin = 'http://localhost:3000';
  const today = '2028-01-31';
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(today + 'T00:00:00+03:00') });

  async function api(path, cookie, body, expected = 200) {
    const response = await handle(
      new Request(origin + '/api/' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    const data = await response.json();
    assert.ok(
      [expected].flat().includes(response.status),
      path + ' ' + response.status + ' ' + (data.error ?? ''),
    );
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const header = response.headers.get('set-cookie');
    if (path === 'expired-renewal' || response.status >= 400) assert.equal(header, null);
    return header ? header.split(';')[0] : data;
  }

  const credentials = { username: 'owner', password: 'Farm-owner-123' };
  const profile = (tenant) => ({
    ...credentials,
    name: 'مالك',
    farmName: 'مزرعة',
    tenant,
    email: tenant + '@example.test',
  });
  const tenant = 'trial-farm';
  const owner = await api('register', '', profile(tenant), 201);
  const code = await transact(issueAdminSetup);
  const admin = await api('admin/setup', '', { username: 'operator', password: 'Test-platform-123', code }, 201);
  const overview = () => api('admin/tenants', admin);
  const farm = async (id = tenant) => (await overview()).tenants.find((x) => x.tenant === id);
  const subscription = () => api('subscription', owner);
  const catalog = async () => (await api('admin/plans', admin)).plans;
  const save = async (fields, expected) => (await api('admin/plans', admin, fields, expected)).plan;
  const select = (plan) => ({ plan: plan.id, planVersion: plan.version });
  const toggle = async ({ id, version }, active, expected) =>
    (await api('admin/plans/status', admin, { id, version, active }, expected)).plan;
  const update = ({ tenant, version }, changes, expected) =>
    api('admin/subscription', admin, { tenant, version, cancelled: false, ...changes }, expected);
  const draft = {
    names: { ar: 'النمو', en: 'Growth', hi: 'विकास' },
    features: { ar: ['التقارير', 'الدعم'], en: ['Reports', 'Support'], hi: ['रिपोर्ट', 'सहायता'] },
    price: '215.09',
    duration: 7,
    unit: 'day',
    active: true,
  };

  function checkPackage(row, plan) {
    assert.equal(row.plan, plan.id);
    for (const field of ['id', 'version', 'price', 'duration', 'unit', 'names', 'features'])
      assert.deepEqual(row.package[field], plan[field], field);
  }

  await t.test('يدير المدير وحده الباقات وتبقى الخيارات الشهرية والسنوية بعد الترقية', async () => {
    for (const cookie of ['', owner]) {
      await api('admin/plans', cookie, undefined, 401);
      await api('admin/plans', cookie, draft, 401);
      await api('admin/plans/status', cookie, { id: 'monthly', active: false, version: 1 }, 401);
    }
    const original = await catalog();
    assert.deepEqual(original.map((p) => p.id).sort(), ['annual', 'monthly']);
    assert.ok(original.every((p) => p.active && p.price === null));
    assert.deepEqual((await subscription()).plans, original);
    assert.deepEqual((await overview()).plans, original);
    await transact(initializeSubscriptions);
    assert.deepEqual(await catalog(), original);
  });

  await t.test('يتحقق الخادم من السعر والمدة ووجود اسم ومميزات باللغة نفسها', async () => {
    const before = await catalog();
    for (const fields of [
      ...['', '-1', '0.009', '100000000.00', null].map((price) => ({ price })),
      { duration: 0 },
      { duration: 1.5 },
      { duration: 3651 },
      { duration: 121, unit: 'month' },
      { duration: 11, unit: 'year' },
      { unit: 'week' },
      { active: 'false' },
      { names: {} },
      { names: { ...draft.names, ar: 'س'.repeat(81) } },
      { features: {} },
      { features: { ...draft.features, en: ['x'.repeat(201)] } },
      { features: { ...draft.features, hi: Array(21).fill('item') } },
      { names: { ar: 'أساسية' }, features: { en: ['Reports'] } },
    ])
      await save({ ...draft, ...fields }, 400);
    assert.deepEqual(await catalog(), before);
  });

  await t.test(
    'يتلقى المالك إشعارًا دون تفاصيل الباقة ولا يُقبل الطلب القديم بعد إيقافها',
    { timeout: 12000 },
    async (s) => {
      const response = await handle(
        new Request(origin + '/api/language-events', {
          headers: { Cookie: owner },
          signal: s.signal,
        }),
      );
      assert.equal(response.status, 200);
      const stream = response.body.getReader();
      s.after(() => stream.cancel());
      const frame = async () => new TextDecoder().decode((await stream.read()).value);
      assert.equal(await frame(), 'data: changed\n\n');
      const existing = (await catalog()).find((p) => p.id === 'monthly');
      const disabled = await toggle(existing, false);
      assert.equal(await frame(), 'event: subscription\ndata: changed\n\n');
      const before = await subscription();
      assert.ok(!before.plans.some((p) => p.id === existing.id));
      await api('renewal-request', owner, { version: before.version, plan: 'monthly' }, 409);
      assert.deepEqual(await subscription(), before);
      await toggle(disabled, true);
      assert.equal(await frame(), 'event: subscription\ndata: changed\n\n');
    },
  );

  let initial, current;
  await t.test('تصل الباقة للمالك بعد الحفظ وتُرفض التعديلات المتزامنة على النسخة القديمة', async () => {
    initial = await save(draft, 201);
    assert.match(initial.id, /^pkg-/);
    for (const key of Object.keys(draft)) assert.deepEqual(initial[key], draft[key]);
    assert.deepEqual(
      (await subscription()).plans.find((p) => p.id === initial.id),
      initial,
    );
    for (const language of ['ar', 'en', 'hi']) {
      const response = await handle(
        new Request(origin + '/api/subscription', {
          headers: { Cookie: owner, 'X-Farm-Language': language },
        }),
      );
      assert.equal(response.status, 200);
      const localized = (await response.json()).plans.find((p) => p.id === initial.id);
      assert.equal(localized.names[language], draft.names[language]);
      assert.deepEqual(localized.features[language], draft.features[language]);
    }
    const edits = await Promise.all(['220.50', '225.75'].map((price) => save({ ...initial, price }, [200, 409])));
    assert.equal(edits.filter(Boolean).length, 1);
    current = edits.find(Boolean);
    assert.equal(current.id, initial.id);
    assert.ok(current.version > initial.version);
    await toggle(initial, false, 409);
    assert.deepEqual(
      (await catalog()).find((p) => p.id === initial.id),
      current,
    );
  });

  await t.test('يرفض الطلب القديم أو المجهول ويعتمد السعر والمدة من الخادم عند الاختيار', async () => {
    const prior = await subscription();
    const request = (fields, expected) =>
      api('renewal-request', owner, { version: prior.version, ...fields }, expected);
    await request({ plan: current.id }, 400);
    await request({ ...select(current), planVersion: -1 }, 400);
    await request(select(initial), 409);
    const unknown = current.id.slice(0, -1) + (current.id.endsWith('a') ? 'b' : 'a');
    await request({ ...select(current), plan: unknown }, 409);
    await request({ plan: 'unlimited' }, 400);
    assert.deepEqual(await subscription(), prior);
    const result = await request(
      {
        ...select(current),
        price: '0.00',
        duration: 3650,
        package: draft,
        end: '2099-12-31',
      },
      201,
    );
    checkPackage(result.renewal, current);
    assert.equal(result.end, '2028-04-30');
    assert.equal(result.plan, 'trial');
    assert.deepEqual((await farm()).renewal, result.renewal);
  });

  let revised, retired;
  await t.test('تعتمد الإدارة شروط الطلب الأصلية بعد تعديل الباقة وإيقافها مع حفظ أيام التجربة', async () => {
    revised = await save({
      ...current,
      price: 99,
      unit: 'month',
      duration: 1,
      names: { ...draft.names, en: 'Plus' },
    });
    assert.equal(revised.price, '99.00');
    retired = await toggle(revised, false);
    assert.equal(retired.active, false);
    const pending = await subscription();
    assert.ok(!pending.plans.some((p) => p.id === current.id));
    checkPackage(pending.renewal, current);
    const approve = { ...select(current), renew: true, requestId: pending.renewal.id };
    await update(pending, { ...approve, requestId: pending.renewal.id + 1 }, 409);
    await update(pending, approve);
    const renewed = await subscription();
    assert.equal(renewed.renewal.status, 'approved');
    assert.equal(renewed.start, today);
    assert.equal(renewed.end, '2028-05-07');
    await update(renewed, approve, 409);
    checkPackage(renewed, current);
    checkPackage(await farm(), current);
    checkPackage((await api('renewal-history', owner)).rows[0], current);
    checkPackage((await api('admin/renewal-history?tenant=' + tenant, admin)).rows[0], current);
    const activity = (await overview()).activity.find((r) => r.tenant === tenant && r.action === 'renew');
    checkPackage(activity, current);
  });

  let monthly;
  await t.test('لا تُسند باقة موقوفة لمزرعة جديدة ويُحسب آخر يوم في شهر فبراير الكبيس على الخادم', async () => {
    const second = profile('other-farm');
    const provision = (plan, status) =>
      api('admin/tenants', admin, { ...second, ...select(plan), start: today, end: '2099-12-31' }, status);
    await provision(retired, 409);
    assert.equal(await farm(second.tenant), undefined);
    monthly = await toggle(retired, true);
    await provision(revised, 409);
    await provision(monthly, 201);
    const result = await farm(second.tenant);
    checkPackage(result, monthly);
    assert.equal(result.start, today);
    assert.equal(result.end, '2028-02-29');
    const previous = await subscription();
    checkPackage(previous, current);
    assert.equal(previous.end, '2028-05-07');
    assert.deepEqual(
      previous.plans.find((p) => p.id === monthly.id),
      monthly,
    );
  });

  await t.test('يعرض الحساب المنتهي الباقات المتاحة فقط ولا يفتح طلب التجديد بيانات المزرعة', async () => {
    const expired = profile('expired-farm');
    await api('admin/tenants', admin, { ...expired, plan: 'custom', start: '2027-01-01', end: '2027-12-31' }, 201);
    const login = { email: expired.email, password: credentials.password };
    const locked = async () => (await api('login', '', login, 403)).expiredSubscription;
    const sub = await locked();
    assert.deepEqual(
      sub.plans.find((p) => p.id === monthly.id),
      monthly,
    );
    const request = (plan, status) =>
      api('expired-renewal', '', { ...login, ...select(plan), version: sub.version }, status);
    const inactive = await toggle(monthly, false);
    await request(monthly, 409);
    await request(inactive, 409);
    assert.ok(!(await locked()).plans.some((p) => p.id === monthly.id));
    const annual = await save(
      {
        names: { ar: 'سنوية خاصة' },
        features: { ar: ['متابعة الإنتاج'] },
        price: '0.00',
        duration: 1,
        unit: 'year',
        active: true,
      },
      201,
    );
    assert.equal(annual.price, '0.00');
    const pending = await request(annual, 201);
    checkPackage(pending.renewal, annual);
    assert.equal(pending.subscriptionStatus, 'expired');
    assert.equal((await locked()).renewal.status, 'pending');
    const adminView = await farm(expired.tenant);
    await update(adminView, { ...select(annual), requestId: pending.renewal.id, renew: true });
    const cookie = await api('login', '', login);
    const active = await api('subscription', cookie);
    assert.equal(active.start, today);
    assert.equal(active.end, '2029-01-30');
    checkPackage(active, annual);
    await transact(initializeSubscriptions);
    assert.deepEqual(await api('subscription', cookie), active);
  });

  await t.test('تحتفظ الطلبات القديمة بخطتها دون نسبة سعر جديد إليها بعد تعديل الباقة الافتراضية', async () => {
    const legacy = 'other-farm';
    await transact(async (db) => {
      await db
        .prepare(
          `INSERT INTO renewal_requests
        (tenant_id, requested_by, requested_at, requested_plan) VALUES (?,?,?,?)`,
        )
        .run(legacy, credentials.username, new Date().toISOString(), 'monthly');
      await initializeSubscriptions(db);
    });
    const original = (await catalog()).find((plan) => plan.id === 'monthly');
    const updated = await save({ ...original, price: '99999999.99' });
    assert.equal(updated.price, '99999999.99');
    const previous = (await farm(legacy)).renewal;
    assert.equal(previous.plan, 'monthly');
    assert.equal(previous.package, undefined);
    const offer = (await subscription()).plans.find((plan) => plan.id === 'monthly');
    assert.equal(offer.price, updated.price);
    assert.equal(offer.version, updated.version);
    await api('renewal-request', owner, { version: (await subscription()).version, plan: 'monthly' }, 409);
  });
});
