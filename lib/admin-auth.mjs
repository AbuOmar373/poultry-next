import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { LessThanOrEqual, MoreThan } from 'typeorm';
import { fail, txt } from './engine.mjs';
import { validateLanguage } from './input-texts.mjs';
import { loginMaxAge, sessionTiming } from './session-policy.mjs';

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
  return !(await db.manager.getRepository('system_admins').exists());
}

// Only the local provisioning command can issue a code. Reissuing invalidates
// any unclaimed code and can never replace an existing administrator.
export async function issueAdminSetup(db) {
  if (!(await needsAdminSetup(db))) fail('تم إعداد حساب مدير النظام مسبقًا');
  const code = secret();
  await db.manager
    .getRepository('admin_setup')
    .upsert({ id: 1, hash: digest(code), expires: Date.now() + 24 * hour }, ['id']);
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

// The shared sign-in form can verify a candidate without opening a session.
// Its caller reserves a rate-limited attempt before doing any password work.
export async function matchingAdmin(db, username, password) {
  const record = await db.manager.getRepository('system_admins').findOneBy({ username });
  const candidate = await passwordKey(password, record?.salt ?? 'admin-unknown-user');
  const expected = record ? Buffer.from(record.hash, 'hex') : Buffer.alloc(64);
  if (!timingSafeEqual(candidate, expected) || !record) return null;
  return { username, language: record.language };
}

async function verify(db, username, password, changing = false) {
  const success = attempt((changing ? 'change:' : 'login:') + username);
  const admin = await matchingAdmin(db, username, password);
  if (!admin) fail(changing ? 'كلمة المرور الحالية غير صحيحة' : 'اسم المستخدم أو كلمة المرور غير صحيحة');
  success();
  return admin;
}

async function startSession(db, admin, maxAge) {
  const token = secret();
  const now = Date.now();
  const timing = sessionTiming(now, maxAge);
  const sessions = db.manager.getRepository('admin_sessions');
  await sessions.delete({ expires: LessThanOrEqual(now) });
  await sessions.insert({ hash: digest(token), username: admin.username, expires: timing.expires });
  return { admin, token, maxAge: timing.maxAge };
}

export async function adminSession(db, token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return db.manager
    .getRepository('system_admins')
    .createQueryBuilder('a')
    .select(['a.username', 'a.language'])
    .innerJoin('admin_sessions', 's', 's.username = a.username')
    .where('s.hash = :hash AND s.expires > :now', { hash: digest(token), now: Date.now() })
    .getOne();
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
  const redeemed = await db.manager.getRepository('admin_setup').delete({
    id: 1,
    hash: digest(code),
    expires: MoreThan(Date.now()),
  });
  if (redeemed.affected !== 1) fail('رمز إعداد مدير النظام غير صحيح أو انتهت صلاحيته');
  success();
  const salt = randomBytes(24).toString('hex');
  const hash = (await passwordKey(password, salt)).toString('hex');
  await db.manager.getRepository('system_admins').insert({ username, salt, hash, language });
  return startSession(db, { username, language });
}

export async function loginAdmin(db, raw) {
  const admin = await verify(db, usernameOf(raw.username), txt(raw.password, 'كلمة المرور', 200));
  return startSession(db, admin, loginMaxAge(raw.rememberMe));
}

export async function changeAdminPassword(db, admin, raw) {
  const password = newPassword(raw.password);
  const account = await verify(db, admin.username, txt(raw.current, 'كلمة المرور الحالية', 200), true);
  const salt = randomBytes(24).toString('hex');
  const hash = (await passwordKey(password, salt)).toString('hex');
  await db.manager.getRepository('system_admins').update({ username: admin.username }, { salt, hash });
  await db.manager.getRepository('admin_sessions').delete({ username: admin.username });
  return startSession(db, account);
}

export async function changeAdminLanguage(db, admin, language) {
  validateLanguage(language);
  await db.manager.getRepository('system_admins').update({ username: admin.username }, { language });
  return { username: admin.username, language };
}

export async function logoutAdmin(db, token) {
  if (token) await db.manager.getRepository('admin_sessions').delete({ hash: digest(token) });
}
