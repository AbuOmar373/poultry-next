import { randomUUID } from 'node:crypto';
import { date, dayNo, fromDay, FarmError, fail } from './engine.mjs';
import { queuePlanChange } from './language-events.mjs';

const languages = ['ar', 'en', 'hi'];
const limits = { day: 3650, month: 120, year: 10 };
const legacy = ['monthly', 'annual'];
const validId = (id) => typeof id === 'string' && (legacy.includes(id) || /^pkg-[a-z0-9-]{1,64}$/.test(id));
const validVersion = (n) => Number.isInteger(n) && n > 0 && n <= 2147483647;
const invalid = () => fail('راجع بيانات باقة الاشتراك.');
export class PlanConflict extends FarmError {
  constructor() {
    super('تغيّرت الباقة أو لم تعد متاحة. راجع الباقات الحالية وأعد الاختيار.');
  }
}

// Keep the two original choices available. A missing price means that the
// owner should ask the administrator. It never means a zero-price offer.
const initial = [
  ['monthly', { ar: 'شهرية', en: 'Monthly', hi: 'मासिक' }, 'month'],
  ['annual', { ar: 'سنوية', en: 'Annual', hi: 'वार्षिक' }, 'year'],
];
const initialFeatures = {
  ar: ['إدارة القطعان والحظائر', 'متابعة الإنتاج والمخزون', 'التقارير المالية والتشغيلية'],
  en: ['Flock and barn management', 'Production and inventory tracking', 'Financial and operational reports'],
  hi: ['झुंड और शेड प्रबंधन', 'उत्पादन और भंडार की निगरानी', 'वित्तीय और संचालन रिपोर्ट'],
};

export async function initializePlans(db) {
  await db.exec(`CREATE TABLE IF NOT EXISTS subscription_plans (
    id TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
    active INTEGER NOT NULL CHECK(active IN (0,1)),
    names TEXT NOT NULL, features TEXT NOT NULL,
    price_minor BIGINT CHECK(price_minor BETWEEN 0 AND 9999999999),
    duration INTEGER NOT NULL CHECK(duration>0), unit TEXT NOT NULL CHECK(unit IN ('day','month','year')),
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT
  )`);
  const now = new Date().toISOString();
  const defaults = initial.map(([id, names, unit]) => ({
    id,
    names: JSON.stringify(names),
    features: JSON.stringify(initialFeatures),
    unit,
    duration: 1,
    active: 1,
    version: 1,
    created_at: now,
    updated_at: now,
  }));
  // Never replace a price or reactivate an offer on restart.
  await db.manager
    .getRepository('subscription_plans')
    .createQueryBuilder()
    .insert()
    .values(defaults)
    .orIgnore()
    .execute();
}

function amount(value) {
  const raw = typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(raw))
    fail('أدخل سعرًا من 0 إلى 99999999.99 ريال بمنزلتين عشريتين على الأكثر.');
  const [whole, fraction = ''] = raw.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function normalize(body) {
  const { active, unit, duration } = body;
  if (typeof active !== 'boolean') invalid();
  if (
    typeof unit !== 'string' ||
    !Object.hasOwn(limits, unit) ||
    !Number.isInteger(duration) ||
    duration < 1 ||
    duration > limits[unit]
  )
    fail('اختر مدة من 1 إلى 3650 يومًا أو 120 شهرًا أو 10 سنوات.');
  const price = amount(body.price);
  for (const field of [body.names, body.features]) {
    if (
      !field ||
      typeof field !== 'object' ||
      Array.isArray(field) ||
      Object.keys(field).some((key) => !languages.includes(key))
    )
      invalid();
  }
  const names = {},
    features = {};
  const clean = (value, max) => {
    if (typeof value !== 'string' || /[\u0000-\u001f]/.test(value) || value.trim().length > max)
      fail('اكتب اسم الباقة في 80 حرفًا وكل ميزة في 200 حرف على الأكثر.');
    return value.trim();
  };
  for (const lang of languages) {
    const name = clean(body.names[lang] ?? '', 80);
    const rows = body.features[lang] ?? [];
    if (!Array.isArray(rows) || rows.length > 20) invalid();
    const items = rows.map((item) => clean(item, 200)).filter(Boolean);
    if (!name && !items.length) continue;
    if (!name || !items.length) fail('أدخل اسم الباقة ومميزاتها معًا لكل لغة تستخدمها.');
    names[lang] = name;
    features[lang] = items;
  }
  if (!Object.keys(names).length) fail('أدخل اسم الباقة وميزة واحدة على الأقل بلغة واحدة.');
  return {
    names: JSON.stringify(names),
    features: JSON.stringify(features),
    price_minor: price,
    duration,
    unit,
    active: Number(active),
  };
}

function describe(row) {
  const { id, version, duration, unit } = row;
  return {
    id,
    version,
    duration,
    unit,
    active: !!row.active,
    names: JSON.parse(row.names),
    features: JSON.parse(row.features),
    price: row.price_minor == null ? null : (Number(row.price_minor) / 100).toFixed(2),
  };
}

export function planLanguage(plan, language) {
  return plan.names[language] ? language : languages.find((lang) => plan.names[lang]);
}

export async function listPlans(db, { admin = false, language } = {}) {
  const query = db.manager.getRepository('subscription_plans').createQueryBuilder('p');
  if (!admin) query.where('p.active = 1');
  const rows = await query
    .orderBy("CASE p.id WHEN 'monthly' THEN 0 WHEN 'annual' THEN 1 ELSE 2 END")
    .addOrderBy('p.created_at')
    .addOrderBy('p.id')
    .getMany();
  return rows.map((row) => {
    const plan = describe(row);
    // Frequent dashboard reads only need one translation. The login screen
    // gets all available languages so changing locale needs no extra login.
    if (!language) return plan;
    const key = planLanguage(plan, language);
    return { ...plan, names: { [key]: plan.names[key] }, features: { [key]: plan.features[key] } };
  });
}

export async function savePlan(db, body, actor, afterCommit, statusOnly = false) {
  const { id, version } = body;
  const create = !statusOnly && id === undefined;
  if (create ? version !== undefined : !validId(id) || !validVersion(version)) invalid();
  const now = new Date().toISOString();
  if (statusOnly && typeof body.active !== 'boolean') invalid();
  const plans = db.manager.getRepository('subscription_plans');
  const key = create ? 'pkg-' + randomUUID() : id;
  const values = {
    ...(statusOnly ? { active: Number(body.active) } : normalize(body)),
    updated_at: now,
    updated_by: actor,
  };
  if (create) {
    await plans.insert({ ...values, id: key, created_at: now, version: 1 });
  } else {
    const changed = await plans.update({ id: key, version }, { ...values, version: version + 1 });
    if (changed.affected !== 1) throw new PlanConflict();
  }
  const row = await plans.findOneByOrFail({ id: key });
  await queuePlanChange(db, afterCommit);
  return describe(row);
}

// Read the current version under a shared row lock until the request is
// committed. Price, length and benefits never come from the owner.
export async function selectPlan(db, id, version) {
  if (!validId(id)) fail('اختر خطة اشتراك صالحة');
  if (version !== undefined ? !validVersion(version) : !legacy.includes(id)) invalid();
  const row = await db.manager.getRepository('subscription_plans').findOne({
    where: { id, active: 1 },
    ...(db.pg && { lock: { mode: 'pessimistic_read' } }),
  });
  // Only the untouched legacy offers can be selected by older clients
  // which never sent a catalog version.
  if (!row || (version ?? 1) !== row.version) throw new PlanConflict();
  return describe(row);
}

// The legacy plan columns remain compatible with old installations.
// A new catalog plan maps to a custom term. Its frozen details carry its ID.
export const legacyPlan = (id) => (legacy.includes(id) ? id : null);
export function planDetails(json) {
  if (!json) return {};
  const item = JSON.parse(json);
  return { plan: item.id, package: item };
}

export function planEnd(start, { duration, unit }) {
  if (unit === 'day') return date(fromDay(dayNo(start) + duration - 1), 'نهاية الاشتراك');
  const [year, month, day] = start.split('-').map(Number);
  const target = month - 1 + duration * (unit === 'year' ? 12 : 1);
  const last = new Date(Date.UTC(year, target + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(year, target, Math.min(day - 1, last)));
  return date(end.toISOString().slice(0, 10), 'نهاية الاشتراك');
}
