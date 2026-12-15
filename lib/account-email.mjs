import { randomBytes, randomInt, timingSafeEqual, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { fail } from './engine.mjs';
import { canAccessFarm } from './subscriptions.mjs';

const derive = promisify(scrypt);
const minute = 60000;
const invalidEmail = 'أدخل بريدًا إلكترونيًا صالحًا.';

// Each address can identify one farm account without a tenant hint. An
// existing username-only account needs no placeholder address or data rewrite.
export async function initializeEmail(db) {
  await db.exec(`CREATE TABLE IF NOT EXISTS account_emails (
    tenant_id TEXT NOT NULL, username TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    PRIMARY KEY(tenant_id,username),
    FOREIGN KEY(tenant_id,username) REFERENCES users(tenant_id,username) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS password_resets (
    tenant_id TEXT NOT NULL, username TEXT NOT NULL,
    salt TEXT NOT NULL, digest TEXT NOT NULL,
    sent_at BIGINT NOT NULL, expires BIGINT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(tenant_id,username),
    FOREIGN KEY(tenant_id,username) REFERENCES account_emails(tenant_id,username) ON DELETE CASCADE
  )`);
}

export function normalizeEmail(value) {
  if (typeof value !== 'string' || /[\r\n]/.test(value)) fail(invalidEmail);
  const address = value.trim().toLowerCase();
  const [local, domain, more] = address.split('@');
  if (
    !domain ||
    more !== undefined ||
    !local ||
    local.length > 64 ||
    address.length > 254 ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..') ||
    !domain.includes('.') ||
    domain.split('.').some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
  ) {
    fail(invalidEmail);
  }
  return address;
}

// Called inside the provisioning/profile transaction. The unique constraint
// arbitrates concurrent claims in different farms. A failed claim rolls back
// the whole operation, including any previously linked email.
export async function linkEmail(db, tenant, username, email) {
  const saved = await db
    .prepare(
      `INSERT INTO account_emails(tenant_id,username,email)
    VALUES(?,?,?) ON CONFLICT(email) DO NOTHING RETURNING email`,
    )
    .get(tenant, username, email);
  if (!saved) fail('البريد الإلكتروني مرتبط بحساب آخر.');
  return saved;
}

export async function emailAccount(db, tenant, email) {
  return db
    .prepare(
      `SELECT e.username,u.preferred_language AS language,
      s.active,s.cancelled,s.starts_on,s.ends_on
    FROM account_emails e JOIN users u ON u.tenant_id=e.tenant_id AND u.username=e.username
    JOIN tenant_subscriptions s ON s.tenant_id=e.tenant_id
    WHERE e.tenant_id=? AND e.email=? AND u.active=1`,
    )
    .get(tenant, email);
}

// Use the same expensive work for both existing and unknown addresses.
// Delivery happens only after commit, never inside a database transaction.
export async function issueReset(db, tenant, email, language, retryUsername) {
  const code = String(randomInt(100000000)).padStart(8, '0');
  const salt = randomBytes(24).toString('hex');
  const digest = (await derive(code, salt, 32)).toString('hex');
  const account = await emailAccount(db, tenant, email);
  if (!canAccessFarm(account) || (retryUsername && account.username !== retryUsername)) return;
  const now = Date.now();
  // A platform resend explicitly replaces the previous code. Self-service
  // requests still observe the one-minute cooldown, including after a resend.
  const issued = await db
    .prepare(
      `INSERT INTO password_resets(tenant_id,username,salt,digest,sent_at,expires)
    VALUES(?,?,?,?,?,?) ON CONFLICT(tenant_id,username) DO UPDATE SET
      salt=excluded.salt,digest=excluded.digest,sent_at=excluded.sent_at,expires=excluded.expires,attempts=0
    WHERE password_resets.sent_at<=? OR ?=1 RETURNING username`,
    )
    .get(tenant, account.username, salt, digest, now, now + 10 * minute, now - minute, retryUsername ? 1 : 0);
  if (issued) return { email, username: account.username, code, language: account.language || language };
}

export async function verifyReset(db, tenant, email, code) {
  if (typeof code !== 'string' || !/^\d{8}$/.test(code)) return;
  const account = await emailAccount(db, tenant, email);
  const ticket =
    canAccessFarm(account) &&
    (await db
      .prepare(
        'SELECT salt,digest FROM password_resets WHERE tenant_id=? AND username=? AND expires>? AND attempts<5',
      )
      .get(tenant, account.username, Date.now()));
  const actual = await derive(code, ticket?.salt ?? 'invalid-recovery-code', 32);
  if (!ticket) return;
  if (!timingSafeEqual(actual, Buffer.from(ticket.digest, 'hex'))) {
    // Return normally on mismatch so the attempt count is committed.
    await db
      .prepare('UPDATE password_resets SET attempts=attempts+1 WHERE tenant_id=? AND username=?')
      .run(tenant, account.username);
    return;
  }
  const consumed = await db
    .prepare(
      'DELETE FROM password_resets WHERE tenant_id=? AND username=? AND expires>? AND attempts<5 AND salt=? RETURNING username',
    )
    .get(tenant, account.username, Date.now(), ticket.salt);
  if (consumed) return account;
}
