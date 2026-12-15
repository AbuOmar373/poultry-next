import { compute, monthEnd, today, fail, FarmError, TYPES, ACCOUNTS } from './engine.mjs';
import { translator, displayAudit } from './server-locales.mjs';
import { tenantCode, withStore } from './store.mjs';
import { languageEvents } from './language-events.mjs';
import { adminApi } from './admin-api.mjs';
import { renewalExport } from './renewal-export.mjs';
import { normalizeEmail } from './account-email.mjs';
import { deliverEmail } from './email-log.mjs';
import { FarmAccessError } from './subscriptions.mjs';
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
function cookie(token) {
  return `farm_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? 43200 : 0}${process.env.FARM_SECURE_COOKIE === '1' ? '; Secure' : ''}`;
}
function requireRole(ok) {
  if (!ok) fail('ليست لديك صلاحية لهذه العملية');
}
function allowedTypes(user) {
  return finance(user) ? Object.keys(TYPES) : user.role === 'warehouse' ? warehouse : operational;
}
function safeState(data, r, u, t) {
  const allowed = allowedTypes(u);
  const meta = {
    mode: data.mode,
    name: data.name,
    nameOrigin: data.textOrigins?.name,
    start: data.start,
    closedThrough: data.closedThrough,
    barns: data.barns,
    items: data.items,
    locations: data.locations,
  };
  if (finance(u))
    return {
      ...meta,
      ...r,
      events: data.events.filter((e) => e.date <= monthEnd(r.month)),
      accounts: Object.fromEntries(
        Object.entries(ACCOUNTS).map(([code, [name, group]]) => [code, [t(name), group]]),
      ),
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
    inventory: r.inventory.map(({ value, ...i }) => i),
    dailyRecords: r.dailyRecords,
    materialMoves: r.materialMoves.map(({ value, balanceValue, ...x }) => x),
    records: r.records.filter((e) => allowed.includes(e.type)).map(({ value, ...x }) => x),
    warnings: r.warnings,
    events: data.events
      .filter((e) => e.date <= monthEnd(r.month) && allowed.includes(e.type))
      .map(({ price, amount, freight, party, textOrigins, ...x }) => x),
  };
}
export async function handle(req, defer = (send) => void send()) {
  const requested = req.headers.get('X-Farm-Language');
  const language = ['ar', 'en', 'hi'].includes(requested) ? requested : null;
  let t = translator(language);
  const error = (message, status) => json({ error: t(message) }, status);
  try {
    const url = new URL(req.url),
      p = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, ''),
      method = req.method;
    if (method === 'POST') {
      const origin = req.headers.get('origin'); // Next.js can normalize the loopback address to localhost in req.url.
      const host = req.headers.get('host') || url.host;
      const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
      const expected = local ? url.protocol + '//' + host : url.origin;
      if (origin !== expected) return error('طلب غير مصرح به من موقع آخر', 403);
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
    if (p.startsWith('admin/')) {
      if (requested !== null && !language) return error('اللغة غير مدعومة', 400);
      return await adminApi(req, p.slice('admin/'.length), body, language, json, error);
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
    if (p === 'language-events' && method === 'GET') {
      const session = () => withStore((_, account) => account, false, undefined, { token });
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
    }
    let context = { token };
    let delivery;
    if (method === 'POST') {
      if (p === 'register') context = { signInTenant: tenantCode(body.tenant) };
      if (p === 'login') {
        const byEmail =
          body.email !== undefined || (typeof body.username === 'string' && body.username.includes('@'));
        context = byEmail
          ? { signInEmail: normalizeEmail(body.email ?? body.username) }
          : { signInTenant: body.tenant === undefined ? 'main' : tenantCode(body.tenant) };
      }
      if (p === 'forgot-password' || p === 'reset-password') {
        context = { signInEmail: normalizeEmail(body.email) };
      }
      if (p === 'setup') {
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
        if (p === 'session' && method === 'GET') {
          if (!u) return json({ user: null, setup: await store.needsSetup() });
          const user = await store.displayUser(u, lang);
          return json({ user: { ...user, legacyDemo: await store.legacyDemo() }, setup: false });
        }
        // Do not silently write a translation in a different language if a client
        // supplied an invalid locale. Older clients can omit the header.
        if (
          method === 'POST' &&
          requested !== null &&
          !language &&
          ['register', 'setup', 'users', 'event', 'master', 'settings', 'input-text', 'translations'].includes(p)
        )
          return error('اللغة غير مدعومة', 400);
        if (p === 'register' && method === 'POST') {
          const r = await store.register(body, lang);
          return json({ user: r.user }, 201, { 'Set-Cookie': cookie(r.token) });
        }
        if (p === 'setup' && method === 'POST') {
          const r = await store.setup(body, language ?? 'ar');
          return json({ user: r.user }, 201, { 'Set-Cookie': cookie(r.token) });
        }
        if (p === 'login' && method === 'POST') {
          const r = await store.login(body, language ?? 'ar', context.signInEmail);
          return json({ user: await store.displayUser(r.user, r.user.language ?? lang) }, 200, {
            'Set-Cookie': cookie(r.token),
          });
        }
        if (p === 'forgot-password' && method === 'POST') {
          const mail = await store.recoverySmtp();
          if (!mail) return error('إرسال البريد غير مهيأ. تواصل مع مدير النظام لتفعيل استعادة كلمة المرور.', 503);
          const reset = await store.requestReset(context.signInEmail, lang);
          if (reset) delivery = await store.beginEmail(mail, { ...reset, type: 'reset' });
          return json({ ok: true });
        }
        if (p === 'reset-password' && method === 'POST') {
          const account = await store.resetPassword(body, context.signInEmail);
          if (!account) return error('رمز الاستعادة غير صالح أو انتهت صلاحيته.', 400);
          const mail = await store.recoverySmtp();
          if (mail)
            delivery = await store.beginEmail(mail, {
              type: 'changed',
              email: context.signInEmail,
              username: account.username,
              language: account.language || lang,
            });
          return json({ ok: true });
        }
        if (p === 'logout' && method === 'POST') {
          await store.logout(token);
          return json({ ok: true }, 200, { 'Set-Cookie': cookie('') });
        }
        if (!u) return error('يرجى تسجيل الدخول', 401);
        if (p === 'subscription' && method === 'GET') {
          requireRole(owner(u));
          return json(await store.subscription(u.username));
        }
        if (p === 'renewal-history' && method === 'GET') {
          requireRole(owner(u));
          const history = await store.renewalHistory(url.searchParams, lang);
          return history.format ? history : json(history);
        }
        if (p === 'renewal-read' && method === 'POST') {
          requireRole(owner(u));
          if (!(await store.readRenewal(u.username, body.requestId)))
            return error('تغيّرت حالة طلب التجديد. راجع آخر قرار في شاشة الاشتراك.', 409);
          return json({ ok: true });
        }
        if (p === 'renewal-request' && method === 'POST') {
          requireRole(owner(u));
          const subscription = await store.requestRenewal(u.username, body.version);
          if (!subscription)
            return error('تغيّرت بيانات الاشتراك أو يوجد طلب تجديد قيد المراجعة. راجع حالة الطلب.', 409);
          return json(subscription, 201);
        }
        if (p === 'language' && method === 'POST') {
          return json({ language: await store.changeLanguage(u.username, body.language) });
        }
        if (p === 'email' && method === 'POST') return json(await store.changeEmail(body, u));
        if (p === 'password' && method === 'POST') {
          const r = await store.changePassword(body, u);
          return json({ user: await store.displayUser(r.user, lang) }, 200, { 'Set-Cookie': cookie(r.token) });
        }
        if (p === 'users' && method === 'GET') {
          requireRole(owner(u));
          return json({ users: await store.listUsers(lang) });
        }
        if (p === 'users' && method === 'POST') {
          requireRole(owner(u));
          return json(await store.createUser(body, u.username, lang), 201);
        }
        if (p === 'user-language' && method === 'POST') {
          requireRole(owner(u));
          return json(await store.changeUserLanguage(body, u.username));
        }
        if (p === 'user-status' && method === 'POST') {
          requireRole(owner(u));
          return json(await store.changeUser(body, u.username));
        }
        const mode = store.modeOf(url.searchParams.get('mode') || body.mode || 'live');
        if (p === 'state' && method === 'GET') {
          const data = await store.localizedData(mode, lang, t);
          const month =
            url.searchParams.get('month') ||
            (mode === 'demo' && (await store.legacyDemo()) ? '2026-06' : today().slice(0, 7));
          const result = safeState(data, compute(data, month, t), u, t);
          if (owner(u)) result.subscription = await store.subscription(u.username);
          result.userName = (await store.displayUser(u, lang)).name;
          return json(result);
        }
        if (p === 'input-text' && method === 'POST') {
          requireRole(body.kind === 'user' ? owner(u) : finance(u));
          return json(await store.editText(mode, body.kind, body.key, body.fields, lang, u.username));
        }
        if (p === 'translations') {
          requireRole(finance(u));
          if (method === 'GET') return json({ rows: await store.listTranslations(mode, owner(u)) });
          if (body.kind === 'user' || body.kind === 'farm') requireRole(owner(u));
          if (!(await store.editTranslations(mode, body, u.username)))
            return error('تغيّر النص منذ فتحه. أعد فتحه لمراجعة التعديلات قبل الحفظ.', 409);
          return json({ ok: true });
        }
        if (p === 'event' && method === 'POST') {
          requireRole(allowedTypes(u).includes(body.event?.type));
          return json(await store.saveEvent(mode, body.event, u.username, lang), 201);
        }
        if (p === 'master' && method === 'POST') {
          requireRole(finance(u));
          const master = await store.addMaster(mode, body.kind, body.value, u.username, lang);
          if (master.unit === 'كجم') master.unit = t(master.unit);
          return json(master, 201);
        }
        if (p === 'settings' && method === 'POST') {
          requireRole(owner(u));
          return json(await store.settings(mode, body, u.username, lang, t));
        }
        if (p === 'void' && method === 'POST') {
          requireRole(finance(u));
          return json(await store.voidEvent(mode, body.ref, body.reason, u.username, lang));
        }
        if (p === 'close' && method === 'POST') {
          requireRole(finance(u));
          return json(await store.closePeriod(mode, body.month, body.confirmed, u.username, t, lang));
        }
        if (p === 'reopen' && method === 'POST') {
          requireRole(owner(u));
          return json(await store.reopenPeriod(mode, body.reason, u.username));
        }
        if (p === 'audit' && method === 'GET') {
          requireRole(finance(u));
          return json({ audit: displayAudit(await store.getAudit(mode), mode, t) });
        }
        if (p === 'backup' && method === 'GET') {
          requireRole(owner(u));
          return json({
            schema: 2,
            tenant: u.tenant,
            exportedAt: new Date().toISOString(),
            dataset: await store.load(mode, true),
            inputTexts: await store.inputTexts(mode),
            audit: await store.getAudit(mode),
          });
        }
        return error('الصفحة المطلوبة غير موجودة', 404);
      },
      method === 'POST',
      (status) => {
        translation = status;
      },
      context,
    );
    if (delivery)
      defer(() => deliverEmail(delivery).catch(() => console.error('Could not finalize the mail log entry')));
    // File generation must not keep the SQLite writer or a pool connection busy.
    if (response.format) return await renewalExport(response);
    if (translation) response.headers.set('X-Farm-Translation', translation);
    return response;
  } catch (e) {
    if (e instanceof FarmAccessError) return error(e.template, 403);
    if (e.code) return error('تعذر تنفيذ عملية قاعدة البيانات', 500);
    if (!(e instanceof FarmError)) return error('تعذرت العملية', 500);
    return json({ error: e.context + t(e.template, e.values) }, e.template.includes('صلاحية') ? 403 : 400);
  }
}
