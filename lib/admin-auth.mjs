import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { fail, txt } from './engine.mjs';
import { validateLanguage } from './input-texts.mjs';

const deriveKey = promisify(scrypt);
const digest = (token) => createHash('sha256').update(token).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const hour = 60 * 60 * 1000;

// Platform credentials and sessions never refer to farm accounts.
export async function initializeAdmins(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS system_admins (
      username TEXT NOT NULL PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL,
      language TEXT NOT NULL CHECK (language IN ('ar','en','hi'))
    );
    CREATE TABLE IF NOT EXISTS admin_sessions (
      hash TEXT NOT NULL PRIMARY KEY, username TEXT NOT NULL REFERENCES system_admins(username),
      expires BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_setup (
      id INTEGER PRIMARY KEY CHECK (id=1), hash TEXT NOT NULL, expires BIGINT NOT NULL
    );
  `);
}

export async function needsAdminSetup(db) {
  return !(await db.prepare('SELECT 1 FROM system_admins LIMIT 1').get());
}

// Only the local provisioning command can issue a code. Reissuing invalidates
// any unclaimed code and can never replace an existing administrator.
export async function issueAdminSetup(db) {
  if (!(await needsAdminSetup(db))) fail('تم إعداد حساب مدير النظام مسبقًا');
  const code = secret();
  await db
    .prepare(
      `INSERT INTO admin_setup(id,hash,expires) VALUES(1,?,?)
      ON CONFLICT(id) DO UPDATE SET hash=excluded.hash,expires=excluded.expires`,
    )
    .run(digest(code), Date.now() + 24 * hour);
  return code;
}

function usernameOf(raw) {
  const name = txt(raw, 'اسم المستخدم', 40).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(name)) fail('اسم المستخدم من 3 إلى 40 حرفًا لاتينيًا أو رقمًا');
  return name;
}

async function passwordKey(password, salt) {
  return deriveKey(password, salt, 64, { N: 32768, maxmem: 64 * 1024 * 1024 });
}

function newPassword(raw) {
  const password = txt(raw, 'كلمة المرور الجديدة', 200);
  if (password.length < 12) fail('كلمة مرور مدير النظام 12 حرفًا على الأقل');
  return password;
}

// Store failed attempts outside the transaction so a rejected login cannot
// roll its counter back. Bound memory even when many usernames are submitted.
const attempts = new Map();
function attempt(key) {
  const now = Date.now();
  const prior = attempts.get(key);
  const bucket = prior?.until > now ? prior : { count: 0, until: now + 60000 };
  if (attempts.size >= 1000) {
    for (const [name, value] of attempts) if (value.until <= now) attempts.delete(name);
    if (!attempts.has(key) && attempts.size >= 1000) fail('محاولات كثيرة؛ حاول بعد دقيقة');
  }
  if (bucket.count >= 6) fail('محاولات كثيرة؛ حاول بعد دقيقة');
  bucket.count++;
  attempts.set(key, bucket);
  return () => attempts.delete(key);
}

async function verify(db, username, password, changing = false) {
  const success = attempt((changing ? 'change:' : 'login:') + username);
  const record = await db.prepare('SELECT salt,hash,language FROM system_admins WHERE username=?').get(username);
  const candidate = await passwordKey(password, record?.salt ?? 'admin-unknown-user');
  const expected = record ? Buffer.from(record.hash, 'hex') : Buffer.alloc(64);
  if (!timingSafeEqual(candidate, expected) || !record)
    fail(changing ? 'كلمة المرور الحالية غير صحيحة' : 'اسم المستخدم أو كلمة المرور غير صحيحة');
  success();
  return { username, language: record.language };
}

async function startSession(db, admin) {
  const token = secret();
  const now = Date.now();
  await db.prepare('DELETE FROM admin_sessions WHERE expires<=?').run(now);
  await db
    .prepare('INSERT INTO admin_sessions(hash,username,expires) VALUES(?,?,?)')
    .run(digest(token), admin.username, now + 12 * hour);
  return { admin, token };
}

export async function adminSession(db, token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const account = await db
    .prepare(
      `SELECT a.username,a.language FROM admin_sessions s
      JOIN system_admins a ON a.username=s.username WHERE s.hash=? AND s.expires>?`,
    )
    .get(digest(token), Date.now());
  return account ? { username: account.username, language: account.language } : null;
}

export async function setupAdmin(db, raw, language = 'ar') {
  if (!(await needsAdminSetup(db))) fail('تم إعداد حساب مدير النظام مسبقًا');
  const username = usernameOf(raw.username);
  const password = newPassword(raw.password);
  validateLanguage(language);
  const success = attempt('setup');
  const code = typeof raw.code === 'string' ? raw.code.trim() : '';
  // Consume and create in the same transaction. Two concurrent callers can
  // never both redeem the same code, even with different usernames.
  const redeemed = await db
    .prepare('DELETE FROM admin_setup WHERE id=1 AND hash=? AND expires>? RETURNING id')
    .get(digest(code), Date.now());
  if (!redeemed) fail('رمز إعداد مدير النظام غير صحيح أو انتهت صلاحيته');
  success();
  const salt = randomBytes(24).toString('hex');
  const hash = (await passwordKey(password, salt)).toString('hex');
  await db
    .prepare('INSERT INTO system_admins(username,salt,hash,language) VALUES(?,?,?,?)')
    .run(username, salt, hash, language);
  return startSession(db, { username, language });
}

export async function loginAdmin(db, raw) {
  const admin = await verify(db, usernameOf(raw.username), txt(raw.password, 'كلمة المرور', 200));
  return startSession(db, admin);
}

export async function changeAdminPassword(db, admin, raw) {
  const password = newPassword(raw.password);
  const account = await verify(db, admin.username, txt(raw.current, 'كلمة المرور الحالية', 200), true);
  const salt = randomBytes(24).toString('hex');
  const hash = (await passwordKey(password, salt)).toString('hex');
  await db.prepare('UPDATE system_admins SET salt=?,hash=? WHERE username=?').run(salt, hash, admin.username);
  await db.prepare('DELETE FROM admin_sessions WHERE username=?').run(admin.username);
  return startSession(db, account);
}

export async function changeAdminLanguage(db, admin, language) {
  validateLanguage(language);
  await db.prepare('UPDATE system_admins SET language=? WHERE username=?').run(language, admin.username);
  return { username: admin.username, language };
}

export async function logoutAdmin(db, token) {
  if (token) await db.prepare('DELETE FROM admin_sessions WHERE hash=?').run(digest(token));
}
