import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import test from 'node:test';

// Each of the two PDF downloads may launch a separate Chromium process.
test('اشتراك مالك المزرعة وطلبات التجديد', { timeout: 90000 }, async (t) => {
  const transact = await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const { issueAdminSetup } = await import('../lib/admin-auth.mjs');
  const { initializeSubscriptions } = await import('../lib/subscriptions.mjs');
  const origin = 'http://localhost:3000';
  const adminEvents = 'admin/renewal-events';
  async function api(endpoint, cookie = '', body, expected = 200) {
    const response = await handle(
      new Request(origin + '/api/' + endpoint, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      await response.body.cancel();
      assert.fail('Unexpected stream for ' + endpoint);
    }
    const result = await response.json();
    assert.ok(
      [expected].flat().includes(response.status),
      endpoint + ' ' + response.status + ' ' + (result.error ?? ''),
    );
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const header = response.headers.get('set-cookie');
    if (header) return header.split(';')[0];
    return result;
  }

  // Cross midnight in Riyadh while the UTC date is unchanged. Include leap day.
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2028-02-21T23:59:59+03:00') });
  const multilineReason = 'أعد إرفاق المستند\n<b>दस्तावेज़</b> & "file" '.padEnd(500, 'س');
  const owner = { username: 'owner', password: 'Farm-owner-123' };
  const a = 'west-farm',
    b = 'east-farm';
  const period = { plan: 'custom', start: '2028-02-01', end: '2028-02-29' };
  const east = await api(
    'register',
    '',
    { ...owner, tenant: b, email: 'east@example.test', name: 'سعيد', farmName: 'مزرعة الشرق' },
    201,
  );
  const code = await transact(issueAdminSetup);
  const admin = await api('admin/setup', '', { username: 'platform', password: 'Platform-admin-123', code }, 201);
  await api(
    'admin/tenants',
    admin,
    { ...owner, tenant: a, email: 'west@example.test', name: 'علي', farmName: 'مزرعة الغرب', ...period },
    201,
  );
  const login = () => api('login', '', { tenant: a, ...owner });
  let west = await login();
  const read = (cookie) => api('subscription', cookie);
  const submit = (cookie, { version }, expected = 201) => api('renewal-request', cookie, { version }, expected);
  const overview = () => api('admin/tenants', admin);
  const farm = async (tenant) => (await overview()).tenants.find((row) => row.tenant === tenant);
  const pending = async () => (await api('admin/renewals', admin)).pending;
  const history = (cookie, query = '') => api('renewal-history' + query, cookie);
  const adminHistory = (query = '') => api('admin/renewal-history' + query, admin);
  const change = ({ tenant, version }, values, status) =>
    api('admin/subscription', admin, { tenant, version, cancelled: false, ...values }, status);
  const decline = ({ tenant, version }, requestId, status, reason) =>
    api('admin/decline', admin, { tenant, version, requestId, reason }, status);
  const markRead = (cookie, requestId, status) => api('renewal-read', cookie, { requestId }, status);
  async function notifications(s, cookie, endpoint = 'language-events') {
    const response = await handle(
      new Request(origin + '/api/' + endpoint, { headers: { Cookie: cookie }, signal: s.signal }),
    );
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/event-stream/);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.equal(response.headers.get('x-accel-buffering'), 'no');
    const reader = response.body.getReader();
    s.after(() => reader.cancel());
    const changed = 'data: changed\n\n';
    async function frame(expected) {
      const { done, value } = await reader.read();
      assert.equal(done, false);
      // No farm, user, session or request details travel in the event.
      assert.equal(new TextDecoder().decode(value), expected);
    }
    await frame(changed);
    return {
      notified: () => frame(endpoint === adminEvents ? changed : 'event: subscription\n' + changed),
      cancel: () => reader.cancel(),
      closed: async () => assert.equal((await reader.read()).done, true),
    };
  }

  await t.test('المالك وحده يطّلع على الاشتراك ويرسل الطلب والمدير وحده يراجعه', async () => {
    for (const cookie of ['', admin]) {
      await api('subscription', cookie, undefined, 401);
      await submit(cookie, { version: 1 }, 401);
      await markRead(cookie, 1, 401);
    }
    for (const role of ['accountant', 'warehouse', 'worker']) {
      const member = { username: role, password: 'Staff-only-123' };
      await api('users', west, { ...member, name: 'حسن', role }, 201);
      const session = await api('login', '', { ...member, tenant: a });
      await api('subscription', session, undefined, 403);
      await api('renewal-history', session, undefined, 403);
      for (const format of ['xlsx', 'pdf']) await api('renewal-history?format=' + format, session, undefined, 403);
      await submit(session, { version: 1 }, 403);
      await markRead(session, 1, 403);
      assert.ok(!Object.hasOwn(await api('state', session), 'subscription'));
    }
    await api('subscription?tenant=' + b, west, undefined, 401);
    await api('renewal-request', west, { tenant: b, version: 1 }, 401);
    await api('admin/renewals', west, undefined, 401);
    for (const cookie of ['', west, east]) await api(adminEvents, cookie, undefined, 401);
    await api('admin/decline', west, { tenant: a, version: 1, requestId: 1 }, 401);
    assert.deepEqual(await pending(), []);
  });

  await t.test('سجل التجديد فارغ في البداية ويتحقق من الصلاحية والمزرعة ومرشحات العرض', async () => {
    for (const cookie of ['', admin]) await api('renewal-history', cookie, undefined, 401);
    for (const cookie of ['', west, east]) await api('admin/renewal-history', cookie, undefined, 401);
    await api('renewal-history?tenant=' + b, west, undefined, 401);
    await api('renewal-history?tenant_id=' + a, east, undefined, 401);
    const empty = { rows: [], total: 0, page: 1, pageSize: 12 };
    assert.deepEqual(await history(west), empty);
    assert.deepEqual(await adminHistory('?tenant=&status='), empty);
    for (const format of ['xlsx', 'pdf']) {
      const endpoint = 'renewal-history?format=' + format;
      await api(endpoint, '', undefined, 401);
      await api(endpoint + '&tenant=' + b, west, undefined, 401);
      await api('admin/' + endpoint, west, undefined, 401);
      await api(endpoint, west, undefined, 400);
      await api('admin/' + endpoint, admin, undefined, 400);
    }
    for (const query of ['page=0', 'page=-1', 'page=1.5', 'page=abc', 'status=unknown']) {
      await api('renewal-history?' + query, west, undefined, 400);
      await api('admin/renewal-history?' + query, admin, undefined, 400);
    }
  });

  await t.test('يرفض السجل والتصدير التواريخ غير الصالحة والفترة المعكوسة وصيغ الملفات غير المدعومة', async () => {
    for (const query of [
      'from=2028-2-01',
      'to=2027-02-29',
      'from=1999-12-31',
      'to=2100-01-01',
      'from=2028-03-01&to=2028-02-29',
      'format=csv',
    ]) {
      await api('renewal-history?' + query, west, undefined, 400);
      await api('admin/renewal-history?' + query, admin, undefined, 400);
    }
  });

  await t.test(
    'يصل تنبيه الأيام السبعة إلى المالك عند منتصف الليل بتوقيت الرياض',
    { timeout: 8000 },
    async (s) => {
      const { notified } = await notifications(s, west);
      const before = await read(west);
      assert.equal(before.tenant, a);
      assert.equal(before.subscriptionStatus, 'active');
      assert.equal(before.renewal, null);
      assert.equal(before.decisionUnread, false);
      for (const [key, value] of Object.entries(period)) assert.equal(before[key], value);
      assert.equal(before.today, '2028-02-21');
      assert.equal(before.daysRemaining, 8);
      assert.equal(before.expiring, false);
      t.mock.timers.tick(20000);
      await notified();
      const warning = await read(west);
      assert.equal(warning.today, '2028-02-22');
      assert.equal(warning.daysRemaining, 7);
      assert.equal(warning.expiring, true);
      assert.deepEqual(await api('subscription?mode=live', west), warning);
      assert.deepEqual((await api('state', west)).subscription, warning);
    },
  );

  await t.test('لا تنبيه ولا تجديد لخطة بلا تاريخ انتهاء', async () => {
    await change(await farm(b), { plan: 'unlimited', start: '', end: '' });
    const unlimited = await read(east);
    assert.equal(unlimited.plan, 'unlimited');
    assert.equal(unlimited.daysRemaining, null);
    assert.equal(unlimited.expiring, false);
    await submit(east, unlimited, 400);
    await transact(initializeSubscriptions);
    assert.deepEqual(await read(east), unlimited);
    assert.deepEqual(await pending(), []);
  });

  await t.test('لا يتكرر الطلب المتزامن ولا تتغير المدة وتبقى حالة الطلب بعد تسجيل الدخول', async () => {
    const prior = await read(west);
    const send = () => submit(west, prior, [201, 409]);
    const results = await Promise.all([send(), send()]);
    assert.equal(results.filter((result) => result.error).length, 1);
    const current = await read(west);
    assert.deepEqual(
      results.find((result) => !result.error),
      current,
    );
    assert.ok(current.version > prior.version);
    assert.equal(current.end, prior.end);
    assert.equal(current.expiring, true);
    const request = current.renewal;
    assert.ok(Number.isInteger(request.id));
    assert.equal(request.status, 'pending');
    assert.equal(request.reason, null);
    assert.equal(current.decisionUnread, false);
    assert.equal(request.requestedBy, owner.username);
    assert.equal(Date.parse(request.requestedAt), Date.now());
    await submit(west, current, 409);
    await change(prior, { ...period, end: '2028-03-29' }, 409);
    await transact(initializeSubscriptions);
    assert.deepEqual(await read(await login()), current);
    assert.deepEqual((await farm(a)).renewal, request);
    assert.equal((await read(east)).renewal, null);
    assert.deepEqual(await pending(), [{ tenant: a, id: request.id }]);
    const log = (await overview()).activity.filter((entry) => entry.action === 'renewal-request');
    assert.equal(log.length, 1);
    assert.equal(log[0].tenant, a);
    assert.equal(log[0].actor, owner.username);
  });

  await t.test('يُشمل اليوم الأخير وتُعزل الطلبات حتى عند تطابق اسم المستخدم', async () => {
    await change(await farm(b), { ...period, end: '2028-02-22' });
    const lastDay = await read(east);
    assert.equal(lastDay.daysRemaining, 0);
    assert.equal(lastDay.expiring, true);
    const second = await submit(east, lastDay);
    const first = await read(west);
    assert.notEqual(first.renewal.id, second.renewal.id);
    assert.deepEqual(await pending(), [
      { tenant: b, id: second.renewal.id },
      { tenant: a, id: first.renewal.id },
    ]);
    await decline(second, first.renewal.id, 409);
    assert.deepEqual(await read(west), first);
    assert.deepEqual(await read(east), second);
  });

  await t.test('يرى المالك طلبات مزرعته فقط ويعرض المدير الطلبات المعلّقة من المزرعتين', async () => {
    const westRow = { tenant: a, ...(await read(west)).renewal };
    const eastRow = { tenant: b, ...(await read(east)).renewal };
    assert.deepEqual((await history(west, '?mode=live')).rows, [westRow]);
    assert.deepEqual((await history(east, '?status=pending')).rows, [eastRow]);
    const all = await adminHistory('?status=pending');
    assert.equal(all.total, 2);
    assert.deepEqual(
      all.rows,
      [eastRow, westRow].map((row) => ({ ...row, resolvedBy: null })),
    );
    assert.equal((await adminHistory('?tenant=' + b + '&status=declined')).total, 0);
    assert.deepEqual(
      (await pending()).map((request) => request.id),
      [eastRow.id, westRow.id],
    );
  });

  await t.test(
    'يرى المالك الرفض ويمكنه إعادة الطلب دون أن يؤثر قرار قديم في الطلب الجديد',
    { timeout: 8000 },
    async (s) => {
      const { notified } = await notifications(s, west);
      const first = await read(west);
      await decline(first, first.renewal.id);
      await notified();
      await decline(first, first.renewal.id, 409);
      const declined = await read(west);
      assert.ok(declined.version > first.version);
      assert.equal(declined.end, first.end);
      assert.equal(declined.renewal.status, 'declined');
      assert.equal(declined.renewal.reason, null);
      assert.equal(declined.decisionUnread, true);
      assert.equal(Date.parse(declined.renewal.resolvedAt), Date.now());
      assert.equal((await overview()).activity[0].action, 'decline');
      assert.equal((await read(east)).renewal.status, 'pending');
      const retry = await submit(west, declined);
      await notified();
      assert.equal(retry.decisionUnread, false);
      await markRead(west, first.renewal.id, 409);
      assert.notEqual(retry.renewal.id, first.renewal.id);
      await decline(retry, first.renewal.id, 409);
      assert.equal((await read(west)).renewal.status, 'pending');
    },
  );

  await t.test('يبقى الطلب عند الإيقاف وتتم الموافقة بتمديد المدة ثم يزول التنبيه', async () => {
    const current = await read(west);
    await api('admin/status', admin, { tenant: a, version: current.version, active: false });
    await api('subscription', west, undefined, 401);
    const paused = await farm(a);
    assert.deepEqual(paused.renewal, current.renewal);
    await api('admin/status', admin, { tenant: a, version: paused.version, active: true });
    west = await login();
    const extended = { ...period, plan: 'monthly', end: '2028-03-29', renew: true };
    await change(await farm(a), extended);
    const updated = await read(west);
    assert.equal(updated.renewal.id, current.renewal.id);
    assert.equal(updated.renewal.status, 'approved');
    assert.equal(updated.renewal.reason, null);
    assert.equal(updated.decisionUnread, true);
    assert.equal(Date.parse(updated.renewal.resolvedAt), Date.now());
    assert.equal(updated.end, extended.end);
    assert.equal(updated.expiring, false);
    assert.deepEqual(await pending(), [{ tenant: b, id: (await read(east)).renewal.id }]);
  });

  await t.test('يبقى الطلب معلّقًا عند رفض سبب غير صالح ويُقبل ترك السبب فارغًا', async () => {
    const request = await submit(west, await read(west));
    const id = request.renewal.id;
    await markRead(west, id, 409);
    for (const reason of ['س'.repeat(501), 10, ['نص'], { text: 'نص' }, 'a\u0000b'])
      await decline(request, id, 400, reason);
    assert.deepEqual(await read(west), request);
    await decline(request, id, 200, ' \n  ');
    const result = await read(west);
    assert.equal(result.renewal.status, 'declined');
    assert.equal(result.renewal.reason, null);
    assert.equal(result.decisionUnread, true);
  });

  await t.test(
    'يصل سبب الرفض فورًا للملاك مع استقلال قراءة القرار لكل حساب وعزل بيانات المزارع',
    { timeout: 8000 },
    async (s) => {
      const second = { username: 'second-owner', password: 'Other-owner-123' };
      await api('users', west, { ...second, name: 'عمر', role: 'owner' }, 201);
      const partner = await api('login', '', { tenant: a, ...second });
      const staff = await api('login', '', { tenant: a, username: 'accountant', password: 'Staff-only-123' });
      const otherSession = await login();
      const { notified } = await notifications(s, otherSession);
      const otherFarm = await read(east);
      const request = await submit(west, await read(west));
      await notified();
      const id = request.renewal.id;
      const reason = multilineReason;
      await decline(request, id, 200, '  ' + reason + '  ');
      await notified();
      const decision = await read(otherSession);
      assert.equal(decision.renewal.status, 'declined');
      assert.equal(decision.renewal.reason, reason);
      assert.equal(decision.decisionUnread, true);
      assert.deepEqual((await api('state', west)).subscription, decision);
      assert.deepEqual((await farm(a)).renewal, decision.renewal);
      assert.deepEqual(await read(partner), decision);
      await markRead(east, id, 409);
      await markRead(staff, id, 403);
      await api('renewal-read', east, { tenant: a, requestId: id }, 401);
      for (const cookie of [staff, east])
        assert.ok(!JSON.stringify(await api('state', cookie)).includes('أعد إرفاق المستند'));
      assert.deepEqual(await read(east), otherFarm);
      assert.equal((await read(west)).decisionUnread, true);
      const beforeRead = await history(west);
      assert.deepEqual(beforeRead.rows[0], { tenant: a, ...decision.renewal });
      assert.deepEqual(await history(partner), beforeRead);
      assert.deepEqual(await read(otherSession), decision);
      assert.ok(!JSON.stringify(await history(east)).includes('أعد إرفاق المستند'));
      assert.deepEqual(await markRead(west, id), { ok: true });
      await notified();
      assert.deepEqual(await markRead(otherSession, id), { ok: true });
      const seen = { ...decision, decisionUnread: false };
      assert.deepEqual(await read(otherSession), seen);
      await transact(initializeSubscriptions);
      assert.deepEqual(await read(await login()), seen);
      assert.deepEqual(await history(otherSession), beforeRead);
      assert.deepEqual(await read(partner), decision);
      assert.equal((await farm(a)).version, decision.version);
    },
  );

  await t.test(
    'التحويل إلى خطة غير محدودة يقبل الطلب وإلغاء الاشتراك يرفض الطلب المعلق',
    { timeout: 8000 },
    async (s) => {
      const { notified } = await notifications(s, admin, adminEvents);
      const ownerStream = await notifications(s, west);
      const previous = await read(west);
      const request = await submit(west, previous);
      await Promise.all([notified(), ownerStream.notified()]);
      assert.equal(request.renewal.reason, null);
      assert.equal(request.decisionUnread, false);
      await change(request, { plan: 'unlimited', start: '', end: '' });
      await Promise.all([notified(), ownerStream.notified()]);
      await markRead(west, previous.renewal.id, 409);
      const approved = await read(west);
      assert.equal(approved.renewal.status, 'approved');
      assert.equal(approved.renewal.reason, null);
      assert.equal(approved.decisionUnread, true);
      await markRead(west, request.renewal.id);
      await ownerStream.notified();
      assert.deepEqual(await read(west), { ...approved, decisionUnread: false });
      const reason = 'أُلغي الاشتراك بناءً على طلبكم.';
      const beforeCancel = await read(east);
      await change(beforeCancel, { cancelled: true, reason: 'س'.repeat(501) }, 400);
      assert.deepEqual(await read(east), beforeCancel);
      await change(beforeCancel, { cancelled: true, reason });
      await notified();
      assert.equal((await farm(b)).renewal.status, 'declined');
      assert.equal((await farm(b)).renewal.reason, reason);
      await api('subscription', east, undefined, 401);
      assert.deepEqual(await pending(), []);
    },
  );

  await t.test('تظل أسباب الرفض والقرارات السابقة بعد إعادة الطلب والتجديد وإلغاء الاشتراك', async () => {
    const ownerLog = await history(west);
    const approvals = await history(west, '?status=approved');
    const refusals = await history(west, '?status=declined');
    assert.equal(ownerLog.total, approvals.total + refusals.total);
    assert.equal(ownerLog.rows[0].status, 'approved');
    assert.equal(ownerLog.rows[0].reason, null);
    assert.equal(ownerLog.rows[1].status, 'declined');
    assert.equal(ownerLog.rows[1].reason, multilineReason);
    assert.ok(refusals.rows.some((row) => row.reason === null));
    for (const [status, result] of [
      ['approved', approvals],
      ['declined', refusals],
    ]) {
      assert.deepEqual(
        result.rows,
        ownerLog.rows.filter((row) => row.status === status),
      );
      const managed = await adminHistory('?tenant=' + a + '&status=' + status);
      assert.deepEqual(
        managed.rows,
        result.rows.map((row) => ({ ...row, resolvedBy: 'platform' })),
      );
    }
    const cancelled = await adminHistory('?tenant=' + b + '&status=declined');
    assert.equal(cancelled.total, 1);
    assert.equal(cancelled.rows[0].reason, 'أُلغي الاشتراك بناءً على طلبكم.');
    assert.equal(cancelled.rows[0].tenant, b);
    await api('renewal-history', east, undefined, 401);
  });

  await t.test(
    'يصل الطلب فورًا إلى تبويبات المدير وتُستعاد القائمة بعد انقطاع البث',
    { timeout: 8000 },
    async (s) => {
      await change(await farm(a), period);
      // The owner's browser need not have an open stream. Do not advance any
      // timer: the committed request itself must wake both admin tabs.
      const first = await notifications(s, admin, adminEvents);
      const second = await notifications(s, admin, adminEvents);
      const request = await submit(west, await read(west));
      await Promise.all([first.notified(), second.notified()]);
      assert.deepEqual(await pending(), [{ tenant: a, id: request.renewal.id }]);
      await second.cancel();
      await decline(request, request.renewal.id);
      await first.notified();
      assert.deepEqual(await pending(), []);
      await first.cancel();

      const retry = await submit(west, await read(west));
      const restored = await notifications(s, admin, adminEvents);
      assert.deepEqual(await pending(), [{ tenant: a, id: retry.renewal.id }]);
      await change(retry, { ...period, end: '2028-03-29', renew: true });
      await restored.notified();
      assert.deepEqual(await pending(), []);
    },
  );

  await t.test('سجل يتجاوز مئة طلب يعرض كل الصفوف مرة واحدة حتى عند تساوي التوقيت', async () => {
    const tenant = 'archive-farm';
    const archive = await api(
      'register',
      '',
      { ...owner, tenant, email: 'archive@example.test', name: 'فهد', farmName: 'مزرعة الوادي' },
      201,
    );
    const before = await adminHistory();
    const expected = [];
    // Seed only the isolated request table. History must not depend on the
    // latest request or on the 100-item administrative activity feed.
    const requestedAt = new Date(Date.now() - 60000).toISOString();
    const resolvedAt = new Date().toISOString();
    await transact(
      async (db) => {
        const insert = db.prepare(`INSERT INTO renewal_requests
        (tenant_id,requested_by,requested_at,status,resolved_at,resolved_by,decline_reason)
        VALUES(?,?,?,'declined',?,'platform',?) RETURNING id`);
        for (let index = 1; index <= 101; index++) {
          const reason = 'مراجعة ' + index;
          const { id } = await insert.get(tenant, owner.username, requestedAt, resolvedAt, reason);
          expected.unshift({
            tenant,
            id,
            requestedAt,
            requestedBy: owner.username,
            status: 'declined',
            resolvedAt,
            reason,
          });
        }
      },
      true,
      tenant,
    );
    assert.equal((await adminHistory()).total, before.total + expected.length);
    const rows = [];
    for (let page = 1; page <= 9; page++) {
      const query = '?status=declined&page=' + page;
      const result = await history(archive, query);
      assert.equal(result.total, 101);
      assert.equal(result.pageSize, 12);
      assert.equal(result.page, page);
      assert.equal(result.rows.length, page === 9 ? 5 : 12);
      rows.push(...result.rows);
      const managed = await adminHistory(query + '&tenant=' + tenant);
      assert.deepEqual(managed, {
        ...result,
        rows: result.rows.map((row) => ({ ...row, resolvedBy: 'platform' })),
      });
    }
    assert.deepEqual(rows, expected);
    assert.deepEqual(await history(archive, '?page=50'), await history(archive, '?page=9'));
    assert.equal((await adminHistory('?tenant=' + tenant + '&page=50')).page, 9);
    assert.equal((await history(archive, '?status=approved')).total, 0);
  });

  await t.test('فترة سجل التجديد وتصدير جميع المطابقات بصلاحيات الجلسة', async (s) => {
    const tenant = 'period-farm';
    const session = await api(
      'register',
      '',
      { ...owner, tenant, email: 'period@example.test', name: 'عمر', farmName: 'مزرعة النخيل' },
      201,
    );
    const day = 'from=2028-02-22&to=2028-02-22';
    // One millisecond on either side of both midnights in Riyadh. Decisions
    // are on a different day, and the same period has requests in other farms.
    const samples = [
      ['2028-02-21T20:59:59.999Z', 'قبل الفترة'],
      ['2028-02-21T21:00:00.000Z', '=1+1\nنص حرفي & कारण'],
      ...Array.from({ length: 11 }, (_, i) => ['2028-02-22T08:00:00.000Z', 'المستند ' + i]),
      ['2028-02-22T12:00:00.000Z', null],
      ['2028-02-22T20:59:59.999Z', 'آخر طلب في اليوم'],
      ['2028-02-22T21:00:00.000Z', 'بعد الفترة'],
    ];
    const expected = samples
      .slice(1, -1)
      .map(([, reason]) => reason)
      .filter(Boolean)
      .reverse();
    await transact(
      async (db) => {
        const insert = db.prepare(`INSERT INTO renewal_requests
        (tenant_id,requested_by,requested_at,status,resolved_at,resolved_by,decline_reason)
        VALUES(?,?,?,?,?,'platform',?)`);
        for (const [at, reason] of samples)
          await insert.run(
            tenant,
            owner.username,
            at,
            reason ? 'declined' : 'approved',
            '2028-02-22T21:10:00.000Z',
            reason,
          );
      },
      true,
      tenant,
    );

    const scopes = [
      { path: 'renewal-history?', cookie: session, managed: false },
      { path: 'admin/renewal-history?tenant=' + tenant + '&', cookie: admin, managed: true },
    ];
    const query = day + '&status=declined';
    await s.test('تاريخ التقديم بتوقيت الرياض شاملًا الحدين مع حالة الطلب والمزرعة والصفحة', async () => {
      assert.ok((await adminHistory('?' + query)).total > expected.length);
      for (const scope of scopes) {
        const get = (params) => api(scope.path + params, scope.cookie);
        assert.equal((await get('from=&to=')).total, samples.length);
        assert.equal((await get('from=2000-01-01&to=2099-12-31')).total, samples.length);
        assert.equal((await get('from=2028-02-22')).total, samples.length - 1);
        assert.equal((await get('to=2028-02-22')).total, samples.length - 1);
        assert.equal((await get('from=2028-02-29&to=2028-02-29')).total, 0);
        assert.equal((await get(day)).total, expected.length + 1);
        const first = await get(query);
        const second = await get(query + '&page=2');
        assert.equal(first.total, expected.length);
        assert.equal(second.page, 2);
        assert.deepEqual(
          [...first.rows, ...second.rows].map((row) => row.reason),
          expected,
        );
        await api(scope.path + 'from=2028-02-23&to=2028-02-22&format=xlsx', scope.cookie, undefined, 400);
        await api(scope.path + 'to=2028-02-30&format=pdf', scope.cookie, undefined, 400);
        await api(scope.path + query + '&format=csv', scope.cookie, undefined, 400);
      }
    });

    async function file(scope, format, language) {
      const endpoint = scope.path + query + '&page=2&format=' + format;
      const response = await handle(
        new Request(origin + '/api/' + endpoint, {
          headers: { Cookie: scope.cookie, 'X-Farm-Language': language },
        }),
      );
      assert.equal(response.status, 200, endpoint);
      assert.match(response.headers.get('cache-control'), /no-store/);
      const disposition = response.headers.get('content-disposition');
      assert.match(disposition, /^attachment;/i);
      assert.ok(disposition.includes('.' + format));
      const type =
        format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      assert.equal(response.headers.get('content-type').split(';')[0], type);
      return Buffer.from(await response.arrayBuffer());
    }

    await s.test('يصدّر Excel جميع الصفحات بتواريخ محلية وأسباب نصية دون كشف بيانات مزرعة أخرى', async () => {
      const { default: ExcelJS } = await import('exceljs');
      for (const scope of scopes) {
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(await file(scope, 'xlsx', scope.managed ? 'en' : 'ar'));
        const sheet = workbook.worksheets[0];
        assert.equal(sheet.getCell('A2').font.name, 'IBM Plex Sans Arabic');
        assert.equal(sheet.views[0].rightToLeft, !scope.managed);
        const rows = sheet.getSheetValues().filter((row) => row.includes(owner.username));
        assert.equal(rows.length, expected.length);
        assert.deepEqual(
          rows.map((row) => row.find((cell) => expected.includes(cell))),
          expected,
        );
        for (const row of rows) {
          assert.ok(row.includes(scope.managed ? 'Declined' : 'مرفوض'));
          assert.equal(row.includes('platform'), scope.managed);
          assert.equal(row.includes(tenant), scope.managed);
        }
        const latest = rows[0].find((value) => value instanceof Date);
        assert.equal(latest.toISOString().slice(0, 19), '2028-02-22T23:59:59');
        const dates = rows.at(-1).filter((value) => value instanceof Date);
        assert.deepEqual(
          dates.map((date) => date.toISOString()),
          ['2028-02-22T00:00:00.000Z', '2028-02-23T00:10:00.000Z'],
        );
      }
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(await file({ path: 'admin/renewal-history?', cookie: admin }, 'xlsx', 'hi'));
      const rows = workbook.worksheets[0].getSheetValues().filter((row) => row.includes('platform'));
      assert.equal(rows.length, (await adminHistory('?' + query)).total);
      assert.ok(rows.every((row) => row.includes('अस्वीकृत')));
      assert.ok(rows.some((row) => row.includes(a) && row.includes(multilineReason)));
      assert.ok(rows.some((row) => row.includes(b)));
      assert.equal(rows.filter((row) => row.includes(tenant)).length, expected.length);
    });

    await s.test('يصدّر المالك والمدير ملفات PDF قابلة للتنزيل', async (check) => {
      const { chromiumPath } = await import('../lib/renewal-export.mjs');
      if (!(await chromiumPath())) return check.skip('Chromium غير مثبّت');
      for (const scope of scopes) {
        const pdf = await file(scope, 'pdf', scope.managed ? 'hi' : 'ar');
        assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
        assert.ok(pdf.includes('IBMPlexSansArabic'));
        assert.match(pdf.subarray(-32).toString(), /%%EOF\s*$/);
      }
    });
  });

  await t.test('لا تصل طلبات جديدة إلى جلسة مدير سجّلت الخروج', { timeout: 8000 }, async (s) => {
    const stream = await notifications(s, admin, adminEvents);
    await api('admin/logout', admin, {});
    await api(adminEvents, admin, undefined, 401);
    await submit(west, await read(west));
    await stream.closed();
  });
});
