import { compute, monthEnd, today, fail, FarmError, AssetConflict, TYPES } from './engine.mjs';
import { translator, displayAudit, displayItem } from './server-locales.mjs';
import { LoginConflict, tenantCode, withStore } from './store.mjs';
import { languageEvents } from './language-events.mjs';
import { adminApi, adminSignedIn, platformActions } from './admin-api.mjs';
import { loginAdmin } from './admin-auth.mjs';
import { sessionCookie } from './session-policy.mjs';
import { renderReportHtml } from './monthly-report-pdf.mjs';
import { produceMonthlyPdf } from './monthly-archive.mjs';
import { renewalExport } from './renewal-export.mjs';
import { normalizeEmail } from './account-email.mjs';
import { deliverEmail } from './email-log.mjs';
import { FarmAccessError } from './subscriptions.mjs';
import { PlanConflict } from './plans.mjs';
import { isStockItem } from './items.mjs';
import { displayItemGroup } from './item-groups.mjs';
import { displayUnit, displayUnitCategory } from './units.mjs';
const operational = ['daily', 'mortality', 'consume', 'egg_waste'];
const warehouse = [...operational, 'purchase', 'transfer', 'waste', 'adjust'];
const finance = (u) => ['owner', 'accountant'].includes(u.role);
const owner = (u) => u.role === 'owner';
const json = (v, status = 200, headers = {}) =>
  new Response(JSON.stringify(v), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
function cookieToken(req) {
  return /(?:^|;\s*)farm_session=([^;]+)/.exec(req.headers.get('cookie') || '')?.[1] ?? '';
}
function cookie(session) {
  return { 'Set-Cookie': sessionCookie('farm_session', '/', session) };
}
function requireRole(ok) {
  if (!ok) fail('ليست لديك صلاحية لهذه العملية');
}
function allowedTypes(user) {
  return finance(user) ? Object.keys(TYPES) : user.role === 'warehouse' ? warehouse : operational;
}
function safeState(data, r, u, t) {
  const allowed = allowedTypes(u);
  const financial = finance(u);
  const used = financial && new Set(data.events.flatMap(e => e.lines?.map(row => row.item) ?? [e.item]));
  const inventory = r.inventory.filter(isStockItem).map(
    ({ code, name, group, itemGroup, unit, textOrigins, qty, locations, value }) =>
      ({ code, name, group, itemGroup, unit, textOrigins, qty, locations, value: financial ? value : undefined }),
  );
  const meta = {
    mode: data.mode,
    name: data.name,
    nameOrigin: data.textOrigins?.name,
    start: data.start,
    closedThrough: data.closedThrough,
    barns: data.barns,
    units: data.units,
    unitCategories: data.unitCategories,
    unitConversions: data.unitConversions,
    itemGroups: financial ? data.itemGroups : data.itemGroups.map(
      ({ code, name, parent, isGroup, stockGroup, builtIn, defaultLocation }) =>
        ({ code, name, parent, isGroup, stockGroup, builtIn, defaultLocation }),
    ),
    items: financial
      ? data.items.map((item) => ({ ...item, used: used.has(item.code) }))
      : data.items.filter(isStockItem).map(
          ({ code, name, group, itemGroup, unit, unitCode, textOrigins, disabled, isPurchaseItem, defaultLocation, endOfLife,
            uoms, purchaseUom, wholeUnit }) =>
            ({ code, name, group, itemGroup, unit, unitCode, textOrigins, disabled, isPurchaseItem, defaultLocation, endOfLife,
              uoms, purchaseUom, wholeUnit }),
        ),
    locations: data.locations,
  };
  if (financial)
    return {
      ...meta,
      ...r,
      accountingSettings: data.accountingSettings,
      budgets: data.budgets,
      inventory,
      events: data.events.filter((e) => e.date <= monthEnd(r.month)),
      invoices: r.invoices.map(invoice => ({ ...invoice, partyKey: data.partyKeys.get(invoice.ref) })),
    };
  const counts = (x) => ({
    flock: x.flock,
    barn: x.barn,
    month: x.month,
    collected: x.collected,
    rejected: x.rejected,
    produced: x.produced,
    sold: x.sold,
    waste: x.waste,
    feedQty: x.feedQty,
    birdDays: x.birdDays,
    daysRecorded: x.daysRecorded,
    expectedDays: x.expectedDays,
    missingDaily: x.missingDaily,
    missingFeed: x.missingFeed,
    closingQty: x.closingQty,
    birds: x.birds,
    feedPerBird: x.feedPerBird,
    layingRate: x.layingRate,
  });
  return {
    ...meta,
    // Warehouse staff enter purchases but have no access to the other financial settings.
    accountingSettings: u.role === 'warehouse' ? {
      purchaseDays: data.accountingSettings.purchaseDays,
      purchaseTax: data.accountingSettings.purchaseTax,
    } : undefined,
    month: r.month,
    report: {
      month: r.month,
      flocks: r.report.flocks.map(counts),
      produced: r.report.produced,
      birds: r.report.birds,
      eggQty: r.report.eggQty,
    },
    history: r.history.map((x) => ({
      month: x.month,
      produced: x.produced,
      birds: x.birds,
      eggQty: x.eggQty,
      flocks: x.flocks.map(counts),
    })),
    flocks: r.flocks.map((f) => ({
      code: f.code,
      barn: f.barn,
      start: f.start,
      count: f.count,
      ready: f.ready,
      lastDay: f.lastDay,
      disposed: f.disposed,
      eggQty: f.eggQty,
      initialCount: f.initialCount,
    })),
    inventory,
    dailyRecords: r.dailyRecords,
    materialMoves: r.materialMoves.map(({ value, balanceValue, ...x }) => x),
    records: r.records.filter((e) => allowed.includes(e.type)).map(({ value, ...x }) => x),
    warnings: r.warnings,
    events: data.events
      .filter((e) => e.date <= monthEnd(r.month) && allowed.includes(e.type))
      .map(({ price, amount, freight, party, taxRate, dueDate, textOrigins, center, taxTemplate, termRef, invoiceRateRef, lines, ...x }) =>
        lines ? {...x,lines:lines.map(({price,freight,taxRate,...line})=>line)} : x),
  };
}
export const farmActions = {
  'GET session': async ({ store, u, lang }) => {
    if (!u) return json({ user: null, setup: await store.needsSetup() });
    const user = await store.displayUser(u, lang);
    return json({ user: { ...user, legacyDemo: await store.legacyDemo() }, setup: false });
  },
  'POST register': async ({ store, body, lang }) => {
    const r = await store.register(body, lang);
    return json({ user: r.user }, 201, cookie(r));
  },
  'POST setup': async ({ store, body, language }) => {
    const r = await store.setup(body, language ?? 'ar');
    return json({ user: r.user }, 201, cookie(r));
  },
  'POST login': async ({ store, body, language, context, lang, t }) => {
    const r = await store.login(body, language ?? 'ar', context.signInEmail);
    if (r.expiredSubscription)
      return json(
        {
          error: t(
            r.expiredSubscription.plan === 'trial'
              ? 'انتهت الفترة التجريبية المجانية.'
              : 'انتهى اشتراك المزرعة. تواصل مع مدير النظام للتجديد.',
          ),
          expiredSubscription: r.expiredSubscription,
        },
        403,
      );
    return json({ user: await store.displayUser(r.user, r.user.language ?? lang) }, 200, cookie(r));
  },
  'POST forgot-password': async ({ store, lang, context, error, mailJob }) => {
    const mail = await store.recoverySmtp();
    if (!mail) return error('إرسال البريد غير مهيأ. تواصل مع مدير النظام لتفعيل استعادة كلمة المرور.', 503);
    const reset = await store.requestReset(context.signInEmail, lang);
    if (reset) mailJob.delivery = await store.beginEmail(mail, { ...reset, type: 'reset' });
    return json({ ok: true });
  },
  'POST reset-password': async ({ store, lang, body, context, error, mailJob }) => {
    const account = await store.resetPassword(body, context.signInEmail);
    if (!account) return error('رمز الاستعادة غير صالح أو انتهت صلاحيته.', 400);
    const mail = await store.recoverySmtp();
    if (mail)
      mailJob.delivery = await store.beginEmail(mail, {
        type: 'changed',
        email: context.signInEmail,
        username: account.username,
        language: account.language || lang,
      });
    return json({ ok: true });
  },
  'POST logout': async ({ store, token }) => {
    await store.logout(token);
    return json({ ok: true }, 200, cookie());
  },
  'POST renewal-request': async ({ store, u, body, error }) => {
    requireRole(owner(u));
    const subscription = await store.requestRenewal(u.username, body.version, body.plan, body.planVersion);
    if (!subscription)
      return error('تغيّرت بيانات الاشتراك أو يوجد طلب تجديد قيد المراجعة. راجع حالة الطلب.', 409);
    return json(subscription, 201);
  },
  'POST expired-renewal': async ({ store, context, body, error }) => {
    const subscription = await store.requestExpiredRenewal(body, context.signInEmail);
    if (!subscription)
      return error('تغيّرت بيانات الاشتراك أو يوجد طلب تجديد قيد المراجعة. راجع حالة الطلب.', 409);
    return json(subscription, 201);
  },
  'GET subscription': async ({ store, u, language }) => {
    requireRole(owner(u));
    return json(await store.subscription(u.username, language));
  },
  'GET renewal-history': async ({ store, u, url, lang }) => {
    requireRole(owner(u));
    const history = await store.renewalHistory(url.searchParams, lang);
    return history.format ? history : json(history);
  },
  'POST renewal-read': async ({ store, u, body, error }) => {
    requireRole(owner(u));
    if (!(await store.readRenewal(u.username, body.requestId)))
      return error('تغيّرت حالة طلب التجديد. راجع آخر قرار في شاشة الاشتراك.', 409);
    return json({ ok: true });
  },
  'POST language': async ({ store, u, body }) => {
    return json({ language: await store.changeLanguage(u.username, body.language) });
  },
  'POST email': async ({ store, u, body }) => {
    return json(await store.changeEmail(body, u));
  },
  'POST password': async ({ store, u, body, lang }) => {
    const r = await store.changePassword(body, u);
    return json({ user: await store.displayUser(r.user, lang) }, 200, cookie(r));
  },
  'GET users': async ({ store, u, lang }) => {
    requireRole(owner(u));
    return json({ users: await store.listUsers(lang) });
  },
  'POST users': async ({ store, u, lang, body }) => {
    requireRole(owner(u));
    return json(await store.createUser(body, u.username, lang), 201);
  },
  'POST user-language': async ({ store, u, body }) => {
    requireRole(owner(u));
    return json(await store.changeUserLanguage(body, u.username));
  },
  'POST user-status': async ({ store, u, body }) => {
    requireRole(owner(u));
    return json(await store.changeUser(body, u.username));
  },
  'GET state': async ({ store, u, lang, t, url, language, mode }) => {
    const data = await store.localizedData(mode, lang, t);
    const month =
      url.searchParams.get('month') ||
      (mode === 'demo' && (await store.legacyDemo()) ? '2026-06' : today().slice(0, 7));
    const result = safeState(data, compute(data, month, t), u, t);
    if (finance(u)) {
      result.monthlyReports = await store.monthly.list(mode, month);
      if (owner(u) && data.closedThrough) {
        const last = data.closedThrough.slice(0, 7);
        result.closedVersion = last === month
          ? result.monthlyReports.find(r => r.status === 'current')?.version ?? null
          : await store.monthly.currentVersion(mode, last);
      }
      result.bankFeed = await store.bank.status(mode,month,result.fx.accounts);
      result.exchangeRates = await store.rates.status(mode);
      result.taxDocuments = await store.tax.status(mode,month);
    }
    if (owner(u)) result.subscription = await store.subscription(u.username, language);
    result.userName = (await store.displayUser(u, lang)).name;
    return json(result);
  },
  'POST input-text': async ({ store, u, body, lang, mode }) => {
    requireRole(body.kind === 'user' ? owner(u) : finance(u));
    return json(await store.editText(mode, body.kind, body.key, body.fields, lang, u.username));
  },
  'GET translations': async ({ store, u, mode }) => {
    requireRole(finance(u));
    return json({ rows: await store.listTranslations(mode, owner(u)) });
  },
  'POST translations': async ({ store, u, mode, body, error }) => {
    requireRole(finance(u));
    if (body.kind === 'user' || body.kind === 'farm') requireRole(owner(u));
    if (!(await store.editTranslations(mode, body, u.username)))
      return error('تغيّر النص منذ فتحه. أعد فتحه لمراجعة التعديلات قبل الحفظ.', 409);
    return json({ ok: true });
  },
  'POST event': async ({ store, u, mode, body, lang }) => {
    requireRole(allowedTypes(u).includes(body.event?.type));
    if (['center','book','termRef','taxTemplate','paymentMode','journalTemplate','noticeType','invoiceRateRef','settlementRateRef','paymentRateRef','fxAccount','lines']
        .some(key => body.event[key])) requireRole(finance(u));
    return json(await store.saveEvent(mode, body.event, u.username, lang), 201);
  },
  'POST master': async ({ store, u, mode, body, lang, t, error }) => {
    requireRole(finance(u));
    const master = await store.saveMaster(mode, body.kind, body.value, u.username, lang, body.originalCode);
    if (body.kind === 'unitConversion') {
      if (!master) return error('تغيّر معامل التحويل. أعد فتحه لمراجعة التعديلات قبل الحفظ.', 409);
      return json(master, body.originalCode === undefined ? 201 : 200);
    }
    if (body.kind === 'unitCategory') {
      if (!master) return error('تغيّرت بيانات الفئة. أعد فتحها لمراجعة التعديلات قبل الحفظ.', 409);
      return json(displayUnitCategory(master, t), body.originalCode === undefined ? 201 : 200);
    }
    if (body.kind === 'unit') {
      if (!master) return error('تغيّرت بيانات الوحدة. أعد فتحها لمراجعة التعديلات قبل الحفظ.', 409);
      return json(displayUnit(master, t), body.originalCode === undefined ? 201 : 200);
    }
    if (body.kind === 'itemGroup') {
      if (!master) return error('تغيّرت بيانات المجموعة. أعد فتحها لمراجعة التعديلات قبل الحفظ.', 409);
      return json(displayItemGroup(master, t), body.originalCode === undefined ? 201 : 200);
    }
    if (!master) return error('تغيّرت بيانات الصنف. أعد فتحه لمراجعة التعديلات قبل الحفظ.', 409);
    return json(body.kind === 'item' ? displayItem(master, t) : master, body.originalCode === undefined ? 201 : 200);
  },
  'GET accounting/tax-document': async ({store,u,mode,url}) => {
    requireRole(finance(u));
    return json(await store.tax.details(mode,url.searchParams.get('uuid')));
  },
  'POST accounting/tax-draft': async ({store,u,mode,body}) => {
    requireRole(finance(u));
    return json(await store.tax.prepare(mode,body,u.username),201);
  },
  'POST accounting/tax-discard': async ({store,u,mode,body}) => {
    requireRole(finance(u));
    return json(await store.tax.discard(mode,body,u.username));
  },
  'POST accounting/tax-sign': async ({store,u,mode,body}) => {
    requireRole(owner(u));
    return store.tax.sign(mode,body,u.username);
  },
  'POST accounting/tax-send': async ({store,u,mode,body}) => {
    requireRole(owner(u));
    return store.tax.send(mode,body,u.username);
  },
  'POST accounting/rate-sync': async ({store,u,mode,body}) => {
    requireRole(finance(u));
    return store.rates.sync(mode,body.date);
  },
  'POST accounting/rate-settings': async ({store,u,mode,body}) => {
    requireRole(finance(u));
    return json(await store.rates.settings(mode,body.enabled,u.username),201);
  },
  'POST accounting/bank-auto': async ({store,u,mode,body,lang}) => {
    requireRole(finance(u));
    return json(await store.bank.auto(mode,body,u.username,lang),201);
  },
  'POST accounting/bank-schedule': async ({store,u,mode,body}) => {
    requireRole(finance(u));
    return json(await store.bank.schedule(mode,body,u.username),201);
  },
  'POST accounting/bank-sync': async ({store,u,mode,body,lang}) => {
    requireRole(finance(u));
    return store.bank.sync(mode,body,lang);
  },
  'POST accounting/bank-match': async ({store,u,mode,body,lang}) => {
    requireRole(finance(u));
    return json(await store.bank.match(mode,body,u.username,lang),201);
  },
  'POST accounting/import': async ({ store, u, mode, body, lang }) => {
    requireRole(finance(u));
    return json(await store.importAccounting(mode, body, u.username, lang), 201);
  },
  'POST accounting/budget': async ({ store, u, mode, body, error }) => {
    requireRole(finance(u));
    const plan = await store.saveBudget(mode, body, u.username);
    return plan ? json(plan) : error('تغيّرت الموازنة. حدّث الصفحة وراجع القيم قبل الحفظ.', 409);
  },
  'POST accounting/reconcile': async ({ store, u, mode, body, lang }) => {
    requireRole(finance(u));
    return json(await store.reconcilePayments(mode, body, u.username, lang), 201);
  },
  'POST accounting/clearances': async ({ store, u, mode, body, lang }) => {
    requireRole(finance(u));
    if (body.fxAccount !== undefined)
      return json(await store.bank.statement(mode,body,u.username,lang),201);
    return json(await store.saveClearances(mode, body, u.username, lang), 201);
  },
  'POST settings': async ({ store, u, mode, body, lang, t }) => {
    requireRole(owner(u));
    return json(await store.settings(mode, body, u.username, lang, t));
  },
  'POST accounting/settings': async ({ store, u, mode, body, error }) => {
    requireRole(finance(u));
    const settings = await store.saveAccountingSettings(mode, body, u.username);
    return settings ? json(settings) : error('تغيّرت إعدادات المحاسبة. حدّث الصفحة قبل التعديل.', 409);
  },
  'POST void': async ({ store, u, mode, body, lang }) => {
    requireRole(finance(u));
    return json(await store.voidEvent(mode, body.ref, body.reason, u.username, lang));
  },
  'GET monthly-reports': async ({ store, u, mode, url }) => {
    requireRole(finance(u));
    return json({ reports: await store.monthly.list(mode, url.searchParams.get('month')) });
  },
  'GET monthly-report': async ({ store, u, mode, url }) => {
    requireRole(finance(u));
    const { report, snapshot } = await store.monthly.read(mode, url.searchParams.get('month'), url.searchParams.get('version'));
    const html = renderReportHtml(snapshot, report?.status ?? 'draft');
    if (url.searchParams.get('format') === 'html') return new Response(html, { headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
    } });
    return json({ report, snapshot, html });
  },
  'GET monthly-report/pdf': async ({ store, u, mode, url }) => {
    requireRole(finance(u));
    const { bytes, name } = await store.monthly.download(mode, url.searchParams.get('month'), url.searchParams.get('version'));
    return new Response(bytes, { headers: {
      'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    } });
  },
  'POST monthly-report/reconstruct': async ({ store, u, mode, body }) => {
    requireRole(finance(u));
    return store.monthly.reconstruct(mode, body.month, u.username);
  },
  'POST monthly-report/retry': async ({ store, u, mode, body }) => {
    requireRole(finance(u));
    return store.monthly.retry(mode, body.month, body.version);
  },
  'POST close': async ({ store, u, mode, body, t }) => {
    requireRole(finance(u));
    return store.monthly.close(mode, body, u, t);
  },
  'POST reopen': async ({ store, u, mode, body }) => {
    requireRole(owner(u));
    return json(await store.monthly.reopen(mode, body, u.username));
  },
  'GET audit': async ({ store, u, mode, t }) => {
    requireRole(finance(u));
    return json({ audit: displayAudit(await store.getAudit(mode), mode, t) });
  },
  'GET backup': async ({ store, u, mode }) => {
    requireRole(owner(u));
    return json({
      schema: 2,
      tenant: u.tenant,
      exportedAt: new Date().toISOString(),
      dataset: await store.load(mode, true),
      exchangeRates: await store.rates.status(mode),
      bankSchedules: await store.bank.schedules(mode),
      ...await store.connectionArchive(mode),
      inputTexts: await store.inputTexts(mode),
      audit: await store.getAudit(mode),
    });
  },
  'GET language-events': async ({ token, connection, error, wrongFarm, mismatch, req }) => {
    const session = () => withStore((_, account) => account, false, undefined, { token }, connection);
    const account = await session();
    if (!account) return error('يرجى تسجيل الدخول', 401);
    if (wrongFarm(account)) return mismatch();
    const isActive = async () => {
      const current = await session();
      return (
        current?.tenant === account.tenant &&
        current.username === account.username &&
        current.role === account.role
      );
    };
    return languageEvents(account, req.signal, isActive, owner(account));
  },
};

const anonymous = new Set(
  [
    'GET session',
    'POST register',
    'POST setup',
    'POST login',
    'POST forgot-password',
    'POST reset-password',
    'POST logout',
    'POST expired-renewal',
  ].map((key) => farmActions[key]),
);
const dataset = new Set(
  [
    'GET state',
    'POST input-text',
    'GET translations',
    'POST translations',
    'POST event',
    'POST master',
    'POST accounting/budget',
    'POST accounting/import',
    'POST accounting/bank-sync',
    'POST accounting/bank-schedule',
    'POST accounting/bank-auto',
    'POST accounting/rate-sync',
    'POST accounting/rate-settings',
    'GET accounting/tax-document',
    'POST accounting/tax-draft',
    'POST accounting/tax-discard',
    'POST accounting/tax-sign',
    'POST accounting/tax-send',
    'POST accounting/bank-match',
    'POST accounting/clearances',
    'POST accounting/reconcile',
    'POST settings',
    'POST accounting/settings',
    'POST void',
    'GET monthly-reports',
    'GET monthly-report',
    'GET monthly-report/pdf',
    'POST monthly-report/reconstruct',
    'POST monthly-report/retry',
    'POST close',
    'POST reopen',
    'GET audit',
    'GET backup',
  ].map((key) => farmActions[key]),
);

// Direct invocation for in-process clients. Nest controllers pass their selected
// operation explicitly so a URL or tenant hint can never switch the handler.
export function handle(req, defer) {
  const pathname = new URL(req.url).pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  const platform = pathname.startsWith('admin/');
  const key = req.method + ' ' + (platform ? pathname.slice(6) : pathname);
  return executeOperation(req, platform, platform ? platformActions[key] : farmActions[key], undefined, defer);
}

export async function executeOperation(req, platform, action, connection, defer = (send) => void send()) {
  const requested = req.headers.get('X-Farm-Language');
  const language = ['ar', 'en', 'hi'].includes(requested) ? requested : null;
  let t = translator(language);
  const error = (message, status) => json({ error: t(message) }, status);
  try {
    const url = new URL(req.url),
      method = req.method;
    if (method === 'POST') {
      const origin = req.headers.get('origin');
      if (origin !== url.origin) return error('طلب غير مصرح به من موقع آخر', 403);
      if (!req.headers.get('content-type')?.includes('application/json'))
        return error('صيغة الطلب غير صحيحة', 415);
      if (Number(req.headers.get('content-length') || 0) > 1024 * 1024) return error('حجم الطلب كبير', 413);
    }
    if (!['GET', 'POST'].includes(method)) return error('طريقة طلب غير مدعومة', 405);
    let body = {};
    if (method === 'POST') {
      const raw = await req.text();
      if (raw.length > 1024 * 1024) return error('حجم الطلب كبير', 413);
      try {
        body = JSON.parse(raw);
      } catch {
        return error('صيغة JSON غير صالحة', 400);
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return error('طلب غير صالح', 400);
    }

    if (!action) return error('الصفحة المطلوبة غير موجودة', 404);
    if (platform) {
      if (requested !== null && !language) return error('اللغة غير مدعومة', 400);

      return await adminApi(req, action, body, language, json, error, connection);
    }
    const token = cookieToken(req);
    // A client-side tenant hint only guards against a stale tab using a new
    // cookie. No authenticated query selects a farm using these fields.
    const hints = [
      req.headers.get('X-Farm-Tenant'),
      url.searchParams.get('tenant'),
      url.searchParams.get('tenant_id'),
      body.tenant,
      body.tenant_id,
      body.tenantId,
    ];
    const wrongFarm = (account) => hints.some((id) => id != null && id !== account.tenant);
    const mismatch = () => error('تغيّرت المزرعة النشطة. سجّل الدخول مجددًا.', 401);

    if (action === farmActions['GET language-events'])
      return await action({ token, connection, error, wrongFarm, mismatch, req });
    let context = { token };
    const mailJob = {};
    if (method === 'POST') {
      if (action === farmActions['POST register']) context = { signInTenant: tenantCode(body.tenant) };
      if (action === farmActions['POST login'] || action === farmActions['POST expired-renewal']) {
        const byEmail =
          body.email !== undefined || (typeof body.username === 'string' && body.username.includes('@'));
        if (byEmail) context = { signInEmail: normalizeEmail(body.email ?? body.username) };
        // Older clients and the renewal form can still specify the exact farm.
        else if (body.tenant !== undefined) context = { signInTenant: tenantCode(body.tenant) };
        else {
          context = { usernameLogin: body };
          // Only the common sign-in endpoint can open a platform session.
          if (action === farmActions['POST login'])
            context.adminLogin = async (db) => adminSignedIn(json, await loginAdmin(db, body));
        }
      }
      if (action === farmActions['POST forgot-password'] || action === farmActions['POST reset-password']) {
        context = { signInEmail: normalizeEmail(body.email) };
      }
      if (action === farmActions['POST setup']) {
        if (body.tenant !== undefined && tenantCode(body.tenant) !== 'main')
          return error('رمز المزرعة محجوز أو مستخدم', 400);
        context = {};
      }
    }
    let translation;
    const response = await withStore(
      async (store, u) => {
        const lang = language ?? u?.language ?? 'ar';
        if (lang !== language) t = translator(lang);
        if (u && wrongFarm(u)) return mismatch();
        // Do not silently write a translation in a different language if a client
        // supplied an invalid locale. Older clients can omit the header.
        if (
          method === 'POST' &&
          requested !== null &&
          !language &&
          [
            farmActions['POST register'],
            farmActions['POST setup'],
            farmActions['POST users'],
            farmActions['POST event'],
            farmActions['POST accounting/import'],
            farmActions['POST master'],
            farmActions['POST settings'],
            farmActions['POST input-text'],
            farmActions['POST translations'],
          ].includes(action)
        )
          return error('اللغة غير مدعومة', 400);

        if (!u && !anonymous.has(action)) return error('يرجى تسجيل الدخول', 401);
        const mode = dataset.has(action)
          ? store.modeOf(url.searchParams.get('mode') || body.mode || 'live')
          : undefined;
        return action({ store, u, lang, t, mode, body, context, url, token, language, mailJob, error });
      },
      method === 'POST',
      (status) => {
        translation = status;
      },
      context,
      connection,
    );
    // Network requests and SDK processes must run after the transaction
    // commits. A second authenticated transaction checks access again before
    // importing data. The same token cannot select another tenant.
    if (typeof response === 'function') {
      const resume = work => withStore(async (store, u) => {
        requireRole(u && finance(u) && !wrongFarm(u));
        return work(store, u);
      }, true, undefined, {token}, connection);
      return json(await response(resume),201);
    }
    const { delivery } = mailJob;
    if (delivery)
      defer(() => deliverEmail(delivery).catch(() => console.error('Could not finalize the mail log entry')));
    // File generation must not keep the SQLite writer or a pool connection busy.
    if (response.jobs) {
      const { jobs, report, closedThrough } = response;
      if (jobs.length) {
        report.pdfStatus = await produceMonthlyPdf(jobs[0], connection);
        // The HTTP client needs only its selected month. The existing Nest
        // job lifecycle drains the rest even if the client disconnects.
        const remaining = async () => {
          for (const key of jobs.slice(1)) await produceMonthlyPdf(key, connection);
        };
        if (jobs.length > 1 && connection) defer(remaining);
        else await remaining();
      }
      return json({ report, closedThrough });
    }
    if (response.format) return await renewalExport(response);
    if (translation) response.headers.set('X-Farm-Translation', translation);
    return response;
  } catch (e) {
    if (e instanceof LoginConflict)
      return json({ error: t('اختر الحساب الذي تريد الدخول إليه.'), chooseAccount: true }, 409);
    if (e instanceof FarmAccessError) return error(e.template, 403);
    if (e instanceof PlanConflict || e instanceof AssetConflict) return error(e.template, 409);
    if (e.code) return error('تعذر تنفيذ عملية قاعدة البيانات', 500);
    if (!(e instanceof FarmError)) return error('تعذرت العملية', 500);
    return json({ error: e.context + t(e.template, e.values) }, e.template.includes('صلاحية') ? 403 : 400);
  }
}
