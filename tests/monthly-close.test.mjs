import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { loadReferenceFarm } from './fixtures/reference-farm.mjs';
import { chromiumPath } from '../lib/renewal-export.mjs';

const month = '2026-01';
const close = { month, confirmed: true };
const history = 'monthly-reports?month=' + month;
const preview = 'monthly-report?month=' + month;
const first = preview + '&version=1';
const download = 'monthly-report/pdf?month=' + month + '&version=1';
const retry = { month, version: 1 };

// Monetary amounts in halalas, material quantities in thousandths of the unit.
function checkJanuary({ snapshot, html }) {
  const { summary, cash, flocks, materials, assets, trial } = snapshot;
  assert.partialDeepStrictEqual(snapshot, {
    schemaVersion: 1, month, start: '2026-01-01', end: '2026-01-31', currency: 'SAR',
  });
  assert.partialDeepStrictEqual(summary, {
    phase: 'تربية', birds: 980, produced: 0, sales: 0, unitCost: null, trayCost: null, eggValue: 0,
    cash: 8440000, stockValue: 357000, receivables: 0, suppliers: 0, wagesDue: 0,
    rearingCost: 1304855, productionCost: 0, result: 0, netAssets: 30000000,
    equity: 30000000, liabilities: 0, trialTotal: 30101855,
  });
  assert.equal(flocks.length, 1);
  assert.partialDeepStrictEqual(flocks[0], {
    flock: 'F001', barn: 'H01', initialCount: 1000, openingBirds: 0, received: 1000,
    mortality: 20, disposed: 0, birds: 980, unitCost: null, trayCost: null,
    rearing: {
      opening: 0, additions: 1304855, transferred: 0, closing: 1304855,
      parts: { chicks: 850000, feed: 143000, medicine: 40000, wages: 120000, services: 50000, depreciation: 101855 },
    },
  });
  assert.partialDeepStrictEqual(materials.find(i => i.code === 'F01'),
    { name: 'علف بادئ', unit: 'كجم', purchased: 2000000, consumed: 650000, qty: 1350000, value: 297000 });
  assert.partialDeepStrictEqual(materials.find(i => i.code === 'M01'),
    { name: 'مستلزم بيطري', unit: 'عبوة', purchased: 50000, consumed: 20000, qty: 30000, value: 60000 });
  assert.partialDeepStrictEqual(cash, { opening: 0, receipts: 30000000, payments: 21560000, closing: 8440000 });
  assert.equal(cash.opening + cash.receipts - cash.payments, summary.cash);
  assert.deepEqual(Object.fromEntries(assets.map(a => [a.code, a.cost])), { A001: 5000000, A002: 12000000, A003: 3000000 });
  const sum = (records, field) => records.reduce((total, row) => total + row[field], 0);
  assert.equal(sum(assets, 'depreciation'), 101855);
  assert.equal(sum(assets, 'accumulated'), 101855);
  assert.equal(sum(assets, 'net'), 19898145);
  assert.equal(sum(assets, 'net') + sum(materials, 'value') + summary.cash + flocks[0].rearing.closing, summary.netAssets);
  assert.equal(sum(trial, 'debit'), summary.trialTotal);
  assert.equal(sum(trial, 'credit'), summary.trialTotal);
  assert.match(html, /لم يبدأ الإنتاج/);
  assert.match(html, /غير منطبقة/);
  assert.match(html, /13,048\.55/);
  assert.match(html, /3,570\.00/);
}

async function withoutChromium(work) {
  const previous = process.env.FARM_CHROMIUM_PATH;
  process.env.FARM_CHROMIUM_PATH = '/missing-chromium-for-monthly-report-test';
  try {
    return await work();
  } finally {
    if (previous === undefined) delete process.env.FARM_CHROMIUM_PATH;
    else process.env.FARM_CHROMIUM_PATH = previous;
  }
}

test('تقارير الإقفال الشهري من الحركات التجريبية المعزولة', { timeout: 120000 }, async t => {
  const transact = await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const chromium = await chromiumPath();
  async function api(cookie, endpoint, body, expected = 200, mode = 'live') {
    const url = new URL('/api/' + endpoint, origin);
    url.searchParams.set('mode', mode);
    const response = await handle(new Request(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }));
    assert.match(response.headers.get('cache-control'), /no-store/);
    if (response.headers.get('content-type')?.startsWith('application/pdf')) {
      assert.equal(response.status, expected);
      const { searchParams } = url;
      assert.equal(response.headers.get('content-disposition'),
        `attachment; filename="bayyad-${searchParams.get('month')}-v${searchParams.get('version')}.pdf"`);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
      return bytes;
    }
    const data = await response.json();
    assert.ok([expected].flat().includes(response.status), endpoint + ' ' + response.status + ' ' + (data.error ?? ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? data;
  }
  const password = 'Temporary-owner-123';
  const owner = await api('', 'setup', { username: 'owner', name: 'مالك', password }, 201);
  await loadReferenceFarm();
  const other = await api('', 'register', {
    tenant: 'other-farm', email: 'other@example.test', username: 'owner', password,
    name: 'مالك', farmName: 'مزرعة أخرى',
  }, 201);
  async function staff(role) {
    await api(owner, 'users', { username: role, password, name: role, role }, 201);
    return api('', 'login', { tenant: 'main', username: role, password });
  }
  const accountant = await staff('accountant'), worker = await staff('worker');
  const versions = async () => (await api(owner, history)).reports;
  const audit = async () => (await api(owner, 'audit')).audit.filter(a => a.action === 'close');
  const state = () => api(owner, 'state?month=' + month);

  await t.test('معاينة المزرعة كلها دون حفظ أو احتساب المستند الملغى', async () => {
    await api(owner, 'event', {
      event: { type: 'mortality', ref: 'DUP', flock: 'F001', date: '2026-01-30', count: 20, note: 'نفوق مكرر' },
    }, 201);
    await api(owner, 'void', { ref: 'DUP', reason: 'تكرار التسجيل' });
    const draft = await api(accountant, preview + '&flock=UNKNOWN');
    checkJanuary(draft);
    assert.equal(draft.report, null);
    assert.match(draft.html, /مسودة/);
    assert.deepEqual(await versions(), []);
    await api(owner, 'monthly-report/reconstruct', { month }, 400);
    await api(owner, 'close', { month }, 400);
  });

  await t.test('فشل حفظ الشهر الثاني يلغي اللقطة الأولى والإقفال وسجل الاعتماد معًا', async () => {
    // Both engines must fail on the second insert, after one successful write.
    await transact(db => db.exec('CREATE UNIQUE INDEX fail_second_report ON monthly_reports(tenant_id,mode)'));
    try {
      await api(owner, 'close', { ...close, month: '2026-02' }, 500);
      assert.equal((await state()).closedThrough, '');
      assert.deepEqual(await versions(), []);
      assert.deepEqual((await api(owner, 'monthly-reports?month=2026-02')).reports, []);
      assert.deepEqual(await audit(), []);
    } finally {
      await transact(db => db.exec('DROP INDEX fail_second_report'));
    }
  });

  let original, pdf;
  await t.test('إقفال متزامن وإعادة طلب دون تكرار مع تعذر توليد الملف', async () => {
    const results = await withoutChromium(() => Promise.all([api(owner, 'close', close), api(owner, 'close', close)]));
    for (const result of results) {
      assert.equal(result.closedThrough, '2026-01-31');
      assert.equal(result.report.version, 1);
      assert.equal(result.report.createdAt, results[0].report.createdAt);
    }
    const reports = await versions();
    assert.equal(reports.length, 1);
    assert.partialDeepStrictEqual(reports[0], {
      month, version: 1, previousVersion: null, status: 'current', closedBy: 'owner',
      reconstructed: false, pdfStatus: 'failed',
    });
    assert.ok(Number.isFinite(Date.parse(reports[0].closedAt)));
    assert.deepEqual((await api(owner, 'close', close)).report, reports[0]);
    assert.equal((await audit()).length, 1);
    const stored = await api(accountant, first);
    checkJanuary(stored);
    original = stored.snapshot;
    assert.equal(original.createdAt, reports[0].createdAt);
    assert.equal(original.closedAt, reports[0].closedAt);
    await api(owner, preview, undefined, 400);
    await api(owner, download, undefined, 400);
    await api(owner, 'void', { ref: 'FL-001', reason: 'تعديل بعد الإقفال' }, 403);
  });

  await t.test('تغيير اسم الصنف والمزرعة وتمويل شهر لاحق لا يغير اللقطة المحفوظة', async () => {
    const feed = (await state()).items.find(i => i.code === 'F01');
    await api(owner, 'master', { kind: 'item', originalCode: feed.code, value: { ...feed, name: 'علف معدل' } });
    await api(owner, 'settings', { start: '2026-01-01', name: 'مزرعة معدلة' });
    await api(owner, 'event', { event: { type: 'capital', ref: 'FEB', amount: '25', date: '2026-02-05' } }, 201);
    await api(owner, 'input-text', { kind: 'barn', key: 'H01', fields: { name: 'الحظيرة الجديدة' } });
    assert.equal((await state()).name, 'مزرعة معدلة');
    assert.deepEqual((await api(owner, first)).snapshot, original);
  });

  await t.test('إعادة المحاولة من الإصدار نفسه وتنزيل ملف ثابت', { skip: !chromium }, async () => {
    const { report } = await api(accountant, 'monthly-report/retry', retry);
    assert.equal(report.pdfStatus, 'ready');
    assert.deepEqual(await versions(), [report]);
    assert.deepEqual((await api(owner, first)).snapshot, original);
    pdf = await api(accountant, download);
    assert.ok(Buffer.isBuffer(pdf));
    assert.deepEqual(await withoutChromium(() => api(owner, download)), pdf);
  });

  await t.test('إعادة الفتح وإعادة الاعتماد تحفظان النسخة والملف السابقين', async () => {
    const reason = 'تصحيح تمويل المالك';
    await api(accountant, 'reopen', { reason }, 403);
    await api(owner, 'reopen', { reason: '' }, 400);
    await api(owner, 'reopen', { reason });
    assert.equal((await versions())[0].status, 'reopened');
    assert.deepEqual((await api(owner, first)).snapshot, original);
    if (pdf) assert.deepEqual(await api(owner, download), pdf);
    await api(owner, 'close', { ...close, previousVersion: null }, 400);
    await api(owner, 'event', { event: { type: 'capital', ref: 'FIX', amount: '5', date: '2026-01-31' } }, 201);
    const { report } = await api(accountant, 'close', { ...close, previousVersion: 1 });
    assert.partialDeepStrictEqual(report, { version: 2, status: 'current', previousVersion: 1, closedBy: 'accountant' });
    assert.deepEqual((await versions()).map(r => [r.version, r.status]), [[2, 'current'], [1, 'superseded']]);
    const updated = await api(accountant, preview + '&version=2');
    assert.equal(updated.snapshot.summary.cash, original.summary.cash + 500);
    assert.equal(updated.snapshot.farm, 'مزرعة معدلة');
    assert.equal(updated.snapshot.flocks[0].barnName, 'الحظيرة الجديدة');
    assert.equal(updated.snapshot.materials.find(i => i.code === 'F01').name, 'علف معدل');
    await api(owner, 'reopen', { reason, closedThrough: '2026-01-31', closedVersion: 1 }, 400);
    assert.equal((await versions())[0].status, 'current');
    assert.match(updated.html, /تصحيح تمويل المالك/);
    assert.deepEqual((await api(accountant, first)).snapshot, original);
    if (pdf) {
      assert.deepEqual(await api(owner, download), pdf);
      assert.notDeepEqual(await api(owner, download.replace('version=1', 'version=2')), pdf);
    }
  });

  await t.test('عزل الأرشيف والملفات والعمليات بحسب المزرعة والوضع والدور الحالي', async () => {
    assert.equal((await api(worker, 'state?month=' + month)).monthlyReports, undefined);
    assert.deepEqual((await api(other, history)).reports, []);
    await api(owner, history, undefined, 400, 'demo');
    for (const endpoint of [history, preview, first, download]) {
      await api('', endpoint, undefined, 401);
      await api(worker, endpoint, undefined, 403);
    }
    for (const [endpoint, body] of [
      ['monthly-report/retry', retry], ['monthly-report/reconstruct', { month }], ['close', close], ['reopen', { reason: 'طلب' }],
    ]) await api(worker, endpoint, body, 403);
    for (const [as, mode] of [[other, 'live'], [owner, 'demo']]) {
      for (const endpoint of [first, download]) await api(as, endpoint, undefined, [400, 403, 404], mode);
      await api(as, 'monthly-report/retry', retry, [400, 403, 404], mode);
    }
    await transact(db => db.prepare("UPDATE users SET role='warehouse' WHERE tenant_id='main' AND username='accountant'").run());
    for (const endpoint of [history, first, download]) await api(accountant, endpoint, undefined, 403);
  });

  await t.test('تكوين يناير المقفل سابقًا مرة واحدة من دون اختلاق واقعة إقفال أو تغيير الحركة', async () => {
    const historical = await api('', 'register', {
      tenant: 'prior-farm', email: 'prior@example.test', username: 'owner', password,
      name: 'مالك', farmName: 'المزرعة السابقة',
    }, 201);
    await loadReferenceFarm('prior-farm');
    await transact(async db => {
      await db.prepare("UPDATE datasets SET closed_through='2026-01-31' WHERE tenant_id='prior-farm' AND mode='live'").run();
      await db.prepare("DELETE FROM events WHERE tenant_id='prior-farm' AND date>'2026-01-31'").run();
    });
    const live = (path, body) => api(historical, path, body);
    // A later approval has a known timestamp and user but did not close January.
    await withoutChromium(() => live('close', { ...close, month: '2026-02' }));
    const before = await live('state?month=' + month);
    const earliest = Date.now();
    const make = () => live('monthly-report/reconstruct', { month });
    const { report } = await withoutChromium(make);
    assert.partialDeepStrictEqual(report, { version: 1, reconstructed: true, closedAt: null, closedBy: null });
    assert.ok(Date.parse(report.createdAt) >= earliest && Date.parse(report.createdAt) <= Date.now());
    assert.deepEqual((await make()).report, report);
    assert.deepEqual((await live(history)).reports, [report]);
    const stored = await live(first);
    checkJanuary(stored);
    assert.match(stored.html, /أُعيد تكوين/);
    assert.equal(stored.snapshot.mode, 'live');
    const after = await live('state?month=' + month);
    assert.equal(after.closedThrough, '2026-02-28');
    assert.deepEqual(after.events, before.events);
    assert.deepEqual(after.balances, before.balances);
    assert.deepEqual((await api(owner, first)).snapshot, original);
  });

  await t.test('الاعتماد القديم الموثق يخصّ مُعتمده الأصلي ومستقل عن إنشاء التقرير', async () => {
    const time = '2026-02-02T12:34:00.000Z';
    await api(other, 'settings', { start: '2026-01-01', name: 'المزرعة الثانية' });
    await api(other, 'event', { event: { type: 'capital', ref: 'CAP', amount: '100', date: '2026-01-01' } }, 201);
    await transact(async db => {
      await db.prepare(`UPDATE datasets SET closed_through='2026-01-31' WHERE tenant_id='other-farm' AND mode='live'`).run();
      await db.prepare(`INSERT INTO audit(tenant_id,mode,action,actor,time,detail)
        VALUES('other-farm','live','close','former-owner',?,'2026-01 · نتيجة التشغيل (هللة): 0 · ميزان: 10000')`).run(time);
    });
    const { report } = await withoutChromium(() => api(other, 'monthly-report/reconstruct', { month }));
    assert.partialDeepStrictEqual(report, { closedAt: time, closedBy: 'former-owner', reconstructed: true });
    assert.notEqual(report.createdAt, time);
    const saved = await api(other, first);
    assert.equal(saved.snapshot.summary.cash, 10000);
    assert.deepEqual((await api(owner, first)).snapshot, original);
  });

  await t.test('إقفال عدة أشهر مع حركة متزامنة لا يسمح بتباين الأرصدة', async () => {
    const march = '2026-03';
    const event = { type: 'capital', ref: 'RACE', amount: '27', date: '2026-03-05' };
    await withoutChromium(() => Promise.all([
      api(owner, 'close', { ...close, month: march }),
      api(owner, 'event', { event }, [201, 400]),
    ]));
    for (const period of ['2026-02', march]) {
      const current = await api(owner, 'state?month=' + period);
      const { snapshot } = await api(owner, 'monthly-report?month=' + period + '&version=1');
      assert.equal(snapshot.summary.cash, current.report.cash);
      assert.equal(snapshot.summary.rearingCost, current.report.flocks[0].rearingCost);
      assert.equal(snapshot.month, period);
    }
    assert.equal((await audit()).length, 3);
  });

  await t.test('تصحيح اسم العرض في فاتورة لا يفصل دفعة العميل عن ذمته في التقرير', async () => {
    const customerFarm = await api('', 'register', {
      tenant: 'customer-farm', email: 'customer@example.test', username: 'owner', password,
      name: 'مالك', farmName: 'مزرعة العملاء',
    }, 201);
    const live = (endpoint, body, status = 200) => api(customerFarm, endpoint, body, status);
    const post = event => live('event', { event: { date: '2026-01-01', ...event } }, 201);
    await live('settings', { name: 'مزرعة الاختبار', start: '2026-01-01' });
    await post({ type: 'open_due', ref: 'AR', direction: 'ar', party: 'عميل', amount: 100 });
    await post({ type: 'advance', ref: 'ADV', direction: 'ar', partyRef: 'AR', cashAccount: '111', amount: 25 });
    await post({ type: 'allocate_advance', ref: 'MATCH', invoice: 'AR', transactionRef: 'ADV', amount: 25 });
    await live('input-text', { kind: 'event', key: 'AR', fields: { party: 'اسم العميل الجديد' } });
    const { snapshot } = await live(preview);
    assert.equal(snapshot.summary.receivables, 7500);
    assert.equal(snapshot.cash.receipts, 2500);
  });
});
