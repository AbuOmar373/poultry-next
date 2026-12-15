import { date, nextDay, fail, today, FarmError } from './engine.mjs';
import { farmName, translator } from './server-locales.mjs';
import { queueAccessCheck, queueRenewalChange, queueSubscriptionChange } from './language-events.mjs';
import { lockTenant } from './database.mjs';

const plans = ['unlimited', 'trial', 'monthly', 'annual', 'custom'];

export async function initializeSubscriptions(db) {
  const identity = db.pg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  await db.exec(`CREATE TABLE IF NOT EXISTS tenant_subscriptions (
    tenant_id TEXT PRIMARY KEY NOT NULL REFERENCES tenants(id),
    active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
    plan TEXT NOT NULL DEFAULT 'unlimited' CHECK (plan IN ('unlimited','trial','monthly','annual','custom')),
    starts_on TEXT NOT NULL DEFAULT '', ends_on TEXT NOT NULL DEFAULT '',
    cancelled INTEGER NOT NULL DEFAULT 0 CHECK(cancelled IN (0,1)),
    version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
    CHECK ((plan='unlimited' AND starts_on='' AND ends_on='') OR
      (plan<>'unlimited' AND length(starts_on)=10 AND length(ends_on)=10 AND starts_on<=ends_on))
  );
  CREATE TABLE IF NOT EXISTS platform_activity (
    id ${identity}, tenant_id TEXT NOT NULL REFERENCES tenants(id),
    actor TEXT NOT NULL, time TEXT NOT NULL, action TEXT NOT NULL,
    active INTEGER NOT NULL, plan TEXT NOT NULL, starts_on TEXT NOT NULL, ends_on TEXT NOT NULL,
    cancelled INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS renewal_requests (
    id ${identity}, tenant_id TEXT NOT NULL REFERENCES tenant_subscriptions(tenant_id),
    requested_by TEXT NOT NULL, requested_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','declined')),
    resolved_at TEXT, resolved_by TEXT,
    CHECK ((status='pending' AND resolved_at IS NULL AND resolved_by IS NULL) OR
           (status<>'pending' AND resolved_at IS NOT NULL AND resolved_by IS NOT NULL))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS renewal_pending ON renewal_requests(tenant_id) WHERE status='pending';
  CREATE INDEX IF NOT EXISTS renewal_latest ON renewal_requests(tenant_id,id DESC);
  CREATE TABLE IF NOT EXISTS renewal_notifications (
    tenant_id TEXT NOT NULL, username TEXT NOT NULL,
    request_id INTEGER NOT NULL REFERENCES renewal_requests(id) ON DELETE CASCADE,
    PRIMARY KEY (tenant_id,username),
    FOREIGN KEY (tenant_id,username) REFERENCES users(tenant_id,username) ON DELETE CASCADE
  );
  INSERT INTO tenant_subscriptions(tenant_id)
    SELECT id FROM tenants WHERE 1=1 ON CONFLICT(tenant_id) DO NOTHING;`);
  // Upgrade existing installations in place. Historical decisions have no
  // reason and do not create unread notifications during migration.
  const column = `decline_reason TEXT CHECK(decline_reason IS NULL OR
    (status='declined' AND length(decline_reason) BETWEEN 1 AND 500))`;
  if (db.pg) await db.exec('ALTER TABLE renewal_requests ADD COLUMN IF NOT EXISTS ' + column);
  else if (
    !db
      .prepare('PRAGMA table_info(renewal_requests)')
      .all()
      .some((field) => field.name === 'decline_reason')
  )
    db.exec('ALTER TABLE renewal_requests ADD COLUMN ' + column);
}

// Dates are calendar days in Riyadh. Both end points belong to the term.
// Manual suspension and subscription cancellation are separate controls.
function subscriptionStatus(row, day) {
  if (row.cancelled) return 'cancelled';
  if (row.starts_on && row.starts_on > day) return 'scheduled';
  if (row.ends_on && row.ends_on < day) return 'expired';
  return 'active';
}

export function canAccessFarm(row, day = today()) {
  return !!row?.active && subscriptionStatus(row, day) === 'active';
}

export class FarmAccessError extends FarmError {}

export function requireFarmAccess(row) {
  if (!row?.active) throw new FarmAccessError('أوقف مدير النظام هذه المزرعة. تواصل معه لإعادة تفعيلها.');
  const status = subscriptionStatus(row, today());
  if (status === 'scheduled') throw new FarmAccessError('لم يبدأ اشتراك المزرعة بعد.');
  if (status === 'cancelled') throw new FarmAccessError('اشتراك المزرعة ملغى. تواصل مع مدير النظام.');
  if (status === 'expired') throw new FarmAccessError('انتهى اشتراك المزرعة. تواصل مع مدير النظام للتجديد.');
}

function term({ plan, start, end }) {
  if (!plans.includes(plan)) fail('اختر خطة اشتراك صالحة');
  if (plan === 'unlimited') {
    if ((start ?? '') !== '' || (end ?? '') !== '') fail('الاشتراك غير المحدود لا يحتاج إلى تواريخ');
    return { plan, starts_on: '', ends_on: '' };
  }
  const starts_on = date(start, 'بداية الاشتراك');
  const ends_on = date(end, 'نهاية الاشتراك');
  if (starts_on > ends_on) fail('تاريخ نهاية الاشتراك يسبق بدايته');
  return { plan, starts_on, ends_on };
}

async function record(db, tenant, actor, action, row) {
  await db
    .prepare(
      `INSERT INTO platform_activity
    (tenant_id,actor,time,action,active,plan,starts_on,ends_on,cancelled)
    VALUES(?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      tenant,
      actor,
      new Date().toISOString(),
      action,
      Number(row.active),
      row.plan,
      row.starts_on,
      row.ends_on,
      Number(row.cancelled),
    );
}

// Public sign-up never accepts subscription or account-state fields.
export async function createSubscription(db, tenant, managed) {
  const row = managed ? term(managed.body) : { plan: 'unlimited', starts_on: '', ends_on: '' };
  await db
    .prepare('INSERT INTO tenant_subscriptions(tenant_id,plan,starts_on,ends_on) VALUES(?,?,?,?)')
    .run(tenant, row.plan, row.starts_on, row.ends_on);
  if (managed) await record(db, tenant, managed.actor, 'create', { ...row, active: 1, cancelled: 0 });
}

// Keep past requests for the audit trail. Both views show the latest decision
// for the farm, even after the subscription has been extended.
const renewalFields =
  'r.id AS request_id,r.requested_by,r.requested_at,r.status AS request_status,r.resolved_at,r.decline_reason';
const latestRenewal = `LEFT JOIN renewal_requests r ON r.tenant_id=s.tenant_id AND r.id=(
  SELECT id FROM renewal_requests WHERE tenant_id=s.tenant_id ORDER BY id DESC LIMIT 1
)`;

function renewal(row) {
  return row.request_id == null
    ? null
    : {
        id: row.request_id,
        requestedBy: row.requested_by,
        requestedAt: row.requested_at,
        status: row.request_status,
        resolvedAt: row.resolved_at,
        reason: row.decline_reason,
      };
}

export async function pendingRenewals(db) {
  return db
    .prepare("SELECT tenant_id AS tenant,id FROM renewal_requests WHERE status='pending' ORDER BY tenant_id")
    .all();
}

// Page the original requests, including those that predate notifications.
// Only platform administrators may leave the farm scope unrestricted.
export async function renewalHistory(db, params, { tenant, admin = false, language = 'ar' }) {
  const status = params.get('status') ?? '';
  const requestedPage = params.get('page') ?? '1';
  const start = params.get('from') || '';
  const end = params.get('to') || '';
  const format = params.get('format') ?? '';
  if (!['', 'xlsx', 'pdf'].includes(format)) fail('صيغة تصدير السجل غير مدعومة.');
  if ((start && date(start) !== start) || (end && date(end) !== end)) fail('راجع {label}', { label: 'التاريخ' });
  if (start && end && start > end) fail('يجب ألا يسبق تاريخ النهاية تاريخ البداية.');
  if (!['', 'pending', 'approved', 'declined'].includes(status)) fail('حالة طلب التجديد غير صالحة.');
  if (!/^[1-9]\d*$/.test(requestedPage) || !Number.isSafeInteger(Number(requestedPage)))
    fail('رقم صفحة السجل غير صالح.');
  const where = [];
  const args = [];
  if (!admin || tenant) {
    where.push('r.tenant_id=?');
    args.push(tenant);
  }
  if (status) {
    where.push('r.status=?');
    args.push(status);
  }
  // requested_at is stored as UTC ISO text. Convert the two Riyadh midnights
  // once, keeping the column comparable and the last local day inclusive.
  const midnight = (day) => new Date(day + 'T00:00:00+03:00').toISOString();
  if (start) {
    where.push('r.requested_at>=?');
    args.push(midnight(start));
  }
  if (end) {
    where.push('r.requested_at<?');
    args.push(midnight(nextDay(end)));
  }
  const scope = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const from = 'FROM renewal_requests r';
  const pageSize = 12;
  let total, page;
  if (!format) {
    total = Number((await db.prepare('SELECT COUNT(*) AS n ' + from + scope).get(...args)).n);
    page = Math.min(Number(requestedPage), Math.max(1, Math.ceil(total / pageSize)));
    args.push(pageSize, (page - 1) * pageSize);
  } else {
    args.unshift(language);
  }
  // Fetch names only for the matching farms, in the same snapshot as the requests.
  const names = format
    ? `LEFT JOIN datasets d ON d.tenant_id=r.tenant_id AND d.mode='live'
    LEFT JOIN input_texts fn ON fn.tenant_id=r.tenant_id AND fn.mode='live' AND fn.kind='farm'
      AND fn.record_key='live' AND fn.field='name' AND fn.language=?
    LEFT JOIN input_texts fs ON fs.tenant_id=r.tenant_id AND fs.mode='live' AND fs.kind='farm'
      AND fs.record_key='live' AND fs.field='name' AND fs.origin='source'`
    : '';
  const records = await db
    .prepare(
      `SELECT r.tenant_id, ${renewalFields}${admin ? ',r.resolved_by' : ''}
       ${format ? ',d.name AS farm,COALESCE(fn.value,fs.value) AS localized' : ''}
       ${from} ${names}${scope} ORDER BY r.id DESC ${format ? '' : 'LIMIT ? OFFSET ?'}`,
    )
    .all(...args);
  const t = translator(language);
  const rows = records.map((row) => ({
    tenant: row.tenant_id,
    ...renewal(row),
    ...(admin ? { resolvedBy: row.resolved_by } : {}),
    ...(format ? { farm: row.localized ?? farmName({ mode: 'live', name: row.farm }, t) } : {}),
  }));
  if (format) {
    if (!rows.length) fail('لا توجد طلبات مطابقة للتصدير.');
    return { format, rows, tenant, admin, language, start, end, status };
  }
  return { rows, total, page, pageSize };
}

export async function ownerSubscription(db, tenant, username) {
  const row = await db
    .prepare(
      `SELECT s.*, ${renewalFields}, n.request_id AS unread_id FROM tenant_subscriptions s
    ${latestRenewal}
    LEFT JOIN renewal_notifications n ON n.tenant_id=s.tenant_id AND n.username=? AND n.request_id=r.id
    WHERE s.tenant_id=?`,
    )
    .get(username, tenant);
  const day = today();
  const daysRemaining = row.ends_on ? (Date.parse(row.ends_on) - Date.parse(day)) / 86400000 : null;
  return {
    ...snapshot(row),
    today: day,
    version: row.version,
    subscriptionStatus: subscriptionStatus(row, day),
    daysRemaining,
    expiring: daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= 7 && canAccessFarm(row, day),
    renewal: renewal(row),
    decisionUnread: row.unread_id != null,
  };
}

// Acknowledgment is per account. An old tab cannot dismiss a newer decision
// and reading a notification never changes the subscription's edit version.
export async function readRenewal(db, tenant, username, requestId, afterCommit) {
  if (!Number.isSafeInteger(requestId)) return false;
  const { renewal } = await ownerSubscription(db, tenant, username);
  if (renewal?.id !== requestId || renewal.status === 'pending') return false;
  const removed = await db
    .prepare(
      'DELETE FROM renewal_notifications WHERE tenant_id=? AND username=? AND request_id=? RETURNING request_id',
    )
    .get(tenant, username, requestId);
  if (removed) await queueSubscriptionChange(db, tenant, afterCommit);
  return true;
}

// Runs under the authenticated farm's write lock. Never accept plan details,
// requester identity or a new expiry date from the owner.
export async function requestRenewal(db, tenant, actor, version, afterCommit) {
  const row = await db.prepare('SELECT * FROM tenant_subscriptions WHERE tenant_id=?').get(tenant);
  requireFarmAccess(row);
  if (row.version !== version) return null;
  if (!row.ends_on) fail('الاشتراك غير المحدود لا يحتاج إلى تجديد.');
  const added = await db
    .prepare(
      `INSERT INTO renewal_requests(tenant_id,requested_by,requested_at)
    VALUES(?,?,?) ON CONFLICT DO NOTHING RETURNING id`,
    )
    .get(tenant, actor, new Date().toISOString());
  if (!added) return null;
  await db.prepare('DELETE FROM renewal_notifications WHERE tenant_id=?').run(tenant);
  await db.prepare('UPDATE tenant_subscriptions SET version=version+1 WHERE tenant_id=?').run(tenant);
  await record(db, tenant, actor, 'renewal-request', row);
  await queueSubscriptionChange(db, tenant, afterCommit);
  await queueRenewalChange(db, afterCommit);
  return ownerSubscription(db, tenant, actor);
}

function declineReason(raw) {
  if (raw === undefined) return null;
  if (typeof raw !== 'string' || raw.includes('\0') || raw.trim().length > 500)
    fail('أدخل سبب رفض صالحًا لا يتجاوز 500 حرف.');
  return raw.trim() || null;
}

async function resolveRenewal(db, tenant, actor, status, afterCommit, { requestId, reason } = {}) {
  const text = status === 'declined' ? declineReason(reason) : null;
  const resolved = await db
    .prepare(
      `UPDATE renewal_requests SET status=?,resolved_by=?,resolved_at=?,decline_reason=?
    WHERE tenant_id=? AND status='pending' AND id=COALESCE(?,id) RETURNING id`,
    )
    .get(status, actor, new Date().toISOString(), text, tenant, requestId ?? null);
  if (resolved) {
    await db
      .prepare(
        `INSERT INTO renewal_notifications(tenant_id,username,request_id)
      SELECT tenant_id,username,? FROM users WHERE tenant_id=? AND role='owner' AND active=1
      ON CONFLICT(tenant_id,username) DO UPDATE SET request_id=excluded.request_id`,
      )
      .run(resolved.id, tenant);
    await queueRenewalChange(db, afterCommit);
  }
  return resolved;
}

export async function updateSubscription(db, tenant, action, body, actor, afterCommit) {
  await lockTenant(db, tenant);
  const old = await db.prepare('SELECT * FROM tenant_subscriptions WHERE tenant_id=?').get(tenant);
  if (!old) fail('المزرعة غير موجودة');
  if (old.version !== body.version) return false;
  if (action === 'decline') {
    if (
      !Number.isSafeInteger(body.requestId) ||
      !(await resolveRenewal(db, tenant, actor, 'declined', afterCommit, body))
    )
      return false;
    await db.prepare('UPDATE tenant_subscriptions SET version=version+1 WHERE tenant_id=?').run(tenant);
    await record(db, tenant, actor, 'decline', old);
    await queueSubscriptionChange(db, tenant, afterCommit);
    return true;
  }
  const next = { ...old };
  let operation;
  if (action === 'status') {
    if (typeof body.active !== 'boolean') fail('حالة غير صالحة');
    next.active = Number(body.active);
    operation = next.active ? 'activate' : 'suspend';
  } else {
    if (typeof body.cancelled !== 'boolean' || (body.renew !== undefined && typeof body.renew !== 'boolean'))
      fail('حالة غير صالحة');
    // Cancelling preserves the paid-through date and plan for later review.
    if (!body.cancelled) Object.assign(next, term(body));
    next.cancelled = Number(body.cancelled);
    if (
      body.renew &&
      (body.cancelled ||
        !next.ends_on ||
        next.ends_on < today() ||
        (!old.cancelled && old.ends_on && next.ends_on <= old.ends_on))
    )
      fail('اختر تاريخ نهاية جديدًا لتمديد الاشتراك');
    operation = next.cancelled ? 'cancel' : body.renew ? 'renew' : 'subscription';
  }
  if (['active', 'plan', 'starts_on', 'ends_on', 'cancelled'].every((key) => old[key] === next[key])) return true;
  const updated = await db
    .prepare(
      `UPDATE tenant_subscriptions SET active=?,plan=?,starts_on=?,ends_on=?,
      cancelled=?,version=version+1 WHERE tenant_id=? AND version=? RETURNING version`,
    )
    .get(next.active, next.plan, next.starts_on, next.ends_on, next.cancelled, tenant, old.version);
  if (!updated) return false;
  const day = today();
  if (action === 'subscription') {
    if (next.cancelled) await resolveRenewal(db, tenant, actor, 'declined', afterCommit, { reason: body.reason });
    else if (!next.ends_on || (next.ends_on > old.ends_on && next.ends_on >= day))
      await resolveRenewal(db, tenant, actor, 'approved', afterCommit);
  }
  if (!canAccessFarm(old, day) || !canAccessFarm(next, day)) {
    // A previously blocked session must never come back after a renewal.
    await db.prepare('DELETE FROM sessions WHERE tenant_id=?').run(tenant);
    await db.prepare('DELETE FROM password_resets WHERE tenant_id=?').run(tenant);
    await queueAccessCheck(db, tenant, afterCommit);
  } else await queueSubscriptionChange(db, tenant, afterCommit);
  await record(db, tenant, actor, operation, next);
  return true;
}

const snapshot = (row) => ({
  tenant: row.tenant_id,
  active: !!row.active,
  plan: row.plan,
  start: row.starts_on,
  end: row.ends_on,
  cancelled: !!row.cancelled,
});

export async function platformOverview(db, language) {
  const day = today();
  const t = translator(language);
  // Only administration metadata is exposed. Never load production records,
  // account secrets or session tokens into this view.
  const rows = await db
    .prepare(
      `WITH team AS (
      SELECT tenant_id, username, name, role, COUNT(*) OVER(PARTITION BY tenant_id) AS members,
        ROW_NUMBER() OVER(PARTITION BY tenant_id ORDER BY CASE WHEN role='owner' THEN 0 ELSE 1 END,
          active DESC, username) AS rank_no FROM users
    )
    SELECT s.*, ${renewalFields}, t.created, d.name AS farm, COALESCE(fn.value,fs.value) AS localized,
      u.members, u.username, COALESCE(un.value,us.value,u.name) AS owner_name
    FROM tenants t JOIN tenant_subscriptions s ON s.tenant_id=t.id
    ${latestRenewal}
    JOIN datasets d ON d.tenant_id=t.id AND d.mode='live'
    LEFT JOIN team u ON u.tenant_id=t.id AND u.rank_no=1 AND u.role='owner'
    LEFT JOIN input_texts fn ON fn.tenant_id=t.id AND fn.mode='live' AND fn.kind='farm'
      AND fn.record_key='live' AND fn.field='name' AND fn.language=?
    LEFT JOIN input_texts fs ON fs.tenant_id=t.id AND fs.mode='live' AND fs.kind='farm'
      AND fs.record_key='live' AND fs.field='name' AND fs.origin='source'
    LEFT JOIN input_texts un ON un.tenant_id=t.id AND un.mode='global' AND un.kind='user'
      AND un.record_key=u.username AND un.field='name' AND un.language=?
    LEFT JOIN input_texts us ON us.tenant_id=t.id AND us.mode='global' AND us.kind='user'
      AND us.record_key=u.username AND us.field='name' AND us.origin='source'
    ORDER BY t.created DESC,t.id`,
    )
    .all(language, language);
  const tenants = rows.map((row) => ({
    ...snapshot(row),
    created: row.created,
    farmName: row.localized ?? farmName({ mode: 'live', name: row.farm }, t),
    ownerUsername: row.username ?? '',
    ownerName: row.owner_name ?? '',
    userCount: Number(row.members ?? 0),
    subscriptionStatus: subscriptionStatus(row, day),
    renewal: renewal(row),
    version: row.version,
  }));
  const recent = await db.prepare('SELECT * FROM platform_activity ORDER BY id DESC LIMIT 100').all();
  const activity = recent.map((row) => ({
    ...snapshot(row),
    actor: row.actor,
    action: row.action,
    time: row.time,
  }));
  return { today: day, tenants, activity };
}
