import { In, LessThan } from 'typeorm';
import { savedSmtp } from './smtp-settings.mjs';
import { beginEmail } from './email-log.mjs';
import { issueReset, linkEmail, normalizeEmail, verifyReset } from './account-email.mjs';
import { matchingAdmin } from './admin-auth.mjs';
import {
  createSubscription,
  ownerSubscription,
  renewalHistory,
  readRenewal,
  requestRenewal,
  canAccessFarm,
  canRequestAfterExpiry,
  FarmAccessError,
  requireFarmAccess,
} from './subscriptions.mjs';
import { lockTenant, transact, runMigrations } from './database.mjs';
import { backfillTranslations } from './backfill.mjs';
import { completeTranslations, createInputTexts, validateLanguage } from './input-texts.mjs';
import { checkItemMovement, isStockItem, normalizeItem, stockUnit } from './items.mjs';
import { starterItems } from './starter-items.mjs';
import { itemGroups, normalizeItemGroup } from './item-groups.mjs';
import { checkConversionLinks, normalizeUnitConversion, unitConversions } from './unit-conversions.mjs';
import {
  assignUnitCategory, checkItemUnits, normalizeUnit, normalizeUnitCategory, renameItemUnit,
  unitCatalog, unitCategoryCatalog, unitDetails, unitIndex, unitsAfterCategoryRename,
} from './units.mjs';
import { farmName, translator } from './server-locales.mjs';
import {
  publishChange,
  queueAccessCheck,
  queueLanguageChange,
  queueTranslationChanges,
} from './language-events.mjs';
export { dataDir } from './database.mjs';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import {
  compute,
  AssetConflict,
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
const emailRequired =
  'تعذّر تحديد المزرعة من اسم المستخدم. سجّل الدخول بالبريد المرتبط بحسابك أو تواصل مع مالك المزرعة.';
const invalidLogin = 'اسم المستخدم أو كلمة المرور غير صحيحة';

async function passwordHash(password, salt) {
  return (await deriveKey(password, salt, 64)).toString('hex');
}

async function matchesPassword(password, row) {
  const candidate = await deriveKey(password, row?.salt ?? 'invalid-user-dummy-salt', 64);
  return timingSafeEqual(candidate, row ? Buffer.from(row.hash, 'hex') : Buffer.alloc(64)) && !!row;
}

// Reserve an attempt before any expensive password work, including simultaneous
// requests. A failed transaction must not undo the counter.
function beginLoginAttempt(key) {
  const time = Date.now();
  const prior = attempts.get(key);
  const bucket = prior && time - prior.at <= 60000 ? prior : { count: 0, at: time };
  if (bucket.count >= 6) fail('محاولات كثيرة؛ حاول بعد دقيقة');
  if (!prior && attempts.size >= 1000) {
    for (const [id, entry] of attempts) if (time - entry.at > 60000) attempts.delete(id);
    if (attempts.size >= 1000) fail('محاولات كثيرة؛ حاول بعد دقيقة');
  }
  bucket.count++;
  attempts.set(key, bucket);
  return () => attempts.delete(key);
}

export class LoginConflict extends Error {}

// A username is unique only inside a farm. Resolve the scope before locking it.
// The selected account is authenticated again under its own write lock.
async function resolveLogin(db, raw, username, allowAdmin) {
  const password = txt(raw.password, 'كلمة المرور', 200);
  // Bound the work of a single request for common names, e.g. "owner".
  const maxCandidates = 16;
  const rows = await db.manager.getRepository('users').find({
    select: { tenant_id: true, salt: true, hash: true },
    where: { username, active: 1 },
    take: maxCandidates + 1,
  });
  if (allowAdmin && raw.accountType !== 'farm') {
    const admin = await matchingAdmin(db, username, password);
    if (admin) {
      // Never silently choose a more privileged session for shared credentials.
      if (raw.accountType !== 'admin') {
        if (rows.length > maxCandidates) throw new LoginConflict();
        for (const row of rows) {
          if (await matchesPassword(password, row)) throw new LoginConflict();
        }
      }
      return '@admin';
    }
    if (raw.accountType === 'admin') fail(invalidLogin);
  }
  if (rows.length < 2) return rows[0]?.tenant_id;
  if (rows.length > maxCandidates) fail(emailRequired);
  let match;
  for (const row of rows) {
    if (!(await matchesPassword(password, row))) continue;
    if (match) fail(emailRequired);
    match = row.tenant_id;
  }
  if (!match) fail(invalidLogin);
  return match;
}

let initialized;
export function initializeLegacyFarm(db) {
  return createStore(db, 'main').initialize();
}

async function initializeStore(connection) {
  await runMigrations(connection);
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
  const account = await db.manager
    .getRepository('sessions')
    .createQueryBuilder('s')
    .innerJoin('users', 'u', 'u.tenant_id=s.tenant_id AND u.username=s.username')
    .leftJoin('account_emails', 'e', 'e.tenant_id=u.tenant_id AND e.username=u.username')
    .innerJoin('tenant_subscriptions', 'p', 'p.tenant_id=s.tenant_id')
    .select('s.tenant_id', 'tenant')
    .addSelect('u.username', 'username')
    .addSelect('u.name', 'name')
    .addSelect('u.role', 'role')
    .addSelect('u.preferred_language', 'language')
    .addSelect('e.email', 'email')
    .addSelect('p.active', 'active')
    .addSelect('p.starts_on', 'starts_on')
    .addSelect('p.ends_on', 'ends_on')
    .addSelect('p.cancelled', 'cancelled')
    .where('s.hash=:hash AND s.expires>:now AND u.active=1', { hash: sha(token), now: Date.now() })
    .getRawOne();
  if (!canAccessFarm(account)) return null;
  const { tenant, username, name, role, language, email } = account;
  return { tenant, username, name, role, language, ...(email && { email }) };
}

export async function ensureStore(connection) {
  initialized ??= initializeStore(connection).catch((error) => {
    initialized = undefined;
    throw error;
  });
  await initialized;
}

// Administrative writes take a reserved lock, then the affected farm's lock.
// Other farms can keep working during provisioning and suspension.
export async function withPlatform(work, write, onTranslation, connection) {
  await ensureStore(connection);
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
    connection,
  );
  for (const key of afterCommit) publishChange(key);
  if (jobs.length) onTranslation((await completeTranslations(jobs)) ? 'complete' : 'partial');
  return result;
}

export async function withStore(
  work,
  write,
  onTranslation,
  { token, signInTenant, signInEmail, usernameLogin, adminLogin } = {},
  connection,
) {
  await ensureStore(connection);
  const afterCommit = new Set();
  const editedScopes = new Set();
  const jobs = [];
  let tenant, loginSucceeded;
  // A missing identity must never fall back to 'main' or the previous session.
  const loginScope = async (db) => {
    let id;
    if (signInEmail) {
      const account = await db.manager.getRepository('account_emails').findOne({
        select: { tenant_id: true },
        where: { email: signInEmail },
      });
      id = account?.tenant_id;
    } else {
      const username = txt(usernameLogin.username, 'اسم المستخدم', 40).toLowerCase();
      loginSucceeded = beginLoginAttempt('@lookup:' + username);
      id = await resolveLogin(db, usernameLogin, username, !!adminLogin);
    }
    tenant = id ?? '@unlinked';
    return id;
  };
  const writeScope = token
    ? async (db) =>
        (
          await db.manager
            .getRepository('sessions')
            .findOne({ select: { tenant_id: true }, where: { hash: sha(token) } })
        )?.tenant_id
    : signInEmail || usernameLogin
      ? loginScope
      : signInTenant;
  const notify = (db) => queueTranslationChanges(db, tenant, editedScopes, afterCommit);
  const result = await transact(
    async (db) => {
      const account = await session(db, token);
      // A tenant selector is allowed only for registration and credential checks.
      if ((signInEmail || usernameLogin) && !db.pg) await loginScope(db);
      if (tenant === '@admin' && adminLogin) return adminLogin(db);
      tenant = account?.tenant ?? tenant ?? signInTenant ?? 'main';
      const result = await work(createStore(db, tenant, afterCommit, jobs, editedScopes), account);
      // Manual corrections can be announced in the same transaction. When
      // regenerating translations, wait for the final localized values instead.
      if (editedScopes.size && !jobs.length) await notify(db);
      return result;
    },
    write,
    writeScope,
    connection,
  );
  loginSucceeded?.();
  if (jobs.length) {
    const complete = await completeTranslations(jobs);
    onTranslation?.(complete ? 'complete' : 'partial');
    if (editedScopes.size) {
      try {
        await transact(notify, false, undefined, connection);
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
  // These repositories share the request's transaction and tenant lock.
  const datasets = db.manager.getRepository('datasets');
  const masters = db.manager.getRepository('masters');
  const events = db.manager.getRepository('events');
  const journal = db.manager.getRepository('audit');
  const users = db.manager.getRepository('users');
  const sessions = db.manager.getRepository('sessions');
  const tenants = db.manager.getRepository('tenants');
  const accountKey = (username) => ({ tenant_id: tenant, username });
  const datasetKey = (mode) => ({ tenant_id: tenant, mode });

  async function initialize(farm = 'مزرعتي') {
    // Never import the accounting test fixture or post an opening balance.
    // Existing datasets (including legacy examples) are left untouched.
    for (const [mode, name] of [
      ['live', farm],
      ['demo', 'مزرعة البيض — مثال تعليمي'],
    ]) {
      if (await datasets.existsBy(datasetKey(mode))) continue;
      await datasets.insert({ ...datasetKey(mode), name, start: today() });
      await insertMaster(mode, 'location', { code: 'MAIN', name: 'المستودع الرئيسي' });
      await insertMaster(mode, 'barn', { code: 'H01', name: 'الحظيرة الأولى' });
      const data = await loadMasters(mode);
      const items = starterItems.map((raw) => {
        const item = normalizeItem(raw, data, true);
        item.created = item.modified;
        return { ...datasetKey(mode), kind: 'item', code: item.code, payload: JSON.stringify(item) };
      });
      await masters.insert(items);
    }
  }
  async function legacyDemo() {
    return tenant === 'main' && journal.existsBy({ ...datasetKey('demo'), action: 'seed' });
  }
  async function audit(mode, action, actor, detail) {
    await journal.insert({ ...datasetKey(mode), action, actor, time: new Date().toISOString(), detail });
  }
  async function insertMaster(mode, kind, x) {
    await masters.insert({ ...datasetKey(mode), kind, code: x.code, payload: JSON.stringify(x) });
  }
  async function insertEvent(mode, e, actor) {
    await events.insert({
      ...datasetKey(mode),
      ref: e.ref,
      date: e.date,
      type: e.type,
      payload: JSON.stringify(e),
      author: actor,
      created: new Date().toISOString(),
    });
  }
  async function loadMasters(mode, defaultsOnly = false) {
    const definitions = await masters.find({
      select: { kind: true, payload: true },
      where: defaultsOnly ? { ...datasetKey(mode), kind: In(['itemGroup', 'unit', 'unitCategory', 'unitConversion']) } : datasetKey(mode),
      order: { code: 'ASC' },
    });
    const byKind = (kind) => definitions.filter((row) => row.kind === kind).map((row) => JSON.parse(row.payload));
    const items = byKind('item');
    const units = unitCatalog(byKind('unit'), items);
    const unitCategories = unitCategoryCatalog(byKind('unitCategory'), units);
    return {
      barns: byKind('barn'),
      items,
      units,
      unitCategories,
      unitConversions: unitConversions(byKind('unitConversion'), units),
      itemGroups: itemGroups(byKind('itemGroup')),
      locations: byKind('location'),
    };
  }
  async function load(mode, all = false) {
    const where = datasetKey(modeOf(mode));
    const ds = await datasets.findOneByOrFail(where);
    const definitions = await loadMasters(mode);
    const ev = await events.find({
      select: { seq: true, payload: true, voided: true, author: true, created: true, void_reason: true },
      where: all ? where : { ...where, voided: 0 },
      order: { seq: 'ASC' },
    });
    return {
      mode,
      name: ds.name,
      start: ds.start,
      closedThrough: ds.closed_through,
      ...definitions,
      events: ev.map((r) => ({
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
    if (e.uom) e.uom = stockUnit(e.uom);
    delete e.seq;
    const data = await load(mode);
    if (e.date < data.start) fail('التاريخ قبل بداية التسجيل؛ راجع الإعدادات');
    if (e.date <= data.closedThrough) fail('الفترة مقفلة؛ لا يمكن التعديل');
    if (mode === 'live' && e.date > today()) fail('لا تُسجل عملية مستقبلية على البيانات الفعلية');
    const found = await events.findOne({
      select: { payload: true, voided: true },
      where: { ...datasetKey(mode), ref: e.ref },
    });
    const original = found && JSON.parse(found.payload);
    let prior;
    if (e.type === 'asset_edit' && !found) {
      // Use the current ledger even when the client is looking at an older
      // month. A stale form cannot overwrite or precede a later revision.
      prior = compute(data, latestMonth(data)).assets.find((a) => a.code === e.asset);
      if (!prior) fail('{label} غير موجود: {key}', { label: 'الأصل', key: e.asset });
      if (prior.versionRef !== e.previousRef) throw new AssetConflict();
      if (e.date < prior.versionDate) fail('تاريخ التعديل يسبق آخر حركة على الأصل.');
    }
    // Snapshot the eligible houses inside the same tenant transaction as the
    // document. An edit keeps the previous set unless a refresh was requested.
    // Later additions must not redistribute a closed period. A retry
    // of the same document uses the snapshot from its first successful save.
    if (e.allocationScope === 'farm') {
      const snapshot =
        original?.allocationScope === 'farm'
          ? original.allocations
          : prior?.allocationScope === 'farm' && !e.refreshFarm
            ? prior.allocations.map(({ barn, weight }) => ({ barn, weight }))
            : data.barns.map(({ code }) => ({ barn: code, weight: 1 }));
      if (!snapshot.length) fail('يجب توزيع أصل المزرعة بالتساوي على جميع الحظائر.');
      if (e.allocations) {
        const requested = new Set(e.allocations.map((row) => row.barn));
        if (requested.size !== snapshot.length || snapshot.some((row) => !requested.has(row.barn)))
          fail('يجب توزيع أصل المزرعة بالتساوي على جميع الحظائر.');
      }
      e.allocations = snapshot;
    }
    if (found) {
      // Match only the submitted fields, independent of later conversions
      // or a unit that has since been removed from this item's master.
      const submitted = original.item ? normalizeEvent(original) : original;
      if (!found.voided && JSON.stringify(submitted) === JSON.stringify(e))
        return { ref: e.ref, alreadySaved: true };
      fail('رقم المستند مستخدم مسبقًا: {ref}', { ref: e.ref });
    }
    if (e.item) checkItemMovement(e, data, raw);
    if (e.eggUom) {
      // Keep the entered label alongside the pack size, even after a rename.
      const unit = unitIndex(data.units)(e.eggUom);
      if (!unit) fail('وحدة قياس غير صالحة.');
      if (!unit.enabled) fail('وحدة القياس {unit} معطّلة.', { unit: e.eggUom });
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
    const where = { ...datasetKey(mode), ref };
    const row = await events.findOne({ select: { date: true, voided: true }, where });
    if (!row || row.voided) fail('المستند غير موجود أو ملغى');
    if (row.date <= data.closedThrough) fail('المستند في شهر مقفل؛ افتح الفترة أولًا بصلاحية المالك');
    await events.update(where, { voided: 1, void_reason: reason });
    await checkAll(mode, language);
    await audit(mode, 'void', actor, ref + ' — ' + reason);
    return { ref };
  }
  async function linkUnits(mode, data, item, previous) {
    const additions = checkItemUnits(item, previous, data);
    if (additions.length)
      await masters.insert(additions.map((unit) => ({
        ...datasetKey(mode), kind: 'unit', code: unit.code, payload: JSON.stringify(unit),
      })));
  }
  async function putMaster(mode, kind, record) {
    await masters.upsert(
      { ...datasetKey(mode), kind, code: record.code, payload: JSON.stringify(record) },
      ['tenant_id', 'mode', 'kind', 'code'],
    );
  }
  async function saveMaster(mode, kind, raw, actor, language, originalCode) {
    if (!['barn', 'item', 'itemGroup', 'unit', 'unitCategory', 'unitConversion', 'location'].includes(kind) ||
        !raw || typeof raw !== 'object' || Array.isArray(raw))
      fail('تعريف غير صالح');
    if (['itemGroup', 'unit', 'unitCategory', 'unitConversion'].includes(kind)) {
      const data = await loadMasters(mode);
      let record, previous, linkedConversion;
      if (kind === 'unitConversion') {
        record = normalizeUnitConversion(raw, originalCode, data);
      } else if (kind === 'unitCategory') {
        previous = data.unitCategories.find((category) => category.code === originalCode);
        if (originalCode !== undefined && !previous) fail('فئة وحدة قياس غير صالحة.');
        record = normalizeUnitCategory(raw, previous, data.unitCategories);
      } else if (kind === 'unit') {
        previous = data.units.find((unit) => unit.code === originalCode);
        if (originalCode !== undefined && !previous) fail('وحدة قياس غير صالحة.');
        record = normalizeUnit(raw, previous, data.units);
      } else {
        record = normalizeItemGroup(raw, originalCode, data, translator(language));
      }
      if (!record) return false;
      if (kind === 'unit') {
        const category = assignUnitCategory(record, raw, previous, data.unitCategories);
        checkConversionLinks(record, previous, data.unitConversions);
        const link = raw.linkedConversion;
        if (link !== undefined) {
          if (previous || !link || typeof link !== 'object' || Array.isArray(link)) fail('تعريف غير صالح');
          linkedConversion = normalizeUnitConversion({
            categoryCode: record.categoryCode, fromCode: record.code, toCode: link.toCode, value: link.value,
          }, undefined, { ...data, units: [...data.units, record] });
        }
        if (category) await insertMaster(mode, 'unitCategory', category);
      }
      if (kind === 'unitCategory' && previous && previous.name !== record.name) {
        for (const unit of unitsAfterCategoryRename(data.units, record)) await putMaster(mode, 'unit', unit);
      }
      if (kind === 'unit' && previous && previous.name !== record.name) {
        // Change current references in the same transaction. Event quantities,
        // names and conversion snapshots are historical and stay untouched.
        for (const item of data.items) {
          const next = renameItemUnit(item, previous.name, record.name);
          if (!next) continue;
          if (next.unit !== item.unit) await texts.renameUnit(mode, item.code, record.name, language);
          await masters.update(
            { ...datasetKey(mode), kind: 'item', code: item.code },
            { payload: JSON.stringify(next) },
          );
        }
      }
      await putMaster(mode, kind, record);
      await audit(mode, 'master', actor, kind + ' ' + record.code + (originalCode ? ' · تعديل' : ''));
      if (linkedConversion) {
        await insertMaster(mode, 'unitConversion', linkedConversion);
        await audit(mode, 'master', actor, 'unitConversion ' + linkedConversion.code);
      }
      editedScopes.add(mode);
      if (linkedConversion) return { ...unitDetails(record), linkedConversion };
      if (kind === 'unitCategory') return { ...record, used: previous?.used ?? false };
      return kind === 'unit' ? unitDetails(record, previous?.used) : record;
    }
    // Quick entry and spreadsheet imports need only group defaults and units.
    const creating = originalCode === undefined;
    const data = kind !== 'item' ? null : creating
      ? await loadMasters(mode, !raw.barcode && !raw.defaultLocation && !raw.variantOf)
      : await load(mode);
    const x = data ? normalizeItem(raw, data, creating) : { code: code(raw.code), name: txt(raw.name, 'الاسم') };
    if (originalCode !== undefined) {
      if (kind !== 'item') fail('تعريف غير صالح');
      if (x.code !== originalCode) fail('لا يمكن تغيير رمز الصنف.');
      const current = data.items.find((item) => item.code === originalCode);
      if (!current) fail('{label} غير موجود: {key}', { label: 'الصنف', key: originalCode });
      if (raw.modified !== undefined && raw.modified !== (current.modified ?? '')) return false;
      x.created = current.created;
      if (x.modified <= current.modified) x.modified = new Date(Date.parse(current.modified) + 1).toISOString();
      // Compare translated labels in the editor's language, but preserve
      // the original master fields when editing only the item settings.
      const original = { ...current };
      const localized = await texts.localize(data, language);
      const displayed = localized.items.find((item) => item.code === originalCode);
      // Translation edits can change the visible labels without updating modified.
      if (
        (raw.originalName !== undefined && raw.originalName !== displayed.name) ||
        (raw.originalUnit !== undefined && raw.originalUnit !== displayed.unit)
      ) return false;
      const changes = {};
      if (x.name !== displayed.name) changes.name = x.name;
      const unit = unitIndex(data.units);
      if (x.unit !== stockUnit(displayed.unit) && unit(x.unit) !== unit(original.unit)) changes.unit = x.unit;
      if (
        (changes.unit || x.group !== original.group || x.itemGroup !== original.itemGroup || !isStockItem(x)) &&
        data.events.some((event) => event.item === originalCode)
      )
        fail('لا يمكن تغيير مجموعة الصنف أو وحدته أو نوعه بعد تسجيل حركة مخزون.');
      await linkUnits(mode, data, { ...x, unit: changes.unit ?? original.unit }, original);
      const labels = await texts.updateItemTexts(mode, original, changes, language);
      await masters.update(
        { ...datasetKey(mode), kind, code: x.code },
        { payload: JSON.stringify({ ...x, ...labels }) },
      );
      await audit(mode, 'master', actor, 'item ' + x.code + ' · تعديل');
      // Refresh open stock forms even when only the conversion table changed.
      editedScopes.add(mode);
      return x;
    }
    if (kind === 'item') x.created = x.modified;
    if (await masters.existsBy({ ...datasetKey(mode), kind, code: x.code })) fail('الرمز مستخدم');
    if (kind === 'item') {
      await linkUnits(mode, data, x);
      editedScopes.add(mode);
    }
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
    await datasets.update(datasetKey(mode), { start });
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
    await datasets.update(datasetKey(mode), { closed_through: end });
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
    await datasets.update(datasetKey(mode), { closed_through: next });
    await audit(mode, 'reopen', actor, data.closedThrough + ' — ' + reason);
    return { closedThrough: next };
  }
  async function getAudit(mode) {
    return journal.find({
      select: { action: true, actor: true, time: true, detail: true },
      where: datasetKey(mode),
      order: { id: 'DESC' },
      take: 500,
    });
  }
  // Compatibility with the original first-owner setup, only on an empty installation.
  async function needsSetup() {
    return !(await users.exists());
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
  async function addUser(raw, role, preference, siteLanguage) {
    const { username, password, name } = credentials(raw);
    const language = preference === undefined ? null : validateLanguage(preference);
    if (!roles.includes(role)) fail('صلاحية غير صالحة');
    if (await users.existsBy(accountKey(username))) fail('اسم المستخدم مستخدم');
    const salt = randomBytes(24).toString('hex');
    await users.insert({
      ...accountKey(username),
      name,
      role,
      salt,
      hash: await passwordHash(password, salt),
      preferred_language: language,
    });
    await texts.saveOriginal('global', 'user', username, { name }, siteLanguage);
    return { username, name, role, language };
  }
  async function provision(raw, language, managed) {
    const farm = txt(raw.farmName, 'اسم المزرعة');
    const email = normalizeEmail(raw.email);
    // Registration and provisioning both take the same lock on this tenant
    // before checking the code, even when the tenant does not yet exist.
    if (tenant === 'main' || (await tenants.existsBy({ id: tenant }))) fail('رمز المزرعة محجوز أو مستخدم');
    await tenants.insert({ id: tenant, created: new Date().toISOString() });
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
    await tenants
      .createQueryBuilder()
      .insert()
      .values({ id: tenant, created: new Date().toISOString() })
      .orIgnore()
      .execute();
    await initialize();
    await createSubscription(db, tenant);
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
    const accountName = (alias) =>
      `${alias}.tenant_id = u.tenant_id AND ${alias}.mode = 'global' AND ${alias}.kind = 'user'
        AND ${alias}.field = 'name' AND ${alias}.record_key = u.username`;
    return users
      .createQueryBuilder('u')
      .select('u.username', 'username')
      .addSelect('COALESCE(t.value, src.value, u.name)', 'name')
      .addSelect('u.role', 'role')
      .addSelect('u.active', 'active')
      .addSelect('u.preferred_language', 'language')
      .addSelect('t.origin', 'nameOrigin')
      .leftJoin('input_texts', 't', accountName('t') + ' AND t.language = :language', {
        language: validateLanguage(language),
      })
      .leftJoin('input_texts', 'src', accountName('src') + " AND src.origin = 'source'")
      .where('u.tenant_id = :tenant', { tenant })
      .orderBy('u.username', 'ASC')
      .getRawMany();
  }
  async function changeUserLanguage(raw, actor) {
    const username = txt(raw.username, 'اسم المستخدم', 40);
    if (!(await users.existsBy(accountKey(username)))) fail('الحساب غير موجود');
    const language = await changeLanguage(username, raw.language);
    await audit('live', 'user', actor, 'تغيير لغة ' + username + ' / ' + language);
    return { username, language };
  }
  async function changeUser(raw, actor) {
    const username = txt(raw.username, 'اسم المستخدم', 40);
    if (username === actor) fail('لا يمكن تعطيل حسابك من هذه الشاشة');
    if (!(await users.existsBy(accountKey(username)))) fail('الحساب غير موجود');
    if (raw.active !== true && raw.active !== false) fail('حالة غير صالحة');
    await users.update(accountKey(username), { active: raw.active ? 1 : 0 });
    await revokeAccess(username);
    await audit('live', 'user', actor, (raw.active ? 'تفعيل ' : 'تعطيل ') + username);
    return { username };
  }
  async function changeLanguage(username, language) {
    validateLanguage(language);
    await users.update(accountKey(username), { preferred_language: language });
    await queueLanguageChange(db, tenant, username, afterCommit);
    return language;
  }
  const currentTerm = () => db.manager.getRepository('tenant_subscriptions').findOneBy({ tenant_id: tenant });
  async function newSession(user, initialLanguage, term) {
    requireFarmAccess(term ?? (await currentTerm()));
    // Rotating a session after a password change must not set a preference.
    let language = user.language ?? null;
    if (!language && initialLanguage) language = await changeLanguage(user.username, initialLanguage);
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    await sessions.delete({ tenant_id: tenant, expires: LessThan(now) });
    await sessions.insert({ ...accountKey(user.username), hash: sha(token), expires: now + 12 * 3600 * 1000 });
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

  async function authenticate(raw, email) {
    const username = email || txt(raw.username, 'اسم المستخدم', 40).toLowerCase(),
      password = txt(raw.password, 'كلمة المرور', 200);
    const row = await users
      .createQueryBuilder('u')
      .select('u.username', 'username')
      .addSelect('u.name', 'name')
      .addSelect('u.role', 'role')
      .addSelect('u.salt', 'salt')
      .addSelect('u.hash', 'hash')
      .addSelect('u.preferred_language', 'language')
      .addSelect('e.email', 'email')
      .leftJoin('account_emails', 'e', 'e.tenant_id = u.tenant_id AND e.username = u.username')
      .where('u.tenant_id = :tenant AND u.active = 1', { tenant })
      .andWhere(email ? 'e.email = :username' : 'u.username = :username', { username })
      .getRawOne();
    const success = beginLoginAttempt(tenant + ':' + (row?.username ?? username));
    if (!(await matchesPassword(password, row)) || (email && raw.tenant && tenantCode(raw.tenant) !== tenant))
      fail(email ? 'البريد الإلكتروني أو كلمة المرور غير صحيحة.' : invalidLogin);
    success();
    return row;
  }
  async function login(raw, language, email) {
    const row = await authenticate(raw, email);
    const term = await currentTerm();
    if (row.role === 'owner' && canRequestAfterExpiry(term)) {
      // Verified owners can see their renewal status without opening a session.
      const {
        plan,
        end,
        version,
        renewal,
        plans,
        package: current,
      } = await ownerSubscription(db, tenant, row.username);
      return { expiredSubscription: { tenant, plan, end, version, renewal, plans, package: current } };
    }
    return newSession(row, language, term);
  }
  async function requestExpiredRenewal(raw, email) {
    const row = await authenticate(raw, email);
    if (row.role !== 'owner') throw new FarmAccessError('ليست لديك صلاحية لهذه العملية');
    return requestRenewal(db, tenant, row.username, raw.version, afterCommit, {
      plan: raw.plan,
      planVersion: raw.planVersion,
      expired: true,
    });
  }
  async function logout(token) {
    if (token) await sessions.delete({ tenant_id: tenant, hash: sha(token) });
  }
  async function checkCurrent(raw, user) {
    const current = txt(raw.current, 'كلمة المرور الحالية', 200);
    const row = await users.findOneOrFail({
      select: { salt: true, hash: true },
      where: accountKey(user.username),
    });
    if (!timingSafeEqual(Buffer.from(await passwordHash(current, row.salt), 'hex'), Buffer.from(row.hash, 'hex')))
      fail('كلمة المرور الحالية غير صحيحة');
  }
  async function changeEmail(raw, user) {
    const email = normalizeEmail(raw.email);
    await checkCurrent(raw, user);
    if (email === user.email) return { email };
    // Removal cascades to any outstanding code for the previous address.
    await db.manager.getRepository('account_emails').delete(accountKey(user.username));
    return linkEmail(db, tenant, user.username, email);
  }
  function newPassword(raw) {
    const next = txt(raw.password, 'كلمة المرور الجديدة', 200);
    if (next.length < 10) fail('كلمة المرور 10 أحرف على الأقل');
    return next;
  }
  async function revokeAccess(username) {
    await sessions.delete(accountKey(username));
    await db.manager.getRepository('password_resets').delete(accountKey(username));
  }
  async function replacePassword(next, username) {
    const salt = randomBytes(24).toString('hex');
    await users.update(accountKey(username), { salt, hash: await passwordHash(next, salt) });
    await revokeAccess(username);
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
    subscription: (username, language) => ownerSubscription(db, tenant, username, language),
    renewalHistory: (params, language) => renewalHistory(db, params, { tenant, language }),
    readRenewal: (username, requestId) => readRenewal(db, tenant, username, requestId, afterCommit),
    requestRenewal: (actor, version, plan, planVersion) =>
      requestRenewal(db, tenant, actor, version, afterCommit, { plan, planVersion }),
    requestExpiredRenewal,
    saveEvent,
    voidEvent,
    saveMaster,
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
