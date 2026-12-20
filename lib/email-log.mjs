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
// Any new code supersedes the previous one. Block a second resend from
// another row of the same account until the first SMTP call has finished.
const sending = `EXISTS(SELECT 1 FROM email_log r WHERE r.status='pending' AND r.created_at>:since
  AND (r.retry_of=m.id OR (m.kind='reset' AND r.kind='reset'
    AND r.tenant_id=m.tenant_id AND r.username=m.username)))`;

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
  const attempt = await db.manager.getRepository('email_log').insert({
    created_at: now,
    original_at: message.originalAt ?? now,
    recipient: email,
    language,
    kind: type,
    status: 'pending',
    tenant_id: tenant ?? null,
    username: username ?? null,
    retry_of: retryOf ?? null,
  });
  await queueEmailChange(db, afterCommit);
  return { id: attempt.identifiers[0].id, settings, message };
}

// SMTP is deliberately outside either transaction. A failure must not roll
// back the account change or disappear when the API returns an error.
export async function deliverEmail({ id, settings, message }) {
  const failure = await sendEmail(settings, message);
  const afterCommit = new Set();
  await transact(
    async (db) => {
      await db.manager.getRepository('email_log').update(
        { id, status: 'pending' },
        {
          status: failure ? 'failed' : 'sent',
          sent_at: failure ? null : new Date().toISOString(),
          failure_code: failure,
        },
      );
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

  const since = cutoff();
  const query = db.manager.getRepository('email_log').createQueryBuilder('m').setParameter('since', since);
  if (type) query.andWhere('m.kind = :type', { type });
  if (recipient) {
    // A percent sign or underscore is part of the literal email address.
    query.andWhere(db.pg ? 'strpos(m.recipient,:recipient)>0' : 'instr(m.recipient,:recipient)>0', { recipient });
  }
  if (status === 'sent') query.andWhere("m.status='sent'");
  if (status === 'pending') query.andWhere("m.status='pending' AND m.created_at>:since");
  if (status === 'failed') {
    query.andWhere("(m.status='failed' OR (m.status='pending' AND m.created_at<=:since))");
  }
  const total = await query.getCount();
  const page = Math.min(Number(pageValue), Math.max(1, Math.ceil(total / pageSize)));
  const records = await query
    .leftJoin('account_emails', 'e', 'e.tenant_id=m.tenant_id AND e.username=m.username AND e.email=m.recipient')
    .leftJoin('users', 'u', 'u.tenant_id=e.tenant_id AND u.username=e.username AND u.active=1')
    .leftJoin('tenant_subscriptions', 's', 's.tenant_id=u.tenant_id')
    .select('m.*')
    .addSelect('s.active', 'active')
    .addSelect('s.starts_on', 'starts_on')
    .addSelect('s.ends_on', 'ends_on')
    .addSelect('s.cancelled', 'cancelled')
    .addSelect(sending, 'retrying')
    .orderBy('m.id', 'DESC')
    .limit(pageSize)
    .offset((page - 1) * pageSize)
    .getRawMany();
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
  const attempts = db.manager.getRepository('email_log');
  const row = await attempts.findOneBy({ id });
  if (!row) return { error: 'لم يتم العثور على الرسالة.', status: 404 };
  if (row.kind !== 'test') await lockTenant(db, row.tenant_id);
  const since = cutoff();
  const { busy } = await attempts
    .createQueryBuilder('m')
    .select(sending, 'busy')
    .where('m.id = :id', { id, since })
    .getRawOne();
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
