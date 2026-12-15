import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import ipaddr from 'ipaddr.js';
import { normalizeEmail } from './account-email.mjs';
import { dataDir } from './database.mjs';
import { fail } from './engine.mjs';

// One sender for the platform, independent of the farm currently signed in.
export async function initializeSmtp(db) {
  await db.exec(`CREATE TABLE IF NOT EXISTS smtp_settings (
    id INTEGER NOT NULL PRIMARY KEY CHECK (id=1),
    host TEXT NOT NULL, port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
    secure INTEGER NOT NULL CHECK (secure IN (0,1)),
    sender TEXT NOT NULL, auth_user TEXT NOT NULL, password_cipher TEXT NOT NULL,
    enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
    version INTEGER NOT NULL CHECK (version>0)
  )`);
}

// Keep the key outside both databases and their backups. A shared deployment
// must provision the same FARM_SMTP_KEY on all application servers.
function encryptionKey(create) {
  let key = process.env.FARM_SMTP_KEY?.trim();
  if (!key) {
    const file = path.join(dataDir(), 'smtp.key');
    try {
      key = readFileSync(file, 'utf8').trim();
    } catch (error) {
      if (!create || error.code !== 'ENOENT') throw error;
      mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
      key = randomBytes(32).toString('base64');
      writeFileSync(file, key + '\n', { flag: 'wx', mode: 0o600 });
    }
  }
  if (!/^[A-Za-z0-9+/]{43}=$/.test(key)) throw new Error('Invalid SMTP key');
  return Buffer.from(key, 'base64');
}

function identity({ host, port, secure, user }) {
  return JSON.stringify([host, port, secure, user]);
}

function encrypt(settings) {
  if (!settings.password) return '';
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', encryptionKey(true), iv);
    cipher.setAAD(Buffer.from(identity(settings)));
    const encrypted = Buffer.concat([cipher.update(settings.password, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  } catch {
    fail('تعذّر تشفير كلمة مرور البريد. راجع مفتاح التشفير وصلاحيات مجلد البيانات.');
  }
}

function passwordFor(settings) {
  if (!settings.ciphertext) return settings.password || '';
  try {
    const raw = Buffer.from(settings.ciphertext, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(false), raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(identity(settings)));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    fail('تعذّر فتح كلمة مرور البريد المحفوظة. تحقّق من مفتاح التشفير أو أدخل كلمة المرور مجددًا.');
  }
}

function environment() {
  const host = process.env.SMTP_HOST?.trim().toLowerCase();
  const from = process.env.SMTP_FROM?.trim();
  const user = process.env.SMTP_USER || '';
  const password = process.env.SMTP_PASS || '';
  const tls = process.env.SMTP_SECURE;
  const port = Number(process.env.SMTP_PORT || (tls === 'true' ? 465 : 587));
  if (!host || !from || !validPort(port) || !!user !== !!password || (tls && !['true', 'false'].includes(tls)))
    return;
  const secure = tls ? tls === 'true' : port === 465;
  return { host, port, secure, from, user, password, enabled: true, version: 0, source: 'environment' };
}

async function current(db) {
  const row = await db.prepare('SELECT * FROM smtp_settings WHERE id=1').get();
  if (!row)
    return (
      environment() ?? {
        host: '',
        port: 587,
        secure: false,
        from: '',
        user: '',
        enabled: false,
        version: 0,
        source: 'none',
      }
    );
  return {
    host: row.host,
    port: row.port,
    secure: !!row.secure,
    from: row.sender,
    user: row.auth_user,
    ciphertext: row.password_cipher,
    enabled: !!row.enabled,
    version: row.version,
    source: 'database',
  };
}

// Explicit projection: neither the password nor ciphertext goes to a client.
export async function publicSmtp(db) {
  const settings = await current(db);
  const { host, port, secure, from, user, enabled, version, source } = settings;
  return {
    host,
    port,
    secure,
    from,
    user,
    enabled,
    version,
    source,
    hasPassword: !!(settings.password || settings.ciphertext),
  };
}

export async function savedSmtp(db, { forTest = false } = {}) {
  const settings = await current(db);
  if (settings.source === 'none' || (!forTest && !settings.enabled)) return;
  try {
    return { ...settings, password: passwordFor(settings) };
  } catch {
    // A missing key must never reveal deployment details or prevent the use
    // of an already issued code. The admin test gives a more specific error.
    console.error('Cannot decrypt SMTP credentials');
    return;
  }
}

function validPort(port) {
  return Number.isInteger(port) && port > 0 && port <= 65535;
}

function validHost(host) {
  if (isIP(host)) return true;
  if (host === 'localhost') return true;
  if (!host.includes('.') || /^[0-9.]+$/.test(host)) return false;
  return host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

export function permittedAddress(address, settings) {
  // Preserve an existing server-configured relay. Dashboard inputs cannot
  // select internal destinations unless the server operator opts in.
  if (ipaddr.process(address).range() === 'unicast') return true;
  const legacy = environment();
  if (
    legacy &&
    legacy.host === settings.host &&
    legacy.port === settings.port &&
    legacy.secure === settings.secure
  )
    return true;
  return (
    process.env.FARM_SMTP_ALLOW_LOCAL === '1' &&
    ['loopback', 'private', 'uniqueLocal'].includes(ipaddr.process(address).range())
  );
}

function textField(value, length) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value) || value.length > length)
    fail('راجع بيانات خادم البريد.');
  return value;
}

// This prepares a single validated snapshot for either test or save. Never
// forward an existing password to a different server, port or auth identity.
export async function smtpDraft(db, body) {
  const existing = await current(db);
  if (!Number.isSafeInteger(body.version) || body.version < 0) fail('راجع بيانات خادم البريد.');
  if (body.version !== existing.version) return;
  const host = textField(body.host, 253).trim().toLowerCase();
  const { port, secure, enabled } = body;
  const from = normalizeEmail(body.from);
  const user = textField(body.user ?? '', 254).trim();
  let password = textField(body.password ?? '', 1024);
  if (!validHost(host) || !validPort(port) || typeof secure !== 'boolean' || typeof enabled !== 'boolean')
    fail('راجع بيانات خادم البريد.');
  const draft = { host, port, secure, from, user, enabled, version: existing.version };
  if ((isIP(host) || host === 'localhost') && !permittedAddress(host === 'localhost' ? '127.0.0.1' : host, draft))
    fail('عنوان خادم البريد غير مسموح به على هذا الخادم.');
  if (user && !password && identity(draft) === identity(existing)) password = passwordFor(existing);
  if (user && !password) fail('أدخل كلمة مرور البريد عند تغيير إعدادات الاتصال أو اسم المستخدم.');
  if (!user && password) fail('أدخل اسم مستخدم البريد مع كلمة المرور.');
  return { ...draft, password };
}

export async function saveSmtp(db, draft) {
  const { host, port, secure, from, user, enabled, version } = draft;
  // withPlatform serializes admin writes, including the version check above.
  await db
    .prepare(
      `INSERT INTO smtp_settings
      (id,host,port,secure,sender,auth_user,password_cipher,enabled,version)
    VALUES(1,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      host=excluded.host,port=excluded.port,secure=excluded.secure,sender=excluded.sender,
      auth_user=excluded.auth_user,password_cipher=excluded.password_cipher,
      enabled=excluded.enabled,version=excluded.version`,
    )
    .run(host, port, Number(secure), from, user, encrypt(draft), Number(enabled), version + 1);
  return publicSmtp(db);
}
