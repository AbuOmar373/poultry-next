import { lockTenant, transact } from './database.mjs';
import { fail } from './engine.mjs';
import { emailAccount, issueReset } from './account-email.mjs';
import { canAccessFarm } from './subscriptions.mjs';
import { publishChange, queueEmailChange } from './language-events.mjs';
import { savedSmtp } from './smtp-settings.mjs';
import { emailFailure, sendEmail } from './recovery-mail.mjs';
import { translator } from './server-locales.mjs';

// A process can stop between committing an attempt and recording SMTP's
// response. Do not replay it automatically: the provider may have accepted it.
const cutoff = () => new Date(Date.now() - 5 * 60000).toISOString();
const pageSize = 12;

export async function initializeEmailLog(db) {
  const identity = db.pg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  await db.exec(`CREATE TABLE IF NOT EXISTS email_log (
    id ${identity},
    created_at TEXT NOT NULL, sent_at TEXT, original_at TEXT NOT NULL,
    recipient TEXT NOT NULL, language TEXT NOT NULL CHECK (language IN ('ar','en','hi')),
    kind TEXT NOT NULL CHECK (kind IN ('test','reset','changed')),
    status TEXT NOT NULL CHECK (status IN ('pending','sent','failed')),
    failure_code TEXT, retry_of INTEGER REFERENCES email_log(id),
    tenant_id TEXT, username TEXT,
    CHECK ((kind='test' AND tenant_id IS NULL AND username IS NULL)
      OR (kind<>'test' AND tenant_id IS NOT NULL AND username IS NOT NULL))
  );
  CREATE INDEX IF NOT EXISTS email_log_retry ON email_log(retry_of) WHERE status='pending';
  CREATE INDEX IF NOT EXISTS email_log_status ON email_log(status,id DESC);
  CREATE INDEX IF NOT EXISTS email_log_kind ON email_log(kind,id DESC)`);
}

// Called in the transaction issuing the code or authorizing the admin action.
// Credentials, message contents and one-time codes exist only in memory.
export async function beginEmail(db, afterCommit, settings, message) {
  const { email, language, type, tenant, username, retryOf } = message;
  const now = new Date().toISOString();
  const attempt = await db
    .prepare(
      `INSERT INTO email_log
    (created_at,original_at,recipient,language,kind,status,tenant_id,username,retry_of)
    VALUES(?,?,?,?,?,'pending',?,?,?) RETURNING id`,
    )
    .get(now, message.originalAt ?? now, email, language, type, tenant ?? null, username ?? null, retryOf ?? null);
  await queueEmailChange(db, afterCommit);
  return { id: attempt.id, settings, message };
}

// SMTP is deliberately outside either transaction. A failure must not roll
// back the account change or disappear when the API returns an error.
export async function deliverEmail({ id, settings, message }) {
  const failure = await sendEmail(settings, message);
  const afterCommit = new Set();
  await transact(
    async (db) => {
      await db
        .prepare(`UPDATE email_log SET status=?,sent_at=?,failure_code=? WHERE id=? AND status='pending'`)
        .run(failure ? 'failed' : 'sent', failure ? null : new Date().toISOString(), failure, id);
      await queueEmailChange(db, afterCommit);
    },
    true,
    '@admin',
  );
  for (const key of afterCommit) publishChange(key);
  return failure ? emailFailure(failure) : null;
}

export async function emailLog(db, params, language) {
  const type = params.get('type') || '';
  const status = params.get('status') || '';
  const recipient = (params.get('recipient') || '').trim().toLowerCase();
  const pageValue = params.get('page') ?? '1';
  if (
    !['', 'test', 'reset', 'changed'].includes(type) ||
    !['', 'pending', 'sent', 'failed'].includes(status) ||
    recipient.length > 254 ||
    /[\u0000-\u001f]/.test(recipient)
  )
    fail('راجع عوامل تصفية سجل البريد.');
  if (!/^[1-9]\d*$/.test(pageValue) || !Number.isSafeInteger(Number(pageValue))) fail('رقم صفحة السجل غير صالح.');

  const where = [],
    args = [];
  if (type) {
    where.push('m.kind=?');
    args.push(type);
  }
  if (recipient) {
    // A percent sign or underscore is part of the literal email address.
    where.push(db.pg ? 'strpos(m.recipient,?)>0' : 'instr(m.recipient,?)>0');
    args.push(recipient);
  }
  const since = cutoff();
  if (status === 'sent') where.push("m.status='sent'");
  if (status === 'pending') {
    where.push("m.status='pending' AND m.created_at>?");
    args.push(since);
  }
  if (status === 'failed') {
    where.push("(m.status='failed' OR (m.status='pending' AND m.created_at<=?))");
    args.push(since);
  }
  const filter = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = Number((await db.prepare('SELECT COUNT(*) AS n FROM email_log m' + filter).get(...args)).n);
  const page = Math.min(Number(pageValue), Math.max(1, Math.ceil(total / pageSize)));
  const records = await db
    .prepare(
      `SELECT m.*,s.active,s.starts_on,s.ends_on,s.cancelled,
    EXISTS(SELECT 1 FROM email_log r WHERE r.retry_of=m.id AND r.status='pending' AND r.created_at>?) AS retrying
    FROM email_log m
    LEFT JOIN account_emails e ON e.tenant_id=m.tenant_id AND e.username=m.username AND e.email=m.recipient
    LEFT JOIN users u ON u.tenant_id=e.tenant_id AND u.username=e.username AND u.active=1
    LEFT JOIN tenant_subscriptions s ON s.tenant_id=u.tenant_id
    ${filter} ORDER BY m.id DESC LIMIT ? OFFSET ?`,
    )
    .all(since, ...args, pageSize, (page - 1) * pageSize);
  const t = translator(language);
  const rows = records.map((m) => {
    const stale = m.status === 'pending' && m.created_at <= since;
    const status = stale ? 'failed' : m.status;
    return {
      id: m.id,
      type: m.kind,
      recipient: m.recipient,
      status,
      createdAt: m.created_at,
      sentAt: m.sent_at,
      retryOf: m.retry_of,
      reason: status === 'failed' ? t(emailFailure(stale ? 'interrupted' : m.failure_code)) : null,
      canResend: status !== 'pending' && !m.retrying && (m.kind === 'test' || canAccessFarm(m)),
    };
  });
  return { rows, total, page, pageSize };
}

// A retry accepts only a log ID. Reload the original identity, current
// delivery settings and account eligibility rather than trusting form data.
export async function resendEmail(db, afterCommit, body) {
  const { id } = body;
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647 || Object.keys(body).length !== 1)
    fail('طلب إعادة الإرسال غير صالح.');
  const row = await db.prepare('SELECT * FROM email_log WHERE id=?').get(id);
  if (!row) return { error: 'لم يتم العثور على الرسالة.', status: 404 };
  const since = cutoff();
  const busy = await db
    .prepare(`SELECT 1 FROM email_log WHERE retry_of=? AND status='pending' AND created_at>?`)
    .get(id, since);
  if (busy || (row.status === 'pending' && row.created_at > since))
    return { error: 'إرسال هذه الرسالة جارٍ بالفعل.', status: 409 };

  const settings = await savedSmtp(db, { forTest: row.kind === 'test' });
  if (!settings)
    return {
      error:
        row.kind === 'test'
          ? 'احفظ إعدادات خادم البريد قبل إعادة إرسال الرسالة التجريبية.'
          : 'إرسال رموز الاستعادة غير متاح. راجع إعدادات البريد.',
      status: 503,
    };
  const message = {
    type: row.kind,
    email: row.recipient,
    language: row.language,
    retryOf: id,
    originalAt: row.original_at,
  };
  if (row.kind !== 'test') {
    const tenant = row.tenant_id;
    await lockTenant(db, tenant);
    const account = await emailAccount(db, tenant, row.recipient);
    if (!canAccessFarm(account) || account.username !== row.username)
      return { error: 'تعذّرت إعادة الإرسال. تغيّر بريد الحساب أو لم يعد الحساب أو المزرعة متاحًا.', status: 409 };
    message.tenant = tenant;
    message.username = account.username;
    message.language = account.language || row.language;
    if (row.kind === 'reset') {
      const fresh = await issueReset(db, tenant, row.recipient, message.language, account.username);
      if (!fresh) return { error: 'تعذّر إصدار رمز جديد لهذا الحساب.', status: 409 };
      message.code = fresh.code;
    }
  }
  return beginEmail(db, afterCommit, settings, message);
}
