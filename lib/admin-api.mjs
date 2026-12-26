import { withPlatform } from './store.mjs';
import { sessionCookie } from './session-policy.mjs';
import { renewalExport } from './renewal-export.mjs';
import { deliverEmail } from './email-log.mjs';
import { adminSession } from './admin-auth.mjs';

function cookie(session) {
  return { 'Set-Cookie': sessionCookie('bayyad_admin', '/api/admin', session) };
}

export function adminSignedIn(json, session, status = 200) {
  return json({ admin: session.admin }, status, cookie(session));
}

// Called after the same origin, method, size and JSON checks as farm requests.
// Only the platform cookie is read here, even when both accounts are signed in.

export async function adminApi(req, key, action, body, language, json, error, connection) {
  const token = /(?:^|;\s*)bayyad_admin=([^;]+)/.exec(req.headers.get('cookie') || '')?.[1];
  const write = req.method === 'POST';

  if (key === 'GET renewal-events') return action({ token, req, error, connection });
  const signedIn = (session, status) => adminSignedIn(json, session, status);

  let translation;
  const mailJob = {};
  const response = await withPlatform(
    async (db, provision, afterCommit) => {
      const publicAction = [
        'POST setup',
        'POST login',
        'POST logout',
      ].includes(key);
      const admin = publicAction ? null : await adminSession(db, token);
      if (!publicAction && !admin && key !== 'GET session')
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
