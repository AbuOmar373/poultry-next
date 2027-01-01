import { FrappeConflict } from './stock-frappe-sync.mjs';
import { FarmError, AssetConflict } from './engine.mjs';
import { finance, requireRole } from '../backend/dist/common/permissions.js';
import { translator } from './server-locales.mjs';
import { LoginConflict, tenantCode, withStore } from './store.mjs';
import { adminApi, adminSignedIn } from './admin-api.mjs';
import { loginAdmin } from './admin-auth.mjs';
import { produceMonthlyPdf } from './monthly-archive.mjs';
import { renewalExport } from './renewal-export.mjs';
import { normalizeEmail } from './account-email.mjs';
import { deliverEmail } from './email-log.mjs';
import { FarmAccessError } from './subscriptions.mjs';
import { PlanConflict } from './plans.mjs';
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

// Direct invocation for in-process clients. Nest controllers pass their selected
// operation explicitly so a URL or tenant hint can never switch the handler.
export async function handle(req, defer) {
  const pathname = new URL(req.url).pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  const platform = pathname.startsWith('admin/');
  const key = req.method + ' ' + (platform ? pathname.slice(6) : pathname);
  const { resolveRoute } = await import('../backend/dist/common/in-process.js');
  const route = await resolveRoute(platform, key);
  return executeOperation(req, route, route?.run, undefined, defer);
}

export async function executeOperation(req, route, action, connection, defer = (send) => void send()) {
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
    const { key, platform, anonymous, dataset, translatedInput } = route;
    if (platform) {
      if (requested !== null && !language) return error('اللغة غير مدعومة', 400);

      return await adminApi(req, key, action, body, language, json, error, connection);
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

    if (key === 'GET language-events')
      return await action({ token, connection, error, wrongFarm, mismatch, req });
    let context = { token };
    const mailJob = {};
    if (method === 'POST') {
      if (key === 'POST register') context = { signInTenant: tenantCode(body.tenant) };
      if (key === 'POST login' || key === 'POST expired-renewal') {
        const byEmail =
          body.email !== undefined || (typeof body.username === 'string' && body.username.includes('@'));
        if (byEmail) context = { signInEmail: normalizeEmail(body.email ?? body.username) };
        // Older clients and the renewal form can still specify the exact farm.
        else if (body.tenant !== undefined) context = { signInTenant: tenantCode(body.tenant) };
        else {
          context = { usernameLogin: body };
          // Only the common sign-in endpoint can open a platform session.
          if (key === 'POST login')
            context.adminLogin = async (db) => adminSignedIn(json, await loginAdmin(db, body));
        }
      }
      if (key === 'POST forgot-password' || key === 'POST reset-password') {
        context = { signInEmail: normalizeEmail(body.email) };
      }
      if (key === 'POST setup') {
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
        if (translatedInput && requested !== null && !language)
          return error('اللغة غير مدعومة', 400);

        if (!u && !anonymous) return error('يرجى تسجيل الدخول', 401);
        // Never redirect a stale tab's writes to the live ledger. Validate
        // every supplied value, including duplicate or conflicting parameters.
        if (dataset) {
          for (const value of url.searchParams.getAll('mode')) store.modeOf(value);
          if (Object.hasOwn(body, 'mode')) store.modeOf(body.mode);
        }
        const mode = dataset ? 'live' : undefined;
        const expected = req.headers.get('X-Farm-Currency');
        if (u && mode && method === 'POST' && expected !== null && expected !== await store.companyCurrency(mode))
          return error('تغيّرت عملة الشركة. حدّث الصفحة وراجع المبالغ قبل الحفظ.', 409);
        const reply=u && mode ? (value,...args)=>json(store.stockResponse(value,key==='GET state'),...args) : json;
        const result = await action({ json:reply, store, u, lang, t, mode, body, context, url, token, language, mailJob, error });
        if (store.budgetWarnings?.length && result?.ok && u && finance(u)) {
          const {template,values}=store.budgetWarnings[0];
          result.headers.set('X-Farm-Budget',encodeURIComponent(t(template,values)));
        }
        return result;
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
      const resume = (work) => withStore(async (store, u) => {
        requireRole(u && finance(u) && !wrongFarm(u));
        return work(store, u);
      }, true, undefined, { token }, connection);
      return json(await response(resume), 201);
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
    if (e instanceof PlanConflict || e instanceof AssetConflict || e instanceof FrappeConflict) return error(e.template, 409);
    if (e.code) return error('تعذر تنفيذ عملية قاعدة البيانات', 500);
    if (!(e instanceof FarmError)) return error('تعذرت العملية', 500);
    return json({ error: e.context + t(e.template, e.values) }, e.template.includes('صلاحية') ? 403 : 400);
  }
}
