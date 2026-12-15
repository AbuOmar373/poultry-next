import { tenantCode, withPlatform } from './store.mjs';
import { renewalEvents } from './language-events.mjs';
import { pendingRenewals, platformOverview, renewalHistory, updateSubscription } from './subscriptions.mjs';
import { renewalExport } from './renewal-export.mjs';
import { normalizeEmail } from './account-email.mjs';
import { publicSmtp, saveSmtp, smtpDraft } from './smtp-settings.mjs';
import { beginEmail, deliverEmail, emailLog, resendEmail } from './email-log.mjs';
import {
  adminSession,
  needsAdminSetup,
  setupAdmin,
  loginAdmin,
  logoutAdmin,
  changeAdminLanguage,
  changeAdminPassword,
} from './admin-auth.mjs';

function cookie(token = '') {
  const secure = process.env.FARM_SECURE_COOKIE === '1' ? '; Secure' : '';
  return {
    'Set-Cookie': `bayyad_admin=${token}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${token ? 43200 : 0}${secure}`,
  };
}

// Called after the same origin, method, size and JSON checks as farm requests.
// Only the platform cookie is read here, even when both accounts are signed in.
export async function adminApi(req, path, body, language, json, error) {
  const token = /(?:^|;\s*)bayyad_admin=([^;]+)/.exec(req.headers.get('cookie') || '')?.[1];
  const write = req.method === 'POST';
  if (!write && path === 'renewal-events') {
    // No transaction stays open for the life of the connection. Check the
    // original admin session again before every notification and heartbeat.
    const session = () => withPlatform((db) => adminSession(db, token), false);
    const admin = await session();
    if (!admin) return error('يرجى تسجيل الدخول', 401);
    return renewalEvents(req.signal, async () => (await session())?.username === admin.username);
  }
  const signedIn = ({ admin, token }, status = 200) => json({ admin }, status, cookie(token));
  let translation, outgoing;
  const response = await withPlatform(
    async (db, provision, afterCommit) => {
      if (write) {
        if (path === 'setup') return signedIn(await setupAdmin(db, body, language ?? 'ar'), 201);
        if (path === 'login') return signedIn(await loginAdmin(db, body));
        if (path === 'logout') {
          await logoutAdmin(db, token);
          return json({ ok: true }, 200, cookie());
        }
      }
      const admin = await adminSession(db, token);
      if (!write && path === 'session') return json({ admin, setup: !admin && (await needsAdminSetup(db)) });
      if (!admin) return error('يرجى تسجيل الدخول', 401);
      const lang = language ?? admin.language;
      if (!write && path === 'email-log') return json(await emailLog(db, new URL(req.url).searchParams, lang));
      if (write && path === 'email-log/resend') {
        const result = await resendEmail(db, afterCommit, body);
        if (result.error) return error(result.error, result.status);
        outgoing = result;
        return;
      }
      if (!write && path === 'smtp') return json({ settings: await publicSmtp(db) });
      if (write && (path === 'smtp' || path === 'smtp/test')) {
        const draft = await smtpDraft(db, body);
        if (!draft) return error('تغيّرت إعدادات البريد. حدّث الشاشة وراجع القيم الجديدة.', 409);
        if (path === 'smtp') return json({ settings: await saveSmtp(db, draft) });
        outgoing = await beginEmail(db, afterCommit, draft, {
          type: 'test',
          email: normalizeEmail(body.recipient),
          language: lang,
        });
        return;
      }
      if (!write && path === 'tenants') return json(await platformOverview(db, lang));
      if (!write && path === 'renewals') return json({ pending: await pendingRenewals(db) });
      if (!write && path === 'renewal-history') {
        const params = new URL(req.url).searchParams;
        const code = params.get('tenant');
        const history = await renewalHistory(db, params, {
          admin: true,
          tenant: code ? tenantCode(code) : null,
          language: lang,
        });
        return history.format ? history : json(history);
      }
      if (write) {
        if (path === 'password') return signedIn(await changeAdminPassword(db, admin, body));
        if (path === 'language') return json({ admin: await changeAdminLanguage(db, admin, body.language) });
        if (path === 'tenants') {
          await provision({ language: lang, plan: 'unlimited', ...body }, admin.username, lang);
          return json({ ok: true }, 201);
        }
        if (path === 'status' || path === 'subscription' || path === 'decline') {
          const ok = await updateSubscription(
            db,
            tenantCode(body.tenant),
            path,
            body,
            admin.username,
            afterCommit,
          );
          if (!ok) return error('تغيّرت بيانات المزرعة. راجع أحدث نسخة وأعد المحاولة.', 409);
          return json({ ok: true });
        }
      }
      return error('الصفحة المطلوبة غير موجودة', 404);
    },
    write,
    (status) => {
      translation = status;
    },
  );
  // Do not hold the admin database transaction open during network I/O.
  if (outgoing) {
    const failure = await deliverEmail(outgoing);
    return failure ? error(failure, 502) : json({ ok: true });
  }
  if (response.format) return renewalExport(response);
  if (translation) response.headers.set('X-Farm-Translation', translation);
  return response;
}
