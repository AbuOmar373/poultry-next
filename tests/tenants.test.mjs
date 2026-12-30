import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import test from 'node:test';

test('عزل المزارع في قاعدة بيانات مشتركة', { timeout: 30000 }, async (t) => {
  const transact = await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function request(as, endpoint, body, status = 200, { tenant = as?.tenant, lang } = {}) {
    const response = await handle(
      new Request(origin + '/api/' + endpoint, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Cookie: as?.cookie ?? '',
          Origin: origin,
          'Content-Type': 'application/json',
          ...(tenant ? { 'X-Farm-Tenant': tenant } : {}),
          ...(lang ? { 'X-Farm-Language': lang } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      await response.body.cancel();
      assert.fail('Unexpected stream for ' + endpoint);
    }
    const data = await response.json();
    assert.equal(response.status, status, endpoint + ' ' + (data.error ?? ''));
    if (response.ok && ['register', 'login', 'password'].includes(endpoint)) {
      const cookie = response.headers.get('set-cookie').split(';')[0];
      assert.match(cookie, /^farm_session=[\w-]{43}$/);
      assert.equal(data.user.tenant, body.tenant ?? as.tenant);
      return { ...data.user, cookie };
    }
    return data;
  }
  const owner = { username: 'owner', password: 'Temporary-owner-123' };
  const staff = { username: 'staff', password: 'Temporary-staff-123' };
  const first = {
    ...owner,
    tenant: 'farm-one',
    email: 'one@example.test',
    name: 'عادل',
    farmName: 'مزرعة النخيل',
  };
  const second = {
    ...owner,
    tenant: 'farm-two',
    email: 'two@example.test',
    name: 'أمل',
    farmName: 'مزرعة السلام',
  };
  const login = (tenant, account, status) => request(null, 'login', { tenant, ...account }, status);
  const state = (as, lang) => request(as, 'state', undefined, 200, { lang });
  const users = async (as) => (await request(as, 'users')).users;
  const row = async (as, kind, key) =>
    (await request(as, 'translations')).rows.find((r) => r.kind === kind && r.key === key);
  const edit = (as, { kind, key, field, version }, values, status) =>
    request(as, 'translations', { kind, key, field, version, values }, status);

  await t.test('التحقق من رمز المزرعة والتراجع عن تسجيل لم يكتمل', async () => {
    for (const tenant of [undefined, '', 'ab', 'a'.repeat(41), 'bad/code', '-abc', 'MAIN'])
      await request(null, 'register', { ...first, tenant }, 400);
    await request(null, 'register', { ...first, farmName: ' ' }, 400);
    // The tenant row is created before the owner. Invalid credentials must release its code.
    await request(null, 'register', { ...first, password: 'short' }, 400);
    await login(first.tenant, owner, 400);
    const registered = await transact((db) => db.prepare('SELECT id FROM tenants').all(), false);
    assert.deepEqual(registered, []);
  });
  const a = await request(null, 'register', first, 201);
  const b = await request(null, 'register', second, 201);
  await request(null, 'register', { ...second, email: 'unused@example.test', tenant: 'FARM-ONE' }, 400);
  assert.notEqual(a.cookie, b.cookie);
  const again = await login(a.tenant, owner);
  await login('missing-farm', owner, 400);
  await login('main', owner, 400);
  if (process.env.FARM_TEST_POSTGRES) {
    await t.test('لا يحجب انتظار الكتابة في مزرعة حفظ بيانات مزرعة أخرى', async () => {
      // Hold a transaction in farm A until B has completed a write.
      await transact(
        async () => {
          let timer;
          try {
            const timeout = new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error('Blocked by another farm')), 4000);
            });
            await Promise.race([request(b, 'language', { language: 'ar' }), timeout]);
          } finally {
            clearTimeout(timer);
          }
        },
        true,
        a.tenant,
      );
    });
  }

  await t.test('تبدأ المزرعة في الوضعين بالبنك والصندوق وثمانية أصناف و14 بند تكلفة بلا عمليات أو أرصدة', async () => {
    const starterItems = [
      ['F01', 'علف بادئ', 'feed', 'كجم'],
      ['F02', 'علف نامي', 'feed', 'كجم'],
      ['F03', 'علف بياض', 'feed', 'كجم'],
      ['L01', 'فرشة', 'other', 'كجم'],
      ['M01', 'مستلزم بيطري', 'medicine', 'عبوة'],
      ['P01', 'أطباق بيض فارغة', 'packing', 'طبق'],
      ['POULTRY-EGGS', 'بيض من إنتاج القطيع', 'other', 'حبة'],
      ['POULTRY-MANURE', 'سماد', 'other', 'كجم'],
    ];
    const labels = ({ code, name, group, unit }) => [code, name, group, unit];
    for (const [as, farm] of [
      [a, first],
      [b, second],
    ]) {
      assert.equal(as.role, 'owner');
      assert.equal((await request(as, 'session')).user.tenant, farm.tenant);
      assert.deepEqual(
        (await users(as)).map((u) => u.name),
        [farm.name],
      );
      const live = await request(as, 'state', undefined, 200, { tenant: null });
      assert.equal(live.mode, 'live');
      assert.equal(live.name, farm.farmName);
      for (const initial of [live, await request(as, 'state?mode=demo')]) {
        assert.deepEqual(
          initial.barns.map((x) => x.code),
          ['H01'],
        );
        assert.deepEqual(
          initial.locations.map((x) => x.code),
          ['MAIN'],
        );
        assert.deepEqual(initial.chartOfAccounts.filter(row => row.cash).map(
          ({ code, number, name, accountType }) => [code, number, name, accountType],
        ), [['111', '111', 'البنك', 'Bank'], ['1001', '1001', 'الصندوق', 'Cash']]);
        assert.equal(initial.accountingSettings.cashAccount, '111');
        assert.equal(initial.balances['111'], 0);
        assert.equal(initial.balances['1001'], 0);
        assert.equal(initial.trialTotal, 0);
        assert.equal(initial.closedThrough, '');
        assert.ok(Object.values(initial.balances).every((value) => value === 0));
        assert.deepEqual(initial.items.map(labels), starterItems);
        assert.deepEqual(initial.inventory.map(labels), starterItems);
        assert.deepEqual(initial.costItems.map(item => item.id), [
          'chicks', 'transport', 'feed', 'medicine', 'packing', 'other', 'wages',
          'electricity', 'water', 'veterinary', 'maintenance', 'services', 'depreciation', 'flockLoad',
        ]);
        assert.equal(new Set(initial.costItems.map(item => item.code)).size, 14);
        assert.ok(initial.costItems.every(item => item.active && item.builtIn));
        for (const item of initial.items) {
          assert.equal(item.used, false);
          assert.ok(!item.disabled && initial.units.some((unit) => unit.code === item.unitCode && unit.enabled));
        }
        for (const { qty, value, locations } of initial.inventory) {
          assert.equal(qty, 0);
          assert.equal(value, 0);
          assert.deepEqual(locations, { MAIN: 0 });
        }
        for (const key of ['events', 'flocks', 'costCards', 'journal', 'assets', 'invoices'])
          assert.deepEqual(initial[key], []);
      }
    }
    assert.equal((await state(again, 'en')).name, 'Al Nakheel Farm');
    assert.equal((await state(b, 'en')).name, 'Al Salam Farm');
  });

  await t.test('تعديل صنف مبدئي يخص المزرعة والوضع المحددين فقط', async () => {
    const feed = (data) => data.items.find((item) => item.code === 'F01');
    const original = feed(await state(a));
    await request(a, 'master', {
      kind: 'item',
      originalCode: original.code,
      value: { ...original, name: 'علف بادئ خاص' },
    });
    assert.equal(feed(await state(again)).name, 'علف بادئ خاص');
    assert.equal(feed(await request(a, 'state?mode=demo')).name, 'علف بادئ');
    assert.equal(feed(await state(b)).name, 'علف بادئ');
    assert.equal(feed(await state(b, 'en')).name, 'Starter feed');
    assert.equal(feed(await state(b, 'hi')).name, 'स्टार्टर दाना');
  });

  await t.test('لا يبدّل طلب أو تبويب قديم المستأجر المرتبط بملف الجلسة', async () => {
    await request(null, 'state?tenant=' + a.tenant, undefined, 401);
    for (const endpoint of ['session', 'users', 'backup', 'state'])
      await request(a, endpoint, undefined, 401, { tenant: b.tenant });
    await request(a, 'language-events?tenant=' + b.tenant, undefined, 401);
    await request(a, 'translations?tenant_id=' + b.tenant, undefined, 401);
    for (const key of ['tenant', 'tenant_id', 'tenantId'])
      await request(a, 'language', { [key]: b.tenant, language: 'hi' }, 401);
    await request(a, 'logout', {}, 401, { tenant: b.tenant });
    for (const as of [a, b]) assert.equal((await request(as, 'session')).user.language, 'ar');
  });

  const wages = (await state(b)).costItems.find(item => item.id === 'wages');
  await request(b, 'master', { kind: 'costItem', originalCode: wages.code, value: { ...wages, active: false } });
  const existingCostItems = (await state(b)).costItems;
  assert.equal(existingCostItems.find(item => item.id === 'wages').active, false);
  assert.ok((await request(b, 'state?mode=demo')).costItems.every(item => item.active));
  assert.ok((await state(a)).costItems.every(item => item.active));
  await request(a, 'users', { ...staff, name: 'سعيد', role: 'worker', language: 'ar' }, 201);
  await request(b, 'users', { ...staff, name: 'علي', role: 'accountant', language: 'en' }, 201);
  const worker = await login(a.tenant, staff);
  const accountant = await login(b.tenant, staff);
  await t.test('تظل الأدوار مستقلة لنفس اسم المستخدم وكلمة المرور', async () => {
    assert.deepEqual([worker.role, worker.language], ['worker', 'ar']);
    assert.deepEqual([accountant.role, accountant.language], ['accountant', 'en']);
    assert.deepEqual(
      (await users(a)).map((u) => u.name),
      ['عادل', 'سعيد'],
    );
    assert.deepEqual(
      (await users(b)).map((u) => u.name),
      ['أمل', 'علي'],
    );
    const staffState = await state(worker);
    assert.equal(staffState.journal, undefined);
    assert.equal(staffState.costItems, undefined);
    const accountantState = await state(accountant, 'ar');
    assert.deepEqual(accountantState.journal, []);
    assert.deepEqual(accountantState.costItems, existingCostItems);
    for (const endpoint of ['users', 'translations', 'backup', 'audit'])
      await request(worker, endpoint, undefined, 403);
    await request(accountant, 'backup', undefined, 403);
  });

  await t.test(
    'تبقى ترجمات السجلات وإشعارات اللغات داخل المزرعة حتى عند تطابق البيانات',
    { timeout: 10000 },
    async (s) => {
      async function subscribe(as) {
        const controller = new AbortController();
        const response = await handle(
          new Request(origin + '/api/language-events?tenant=' + as.tenant, {
            headers: { Cookie: as.cookie },
            signal: controller.signal,
          }),
        );
        assert.equal(response.status, 200);
        const reader = response.body.getReader();
        s.after(() => reader.cancel());
        async function expect(frame) {
          const next = await reader.read();
          assert.equal(next.done, false);
          assert.equal(new TextDecoder().decode(next.value), frame);
        }
        await expect('data: changed\n\n');
        return {
          expect,
          async finish() {
            controller.abort();
            assert.equal((await reader.read()).done, true);
          },
        };
      }
      const [ownerA, staffA, ownerB, staffB] = await Promise.all([a, worker, b, accountant].map(subscribe));
      const barnA = await row(a, 'barn', 'H01');
      const barnB = await row(b, 'barn', 'H01');
      assert.deepEqual(barnA.translations, barnB.translations);
      assert.notEqual(barnA.version, barnB.version);
      await edit(b, barnA, { en: 'Stale' }, 409);
      await request(a, 'user-language', { username: staff.username, language: 'hi' });
      await ownerA.expect('event: user-languages\ndata: changed\n\n');
      await staffA.expect('data: changed\n\n');
      // Distinct frames expose any unrelated notifications queued for the other farm.
      await edit(b, barnB, { en: 'Second farm shed' });
      for (const stream of [ownerB, staffB]) await stream.expect('event: translations\ndata: live\n\n');
      await edit(a, await row(a, 'user', 'staff'), { hi: 'पहले खेत का कर्मचारी' });
      for (const stream of [ownerA, staffA]) await stream.expect('event: translations\ndata: global\n\n');
      await Promise.all([ownerA, staffA, ownerB, staffB].map((stream) => stream.finish()));
      assert.deepEqual(await row(a, 'barn', 'H01'), barnA);
      assert.equal((await state(worker)).userName, 'पहले खेत का कर्मचारी');
      assert.equal((await state(accountant)).userName, 'Ali');
      assert.equal((await state(accountant)).barns[0].name, 'Second farm shed');
      assert.equal((await request(accountant, 'session')).user.language, 'en');
    },
  );

  await t.test('استقلال الرموز والمراجع وإقفال الفترات والتدقيق وملفات التصدير', async () => {
    const master = (as, code, name, status = 201) =>
      request(as, 'master', { kind: 'barn', value: { code, name } }, status);
    await master(a, 'B02', 'الحظيرة الشمالية');
    await master(b, 'B02', 'الحظيرة الجنوبية');
    await master(a, 'B02', 'الحظيرة الغربية', 400);
    await master(a, 'PRIVATE', 'الحظيرة الغربية');
    assert.equal(await row(b, 'barn', 'PRIVATE'), undefined);
    await request(b, 'input-text', { kind: 'barn', key: 'PRIVATE', fields: { name: 'wrong farm' } }, 400);
    const date = '2025-01-01';
    for (const [as, farm] of [
      [a, first],
      [b, second],
    ])
      await request(as, 'settings', { start: date, name: farm.farmName });
    const capital = (amount, note) => ({ event: { ref: 'CAP', type: 'capital', amount, date, note } });
    const one = capital('10', 'توصيل'),
      two = capital('20', 'توصيل صباحي');
    await request(a, 'event', one, 201);
    assert.equal((await request(a, 'event', one, 201)).alreadySaved, true);
    await request(a, 'event', two, 400);
    await request(a, 'close', { month: '2025-01', confirmed: true });
    await request(b, 'event', two, 201);
    await request(a, 'void', { ref: 'CAP', reason: 'locked' }, 403);
    assert.equal((await state(a)).report.cash, 1000);
    assert.equal((await state(b)).report.cash, 2000);
    assert.equal((await state(b)).closedThrough, '');
    await request(b, 'void', { ref: 'CAP', reason: 'ONLY-FARM-TWO' });
    assert.equal((await state(b)).report.cash, 0);
    const backupA = await request(a, 'backup'),
      backupB = await request(b, 'backup');
    for (const [as, backup, entry, translation, voided] of [
      [a, backupA, one, 'North barn', false],
      [b, backupB, two, 'South barn', true],
    ]) {
      assert.equal(backup.tenant, as.tenant);
      assert.equal(backup.dataset.events.length, 1);
      assert.equal(backup.dataset.events[0].amount, entry.event.amount);
      assert.equal(backup.dataset.events[0].voided, voided);
      assert.deepEqual(
        backup.inputTexts.filter((x) => x.record_key === 'B02' && x.language === 'en').map((x) => x.value),
        [translation],
      );
      assert.deepEqual((await request(as, 'state?mode=demo')).events, []);
    }
    assert.doesNotMatch(JSON.stringify(backupA), /ONLY-FARM-TWO|Second farm shed/);
    assert.doesNotMatch(JSON.stringify(backupB), /PRIVATE|North barn/);
    assert.match(JSON.stringify((await request(a, 'audit')).audit), /PRIVATE/);
    assert.doesNotMatch(JSON.stringify((await request(b, 'audit')).audit), /PRIVATE/);
    assert.match(JSON.stringify(backupB.audit), /ONLY-FARM-TWO/);
  });

  await t.test('تعطيل مستخدم وتغيير كلمة مرور المالك لا يبطل جلسات المزرعة الأخرى', async () => {
    await request(a, 'user-status', { username: staff.username, active: false });
    await request(worker, 'state', undefined, 401);
    await login(a.tenant, staff, 400);
    assert.equal((await request(accountant, 'session')).user.tenant, b.tenant);
    await login(b.tenant, staff);
    const replacement = await request(a, 'password', {
      current: owner.password,
      password: 'Temporary-replacement-123',
    });
    for (const old of [a, again]) await request(old, 'state', undefined, 401);
    await login(a.tenant, owner, 400);
    await login(b.tenant, owner);
    assert.equal((await state(replacement)).name, first.farmName);
    assert.equal((await state(b)).name, second.farmName);
  });
});
