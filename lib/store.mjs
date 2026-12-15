import { initializeSchema } from './tenant-schema.mjs';
import { initializeAdmins } from './admin-auth.mjs';
import { initializeSmtp, savedSmtp } from './smtp-settings.mjs';
import { beginEmail, initializeEmailLog } from './email-log.mjs';
import { initializeEmail, issueReset, linkEmail, normalizeEmail, verifyReset } from './account-email.mjs';
import {
  initializeSubscriptions,
  createSubscription,
  ownerSubscription,
  renewalHistory,
  readRenewal,
  requestRenewal,
  canAccessFarm,
  requireFarmAccess,
} from './subscriptions.mjs';
import { lockTenant, transact } from './database.mjs';
import { backfillTranslations } from './backfill.mjs';
import { completeTranslations, createInputTexts, isKilogram, validateLanguage } from './input-texts.mjs';
import { farmName, translator } from './server-locales.mjs';
import {
  publishChange,
  queueAccessCheck,
  queueLanguageChange,
  queueTranslationChanges,
} from './language-events.mjs';
export { database, dataDir } from './database.mjs';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import {
  compute,
  normalizeEvent,
  code,
  txt,
  date,
  monthEnd,
  prevDay,
  today,
  fail,
  interpolate,
} from './engine.mjs';

const attempts = new Map();
const deriveKey = promisify(scrypt);
let initialized;
async function initializeStore() {
  await transact(async (db) => {
    const { legacy } = await initializeSchema(db);
    if (legacy) await createStore(db, 'main').initialize();
    await initializeAdmins(db);
    await initializeSubscriptions(db);
    await initializeEmail(db);
    await initializeSmtp(db);
    await initializeEmailLog(db);
  });
  // Reconcile once per server process, after any legacy tables have migrated.
  // A model outage must not prevent login or access to original records.
  try {
    const { failed } = await backfillTranslations();
    if (failed) console.warn(`تعذّر استكمال ${failed} ترجمة. أعد المحاولة باستخدام pnpm translation:backfill`);
  } catch {
    console.warn('تعذّر استكمال ترجمة المدخلات السابقة. أعد المحاولة باستخدام pnpm translation:backfill');
  }
}
const sha = (value) => createHash('sha256').update(value).digest('hex');

export function tenantCode(value) {
  const id = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(id))
    fail('استخدم لرمز المزرعة من 3 إلى 40 حرفًا إنجليزيًا أو رقمًا، ويمكن وضع شرطة بينهما');
  return id;
}

// Revalidate account and role after acquiring the farm's write lock. A session
// could have been revoked while this request waited for another writer.
async function session(db, token) {
  if (!token || !/^[-_A-Za-z0-9]{43}$/.test(token)) return null;
  const account = await db
    .prepare(
      `SELECT u.tenant_id AS tenant,u.username,u.name,u.role,u.preferred_language AS language,e.email,
        p.active,p.starts_on,p.ends_on,p.cancelled
    FROM sessions s JOIN users u ON u.tenant_id=s.tenant_id AND u.username=s.username
    LEFT JOIN account_emails e ON e.tenant_id=u.tenant_id AND e.username=u.username
    JOIN tenant_subscriptions p ON p.tenant_id=s.tenant_id
    WHERE s.hash=? AND s.expires>? AND u.active=1`,
    )
    .get(sha(token), Date.now());
  if (!canAccessFarm(account)) return null;
  const { tenant, username, name, role, language, email } = account;
  return { tenant, username, name, role, language, ...(email && { email }) };
}

async function ensureStore() {
  initialized ??= initializeStore().catch((error) => {
    initialized = undefined;
    throw error;
  });
  await initialized;
}

// Administrative writes take a reserved lock, then the affected farm's lock.
// Other farms can keep working during provisioning and suspension.
export async function withPlatform(work, write, onTranslation) {
  await ensureStore();
  const afterCommit = new Set();
  const jobs = [];
  const result = await transact(
    async (db) => {
      const provision = async (body, actor, siteLanguage) => {
        const tenant = tenantCode(body.tenant);
        await lockTenant(db, tenant);
        const store = createStore(db, tenant, afterCommit, jobs, new Set());
        await store.provision(body, validateLanguage(body.language), { actor, body, siteLanguage });
      };
      return work(db, provision, afterCommit);
    },
    write,
    '@admin',
  );
  for (const key of afterCommit) publishChange(key);
  if (jobs.length) onTranslation((await completeTranslations(jobs)) ? 'complete' : 'partial');
  return result;
}

export async function withStore(work, write, onTranslation, { token, signInTenant, signInEmail } = {}) {
  await ensureStore();
  const afterCommit = new Set();
  const editedScopes = new Set();
  const jobs = [];
  let tenant;
  // PostgreSQL resolves the scope before taking its farm lock. SQLite already
  // holds a write transaction. In both cases login and recovery recheck that
  // the address still belongs to this farm inside the locked transaction.
  const emailScope = async (db) => {
    const row = await db.prepare('SELECT tenant_id FROM account_emails WHERE email=?').get(signInEmail);
    // This non-registerable scope never falls back to a real farm.
    tenant = row?.tenant_id ?? '@unlinked';
    return row?.tenant_id;
  };
  const writeScope = token
    ? async (db) => (await db.prepare('SELECT tenant_id FROM sessions WHERE hash=?').get(sha(token)))?.tenant_id
    : signInEmail
      ? emailScope
      : signInTenant;
  const notify = (db) => queueTranslationChanges(db, tenant, editedScopes, afterCommit);
  const result = await transact(
    async (db) => {
      const account = await session(db, token);
      // A tenant selector is allowed only for registration and credential checks.
      if (signInEmail && !db.pg) await emailScope(db);
      tenant = account?.tenant ?? tenant ?? signInTenant ?? 'main';
      const result = await work(createStore(db, tenant, afterCommit, jobs, editedScopes), account);
      // Manual corrections can be announced in the same transaction. When
      // regenerating translations, wait for the final localized values instead.
      if (editedScopes.size && !jobs.length) await notify(db);
      return result;
    },
    write,
    writeScope,
  );
  if (jobs.length) {
    const complete = await completeTranslations(jobs);
    onTranslation?.(complete ? 'complete' : 'partial');
    if (editedScopes.size) {
      try {
        await transact(notify, false);
      } catch {
        // The edit has already committed. Still refresh clients on this server.
        for (const scope of editedScopes) afterCommit.add(tenant + ':translations:' + scope);
        console.warn('تعذّر إرسال إشعار تحديث الترجمات إلى الخوادم الأخرى');
      }
    }
  }
  for (const key of afterCommit) publishChange(key);
  return result;
}
export function modeOf(v) {
  if (!['demo', 'live'].includes(v)) fail('اختر قاعدة بيانات صالحة');
  return v;
}
function createStore(db, tenant, afterCommit, jobs, editedScopes) {
  const texts = createInputTexts(db, audit, jobs, editedScopes, tenant);

  async function initialize(farm = 'مزرعتي') {
    // Never import the accounting test fixture or post an opening balance.
    // Existing datasets (including legacy examples) are left untouched.
    for (const [mode, name] of [
      ['live', farm],
      ['demo', 'مزرعة البيض — مثال تعليمي'],
    ]) {
      const created = await db
        .prepare(
          `INSERT INTO datasets(tenant_id,mode,name,start)
        VALUES(?,?,?,?) ON CONFLICT(tenant_id,mode) DO NOTHING RETURNING mode`,
        )
        .get(tenant, mode, name, today());
      if (!created) continue;
      await insertMaster(mode, 'location', { code: 'MAIN', name: 'المستودع الرئيسي' });
      await insertMaster(mode, 'barn', { code: 'H01', name: 'الحظيرة الأولى' });
    }
  }
  async function legacyDemo() {
    return (
      tenant === 'main' &&
      !!(await db
        .prepare("SELECT 1 FROM audit WHERE tenant_id=? AND mode='demo' AND action='seed' LIMIT 1")
        .get(tenant))
    );
  }
  async function audit(mode, action, actor, detail) {
    await db
      .prepare('INSERT INTO audit(tenant_id,mode,action,actor,time,detail) VALUES(?,?,?,?,?,?)')
      .run(tenant, mode, action, actor, new Date().toISOString(), detail);
  }
  async function insertMaster(mode, kind, x) {
    await db
      .prepare('INSERT INTO masters(tenant_id,mode,kind,code,payload) VALUES(?,?,?,?,?)')
      .run(tenant, mode, kind, x.code, JSON.stringify(x));
  }
  async function insertEvent(mode, e, actor) {
    await db
      .prepare('INSERT INTO events(tenant_id,mode,ref,date,type,payload,author,created) VALUES(?,?,?,?,?,?,?,?)')
      .run(tenant, mode, e.ref, e.date, e.type, JSON.stringify(e), actor, new Date().toISOString());
  }
  async function load(mode, all = false) {
    modeOf(mode);
    const ds = await db.prepare('SELECT * FROM datasets WHERE tenant_id=? AND mode=?').get(tenant, mode);
    const masters = await db
      .prepare('SELECT kind,payload FROM masters WHERE tenant_id=? AND mode=? ORDER BY code')
      .all(tenant, mode);
    const ev = await db
      .prepare(
        'SELECT seq,payload,voided,author,created,void_reason FROM events WHERE tenant_id=? AND mode=? ORDER BY seq',
      )
      .all(tenant, mode);
    return {
      mode,
      name: ds.name,
      start: ds.start,
      closedThrough: ds.closed_through,
      barns: masters.filter((r) => r.kind === 'barn').map((r) => JSON.parse(r.payload)),
      items: masters.filter((r) => r.kind === 'item').map((r) => JSON.parse(r.payload)),
      locations: masters.filter((r) => r.kind === 'location').map((r) => JSON.parse(r.payload)),
      events: ev
        .filter((r) => all || !r.voided)
        .map((r) => ({
          ...JSON.parse(r.payload),
          seq: r.seq,
          voided: !!r.voided,
          author: r.author,
          created: r.created,
          voidReason: r.void_reason,
        })),
    };
  }
  function latestMonth(data) {
    return data.events
      .filter((e) => !e.voided)
      .reduce((m, e) => (e.date.slice(0, 7) > m ? e.date.slice(0, 7) : m), data.start.slice(0, 7));
  }
  async function localizedData(mode, language = 'ar', t) {
    return texts.localize(await load(mode), language, t);
  }
  async function checkAll(mode, language) {
    const data = await localizedData(mode, language);
    return compute(data, latestMonth(data));
  }
  async function saveEvent(mode, raw, actor, language) {
    const e = normalizeEvent(raw);
    delete e.seq;
    const data = await load(mode);
    if (e.date < data.start) fail('التاريخ قبل بداية التسجيل؛ راجع الإعدادات');
    if (e.date <= data.closedThrough) fail('الفترة مقفلة؛ لا يمكن التعديل');
    if (mode === 'live' && e.date > today()) fail('لا تُسجل عملية مستقبلية على البيانات الفعلية');
    const found = await db
      .prepare('SELECT payload,voided FROM events WHERE tenant_id=? AND mode=? AND ref=?')
      .get(tenant, mode, e.ref);
    if (found) {
      if (!found.voided && JSON.stringify(JSON.parse(found.payload)) === JSON.stringify(e))
        return { ref: e.ref, alreadySaved: true };
      fail('رقم المستند مستخدم مسبقًا: {ref}', { ref: e.ref });
    }
    await insertEvent(mode, e, actor);
    await checkAll(mode, language);
    await texts.saveOriginal(mode, 'event', e.ref, e, language);
    await audit(mode, 'add', actor, e.ref + ' · ' + e.type);
    return { ref: e.ref, alreadySaved: false };
  }
  async function voidEvent(mode, ref, reason, actor, language) {
    ref = txt(ref, 'رقم المستند', 80);
    reason = txt(reason, 'سبب الإلغاء', 500);
    const data = await load(mode);
    const row = await db
      .prepare('SELECT date,voided FROM events WHERE tenant_id=? AND mode=? AND ref=?')
      .get(tenant, mode, ref);
    if (!row || row.voided) fail('المستند غير موجود أو ملغى');
    if (row.date <= data.closedThrough) fail('المستند في شهر مقفل؛ افتح الفترة أولًا بصلاحية المالك');
    await db
      .prepare('UPDATE events SET voided=1,void_reason=? WHERE tenant_id=? AND mode=? AND ref=?')
      .run(reason, tenant, mode, ref);
    await checkAll(mode, language);
    await audit(mode, 'void', actor, ref + ' — ' + reason);
    return { ref };
  }
  async function addMaster(mode, kind, raw, actor, language) {
    if (!['barn', 'item', 'location'].includes(kind)) fail('تعريف غير صالح');
    const x = { code: code(raw.code), name: txt(raw.name, 'الاسم') };
    if (kind === 'item') {
      x.group = txt(raw.group, 'المجموعة');
      if (!['feed', 'medicine', 'packing', 'other'].includes(x.group)) fail('مجموعة غير صالحة');
      x.unit = txt(raw.unit, 'الوحدة', 30);
      if (isKilogram(x.unit)) x.unit = 'كجم';
      if (x.group === 'feed' && x.unit !== 'كجم') fail('وحدة الأعلاف يجب أن تكون كجم؛ حول الأكياس إلى كيلوجرامات');
    }
    if (
      await db
        .prepare('SELECT 1 FROM masters WHERE tenant_id=? AND mode=? AND kind=? AND code=?')
        .get(tenant, mode, kind, x.code)
    )
      fail('الرمز مستخدم');
    await insertMaster(mode, kind, x);
    await texts.saveOriginal(mode, kind, x.code, x, language);
    await audit(mode, 'master', actor, kind + ' ' + x.code);
    return x;
  }
  async function settings(mode, raw, actor, language = 'ar', t = translator(language)) {
    const old = await load(mode, true),
      start = date(raw.start, 'بداية التسجيل'),
      name = txt(raw.name, 'اسم المزرعة');
    if (old.events.length && start !== old.start) fail('لا تتغير بداية التسجيل بعد إضافة حركة، حتى الملغاة');
    if (mode === 'live' && start > today()) fail('تاريخ البداية مستقبلي');
    // Changing the date alone must not persist a localized default farm name.
    const saved = await texts.translatedName(mode, 'farm', mode, language);
    const changed = name !== (saved ?? farmName(old, t));
    if (changed) {
      await texts.saveOriginal(mode, 'farm', mode, { name }, language, old);
      editedScopes.add(mode);
    }
    await db.prepare('UPDATE datasets SET start=? WHERE tenant_id=? AND mode=?').run(start, tenant, mode);
    await audit(mode, 'settings', actor, (changed || saved ? name : old.name) + ' · ' + start);
    return { name, start };
  }
  async function closePeriod(mode, month, confirmed, actor, t = interpolate, language) {
    const data = await localizedData(mode, language, t),
      end = monthEnd(month);
    if (end <= data.closedThrough || end < data.start) fail('فترة غير صالحة للإقفال');
    if (end >= today()) fail('لا يقفل الشهر قبل انتهائه');
    if (confirmed !== true) fail('أكد مراجعة الجرد والفواتير والاستحقاقات');
    if (!data.events.some((e) => e.date <= end)) fail('لا توجد حركات في الفترة');
    const r = compute(data, month, t);
    const issues = r.warnings.filter((w) => monthEnd(w.month) > data.closedThrough);
    if (issues.length)
      fail('أكمل المراجعات قبل الإقفال: {issues}', {
        issues: issues
          .slice(0, 4)
          .map((w) => w.month + ' ' + w.flock + ' ' + w.message)
          .join(t('؛ ')),
      });
    await db.prepare('UPDATE datasets SET closed_through=? WHERE tenant_id=? AND mode=?').run(end, tenant, mode);
    await audit(
      mode,
      'close',
      actor,
      month + ' · نتيجة التشغيل (هللة): ' + r.report.result + ' · ميزان: ' + r.trialTotal,
    );
    return { closedThrough: end };
  }
  async function reopenPeriod(mode, reason, actor) {
    reason = txt(reason, 'سبب إعادة الفتح', 500);
    const data = await load(mode);
    if (!data.closedThrough) fail('لا توجد فترة مقفلة');
    const prev = prevDay(data.closedThrough.slice(0, 7) + '-01');
    const next = prev < data.start ? '' : prev;
    await db.prepare('UPDATE datasets SET closed_through=? WHERE tenant_id=? AND mode=?').run(next, tenant, mode);
    await audit(mode, 'reopen', actor, data.closedThrough + ' — ' + reason);
    return { closedThrough: next };
  }
  async function getAudit(mode) {
    return await db
      .prepare(
        'SELECT action,actor,time,detail FROM audit WHERE tenant_id=? AND mode=? ORDER BY id DESC LIMIT 500',
      )
      .all(tenant, mode);
  }
  // Compatibility with the original first-owner setup, only on an empty installation.
  async function needsSetup() {
    return !(await db.prepare('SELECT 1 FROM users LIMIT 1').get());
  }
  const roles = ['owner', 'accountant', 'warehouse', 'worker'];
  function credentials(raw) {
    const username = txt(raw.username, 'اسم المستخدم', 40).toLowerCase();
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) fail('اسم المستخدم من 3 إلى 40 حرفًا لاتينيًا أو رقمًا');
    const password = txt(raw.password, 'كلمة المرور', 200);
    if (password.length < 10) fail('كلمة المرور 10 أحرف على الأقل');
    const name = txt(raw.name, 'الاسم', 80);
    return { username, password, name };
  }
  async function passwordHash(password, salt) {
    return (await deriveKey(password, salt, 64)).toString('hex');
  }
  async function addUser(raw, role, preference, siteLanguage) {
    const { username, password, name } = credentials(raw);
    const language = preference === undefined ? null : validateLanguage(preference);
    if (!roles.includes(role)) fail('صلاحية غير صالحة');
    if (await db.prepare('SELECT 1 FROM users WHERE tenant_id=? AND username=?').get(tenant, username))
      fail('اسم المستخدم مستخدم');
    const salt = randomBytes(24).toString('hex');
    await db
      .prepare(
        'INSERT INTO users(tenant_id,username,name,role,salt,hash,preferred_language) VALUES(?,?,?,?,?,?,?)',
      )
      .run(tenant, username, name, role, salt, await passwordHash(password, salt), language);
    await texts.saveOriginal('global', 'user', username, { name }, siteLanguage);
    return { username, name, role, language };
  }
  async function provision(raw, language, managed) {
    const farm = txt(raw.farmName, 'اسم المزرعة');
    const email = normalizeEmail(raw.email);
    if (tenant === 'main') fail('رمز المزرعة محجوز أو مستخدم');
    const added = await db
      .prepare('INSERT INTO tenants(id,created) VALUES(?,?) ON CONFLICT(id) DO NOTHING RETURNING id')
      .get(tenant, new Date().toISOString());
    if (!added) fail('رمز المزرعة محجوز أو مستخدم');
    await createSubscription(db, tenant, managed);
    // The owner's preferred UI language can differ from the language used by
    // the administrator to enter the two display names.
    const source = managed?.siteLanguage ?? language;
    const user = await addUser(raw, 'owner', language, source);
    await linkEmail(db, tenant, user.username, email);
    await initialize(farm);
    await texts.saveOriginal('live', 'farm', 'live', { name: farm }, source);
    return { ...user, email };
  }
  async function register(raw, language) {
    return newSession(await provision(raw, language));
  }
  async function setup(raw, language) {
    if (tenant !== 'main' || !(await needsSetup())) fail('المسؤول موجود بالفعل');
    await db
      .prepare('INSERT INTO tenants(id,created) VALUES(?,?) ON CONFLICT(id) DO NOTHING')
      .run(tenant, new Date().toISOString());
    await initialize();
    await db
      .prepare('INSERT INTO tenant_subscriptions(tenant_id) VALUES(?) ON CONFLICT(tenant_id) DO NOTHING')
      .run(tenant);
    const user = await addUser(raw, 'owner', language, language);
    if (raw.email !== undefined) {
      user.email = normalizeEmail(raw.email);
      await linkEmail(db, tenant, user.username, user.email);
    }
    return await newSession(user);
  }
  async function createUser(raw, actor, language) {
    const user = await addUser(raw, txt(raw.role, 'الصلاحية'), raw.language, language);
    await audit('live', 'user', actor, 'إضافة ' + user.username + ' / ' + user.role);
    return user;
  }
  async function listUsers(language = 'ar') {
    return await db
      .prepare(
        `SELECT u.username,COALESCE(t.value,src.value,u.name) AS name,u.role,u.active,u.preferred_language AS language,
          t.origin AS "nameOrigin"
        FROM users u LEFT JOIN input_texts t ON t.tenant_id=u.tenant_id AND t.mode='global' AND t.kind='user' AND t.field='name'
          AND t.record_key=u.username AND t.language=?
        LEFT JOIN input_texts src ON src.tenant_id=u.tenant_id AND src.mode='global' AND src.kind='user' AND src.field='name'
          AND src.record_key=u.username AND src.origin='source' WHERE u.tenant_id=? ORDER BY u.username`,
      )
      .all(validateLanguage(language), tenant);
  }
  async function changeUserLanguage(raw, actor) {
    const username = txt(raw.username, 'اسم المستخدم', 40);
    if (!(await db.prepare('SELECT 1 FROM users WHERE tenant_id=? AND username=?').get(tenant, username)))
      fail('الحساب غير موجود');
    const language = await changeLanguage(username, raw.language);
    await audit('live', 'user', actor, 'تغيير لغة ' + username + ' / ' + language);
    return { username, language };
  }
  async function changeUser(raw, actor) {
    const username = txt(raw.username, 'اسم المستخدم', 40);
    if (username === actor) fail('لا يمكن تعطيل حسابك من هذه الشاشة');
    const target = await db
      .prepare('SELECT role FROM users WHERE tenant_id=? AND username=?')
      .get(tenant, username);
    if (!target) fail('الحساب غير موجود');
    if (raw.active !== true && raw.active !== false) fail('حالة غير صالحة');
    await db
      .prepare('UPDATE users SET active=? WHERE tenant_id=? AND username=?')
      .run(raw.active ? 1 : 0, tenant, username);
    await db.prepare('DELETE FROM sessions WHERE tenant_id=? AND username=?').run(tenant, username);
    await db.prepare('DELETE FROM password_resets WHERE tenant_id=? AND username=?').run(tenant, username);
    await audit('live', 'user', actor, (raw.active ? 'تفعيل ' : 'تعطيل ') + username);
    return { username };
  }
  async function changeLanguage(username, language) {
    validateLanguage(language);
    await db
      .prepare('UPDATE users SET preferred_language=? WHERE tenant_id=? AND username=?')
      .run(language, tenant, username);
    await queueLanguageChange(db, tenant, username, afterCommit);
    return language;
  }
  async function newSession(user, initialLanguage) {
    requireFarmAccess(await db.prepare('SELECT * FROM tenant_subscriptions WHERE tenant_id=?').get(tenant));
    // Rotating a session after a password change must not set a preference.
    let language = user.language ?? null;
    if (!language && initialLanguage) language = await changeLanguage(user.username, initialLanguage);
    const token = randomBytes(32).toString('base64url');
    await db.prepare('DELETE FROM sessions WHERE tenant_id=? AND expires<?').run(tenant, Date.now());
    await db
      .prepare('INSERT INTO sessions(tenant_id,hash,username,expires) VALUES(?,?,?,?)')
      .run(tenant, sha(token), user.username, Date.now() + 12 * 3600 * 1000);
    return {
      user: {
        tenant,
        legacyDemo: await legacyDemo(),
        username: user.username,
        ...(user.email && { email: user.email }),
        name: user.name,
        role: user.role,
        language,
      },
      token,
    };
  }

  async function login(raw, language, email) {
    const username = email || txt(raw.username, 'اسم المستخدم', 40).toLowerCase(),
      password = txt(raw.password, 'كلمة المرور', 200);
    const row = await db
      .prepare(
        `SELECT u.username,u.name,u.role,u.salt,u.hash,u.preferred_language AS language,e.email
        FROM users u LEFT JOIN account_emails e ON e.tenant_id=u.tenant_id AND e.username=u.username
        WHERE u.tenant_id=? AND ${email ? 'e.email' : 'u.username'}=? AND u.active=1`,
      )
      .get(tenant, username);
    const time = Date.now();
    const attemptKey = tenant + ':' + (row?.username ?? username);
    let a = attempts.get(attemptKey) || { count: 0, at: time };
    if (time - a.at > 60000) a = { count: 0, at: time };
    if (a.count >= 6) fail('محاولات كثيرة؛ حاول بعد دقيقة');
    const salt = row?.salt ?? 'invalid-user-dummy-salt';
    const candidate = Buffer.from(await passwordHash(password, salt), 'hex'),
      expected = Buffer.from(row?.hash ?? '0'.repeat(128), 'hex');
    if (
      !timingSafeEqual(candidate, expected) ||
      !row ||
      (email && raw.tenant && tenantCode(raw.tenant) !== tenant)
    ) {
      a.count++;
      attempts.set(attemptKey, a);
      if (attempts.size > 1000) attempts.clear();
      fail(email ? 'البريد الإلكتروني أو كلمة المرور غير صحيحة.' : 'اسم المستخدم أو كلمة المرور غير صحيحة');
    }
    attempts.delete(attemptKey);
    return await newSession(row, language);
  }
  async function logout(token) {
    if (token) await db.prepare('DELETE FROM sessions WHERE tenant_id=? AND hash=?').run(tenant, sha(token));
  }
  async function checkCurrent(raw, user) {
    const current = txt(raw.current, 'كلمة المرور الحالية', 200);
    const row = await db
      .prepare('SELECT salt,hash FROM users WHERE tenant_id=? AND username=?')
      .get(tenant, user.username);
    if (!timingSafeEqual(Buffer.from(await passwordHash(current, row.salt), 'hex'), Buffer.from(row.hash, 'hex')))
      fail('كلمة المرور الحالية غير صحيحة');
  }
  async function changeEmail(raw, user) {
    const email = normalizeEmail(raw.email);
    await checkCurrent(raw, user);
    if (email === user.email) return { email };
    // Removal cascades to any outstanding code for the previous address.
    await db.prepare('DELETE FROM account_emails WHERE tenant_id=? AND username=?').run(tenant, user.username);
    return linkEmail(db, tenant, user.username, email);
  }
  function newPassword(raw) {
    const next = txt(raw.password, 'كلمة المرور الجديدة', 200);
    if (next.length < 10) fail('كلمة المرور 10 أحرف على الأقل');
    return next;
  }
  async function replacePassword(next, username) {
    const salt = randomBytes(24).toString('hex');
    await db
      .prepare('UPDATE users SET salt=?,hash=? WHERE tenant_id=? AND username=?')
      .run(salt, await passwordHash(next, salt), tenant, username);
    await db.prepare('DELETE FROM sessions WHERE tenant_id=? AND username=?').run(tenant, username);
    await db.prepare('DELETE FROM password_resets WHERE tenant_id=? AND username=?').run(tenant, username);
    attempts.delete(tenant + ':' + username);
  }
  async function changePassword(raw, user) {
    const next = newPassword(raw);
    await checkCurrent(raw, user);
    await replacePassword(next, user.username);
    return await newSession(user);
  }
  async function resetPassword(raw, email) {
    const next = newPassword(raw);
    const account = await verifyReset(db, tenant, email, raw.code);
    if (!account) return;
    await replacePassword(next, account.username);
    await queueAccessCheck(db, tenant, afterCommit);
    return account;
  }

  return {
    initialize,
    modeOf,
    load,
    localizedData,
    inputTexts: (mode) => texts.inputTexts(modeOf(mode)),
    editText: (mode, ...args) => texts.editText(modeOf(mode), ...args),
    listTranslations: async (mode, owner) => texts.listTranslations(await load(mode), owner),
    editTranslations: (mode, body, actor) => texts.editTranslations(modeOf(mode), body, actor),
    displayUser: texts.displayUser,
    subscription: (username) => ownerSubscription(db, tenant, username),
    renewalHistory: (params, language) => renewalHistory(db, params, { tenant, language }),
    readRenewal: (username, requestId) => readRenewal(db, tenant, username, requestId, afterCommit),
    requestRenewal: (actor, version) => requestRenewal(db, tenant, actor, version, afterCommit),
    saveEvent,
    voidEvent,
    addMaster,
    settings,
    closePeriod,
    reopenPeriod,
    getAudit,
    needsSetup,
    legacyDemo,
    provision,
    register,
    setup,
    createUser,
    listUsers,
    changeUser,
    changeUserLanguage,
    changeLanguage,
    login,
    logout,
    changePassword,
    changeEmail,
    recoverySmtp: () => savedSmtp(db),
    beginEmail: (settings, message) => beginEmail(db, afterCommit, settings, { ...message, tenant }),
    requestReset: (email, language) => issueReset(db, tenant, email, language),
    resetPassword,
  };
}
