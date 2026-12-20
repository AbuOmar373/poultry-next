import { tenantCode, withPlatform } from './store.mjs';
import { renewalEvents } from './language-events.mjs';
import { pendingRenewals, platformOverview, renewalHistory, updateSubscription } from './subscriptions.mjs';
import { renewalExport } from './renewal-export.mjs';
import { normalizeEmail } from './account-email.mjs';
import { listPlans, savePlan } from './plans.mjs';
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

export function adminSignedIn(json, { admin, token }, status = 200) {
  return json({ admin }, status, cookie(token));
}

async function changeSubscription(path, db, body, admin, afterCommit, error, json) {
  const ok = await updateSubscription(db, tenantCode(body.tenant), path, body, admin.username, afterCommit);
  if (!ok) return error('تغيّرت بيانات المزرعة. راجع أحدث نسخة وأعد المحاولة.', 409);
  return json({ ok: true });
}
export const platformActions = {
  'POST setup': async ({ db, body, language, signedIn }) => {
    return signedIn(await setupAdmin(db, body, language ?? 'ar'), 201);
  },
  'POST login': async ({ db, body, signedIn }) => {
    return signedIn(await loginAdmin(db, body));
  },
  'POST logout': async ({ db, token, json }) => {
    await logoutAdmin(db, token);
    return json({ ok: true }, 200, cookie());
  },
  'GET session': async ({ admin, db, json }) => {
    return json({ admin, setup: !admin && (await needsAdminSetup(db)) });
  },
  'GET plans': async ({ db, json }) => {
    return json({ plans: await listPlans(db, { admin: true }) });
  },
  'POST plans': async ({ db, body, admin, afterCommit, json }) => {
    const plan = await savePlan(db, body, admin.username, afterCommit, false);
    return json({ plan }, body.id === undefined ? 201 : 200);
  },
  'POST plans/status': async ({ db, body, admin, afterCommit, json }) => {
    return json({ plan: await savePlan(db, body, admin.username, afterCommit, true) });
  },
  'GET email-log': async ({ db, req, lang, json }) => {
    return json(await emailLog(db, new URL(req.url).searchParams, lang));
  },
  'POST email-log/resend': async ({ db, afterCommit, body, error, mailJob }) => {
    const result = await resendEmail(db, afterCommit, body);
    if (result.error) return error(result.error, result.status);
    mailJob.outgoing = result;
  },
  'GET smtp': async ({ db, json }) => {
    return json({ settings: await publicSmtp(db) });
  },
  'POST smtp': async ({ db, body, json, error }) => {
    const draft = await smtpDraft(db, body);
    if (!draft) return error('تغيّرت إعدادات البريد. حدّث الشاشة وراجع القيم الجديدة.', 409);
    return json({ settings: await saveSmtp(db, draft) });
  },
  'POST smtp/test': async ({ db, body, afterCommit, lang, error, mailJob }) => {
    const draft = await smtpDraft(db, body);
    if (!draft) return error('تغيّرت إعدادات البريد. حدّث الشاشة وراجع القيم الجديدة.', 409);
    mailJob.outgoing = await beginEmail(db, afterCommit, draft, {
      type: 'test',
      email: normalizeEmail(body.recipient),
      language: lang,
    });
  },
  'GET tenants': async ({ db, lang, json }) => {
    return json(await platformOverview(db, lang));
  },
  'GET renewals': async ({ db, json }) => {
    return json({ pending: await pendingRenewals(db) });
  },
  'GET renewal-history': async ({ db, req, lang, json }) => {
    const params = new URL(req.url).searchParams;
    const code = params.get('tenant');
    const history = await renewalHistory(db, params, {
      admin: true,
      tenant: code ? tenantCode(code) : null,
      language: lang,
    });
    return history.format ? history : json(history);
  },
  'POST password': async ({ db, admin, body, signedIn }) => {
    return signedIn(await changeAdminPassword(db, admin, body));
  },
  'POST language': async ({ db, admin, body, json }) => {
    return json({ admin: await changeAdminLanguage(db, admin, body.language) });
  },
  'POST tenants': async ({ provision, body, admin, lang, json }) => {
    await provision({ language: lang, ...body }, admin.username, lang);
    return json({ ok: true }, 201);
  },
  'POST status': async ({ db, body, admin, afterCommit, error, json }) => {
    return changeSubscription('status', db, body, admin, afterCommit, error, json);
  },
  'POST subscription': async ({ db, body, admin, afterCommit, error, json }) => {
    return changeSubscription('subscription', db, body, admin, afterCommit, error, json);
  },
  'POST decline': async ({ db, body, admin, afterCommit, error, json }) => {
    return changeSubscription('decline', db, body, admin, afterCommit, error, json);
  },
  'GET renewal-events': async ({ token, req, error, connection }) => {
    // No transaction stays open for the life of the connection. Check the
    // original admin session again before every notification and heartbeat.
    const session = () => withPlatform((db) => adminSession(db, token), false, undefined, connection);
    const admin = await session();
    if (!admin) return error('يرجى تسجيل الدخول', 401);
    return renewalEvents(req.signal, async () => (await session())?.username === admin.username);
  },
};
// Called after the same origin, method, size and JSON checks as farm requests.
// Only the platform cookie is read here, even when both accounts are signed in.

export async function adminApi(req, action, body, language, json, error, connection) {
  const token = /(?:^|;\s*)bayyad_admin=([^;]+)/.exec(req.headers.get('cookie') || '')?.[1];
  const write = req.method === 'POST';

  if (action === platformActions['GET renewal-events']) return action({ token, req, error, connection });
  const signedIn = (session, status) => adminSignedIn(json, session, status);

  let translation;
  const mailJob = {};
  const response = await withPlatform(
    async (db, provision, afterCommit) => {
      const publicAction = [
        platformActions['POST setup'],
        platformActions['POST login'],
        platformActions['POST logout'],
      ].includes(action);
      const admin = publicAction ? null : await adminSession(db, token);
      if (!publicAction && !admin && action !== platformActions['GET session'])
        return error('يرجى تسجيل الدخول', 401);
      const lang = language ?? admin?.language;
      return action({
        db,
        provision,
        afterCommit,
        req,
        token,
        body,
        language,
        lang,
        admin,
        signedIn,
        json,
        error,
        mailJob,
      });
    },
    write,
    (status) => {
      translation = status;
    },
    connection,
  );
  const { outgoing } = mailJob;
  // Do not hold the admin database transaction open during network I/O.
  if (outgoing) {
    const failure = await deliverEmail(outgoing);
    return failure ? error(failure, 502) : json({ ok: true });
  }
  if (response.format) return renewalExport(response);
  if (translation) response.headers.set('X-Farm-Translation', translation);
  return response;
}
