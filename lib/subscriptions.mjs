import { date, nextDay, fail, today, FarmError } from './engine.mjs';
import { farmName, translator } from './server-locales.mjs';
import { queueAccessCheck, queueRenewalChange, queueSubscriptionChange } from './language-events.mjs';
import { lockTenant } from './database.mjs';
import {
  initializePlans,
  listPlans,
  legacyPlan,
  planDetails,
  planEnd,
  selectPlan,
  PlanConflict,
} from './plans.mjs';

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
  // Keep existing terms and request history intact. JSON snapshots contain
  // only the public terms, including translations as offered at the time.
  const additions = {
    renewal_requests: {
      decline_reason: `TEXT CHECK(decline_reason IS NULL OR
        (status='declined' AND length(decline_reason) BETWEEN 1 AND 500))`,
      requested_plan: "TEXT CHECK(requested_plan IN ('monthly','annual'))",
      requested_snapshot: 'TEXT',
    },
    tenant_subscriptions: { plan_snapshot: 'TEXT' },
    platform_activity: { plan_snapshot: 'TEXT' },
  };
  for (const [table, columns] of Object.entries(additions)) {
    const existing = db.pg ? [] : await db.prepare(`PRAGMA table_info(${table})`).all();
    for (const [name, definition] of Object.entries(columns)) {
      if (existing.some((field) => field.name === name)) continue;
      await db.exec(`ALTER TABLE ${table} ADD COLUMN ${db.pg ? 'IF NOT EXISTS ' : ''}${name} ${definition}`);
    }
  }
  await initializePlans(db);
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

export function canRequestAfterExpiry(row) {
  return !!row?.active && subscriptionStatus(row, today()) === 'expired';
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

async function selectedTerm(db, body, old) {
  const { plan, planVersion, requestId, renew } = body;
  if (requestId === undefined && ['trial', 'custom', 'unlimited'].includes(plan))
    return { ...term(body), plan_snapshot: null };

  if (
    old?.plan_snapshot &&
    !renew &&
    planVersion === undefined &&
    requestId === undefined &&
    plan === JSON.parse(old.plan_snapshot).id &&
    body.start === old.starts_on &&
    body.end === old.ends_on
  )
    return { plan: old.plan, plan_snapshot: old.plan_snapshot, starts_on: old.starts_on, ends_on: old.ends_on };
  let item;
  if (requestId !== undefined) {
    // An administrator may honor the exact offer already requested, even
    // after the plan is retired. Only the pending request in this farm qualifies.
    if (!old || !renew || !Number.isSafeInteger(requestId) || requestId < 1 || requestId > 2147483647)
      throw new PlanConflict();
    const pending = await db.manager.getRepository('renewal_requests').findOne({
      select: { requested_snapshot: true },
      where: { tenant_id: old.tenant_id, id: requestId, status: 'pending' },
    });
    item = planDetails(pending?.requested_snapshot).package;
    if (!item || item.id !== plan || item.version !== planVersion) throw new PlanConflict();
  } else {
    item = await selectPlan(db, plan, planVersion);
    // Preserve dates from pre-catalog clients managing the original terms.
    if (legacyPlan(plan) && planVersion === undefined && item.version === 1 && body.start && body.end)
      return { ...term(body), plan_snapshot: JSON.stringify(item) };
  }
  const day = today();
  const extend = renew && old && !old.cancelled && old.ends_on >= day;
  const start = extend ? old.starts_on : renew ? day : date(body.start ?? day, 'بداية الاشتراك');
  const base = extend ? nextDay(old.ends_on) : start;
  return {
    plan: legacyPlan(item.id) ?? 'custom',
    starts_on: start,
    ends_on: planEnd(base, item),
    plan_snapshot: JSON.stringify(item),
  };
}

async function record(db, tenant, actor, action, row) {
  await db.manager.getRepository('platform_activity').insert({
    tenant_id: tenant,
    actor,
    time: new Date().toISOString(),
    action,
    active: Number(row.active),
    plan: row.plan,
    starts_on: row.starts_on,
    ends_on: row.ends_on,
    cancelled: Number(row.cancelled),
    plan_snapshot: row.plan_snapshot ?? null,
  });
}

// The last covered day precedes the three-month anniversary. If the
// target month has no such date, include its last day (e.g. 30 Nov -> 28 Feb).
export function freeTrial(start = today()) {
  return { plan: 'trial', starts_on: start, ends_on: planEnd(start, { duration: 3, unit: 'month' }) };
}

// Public sign-up never accepts subscription or account-state fields.
export async function createSubscription(db, tenant, managed) {
  const selected = managed?.body;
  const row =
    selected?.plan === undefined || (selected.plan === 'trial' && !selected.start && !selected.end)
      ? freeTrial()
      : await selectedTerm(db, selected);
  // A pre-tenant installation with no accounts may have an unused 'main'
  // placeholder. Only first-owner setup may claim that unnamed default term.
  await db
    .prepare(
      `INSERT INTO tenant_subscriptions(tenant_id,plan,starts_on,ends_on,plan_snapshot) VALUES(?,?,?,?,?)
       ON CONFLICT(tenant_id) DO UPDATE SET plan=excluded.plan,starts_on=excluded.starts_on,
         ends_on=excluded.ends_on,version=tenant_subscriptions.version+1
       WHERE tenant_subscriptions.tenant_id='main' AND tenant_subscriptions.version=1
         AND tenant_subscriptions.plan='unlimited' AND tenant_subscriptions.active=1
         AND tenant_subscriptions.cancelled=0 AND NOT EXISTS (SELECT 1 FROM users)`,
    )
    .run(tenant, row.plan, row.starts_on, row.ends_on, row.plan_snapshot ?? null);
  if (managed) await record(db, tenant, managed.actor, 'create', { ...row, active: 1, cancelled: 0 });
}

// Keep past requests for the audit trail. Both views show the latest decision
// for the farm, even after the subscription has been extended.
const renewalFields =
  'r.id AS request_id,r.requested_by,r.requested_at,r.status AS request_status,r.resolved_at,r.decline_reason,r.requested_plan,r.requested_snapshot';
const latestRenewalOn = `r.tenant_id=s.tenant_id AND r.id=(
  SELECT id FROM renewal_requests WHERE tenant_id=s.tenant_id ORDER BY id DESC LIMIT 1
)`;

function renewal(row) {
  return row.request_id == null
    ? null
    : {
        id: row.request_id,
        ...(row.requested_plan && { plan: row.requested_plan }),
        ...planDetails(row.requested_snapshot),
        requestedBy: row.requested_by,
        requestedAt: row.requested_at,
        status: row.request_status,
        resolvedAt: row.resolved_at,
        reason: row.decline_reason,
      };
}

export async function pendingRenewals(db) {
  return db.manager
    .getRepository('renewal_requests')
    .createQueryBuilder('r')
    .select('r.tenant_id', 'tenant')
    .addSelect('r.id', 'id')
    .where("r.status='pending'")
    .orderBy('r.tenant_id')
    .getRawMany();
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
  const query = db.manager
    .getRepository('renewal_requests')
    .createQueryBuilder('r')
    .select('r.tenant_id', 'tenant_id')
    .addSelect(renewalFields);
  if (admin) query.addSelect('r.resolved_by', 'resolved_by');
  if (!admin || tenant) query.andWhere('r.tenant_id = :tenant', { tenant });
  if (status) query.andWhere('r.status = :status', { status });
  // requested_at is stored as UTC ISO text. Convert the two Riyadh midnights
  // once, keeping the column comparable and the last local day inclusive.
  const midnight = (day) => new Date(day + 'T00:00:00+03:00').toISOString();
  if (start) query.andWhere('r.requested_at >= :start', { start: midnight(start) });
  if (end) query.andWhere('r.requested_at < :end', { end: midnight(nextDay(end)) });
  const pageSize = 12;
  let total, page;
  if (!format) {
    total = await query.getCount();
    page = Math.min(Number(requestedPage), Math.max(1, Math.ceil(total / pageSize)));
    query.limit(pageSize).offset((page - 1) * pageSize);
  } else {
    // Fetch names only for the matching farms, in the same snapshot as the requests.
    query
      .leftJoin('datasets', 'd', "d.tenant_id=r.tenant_id AND d.mode='live'")
      .leftJoin(
        'input_texts',
        'fn',
        `fn.tenant_id=r.tenant_id AND fn.mode='live' AND fn.kind='farm'
        AND fn.record_key='live' AND fn.field='name' AND fn.language=:language`,
        { language },
      )
      .leftJoin(
        'input_texts',
        'fs',
        `fs.tenant_id=r.tenant_id AND fs.mode='live' AND fs.kind='farm'
        AND fs.record_key='live' AND fs.field='name' AND fs.origin='source'`,
      )
      .addSelect('d.name', 'farm')
      .addSelect('COALESCE(fn.value,fs.value)', 'localized');
  }
  const records = await query.orderBy('r.id', 'DESC').getRawMany();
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

export async function ownerSubscription(db, tenant, username, language) {
  const row = await db.manager
    .getRepository('tenant_subscriptions')
    .createQueryBuilder('s')
    .select('s.*')
    .addSelect(renewalFields)
    .addSelect('n.request_id', 'unread_id')
    .leftJoin('renewal_requests', 'r', latestRenewalOn)
    .leftJoin(
      'renewal_notifications',
      'n',
      'n.tenant_id=s.tenant_id AND n.username=:username AND n.request_id=r.id',
      { username },
    )
    .where('s.tenant_id=:tenant', { tenant })
    .getRawOne();
  const day = today();
  const daysRemaining = row.ends_on ? (Date.parse(row.ends_on) - Date.parse(day)) / 86400000 : null;
  return {
    ...snapshot(row),
    plans: await listPlans(db, { language }),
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
  const latest = await db.manager.getRepository('renewal_requests').findOne({
    select: { id: true, status: true },
    where: { tenant_id: tenant },
    order: { id: 'DESC' },
  });
  if (latest?.id !== requestId || latest.status === 'pending') return false;
  const removed = await db.manager.getRepository('renewal_notifications').delete({
    tenant_id: tenant,
    username,
    request_id: requestId,
  });
  if (removed.affected) await queueSubscriptionChange(db, tenant, afterCommit);
  return true;
}

// A plan selection is a request, never an entitlement. Only the platform
// administrator may activate a term, change dates or restore access.
export async function requestRenewal(
  db,
  tenant,
  actor,
  version,
  afterCommit,
  { plan, planVersion, expired = false } = {},
) {
  const subscriptions = db.manager.getRepository('tenant_subscriptions');
  const row = await subscriptions.findOneBy({ tenant_id: tenant });
  if (expired) {
    if (!canRequestAfterExpiry(row)) throw new FarmAccessError('لا يتاح طلب باقة من هنا إلا بعد انتهاء الاشتراك.');
  } else requireFarmAccess(row);
  if ((expired || planVersion !== undefined) && plan === undefined) fail('اختر خطة اشتراك صالحة');
  if (row.version !== version) return null;
  if (!row.ends_on) fail('الاشتراك غير المحدود لا يحتاج إلى تجديد.');
  const item = plan === undefined ? null : await selectPlan(db, plan, planVersion);
  const added = await db
    .prepare(
      `INSERT INTO renewal_requests(tenant_id,requested_by,requested_at,requested_plan,requested_snapshot)
    VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id`,
    )
    .get(tenant, actor, new Date().toISOString(), legacyPlan(plan), item ? JSON.stringify(item) : null);
  if (!added) return null;
  await db.manager.getRepository('renewal_notifications').delete({ tenant_id: tenant });
  await subscriptions.increment({ tenant_id: tenant }, 'version', 1);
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
  const subscriptions = db.manager.getRepository('tenant_subscriptions');
  const old = await subscriptions.findOneBy({ tenant_id: tenant });
  if (!old) fail('المزرعة غير موجودة');
  if (old.version !== body.version) return false;
  if (action === 'decline') {
    if (
      !Number.isSafeInteger(body.requestId) ||
      !(await resolveRenewal(db, tenant, actor, 'declined', afterCommit, body))
    )
      return false;
    await subscriptions.increment({ tenant_id: tenant }, 'version', 1);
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
    if (!body.cancelled) Object.assign(next, await selectedTerm(db, body, old));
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
  if (
    ['active', 'plan', 'plan_snapshot', 'starts_on', 'ends_on', 'cancelled'].every((key) => old[key] === next[key])
  )
    return true;
  const updated = await subscriptions.update(
    { tenant_id: tenant, version: old.version },
    {
      active: next.active,
      plan: next.plan,
      starts_on: next.starts_on,
      ends_on: next.ends_on,
      plan_snapshot: next.plan_snapshot,
      cancelled: next.cancelled,
      version: old.version + 1,
    },
  );
  if (updated.affected !== 1) return false;
  const day = today();
  if (action === 'subscription') {
    if (next.cancelled) await resolveRenewal(db, tenant, actor, 'declined', afterCommit, { reason: body.reason });
    else if (!next.ends_on || (next.ends_on > old.ends_on && next.ends_on >= day))
      await resolveRenewal(db, tenant, actor, 'approved', afterCommit);
    else if (next.plan_snapshot && canAccessFarm(next, day)) {
      // A manager can also activate the requested plan directly. Its first
      // period may be shorter than the remaining free trial.
      const match = await db.manager.getRepository('renewal_requests').findOne({
        select: { id: true, requested_snapshot: true, requested_plan: true },
        where: { tenant_id: tenant, status: 'pending' },
      });
      if (
        match &&
        (match.requested_snapshot === next.plan_snapshot ||
          (!match.requested_snapshot && match.requested_plan === next.plan))
      )
        await resolveRenewal(db, tenant, actor, 'approved', afterCommit, { requestId: match.id });
    }
  }
  if (!canAccessFarm(old, day) || !canAccessFarm(next, day)) {
    // A previously blocked session must never come back after a renewal.
    await db.manager.getRepository('sessions').delete({ tenant_id: tenant });
    await db.manager.getRepository('password_resets').delete({ tenant_id: tenant });
    await queueAccessCheck(db, tenant, afterCommit);
  } else await queueSubscriptionChange(db, tenant, afterCommit);
  await record(db, tenant, actor, operation, next);
  return true;
}

const snapshot = (row) => ({
  tenant: row.tenant_id,
  active: !!row.active,
  plan: row.plan,
  ...planDetails(row.plan_snapshot),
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
    LEFT JOIN renewal_requests r ON ${latestRenewalOn}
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
  const recent = await db.manager.getRepository('platform_activity').find({ order: { id: 'DESC' }, take: 100 });
  const activity = recent.map((row) => ({
    ...snapshot(row),
    actor: row.actor,
    action: row.action,
    time: row.time,
  }));
  return { today: day, tenants, activity, plans: await listPlans(db, { admin: true }) };
}
