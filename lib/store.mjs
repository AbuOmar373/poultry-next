import { postingThrough } from './stock-dimension-posting.mjs';
import {protectStandardTexts,stockCustomFields,stockStandardValues} from './stock-custom-fields.mjs';
import {bindInvoiceQuote,protectStockFinance} from './stock-trade-finance.mjs';
import {saveTradeOrder,tradeCredits,protectTradeReturn} from './stock-trade-orders.mjs';
import {isTradeOrder} from '../public/stock-trade-orders.js';
import { checkInventoryDimensions, eventDimensionLines, eventDimensionRecords } from './stock-inventory-dimensions.mjs';
import { checkStockClosing } from './stock-reposting.mjs';
import { projectStockFields } from './stock-field-projection.mjs';
import { stockAttachmentStore,visibleAttachments } from './stock-attachments.mjs';
import { bindStockForm,protectStockMaster,protectLocationName } from './stock-form-binding.mjs';
import { stockFrappeSync } from './stock-frappe-sync.mjs';
import { stockPayrollStore } from './stock-payroll.mjs';
import { stockCarrierStore } from './stock-carriers.mjs';
import { stockPickupStore } from './stock-pickups.mjs';
import { shippingStatus } from './stock-tracking-jobs.mjs';
import { routePlanStore,roadRouting } from './stock-route-plans.mjs';
import { stockNotificationStore } from './stock-notifications.mjs';
import { checkVoucherCancellation, saveVoucher } from './stock-voucher.mjs';
import { productionRefs,saveProduction } from './stock-production.mjs';
import { approvalGate,guardApprovalEvent } from './stock-approvals.mjs';
import { saveShopFloor } from './stock-shop-floor.mjs';
import { fulfilmentRefs,saveFulfilment } from './stock-fulfilment.mjs';
import { protectStandardRates, standardRates, valuationMethod } from './stock-valuation.mjs';
import { carrierSettingsStore } from './stock-carrier-settings.mjs';
import { prepareStockPrices, snapshotStockPrices } from './stock-pricing.mjs';
import { centerChanges, centerImportRows, checkCenterIdentity, checkCenterRemoval } from './cost-centers.mjs';
import { checkDimensionPostings } from './dimension-postings.mjs';
import { checkDimensionSourceChange } from './custom-dimensions.mjs';
import { resolveDimensionSources } from '../public/dimension-sources.js';
import { checkCenterPostings } from './center-guards.mjs';
import { Between, In, LessThan, LessThanOrEqual, Not } from 'typeorm';
import { runFiscalYearSchedules } from './fiscal-year-scheduler.mjs';
import { captureLedger, readCancelledLedger } from './cancelled-ledger.mjs';
import { documentEditStore } from './document-edits.mjs';
import { checkStockReservations, stockProjection, stockDocument, stockDocumentLinks, stockItemInUse } from './stock-documents.mjs';
import { saveWarehouseLocation } from './stock-warehouse.mjs';
import { assertStockTools, inspectStockNote } from './stock-tools.mjs';
import { checkTracking, eventTracking, eventBundles, changeTracking } from './stock-tracking.mjs';
import { validateVariantItem } from './stock-setup.mjs';
import { ageingRanges } from '../public/receivable-filters.js';
import { baseCurrency, currencyLocked, currencyPrecision, moneyScale } from '../public/base-currency.js';
import { checkDraftTaxLines, draftTaxData, invoiceDraftStore } from './sales-drafts.mjs';
import { invoiceOrganizationStore } from './sales-organization.mjs';
import { paymentEntryStore } from './payment-entries.mjs';
import { checkChequeNumber } from './cheque-number.mjs';
import { chequeTemplateStore } from './cheque-templates.mjs';
import { journalEntryStore, checkJournalLinks } from './journal-entries.mjs';
import { journalRepeats, repeatDueJournals } from './journal-repeat.mjs';
import { runCompanyRevaluations } from './company-revaluation.mjs';
import { companyJournals } from './journal-companies.mjs';
import { monthlyArchive } from './monthly-archive.mjs';
import { enforceCompanyGuards } from './company-guards.mjs';
import { professionalRecord, prepareProfessionalEvent, snapshotProfessional, checkDefinitionRemoval } from './professional-accounting.mjs';
import { displacedDefaults, isTaxTemplate } from './sales-tax-templates.mjs';
import { accountCategoryChanges, accountChange, checkAccountPostings, checkBalanceSide, checkPeriodicExpense, enabledCashAccount, starterCashAccounts } from './chart-of-accounts.mjs';
import {
  checkUndelivered, prepareDelivery, prepareInvoicePayments, invoicePayments, invoiceReferences,
  invoiceSelection, validateInvoiceDate, preparePurchaseHolds,
} from './sales-bulk.mjs';
import { proposedMatches } from '../public/accounting-matching.js';
import { partySide } from '../public/party-side.js';
import { invoiceItemCode } from '../public/sale-products.js';
import { bankMovements, cashMovementKey } from '../public/bank-fx.js';
import { chequeDates } from '../public/cheque-dates.js';
import { distributionTargetCommand } from './distribution-target.mjs';
import { allocationCommand } from './cost-center-allocation.mjs';
import { budgetCommand, budgetKinds, enforceBudgets } from './budget-workflow.mjs';
import { fiscalPeriodAt } from '../public/budget-period.js';
import { fiscalYearAt, fiscalStart, fiscalEnd } from '../public/fiscal-year.js';
import { bankConnections } from './bank-feed.mjs';
import { bankFeedStore, runBankSchedules as syncScheduledBanks } from './bank-feed-store.mjs';
import { bankAccountStore } from './bank-accounts.mjs';
import { bankClearanceStore } from './bank-clearance.mjs';
import { exchangeRateStore, rateSettingsKey } from './exchange-rate-store.mjs';
import { fetchExchangeRates } from './exchange-rates.mjs';
import { taxDocumentStore } from './tax-documents.mjs';
import { savedSmtp } from './smtp-settings.mjs';
import { beginEmail } from './email-log.mjs';
import { issueReset, linkEmail, normalizeEmail, verifyReset } from './account-email.mjs';
import { matchingAdmin } from './admin-auth.mjs';
import { loginMaxAge, sessionTiming } from './session-policy.mjs';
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
import { checkItemMovement, isStockItem, normalizeItem, snapshotEggSale, stockUnit } from './items.mjs';
import { checkItemPackaging, samePackaging, snapshotPackaging } from './sale-packaging.mjs';
import { checkBundleComponents, snapshotSaleBundles } from './stock-bundles.mjs';
import { starterItems } from './starter-items.mjs';
import { defaultCostItems, displayCostItem, normalizeCostItem, prepareExpense } from './cost-items.mjs';
import { itemGroups, normalizeItemGroup } from './item-groups.mjs';
import { checkConversionLinks, normalizeUnitConversion, unitConversions } from './unit-conversions.mjs';
import {
  assignUnitCategory, checkItemUnits, checkMovementUnits, normalizeUnit, normalizeUnitCategory, renameItemUnit,
  unitCatalog, unitCategoryCatalog, unitDetails, unitIndex, unitsAfterCategoryRename, defaultItemUnitCode, itemUnitPreference,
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
  chart,
  moneyFor,
  scale,
  AssetConflict,
  normalizeAccount,
  normalizeEvent,
  quantity,
  settlementAllocation,
  isLineInvoice,
  snapshotReturn,
  wholeStock,
  code,
  txt,
  date,
  monthEnd,
  today,
  fail,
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
      const store=createStore(db,tenant,afterCommit,jobs,editedScopes,account?.role,false,account?.username);
      const result = await work(store,account);
      if (write && account && result?.ok!==false) await store.commitAttachments();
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
  if (v !== 'live') fail('طلب غير صالح. حدّث الصفحة وأعد المحاولة.');
  return v;
}

// The Nest timer has no user session. Only an explicitly enabled dataset
// in an active subscription may use this narrowly scoped background job.
export async function runRateSchedules(connection, now = new Date()) {
  const day = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const hour = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Riyadh',hour:'2-digit',hourCycle:'h23'}).format(now);
  if (Number(hour) < 18) return;
  const schedules = await transact(db=>db.manager.getRepository('masters').find({
    select:{tenant_id:true,mode:true,payload:true},where:{...rateSettingsKey,mode:'live'},
  }),false,undefined,connection);
  const due = s => s.enabled === true && s.scheduledDay !== day &&
    (!s.failed || now.valueOf() - Date.parse(s.lastAttempt) >= 3600000);
  for (const {tenant_id:tenant,mode,payload} of schedules) {
    if (!due(JSON.parse(payload))) continue;
    const access = (write,work) => transact(async db => {
      if (!canAccessFarm(await db.manager.getRepository('tenant_subscriptions').findOneBy({tenant_id:tenant}))) return;
      const {rates} = createStore(db,tenant,new Set(),[],new Set());
      if (!due(await rates.status(mode))) return;
      return work(rates);
    },write,tenant,connection);
    try {
      const plan = await access(false,rates=>rates.plan(mode,day,true));
      if (!plan?.currencies.length) continue;
      const rows = await fetchExchangeRates(plan);
      await access(true,rates=>rates.importQuotes(mode,day,rows,'@exchange-rates',true,plan.baseCurrency));
    } catch {
      // A provider outage must neither undo manual quotes nor stop other farms.
      await access(true,rates=>rates.failure(mode)).catch(()=>{});
    }
  }
}

export async function runBankSchedules(connection, now = new Date()) {
  const withBank = (tenant, write, work) => transact(async db => {
    const subscription = await db.manager.getRepository('tenant_subscriptions').findOneBy({tenant_id:tenant});
    if (!canAccessFarm(subscription)) return;
    return work(createStore(db,tenant,new Set(),[],new Set()).bank);
  },write,tenant,connection);
  await syncScheduledBanks(connection,withBank,now);
}

// Shipping leases and their results use the same farm lock as an interactive
// update. Network requests must be made between these short transactions.
export const withShipping=withStockJob;
export async function withStockJob(tenant,work,connection) {
  const afterCommit=new Set();
  const result=await transact(async db=>{
    const subscription=await db.manager.getRepository('tenant_subscriptions').findOneBy({tenant_id:tenant});
    if (!canAccessFarm(subscription)) return;
    const editedScopes=new Set();
    const result=await work(createStore(db,tenant,afterCommit,[],editedScopes),db,afterCommit);
    if (editedScopes.size) await queueTranslationChanges(db,tenant,editedScopes,afterCommit);
    return result;
  },true,tenant,connection);
  for (const key of afterCommit) publishChange(key);
  return result;
}

export async function runJournalSchedules(connection, now = new Date()) {
  const access = (tenant,work) => transact(async db=>{
    if (!canAccessFarm(await db.manager.getRepository('tenant_subscriptions').findOneBy({tenant_id:tenant}))) return;
    const store = createStore(db,tenant,new Set(),[],new Set());
    return work(store,db);
  },true,tenant,connection);
  await runFiscalYearSchedules(connection,access,now);
  await repeatDueJournals(connection,(tenant,work)=>access(tenant,store=>work(store.journalRepeats)),now);
  await runCompanyRevaluations(connection,access,now);
}

function createStore(db, tenant, afterCommit, jobs, editedScopes, sessionRole, preview=false, sessionActor) {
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
  const datasetKey = (mode) => ({ tenant_id: tenant, mode: modeOf(mode) });
  const partyKey = (mode, party) => sha(JSON.stringify([tenant, mode, party]));
  const withSupplierKey = (mode, row) => row.supplier ? { ...row, supplierKey: partyKey(mode, row.supplier) } : row;

  async function initialize(name = 'مزرعتي') {
    const mode = 'live';
    if (await datasets.existsBy(datasetKey(mode))) return;
    // Legacy PostgreSQL datasets may lack a default for closed_through.
    await datasets.insert({ ...datasetKey(mode), name, start: today(), closed_through: '' });
    await insertMaster(mode, 'location', { code: 'MAIN', name: 'المستودع الرئيسي' });
    await insertMaster(mode, 'barn', { code: 'H01', name: 'الحظيرة الأولى' });
    const data = await loadMasters(mode);
    const items = starterItems.map((raw) => {
      const item = normalizeItem(raw, data, true);
      item.created = item.modified;
      return { ...datasetKey(mode), kind: 'item', code: item.code, payload: JSON.stringify(item) };
    });
    const costItems = defaultCostItems().map(item => ({
      ...datasetKey(mode), kind: 'costItem', code: item.code, payload: JSON.stringify(item),
    }));
    const accounts = starterCashAccounts(data).map(account => ({
      ...datasetKey(mode), kind: 'account', code: account.code, payload: JSON.stringify(account),
    }));
    await masters.insert([...items, ...costItems, ...accounts]);
  }
  async function audit(mode, action, actor, detail) {
    const time = new Date().toISOString();
    const result = await journal.insert({ ...datasetKey(mode), action, actor, time, detail });
    return { time, id: result.identifiers[0].id };
  }
  async function insertMaster(mode, kind, x) {
    await masters.insert({ ...datasetKey(mode), kind, code: x.code, payload: JSON.stringify(x) });
  }
  // The bulk importers and bank reconciliation also use insertEvent.
  // Cache year definitions only within this request's tenant transaction.
  const fiscalYears = new Map();
  const inserted = new Map();
  const budgetWarnings = [];
  const reservedRefs = new Map();
  const heldInvoices = new Map();
  async function insertEvent(mode, e, actor) {
    if (!fiscalYears.has(mode)) await loadMasters(mode);
    // Apply this to every new event, including bulk payments and the automatic
    // reconciliation path. Replays of existing entries never hit this guard.
    if (['pay','allocate_advance','payment_order'].includes(e.type)) {
      const hold = heldInvoices.get(mode).get(e.invoice);
      if (hold && (!hold.releaseDate || hold.releaseDate>e.date))
        fail('فاتورة الشراء {ref} معلّقة ولا تقبل السداد.',{ref:e.invoice});
    }
    if (reservedRefs.get(mode).has(e.ref)) fail('رقم المستند مستخدم مسبقًا: {ref}', {ref:e.ref});
    if (fiscalYearAt({ professional:fiscalYears.get(mode) }, e.date)?.disabled)
      fail('السنة المالية معطّلة. راجع تاريخ الحركة.');
    await events.insert({
      ...datasetKey(mode),
      ref: e.ref,
      date: e.date,
      type: e.type,
      payload: JSON.stringify(e),
      author: actor,
      created: new Date().toISOString(),
    });
    if (!inserted.has(mode)) inserted.set(mode,new Set());
    inserted.get(mode).add(e.ref);
  }
  let customDefinitions=[],fileMetadata=[],stockSources=[],stockEvents=[];
  function stockContext(data,submission) {
    // The authenticated actor and complete private file index are for
    // validation only and must not leak through spread or backup payloads.
    Object.defineProperties(data,{
      stockActor:{value:submission?.actor ?? sessionActor},stockRole:{value:submission?.role ?? sessionRole},
      stockAttachments:{value:fileMetadata},
    });
    return data;
  }
  function stockResponse(result,state=false) {
    const visible=projectStockFields(result,customDefinitions,sessionRole,stockSources,stockEvents);
    if (state && fileMetadata.length && ['owner','accountant'].includes(sessionRole)) {
      visible.stockAttachments=visibleAttachments({...visible,stockAttachments:fileMetadata},sessionActor);
    }
    return visible;
  }
  async function loadMasters(mode, defaultsOnly = false) {
    const definitions = await masters.find({
      select: { kind: true, payload: true },
      where: defaultsOnly ? [
        { ...datasetKey(mode), kind: In(['itemGroup', 'itemDefaults', 'unit', 'unitCategory', 'unitConversion']) },
        { ...datasetKey(mode), kind:'professional', code:'stock-custom-fields:stock-item' },
      ]
        : {...datasetKey(mode),kind:Not(In(['bankBalance','bankImport','bankReceipt','bankFile','bankTransaction','bankOffset','chequeTemplate',
          'carrierSettings','shippingSchedule','shippingRoutePreview','shippingNotice','shippingMailQueue','stockFile','stockAttachment','frappeSync']))},
      order: { code: 'ASC' },
    });
    const byKind = (kind) => definitions.filter((row) => row.kind === kind).map((row) => JSON.parse(row.payload));
    const professional = byKind('professional');
    if (!defaultsOnly) {
      stockSources=professional;
      customDefinitions=professional.filter(row=>row.kind==='stock-custom-fields');
      fileMetadata=await attachments.list(mode);
    }
    const currency = baseCurrency({ professional });
    const salesDrafts = byKind('salesDraft');
    const purchaseDrafts = byKind('purchaseDraft');
    const paymentDrafts = byKind('paymentDraft');
    const journalDrafts = byKind('journalDraft');
    const purchaseHolds = byKind('purchaseHold');
    if (!defaultsOnly) {
      fiscalYears.set(mode, professional.filter(row => row.kind === 'fiscal-year'));
      reservedRefs.set(mode,new Set([...salesDrafts,...purchaseDrafts,...paymentDrafts,...journalDrafts,
        ...byKind('bankAccount').filter(a=>!a.isCompanyAccount)].map(d=>d.ref)));
      heldInvoices.set(mode,new Map(purchaseHolds.map(h=>[h.invoice,h])));
    }
    const items = byKind('item');
    const units = unitCatalog(byKind('unit'), items);
    const preferredItemUnitCode = byKind('itemDefaults')[0]?.unitCode;
    const unitCategories = unitCategoryCatalog(byKind('unitCategory'), units);
    const catalog = {
      barns: byKind('barn'),
      accountingSettings: byKind('accountingSettings')[0] ?? {
        version: 0, cashAccount: '111', saleDays: 0, purchaseDays: 0, saleTax: '', purchaseTax: '',
      },
      customAccounts: byKind('account'),
      items,
      units,
      preferredItemUnitCode,
      defaultItemUnitCode: defaultItemUnitCode(units, preferredItemUnitCode),
      unitCategories,
      unitConversions: unitConversions(byKind('unitConversion'), units),
      itemGroups: itemGroups(byKind('itemGroup')),
      costItems: byKind('costItem').sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code)),
      locations: byKind('location'),
      budgets: byKind('budget'),
      salesDeliveries: byKind('salesDelivery'),
      salesOrganization: byKind('salesOrganization'),
      salesDrafts,
      purchaseDrafts,
      paymentDrafts,
      paymentEntries: byKind('paymentEntry'),
      paymentOrganization: byKind('paymentOrganization'),
      journalDrafts,
      journalEntries: byKind('journalEntry'),
      journalOrganization: byKind('journalOrganization'),
      purchaseHolds,
      purchaseReceipts: byKind('purchaseReceipt'),
      purchaseOrganization: byKind('purchaseOrganization'),
      professional,
      companyRevaluation: byKind('companyRevaluation')[0],
      baseCurrency: currency,
      basePrecision: currencyPrecision(currency),
      moneyScale: moneyScale(currency),
    };
    catalog.professional = resolveDimensionSources(catalog);
    return stockContext(catalog);
  }
  async function load(mode, all = false) {
    const where = datasetKey(mode);
    const ds = await datasets.findOneByOrFail(where);
    const definitions = await loadMasters(mode);
    const ev = await events.find({
      select: { seq: true, payload: true, voided: true, author: true, created: true, void_reason: true },
      where: all ? where : { ...where, voided: 0 },
      order: { seq: 'ASC' },
    });
    const data={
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
    for (const credit of tradeCredits(data.professional,data.events)) data.professional.push(credit);
    stockEvents=data.events;
    return stockContext(data);
  }
  function latestMonth(data) {
    const latestRate=postingThrough(data,standardRates(data).at(-1)?.date ?? data.start);
    return data.events
      .filter((e) => !e.voided)
      .reduce((m, e) => (e.date.slice(0, 7) > m ? e.date.slice(0, 7) : m), latestRate.slice(0, 7));
  }
  // Resolve against the original ledger in the current farm and mode. A
  // translated label or a reference to an unrelated event cannot set a name.
  function partySource(data, type, values, ref) {
    const side = partySide(type, values, data);
    const invalid = () => fail('راجع ارتباط المستند والطرف وتاريخ الحركة.');
    const event = data.events.find(row => row.ref === ref);
    // Detached payments and paid contractor credits retain the invoice's
    // original supplier identity, even when its label has been translated.
    const fromInvoice=event?.type==='unlink_payment' || event?.postedStockNote?.phase==='contract-credit';
    const source = fromInvoice ? data.events.find(row => row.ref === event.invoice) : event;
    if (!side || !source?.party) invalid();
    const { invoices, collections } = compute(data, latestMonth(data));
    const row = invoices.find(bill => bill.ref === ref) ?? collections.advances.find(advance => advance.ref === ref);
    if (!row || (side !== 'both' && row.side !== side) || source.party !== row.party) invalid();
    return source;
  }
  // A single farm transaction covers validation, postings, source texts and
  // audit rows. Resolve parents in file order and replay the ledger once.
  async function importAccounting(mode, { kind, rows }, actor, language) {
    if (!['account','opening'].includes(kind) || !Array.isArray(rows) || !rows.length || rows.length > 100 ||
        rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) fail('ملف الاستيراد غير صالح.');
    const data = await load(mode);
    if (kind === 'account') {
      for (const row of rows) {
        const account = normalizeAccount(row, data.customAccounts);
        data.customAccounts.push(account);
        await insertMaster(mode, kind, account);
        await audit(mode, 'master', actor, kind + ' ' + account.code);
      }
      editedScopes.add(mode);
    } else {
      if (data.start <= data.closedThrough) fail('الفترة مقفلة؛ لا يمكن التعديل');
      if (data.start > today()) fail('اختر تاريخ اليوم أو تاريخًا سابقًا.');
      const batch = rows.map(({ ref, party, direction, amount, dueDate, note }) =>
        normalizeEvent({ type:'open_due', date:data.start, ref, party, direction, amount, dueDate, note }, data.baseCurrency));
      const refs = batch.map(e => e.ref);
      if (new Set(refs).size !== refs.length) fail('مرجع مكرر');
      const duplicate = await events.findOne({
        select: { ref:true }, where: { ...datasetKey(mode), ref: In(refs) },
      });
      if (duplicate) fail('رقم المستند مستخدم مسبقًا: {ref}', { ref:duplicate.ref });
      for (const e of batch) {
        await insertEvent(mode, e, actor);
        await texts.saveOriginal(mode, 'event', e.ref, e, language);
        await audit(mode, 'add', actor, e.ref + ' · ' + e.type);
      }
      await checkAll(mode, language);
    }
    return { count: rows.length };
  }
  async function saveAccountingSettings(mode, body, actor) {
    const { customAccounts, accountingSettings } = await loadMasters(mode);
    if (body.version !== accountingSettings.version) return null;
    const previous = accountingSettings.periodicFrom || '';
    const periodicFrom = body.periodicFrom===undefined ? previous : body.periodicFrom==='' ? '' : date(body.periodicFrom);
    if (periodicFrom!==previous) {
      if (sessionRole!=='owner') fail('ليست لديك صلاحية لهذه العملية');
      if (periodicFrom) checkPeriodicExpense(chart(customAccounts));
      const data = await load(mode);
      const first = [previous,periodicFrom].filter(Boolean).sort()[0];
      // An effective date cannot recast a posted purchase, sale, or closing.
      if (first<=data.closedThrough || periodicFrom && periodicFrom<data.start ||
          data.events.some(e=>e.postedPeriodic) ||
          compute(data,latestMonth(data)).materialMoves.some(m=>m.date>=first && !['open_stock','transfer'].includes(m.type)))
        fail('اختر بداية للجرد الدوري بعد آخر حركة مواد وآخر فترة مغلقة. لا يمكن تغيير الطريقة بعد استخدامها.');
    }
    const { cashAccount } = body;
    if (!enabledCashAccount(chart(customAccounts),cashAccount)) fail('اختر حسابًا نقديًا.');
    const days = v => scale(v, 0, 'مهلة السداد بالأيام', true, 3650);
    const tax = v => v === '' ? '' : (scale(v, 2, 'نسبة الضريبة', true, 10000) / 100).toFixed(2);
    const range = body.ageingRange===undefined ? accountingSettings.ageingRange ?? '' : body.ageingRange;
    if (typeof range!=='string' || range.length>96 || !ageingRanges(range))
      fail('أدخل حدودًا متزايدة للأعمار وافصل بينها بفواصل.');
    const settings = {
      version: body.version + 1, cashAccount,
      ...(range.trim() && {ageingRange:ageingRanges(range).join(', ')}),
      ...(periodicFrom && {periodicFrom}),
      saleDays: days(body.saleDays), purchaseDays: days(body.purchaseDays),
      saleTax: tax(body.saleTax), purchaseTax: tax(body.purchaseTax),
    };
    await masters.upsert(
      { ...datasetKey(mode), kind: 'accountingSettings', code: 'defaults', payload: JSON.stringify(settings) },
      ['tenant_id', 'mode', 'kind', 'code'],
    );
    await audit(mode, 'accountingSettings', actor, JSON.stringify(settings));
    return settings;
  }
  // Check even a reopened period or a bank feed without posted vouchers.
  // The same tenant transaction protects the check and the company update.
  async function currencyInUse(data) {
    if (currencyLocked(data) || data.salesDrafts.length || data.purchaseDrafts.length || data.paymentDrafts.length || data.journalDrafts.length) return true;
    const scope = datasetKey(data.mode);
    for (const table of ['bank_feed','monthly_reports','tax_documents']) {
      if (await db.manager.getRepository(table).existsBy(scope)) return true;
    }
    return false;
  }
  const attachments=stockAttachmentStore({db,scope:datasetKey,audit,load,project:data=>stockResponse(data)});
  const frappeSync=stockFrappeSync({tenant,sessionRole,masters,datasetKey,audit,editedScopes});
  const payroll=stockPayrollStore({tenant,load,masters,datasetKey,audit,editedScopes,sessionRole});
  const carrierSettings=carrierSettingsStore({db,tenant,sessionRole,masters,datasetKey,audit,editedScopes});
  const routePlans=routePlanStore({masters,datasetKey,load,audit,editedScopes});
  const notifications=stockNotificationStore({db,tenant,masters,audit,editedScopes});
  const shipping={
    tenant,load,connection:carrierSettings.connection,ledger:data=>compute(data,latestMonth(data)),
    async write(mode,row,value,actor,action) {
      if (actor==='@shipping' && ['sync','pickupsync'].includes(action) &&
          JSON.stringify(row.external)===JSON.stringify(value)) return row;
      const external={...value,updatedAt:new Date().toISOString()};
      const booked=['booked','refunding'].includes(external.status);
      const record={...row,external,version:row.version+1,
        carrier:booked?external.selected.carrier:external.priorCarrier,
        tracking:booked?external.tracking:external.priorTracking};
      const key=record.kind+':'+record.code;
      await masters.update({...datasetKey(mode),kind:'professional',code:key},{payload:JSON.stringify(record)});
      await audit(mode,'master',actor,[key,action,record.version].join(' · '));
      await notifications.record(mode,record,action,actor,row);
      editedScopes.add(mode);
      return record;
    },
  };
  const carriers=stockCarrierStore(shipping);
  const pickups=stockPickupStore(shipping);
  async function shippingSettings(mode,records) {
    const status=await carrierSettings.status(mode);
    if (mode==='live' && roadRouting()) status.roadRouting=true;
    if (mode==='live' && records) await notifications.status(mode,records);
    if (mode==='live' && status.shippingConnection?.autoTracking && records) await shippingStatus(db,tenant,records);
    return status;
  }
  async function saveStockDocument(mode, body, actor, language) {
    if (preview) return postStockDocument(mode,body,actor,language);
    return approvalGate(body,{db,
      simulate:command=>createStore(db,tenant,new Set(),[],new Set(),sessionRole,true,sessionActor).saveStockDocument(mode,command,actor,language),
      mode,actor,role:sessionRole,load,masters,datasetKey,audit,editedScopes,
      users:()=>users.find({where:{tenant_id:tenant},select:{username:true,name:true,active:true,role:true}}),
      execute:async(command,data,submission)=>{
        // Reviewers may approve the previously validated payload, never edit
        // a protected field. All other posting checks still use their role.
        if (submission) data=stockContext({...await load(mode)},submission);
        return postStockDocument(mode,command,actor,language,data);
      }});
  }
  async function postStockDocument(mode, body, actor, language,existing) {
    const data = existing ?? await load(mode);
    const binding=bindStockForm(data,body);
    if (binding) body=binding.body;
    if (body?.kind==='stock-shipment' && body.values?.externalBooking)
      data.shippingConnection=(await carrierSettings.status(mode)).shippingConnection;
    let current;
    const ledger = () => current ??= compute(data, latestMonth(data));
    const production=['stock-work-order','stock-subcontract-order'].includes(body?.kind);
    const fulfilment=['stock-purchase-receipt','stock-delivery-note'].includes(body?.kind);
    const trade=isTradeOrder(body?.kind);
    const shop=['stock-workstation','stock-job-card','stock-routing','stock-employee'].includes(body?.kind);
    if (shop || body?.kind==='stock-work-order')
      data.shopUsers=await users.find({where:{tenant_id:tenant},select:{username:true,name:true,active:true}});
    const save=trade?saveTradeOrder:shop?saveShopFloor:production?saveProduction:fulfilment?saveFulfilment:body?.kind==='stock-voucher'?saveVoucher:null;
    if (save) return save(body,data,{
      role:sessionRole,actor,language,ledger,partySource,
      productionStock:day=>({start:data.start,month:day.slice(0,7),items:data.items,
        inventory:ledger().inventory,materialMoves:ledger().materialMoves,
        stockRecords:stockProjection(data.professional,'9999-12-31',true)}),
      cancel:(targets,reason,id,codes)=>cancelEvents(mode,data,targets,reason,actor,language,{kind:body.kind,code:id,codes}),
      async post(rows) {
        // Only normalized inventory lines reach this private path. Insert all
        // legs under the tenant lock before replaying the full ledger once.
        const stockBatch={data,allocations:[]};
        for (const row of rows) {
          const result=await saveEvent(mode,row,actor,language,{stockBatch});
          if (result.alreadySaved) fail('رقم المستند مستخدم مسبقًا: {ref}',{ref:row.ref});
        }
        if (stockBatch.allocations.length) {
          const posted=await load(mode);
          const moves=compute(posted,latestMonth(posted)).materialMoves;
          for (const allocation of stockBatch.allocations)
            await addStockAllocations(mode,actor,data,moves,allocation,{document:code(body.code),documentKind:body.kind});
        }
        // Production posts consume the order's previous holds. Check the
        // new holds against the new ledger together, within this transaction.
        if (fulfilment && rows[0]?.postedStockBilling) return checkAll(mode,language);
        if (!production && !fulfilment && body.kind!=='stock-voucher') return checkAll(mode,language);
      },
      async write(record,action,pending=false) {
        binding?.apply(record);
        const key=record.kind+':'+record.code;
        await masters.upsert({...datasetKey(mode),kind:'professional',code:key,payload:JSON.stringify(record)},
          ['tenant_id','mode','kind','code']);
        if ((trade || production || fulfilment || body.kind==='stock-voucher' && action!=='draft') && !pending) await checkAll(mode,language);
        await audit(mode,'master',actor,[key,action,record.version].join(' · '));
        editedScopes.add(mode);
      },
    });
    const record = stockDocument(body, data, { role: sessionRole, actor, language }, ledger);
    if (!record) return null;
    binding?.apply(record);
    if (record.kind === 'stock-warehouse' && !record.isGroup)
      await saveWarehouseLocation({record, mode, actor, body, language, data, putMaster, texts, audit});
    const key = record.kind + ':' + record.code;
    await masters.upsert(
      { ...datasetKey(mode), kind: 'professional', code: key, payload: JSON.stringify(record) },
      ['tenant_id', 'mode', 'kind', 'code'],
    );
    if (['stock-dimension-posting','stock-inventory-allocation'].includes(record.kind) ||
        record.kind === 'stock-landed-cost' ||
        record.kind === 'stock-standard-cost' && valuationMethod(data)==='Standard Cost')
      await checkAll(mode,language,[],ledger());
    const action = ['stock-dimension-posting','stock-inventory-dimension','stock-inventory-allocation','stock-request','stock-trip','stock-shipment','stock-landed-cost','stock-closing','stock-repost','stock-standard-cost','stock-supplier-quote','stock-bom'].includes(record.kind)
      ? body.values.action : record.cancelled ? 'cancel' : 'save';
    const ref = ['fulfill', 'unlink'].includes(action) ? body.values.ref.trim() : '';
    await audit(mode, 'master', actor, [key, action, record.version, ref].filter(Boolean).join(' · '));
    if (record.kind==='stock-trip') {
      await masters.delete({...datasetKey(mode),kind:'shippingRoutePreview',code:record.code});
      await notifications.record(mode,record,action,actor);
    }
    editedScopes.add(mode);
    return record;
  }
  async function saveProfessional(mode, body, actor, {autoCreated=false}={}) {
    const removeYear=body?.kind==='fiscal-year' && body.values?.action==='delete';
    // Even cancelled documents retain their historical tax template codes.
    const removeDimension=body?.kind==='custom-dimension' && body.values?.action==='delete';
    const category=body?.kind==='account-category';
    const data = await load(mode, removeYear || removeDimension || category && body.values?.action==='delete' || isTaxTemplate(body?.kind) ||
      (['item-tax-template','tax-rule','tax-withholding-category'].includes(body?.kind) && body.values?.deleted === true));
    if (body?.kind === 'company') data.currencyLocked = await currencyInUse(data);
    if (body?.kind === 'tax-rule' && body.values?.partyRef !== undefined) {
      const { partyRef, ...values } = body.values;
      if (partyRef) values.party = partySource(data, body.kind, values, partyRef).party;
      body = { ...body, values };
    }
    const currentLedger=()=>({...compute(data,latestMonth(data)),events:data.events,professional:data.professional});
    const validated = body?.kind==='allocation' && body.values?.action!==undefined
      ? allocationCommand(body,data,currentLedger)
      : body?.kind==='distribution-target' ? distributionTargetCommand(body,data)
      : budgetKinds.has(body?.kind) ? budgetCommand(body,data,currentLedger,sessionRole,budgetWarnings)
      : professionalRecord(body, data);
    if (!validated) return null;
    if (category && validated.unchanged)
      return {kind:'account-category',imported:0,skipped:validated.skipped};
    if (validated.inventory && !await saveAccountingSettings(mode,validated.inventory,actor)) return null;
    const { record, plans = [], related = [] } = validated;
    if (category || record.kind==='custom-dimension') {
      const previous=new Map(data.professional.filter(r=>r.kind===record.kind).map(r=>[r.code,r]));
      const now=new Date().toISOString();
      for (const item of [record,...related]) {
        const existing=previous.get(item.code);
        if (!item.deleted && (!existing || existing.createdAt)) item.createdAt=existing?.createdAt ?? now;
      }
    }
    if (autoCreated && record.kind==='fiscal-year' && record.version===1) record.autoCreated=true;
    if (removeDimension && record.deleted) {
      const code='custom-dimension:'+record.code;
      await masters.delete({...datasetKey(mode),kind:'professional',code});
      await audit(mode,'accountingSettings',actor,code+' · حذف · '+record.version);
      editedScopes.add(mode);
      return record;
    }
    if (removeYear && record.deleted) {
      const scope=datasetKey(mode);
      if (await db.manager.getRepository('monthly_reports').existsBy({...scope,month:Between(record.from,record.to)}) ||
          await db.manager.getRepository('bank_feed').existsBy({...scope,date:Between(fiscalStart(record),fiscalEnd(record))}))
        fail('لا يمكن حذف سنة مالية مرتبطة بحركات أو خطط أو تقارير.');
      const key='fiscal-year:'+record.code;
      await masters.delete({...scope,kind:'professional',code:key});
      await audit(mode,'accountingSettings',actor,key+' · حذف · '+fiscalStart(record)+' – '+fiscalEnd(record));
      fiscalYears.delete(mode);
      editedScopes.add(mode);
      return record;
    }
    if (validated.warning) budgetWarnings.push(validated.warning);
    // The tenant write lock covers both versions. An editor holding the
    // former default cannot silently make it the default again.
    for (const changed of [...related, ...displacedDefaults(record, data), record]) {
      const key = changed.kind + ':' + changed.code;
      if (category && changed.deleted) {
        // During a merge the recipient and its aliases have already been saved
        // in the same farm transaction. Never leave a second active owner.
        await masters.delete({...datasetKey(mode),kind:'professional',code:key});
        await audit(mode,'accountingSettings',actor,key+' · '+changed.version+
          (changed.mergedInto?' · دمج · '+changed.mergedInto:' · حذف'));
        continue;
      }
      await masters.upsert(
        { ...datasetKey(mode), kind:'professional', code:key, payload:JSON.stringify(changed) },
        ['tenant_id', 'mode', 'kind', 'code'],
      );
      await audit(mode, 'accountingSettings', actor, key + ' · ' + changed.version + (changed.deleted ? ' · حذف' : ''));
    }
    for (const plan of plans) await putMaster(mode, 'budget', plan);
    if (record.kind === 'fiscal-year') fiscalYears.delete(mode);
    editedScopes.add(mode);
    if (category && validated.imported!==undefined)
      return {kind:record.kind,imported:validated.imported,skipped:validated.skipped};
    return record;
  }
  async function localizedData(mode, language = 'ar', t, includeVoided = false) {
    const data = await load(mode, includeVoided);
    data.currencyLocked = await currencyInUse(data);
    // The same name may be translated differently on two invoices. Group
    // statements by the original name within this dataset, never a translation.
    const partyKeys = new Map();
    const journalPartyKeys = new Map();
    for (const event of data.events)
      if (event.party) partyKeys.set(event.ref, partyKey(mode, event.party));
    if (sessionRole === 'owner' || sessionRole === 'accountant') {
      // The normalized journal event omits parties. Capture each original
      // line's identity separately from the editable document before translation.
      for (const entry of data.journalEntries) {
        const keys = entry.lines.map(line => {
          const party = line.party || entry.postedWithholding?.party || entry.party;
          return party ? partyKey(mode, party) : null;
        });
        if (keys.some(Boolean)) journalPartyKeys.set(entry.ref, keys);
      }
      for (const key of ['salesDrafts','purchaseDrafts','paymentDrafts','paymentEntries']) data[key] = data[key].map(draft=>({
        ...draft, partyKey:partyKeys.get(draft.partyRef) ?? (draft.party && partyKey(mode,draft.party)),
      }));
      data.items = data.items.map(item => withSupplierKey(mode, item));
      data.itemGroups = data.itemGroups.map(group => withSupplierKey(mode, group));
      data.professional = data.professional.map(row => row.kind === 'tax-rule' && row.party
        ? { ...row, partyKey: partyKey(mode, row.party) } : row);
    }
    const localized = await texts.localize(data, language, t);
    return stockContext({ ...localized, professional:resolveDimensionSources(localized), partyKeys, journalPartyKeys });
  }
  async function checkAll(mode, language, cancelled = [], previous, creditScope, releasing) {
    const data = await localizedData(mode, language);
    const added = inserted.get(mode);
    const through = cancelled.reduce((month,e) => e.date.slice(0,7)>month ? e.date.slice(0,7) : month, latestMonth(data));
    const ledger = compute(data,through);
    checkStockReservations(releasing ? data.professional.filter(r=>r.kind!==releasing.kind || r.code!==releasing.code)
      : data.professional,ledger.inventory,ledger.materialMoves);
    assertStockTools(data, ledger.materialMoves);
    checkTracking(data.items,data.professional,ledger.materialMoves);
    checkInventoryDimensions(data,ledger.materialMoves,releasing);
    checkStockClosing(data,ledger);
    // Matching needs the payment header as well as the posted leg. Guard
    // every write path (single, bulk and feed) but keep historical early
    // clearances readable and reversible when replaying an older ledger.
    ledger.paymentEntries=data.paymentEntries;
    ledger.journalEntries=data.journalEntries;
    if (added) {
      checkCenterPostings(data,ledger,added);
      checkDimensionPostings(data,ledger,added);
      const matches=data.events.filter(e=>added.has(e.ref) && (e.type==='clearance' || e.type==='fx_clearance'));
      if (matches.length) checkChequeDates(ledger,matches);
    }
    if (added || cancelled.length || previous) {
      const removed = new Set(cancelled.map(e=>e.ref));
      let prior, beforeEvents;
      const eventsBefore = () => beforeEvents ??= data.events.filter(e=>!added?.has(e.ref) && !removed.has(e.ref)).concat(cancelled);
      const ledgerBefore = () => prior ??= previous && !added ? previous : compute({...data,events:eventsBefore()},through);
      protectStandardRates(data,ledger.materialMoves,added,removed,ledgerBefore);
      checkAccountPostings(ledger, ledgerBefore);
      enforceCompanyGuards(data,ledger,ledgerBefore,added,cancelled,sessionRole,creditScope);
      const {professional}=data;
      if (professional.some(row=>row.kind==='budget-document' && row.status==='submitted'))
        enforceBudgets({...ledgerBefore(),events:eventsBefore(),professional},
          {...ledger,events:data.events,professional},sessionRole,budgetWarnings);
      inserted.delete(mode);
    }
    return ledger;
  }
  function checkChequeDates(ledger, matches) {
    const due = chequeDates(ledger);
    for (const e of matches) {
      if (due.has(e.transactionRef) && e.date < due.get(e.transactionRef))
        fail('الشيك غير متاح للمطابقة في هذا التاريخ.');
    }
  }
  async function freezeAllocations(mode, entries, checked) {
    const {allocations,unlinks,remittances} = checked.collections;
    const refs = new Map([...checked.fx.settlements,...remittances,...allocations,...unlinks,...checked.installmentPayments].map(row=>[row.ref,row]));
    for (const e of entries) {
      const voucher = refs.get(e.ref);
      const withholding = checked.pendingWithholding?.get(e.ref);
      if (withholding) e.postedWithholding=withholding;
      if (voucher && voucher.originalCurrency !== checked.baseCurrency)
        e.postedAllocation = settlementAllocation(voucher, checked.baseCurrency);
      else if (!withholding) continue;
      await events.update({...datasetKey(mode),ref:e.ref},{payload:JSON.stringify(e)});
    }
  }
  // These references describe a document without moving stock. Use the posted
  // name and category on retries, even after a catalog edit or deactivation.
  function prepareCatalogEvent(raw, data, prior) {
    const type = typeof raw?.type === 'string' && raw.type.trim();
    if (type === 'expense') return { event: prepareExpense(raw, data, prior) };
    if (!['asset', 'open_asset'].includes(type) || raw.assetItem === undefined) return { event: raw };
    const key = code(raw.assetItem, 'الصنف');
    const previous = prior?.assetItem === key ? prior : null;
    const item = previous ? null : data.items.find(row => row.code === key);
    if (!previous && !item) fail('{label} غير موجود: {key}', { label: 'الصنف', key });
    // Multiple assets may use the same item and still have their own codes and names.
    const name = raw.name ?? previous?.name ?? item.name;
    const category = raw.category ?? previous?.category ?? item.assetCategory;
    return { item, event: { ...raw, name, category }, nameFromItem: raw.name == null ? key : undefined };
  }
  // The supplier's own bill number belongs to that supplier and the company's
  // fiscal year. Resolve source references before comparing draft names.
  async function checkBill(mode, event, editing, data) {
    data ??= await load(mode);
    const party = event.partyRef ? partySource(data,'purchase',event,event.partyRef).party : event.party;
    if (!party) return;
    const year = fiscalPeriodAt(data,event.date);
    const from = fiscalStart(year), to = fiscalEnd(year);
    const sameBill = row => ['purchase','expense'].includes(row.type) && row.ref!==editing && row.supplierBill===event.supplierBill &&
      row.date>=from && row.date<=to;
    // Only the document being saved must have a valid party reference. A
    // draft pointing at a since-cancelled source cannot reserve another
    // supplier's number or prevent that supplier's invoice from posting.
    const match = data.events.find(row=>sameBill(row) && row.party===party) ?? data.purchaseDrafts.find(row=>{
      if (!sameBill(row)) return false;
      if (!row.partyRef) return row.party===party;
      const source = data.events.find(e=>e.ref===row.partyRef);
      return source?.type==='unlink_payment' || source?.postedStockNote?.phase==='contract-credit'
        ? data.events.some(e=>e.ref===source.invoice && e.party===party)
        : source?.party===party;
    });
    if (match) fail('رقم فاتورة المورد مستخدم في المستند {ref} خلال السنة المالية نفسها.',{ref:match.ref});
  }
  async function addStockAllocations(mode,actor,data,moves,{event,tracking,dimensionLines},document) {
    const rows=tracking?eventBundles(data,moves,event,tracking):[];
    if (dimensionLines) rows.push(...eventDimensionRecords(data,moves,event,dimensionLines,document));
    for (const row of rows) {
      const key=row.kind+':'+row.code;
      await masters.insert({...datasetKey(mode),kind:'professional',code:key,payload:JSON.stringify(row)});
      await audit(mode,'master',actor,key+' · save · 1 · '+event.ref);
    }
  }
  async function saveEvent(mode, raw, actor, language, {writeOff,withholding,periodic,disposal,closing,invoicePayment,pendingReceipt,taxDraft,invoiceDraft,stockBatch}={}) {
    if (!stockBatch && (raw?.paymentReferenceDate!==undefined || raw?.conversion!==undefined || raw?.revaluationRate!==undefined || raw?.postedOrderSource!==undefined ||
        raw?.customFieldTarget!==undefined || raw?.customFieldMeta!==undefined || raw?.postedStockNote!==undefined || raw?.postedStockBilling!==undefined || raw?.postedProductionTransfer!==undefined)) fail('تعريف غير صالح');
    const stockNote=stockBatch && raw.postedStockNote, stockBilling=stockBatch && raw.postedStockBilling;
    const tracking=eventTracking(raw);
    const trackingSignature=tracking && sha(JSON.stringify(tracking));
    const request = raw?.stockRequest;
    if (request !== undefined) {
      if (!['owner','accountant','warehouse'].includes(sessionRole)) fail('ليست لديك صلاحية لهذه العملية');
      if (!request || !['purchase','transfer','consume'].includes(raw.type) || raw.lines ||
          typeof request.code !== 'string' || !Number.isSafeInteger(request.version) || request.version < 1)
        fail('تعريف غير صالح');
    }
    if (raw?.type==='journal' && !closing && (raw.postedClosing || raw.voucherType==='period_closing'))
      fail('راجع نوع القيد وبياناته وبنود الحسابات.');
    if (raw?.postedDimensionOffsets!==undefined) fail('تعريف غير صالح');
    if (raw?.postedWithholding || (raw?.type==='journal' && !withholding && raw.withholding))
      fail('راجع نوع القيد وبياناته وبنود الحسابات.');
    const data = stockBatch?.data ?? await load(mode);
    const dimensionLines=eventDimensionLines(raw,data,!!stockBatch);
    const inventorySignature=dimensionLines?.some(line=>line.inventoryDimensions || line.toInventoryDimensions)
      ? sha(JSON.stringify(dimensionLines)) : undefined;
    // Only mandatory choices without a default are visible in the warehouse form.
    if (sessionRole === 'warehouse' && (raw?.project || (Array.isArray(raw?.lines) && raw.lines.some(line=>line?.project))))
      fail('ليست لديك صلاحية لهذه العملية');
    if (sessionRole === 'warehouse' && raw?.dimensions !== undefined) {
      const allowed = data.professional.filter(r => r.kind === 'custom-dimension' && !r.disabled && (r.required || r.mandatoryForBS || r.mandatoryForPL) && !r.defaultRef);
      if (raw.type !== 'purchase' || !raw.dimensions || Object.keys(raw.dimensions).some(key => !allowed.some(r => r.code === key)))
        fail('ليست لديك صلاحية لهذه العملية');
    }
    const sourceParty = raw?.partyRef && partySource(data, raw.type, raw, raw.partyRef);
    if (sourceParty) raw = { ...raw, party: sourceParty.party };
    const priorEvent = typeof raw?.ref === 'string' && data.events.find(row => row.ref === raw.ref.trim());
    if (!stockBilling && ['sale','purchase'].includes(raw?.type)) {
      raw=stockStandardValues(data,raw.type,raw,{previous:priorEvent ?? invoiceDraft,generated:!!stockBatch || sessionRole==='warehouse'});
      raw=bindInvoiceQuote(data,raw,priorEvent);
    }
    const catalog = prepareCatalogEvent(raw, data, priorEvent);
    const priced = prepareStockPrices(catalog.event,data,priorEvent,sessionRole);
    const postingData = draftTaxData(data,taxDraft);
    const prepared = prepareProfessionalEvent(priced.event, postingData, priorEvent);
    checkDraftTaxLines(data,taxDraft,prepared.event);
    raw = prepared.event;
    const e = normalizeEvent(raw, data.baseCurrency);
    const commercial=e.type==='sale' || e.type==='purchase';
    if (!stockBilling && (sessionRole==='warehouse' || !commercial) && (raw.customFields!==undefined || raw.customFieldVersion!==undefined))
      fail('ليست لديك صلاحية لهذه العملية');
    // A retry compares the submitted values, not defaults that might have
    // changed after posting, and never trusts client-supplied field metadata.
    const customSignature=raw.customFields===undefined?undefined:sha(JSON.stringify(
      Object.entries(raw.customFields ?? {}).sort(([a],[b])=>a<b?-1:a>b?1:0)));
    if (e.uom) e.uom = stockUnit(e.uom);
    if (isLineInvoice(e)) for (const line of e.lines) if (line.uom) line.uom = stockUnit(line.uom);
    delete e.seq;
    if (e.date < data.start) fail('التاريخ قبل بداية التسجيل؛ راجع الإعدادات');
    if (e.type === 'electronic_record' && await db.manager.getRepository('tax_documents')
        .existsBy({...datasetKey(mode),ref:e.invoice})) fail('للمستند سجل فوترة إلكترونية قائم.');
    if (e.date <= data.closedThrough) fail('الفترة مقفلة؛ لا يمكن التعديل');
    if (e.date > today()) fail('اختر تاريخ اليوم أو تاريخًا سابقًا.');
    const found = await events.findOne({
      select: { payload: true, voided: true },
      where: { ...datasetKey(mode), ref: e.ref },
    });
    const original = found && JSON.parse(found.payload);
    if (e.type==='cost_center') {
      if (raw.mergedInto!==undefined || raw.centerVersion!==undefined || raw.company!==undefined) fail('تعريف غير صالح');
      if (!found) checkCenterIdentity(data.events,e);
    }
    if (e.type === 'sale') {
      for (const [i,line] of (e.lines ?? [e]).entries()) {
        if (!line.eggItem) continue;
        const input = raw.lines?.[i] ?? raw;
        if (!found) snapshotEggSale(line, e.date, data, input);
        else if (input.pack === undefined) line.pack = (original.lines?.[i] ?? original).pack;
      }
    }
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
      const submitted = original.customFields || original.type==='cost_center' || original.postedDimensionOffsets || original.postedCompanyAccounts || original.postedWithholding || original.defaulted || original.postedSalesTax || original.postedPurchaseTax || original.postedItemTax || original.postedTaxRules ||
        original.centerAllocation || original.lines?.some(line => line.centerAllocation) ||
        original.postedCompany || original.postedSubscription || original.postedBankAmount !== undefined || original.printTemplate ||
        original.item || original.eggItem || original.manureItem || isLineInvoice(original) || original.postedNote || original.postedAllocation || original.postedInvoicePayment ||
        original.issuedAmount !== undefined ? normalizeEvent(original, data.baseCurrency) : original;
      if (!found.voided && original.customSignature===customSignature && original.trackingSignature===trackingSignature && original.inventorySignature===inventorySignature &&
          JSON.stringify(submitted) === JSON.stringify(e) &&
          (e.type !== 'sale' || samePackaging(original, raw)) &&
          (!request || data.professional.some(row => row.kind === 'stock-request' && row.code === request.code &&
            row.lines.some(line => line.links.some(link => link.ref === e.ref)))))
        return { ref: e.ref, alreadySaved: true };
      fail('رقم المستند مستخدم مسبقًا: {ref}', { ref: e.ref });
    }
    if (commercial) {
      if (stockBilling) {
        for (const key of ['customFields','customFieldMeta','customFieldVersion','customFieldTarget'])
          if (raw[key]!==undefined) e[key]=raw[key];
      } else {
        Object.assign(e,stockCustomFields(data,e.type,raw,{previous:invoiceDraft,generated:!!stockBatch || sessionRole==='warehouse'}));
      }
      if (customSignature) e.customSignature=customSignature;
    }
    if (e.type === 'tax_template' && data.professional.some(t => isTaxTemplate(t.kind) && t.code === e.ref))
      fail('الرمز مستخدم');
    // A reversal would leave the payment header active, potentially after
    // either bank leg was reconciled. Cancel it through the guarded path.
    if (e.type==='reverse_journal') {
      await repeats.guard(mode,e.journalRef);
      await companies.guard(mode,e.journalRef);
    }
    if (e.type === 'reverse_journal' && data.paymentEntries.some(entry => entry.ref === e.journalRef))
      fail('ألغِ سند الدفعة كاملًا من تدوينات المدفوعات.');
    if (e.supplierBill) await checkBill(mode,e,undefined,data);
    if (e.amendedFrom) {
      if (e.type==='purchase') await purchases.checkAmendment(mode,e,data.purchaseDrafts);
      else await sales.checkAmendment(mode,e,data.salesDrafts);
    }
    if (e.type==='sale') snapshotSaleBundles(e,raw,data);
    if (catalog.item) {
      const { item } = catalog;
      if (item.disabled) fail('الصنف معطّل.');
      if (item.hasVariants) fail('اختر صنفًا بدلًا من قالب الصنف.');
      if (item.endOfLife && e.date > item.endOfLife) fail('تاريخ الحركة بعد نهاية عمر الصنف.');
      if (e.assetItem && (!item.isFixedAsset || e.category !== item.assetCategory))
        fail('اختر صنف أصل ثابت يتوافق مع نوع الأصل.');
    } else if (e.type === 'return_item') {
      const source = data.events.find(row => row.ref === e.invoice);
      snapshotReturn(e, source);
      if (e.postedBundle) checkBundleComponents(e,e.date,data);
      else {
        const item = data.items.find(row => row.code === e.item);
        if (!item || !isStockItem(item)) fail('هذا الصنف لا يقبل حركات المخزون.');
        if (item.disabled) fail('الصنف معطّل.');
        if (item.endOfLife && e.date > item.endOfLife) fail('تاريخ الحركة بعد نهاية عمر الصنف.');
        if (item.wholeUnit && !wholeStock(e)) fail('يجب أن تكون الكمية بالوحدة الأساسية عددًا صحيحًا.');
        if (e.uom && !unitIndex(data.units)(e.uom)) fail('وحدة قياس غير صالحة.');
        checkMovementUnits(e, item, data.units);
      }
      // Earlier credits determine how the last halala is distributed.
      if (data.events.some(row => row.type === 'return_item' && row.invoice === e.invoice && row.date > e.date))
        fail('سجّل المرتجع بعد آخر مرتجع للفاتورة.');
    } else if (isLineInvoice(e)) {
      e.lines.forEach((line,i) => {
        if (line.postedBundle || (!line.item && !line.manureItem)) return;
        const movement = {...line,date:e.date,type:e.type};
        checkItemMovement(movement,data,raw.lines[i]);
        for (const key of ['stockQty','factor','ratio','formula'])
          if (movement[key] !== undefined) line[key] = movement[key];
      });
    } else if (!e.postedBundle && (e.item || e.manureItem)) checkItemMovement(e, data, raw);
    for (const line of isLineInvoice(e) ? e.lines : [e]) if (line.eggUom && !line.eggItem) {
      // Keep the entered label alongside the pack size, even after a rename.
      const unit = unitIndex(data.units)(line.eggUom);
      if (!unit) fail('وحدة قياس غير صالحة.');
      if (!unit.enabled) fail('وحدة القياس {unit} معطّلة.', { unit: line.eggUom });
    }
    if (e.type === 'sale' && !stockBilling) snapshotPackaging(e, raw, data);
    if (stockNote) e.postedStockNote=stockNote;
    if (stockBilling) e.postedStockBilling=stockBilling;
    if (stockBatch && raw.postedProductionTransfer && e.type==='transfer') e.postedProductionTransfer=true;
    snapshotStockPrices(e,priced.snapshots);
    snapshotProfessional(e, postingData, prepared.defaulted);
    if (e.allocatedAmount !== undefined) {
      // Freeze the actual signed leg, never a value or a provider link supplied
      // by the client. A backdated edit cannot silently change its direction.
      const state = compute(data,latestMonth(data));
      if (e.type === 'clearance') {
        const line = bankMovements(state).find(m => m.account === e.cashAccount &&
          m.ref === e.transactionRef && m.lineNo === e.lineNo);
        if (line) e.postedBankAmount = line.debit - line.credit;
      } else if (e.type === 'cheque_clearance') {
        const cheque = state.banking.cheques.find(c => c.ref === e.transactionRef && c.fxAccount);
        if (cheque) e.postedBankAmount = -cheque.paymentNet;
      } else if (e.type === 'fx_clearance') {
        const wallet = state.fx.accounts.find(a => a.ref === e.fxAccount);
        const leg = state.fx.movements.find(m => m.ref === e.transactionRef && m.fxAccount === e.fxAccount);
        if (wallet && leg) e.postedBankAmount = leg.units / 10 ** (3 - wallet.precision);
      }
      if (!Number.isSafeInteger(e.postedBankAmount) || !e.postedBankAmount)
        fail('الحركة غير متاحة للمطابقة في هذا الحساب والتاريخ.');
    }
    // Only the journal command may authorize protected receivable/payable
    // lines. The untrusted event body is never a source for this snapshot.
    if (writeOff && e.type==='journal') e.postedWriteOff = writeOff;
    if (withholding && e.type==='journal') e.postedWithholding = withholding;
    if (periodic && e.type==='journal') e.postedPeriodic = periodic;
    if (disposal && e.type==='journal') e.postedDisposal = disposal;
    if (closing && e.type==='journal') e.postedClosing = true;
    // Only the invoice submission transaction can tag an immediate cash payment.
    if (invoicePayment && ['pay','receive'].includes(e.type)) e.postedInvoicePayment = true;
    if (e.type === 'cheque_issue') {
      const source = data.events.find(row => row.type === 'cheque_template' && row.ref === e.templateRef);
      const snapshot = await chequeTemplates.forIssue(mode, source);
      if (snapshot) e.printTemplate = snapshot;
    }
    if (e.bankAccountRef) await bankDirectory.validateDocument(mode,e,data);
    if (!stockBatch) guardApprovalEvent(e,data.professional);
    protectTradeReturn(data,e,raw);
    if (trackingSignature) e.trackingSignature=trackingSignature;
    if (inventorySignature) e.inventorySignature=inventorySignature;
    await insertEvent(mode, e, actor);
    if (tracking || dimensionLines) {
      const allocation={event:e,tracking,dimensionLines};
      if (stockBatch) stockBatch.allocations.push(allocation);
      else {
        const posted=await load(mode);
        const moves=compute(posted,latestMonth(posted)).materialMoves;
        await addStockAllocations(mode,actor,data,moves,allocation);
      }
    }
    // Fulfil the request under the same tenant lock, before checking the
    // remaining reservations. A stale or oversized issue rolls back both writes.
    if (request) {
      const linked = await saveStockDocument(mode, {
        kind:'stock-request', code:request.code, version:request.version, values:{action:'fulfill',ref:e.ref},
      },actor,language);
      if (!linked) fail('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.');
      const line = linked.lines.find(line => line.links.some(link => link.ref === e.ref));
      const filled = line?.links.find(link => link.ref === e.ref);
      if (!filled || quantity(filled.qty) !== quantity(e.stockQty ?? e.qty))
        fail('تتجاوز الكمية المتبقي في طلب المواد.');
    }
    const checked = stockBatch ? undefined : await checkAll(mode,language,[],undefined,
      pendingReceipt ? false : invoicePayment && e.type==='receive' ? e.invoice : undefined);
    if (e.type === 'cheque_issue') {
      const cheque=checked.banking.cheques.find(c=>c.ref===e.ref);
      checkChequeNumber(data,cheque);
      await bank.ensureEnabled(mode,cheque);
      checkChequeDates(checked,checked.clearances.filter(c=>c.transactionRef===e.paymentRef));
    }
    if (e.withholdingCategory || ['pay','receive','remit_tax','allocate_advance','refund_advance','unlink_payment'].includes(e.type))
      await freezeAllocations(mode,[e],checked);
    if (!stockBatch && (e.type === 'debit_note' || e.type === 'credit_note')) {
      const line = checked.notes.find(n => n.ref === e.ref);
      const {net,tax} = line;
      e.postedNote = {net,tax,originalNet:line.foreign?.net ?? net,originalTax:line.foreign?.tax ?? tax,
        ...(line.side==='ap' && line.charges && {charges:line.charges}),
        ...(line.foreign?.charges && {originalCharges:line.foreign.charges})};
      await events.update({...datasetKey(mode),ref:e.ref},{payload:JSON.stringify(e)});
    }
    if (['payment_request','payment_order','dunning'].includes(e.type)) {
      // Freeze the printed document even if an earlier payment is entered later.
      e.issuedAmount = checked.collections.reminders.find(r => r.ref === e.ref).amount;
      await events.update({ ...datasetKey(mode), ref:e.ref }, { payload:JSON.stringify(e) });
    }
    // A later edit to a source party or item must not rename a posted document.
    const textSource = { ...e, partyRef: sourceParty?.ref, nameFromItem: catalog.nameFromItem };
    await texts.saveOriginal(mode, 'event', e.ref, textSource, language);
    await audit(mode, 'add', actor, e.ref + ' · ' + e.type);
    return { ref: e.ref, alreadySaved: false };
  }
  async function saveCostCenter(mode, body, actor, language) {
    const data = await load(mode,body?.action==='import');
    if (body?.action==='import') {
      const rows = centerImportRows(data,body.rows);
      for (const row of rows) {
        if (row.date < data.start) fail('التاريخ قبل بداية التسجيل؛ راجع الإعدادات');
        if (row.date <= data.closedThrough) fail('الفترة مقفلة؛ لا يمكن التعديل');
        if (row.date > today()) fail('اختر تاريخ اليوم أو تاريخًا سابقًا.');
        await insertEvent(mode,row,actor);
      }
      await checkAll(mode,language);
      for (const row of rows) {
        await texts.saveOriginal(mode,'event',row.ref,row,language);
        await audit(mode,'add',actor,row.ref+' · cost_center');
      }
      return {count:rows.length};
    }
    const current = data.events.find(e=>e.type==='cost_center' && e.ref===body?.ref);
    if (!current || current.mergedInto || body.version!==(current.centerVersion ?? 1)) return null;
    if (body.action==='delete') {
      await cancelEvents(mode,data,[current],txt(body.reason,'سبب الإلغاء',500),actor,language);
      return {ref:current.ref};
    }
    const changes = centerChanges(data,body);
    if (!changes) return null;
    if (body.action==='merge' || body.values?.disabled || body.values?.isGroup===true) await checkCenterAutomation(mode,data,current.ref);
    for (const row of changes) {
      await events.update({...datasetKey(mode),ref:row.ref},{payload:JSON.stringify(row)});
      if (row.ref===current.ref && row.name!==current.name)
        await texts.saveOriginal(mode,'event',row.ref,{name:row.name},language,current);
    }
    const ledger = await checkAll(mode,language);
    if (data.professional.some(r=>r.kind==='budget-document' && r.status==='submitted')) {
      const previous=compute(data,latestMonth(data));
      const changed=new Map(changes.map(r=>[r.ref,r]));
      enforceBudgets({...previous,events:data.events,professional:data.professional},
        {...ledger,events:data.events.map(e=>changed.get(e.ref) ?? e),professional:data.professional},sessionRole,budgetWarnings);
    }
    const saved=changes.find(e=>e.ref===current.ref);
    await audit(mode,'accountingSettings',actor,['cost_center',body.action,current.ref,saved.centerVersion,
      saved.mergedInto || saved.name,saved.centerNumber,saved.parentCenter,saved.isGroup?'group':'ledger',
      saved.disabled?'disabled':'active'].filter(Boolean).join(' · '));
    return {ref:saved.ref,version:saved.centerVersion,mergedInto:saved.mergedInto};
  }
  async function invoicePayment(type,mode, body, actor, language) {
    const kind = type==='purchase' ? 'purchasePayment' : 'salesReceipt';
    const ref = txt(body?.ref,'رقم المستند',72);
    const data = await load(mode);
    const requested = invoicePayments(type,data,body,ref);
    const signature = sha(JSON.stringify(requested));
    const refs = requested.map(e => e.ref);
    const existing = await masters.findOneBy({...datasetKey(mode), kind, code:ref});
    if (existing) {
      const active = new Set(data.events.filter(e => e.type === requested[0].type).map(e => e.ref));
      if (JSON.parse(existing.payload).signature !== signature || refs.some(key => !active.has(key)))
        fail('رقم المستند مستخدم مسبقًا: {ref}', {ref});
      return {ref,refs,count:refs.length,alreadySaved:true};
    }
    const duplicate = await events.findOne({select:{ref:true},where:{...datasetKey(mode),ref:In(refs)}});
    if (duplicate) fail('رقم المستند مستخدم مسبقًا: {ref}', {ref:duplicate.ref});
    const entries = prepareInvoicePayments(type,data,requested,latestMonth(data));
    for (const entry of entries) await insertEvent(mode,entry,actor);
    await freezeAllocations(mode,entries,await checkAll(mode,language));
    for (const entry of entries) {
      await texts.saveOriginal(mode,'event',entry.ref,entry,language);
      await audit(mode,'add',actor,entry.ref+' · '+entry.type);
    }
    await insertMaster(mode,kind,{code:ref,signature,refs});
    return {ref,refs,count:refs.length,alreadySaved:false};
  }
  async function invoiceDelivery(type,mode, body, actor) {
    const purchase = type==='purchase';
    const data=await load(mode);
    const {record,alreadySaved} = prepareDelivery(type,data,body,actor);
    if (data.events.some(e=>e.postedStockBilling && record.invoices.includes(e.ref)))
      fail('الفاتورة مرتبطة باستلام أو تسليم سابق.');
    if (!alreadySaved) {
      inspectStockNote(data,record,purchase,()=>compute(data,latestMonth(data)));
      await insertMaster(mode,purchase?'purchaseReceipt':'salesDelivery',record);
      await audit(mode,'add',actor,record.ref+(purchase?' · إشعار استلام':' · مذكرة تسليم'));
    }
    return {ref:record.ref,count:record.invoices.length,alreadySaved};
  }
  async function cancelDelivery(type,mode, body, actor) {
    const purchase = type==='purchase';
    const ref = txt(body?.ref,'رقم المستند',72);
    const reason = txt(body.reason,'سبب الإلغاء',500);
    const data = await load(mode);
    const note = (purchase ? data.purchaseReceipts : data.salesDeliveries).find(row => row.ref === ref);
    if (!note || note.cancelled) fail('المستند غير موجود أو ملغى');
    validateInvoiceDate(data,note.date);
    await putMaster(mode,purchase?'purchaseReceipt':'salesDelivery',{...note,cancelled:true,reason,cancelledBy:actor});
    await audit(mode,'void',actor,ref+(purchase?' · إشعار استلام — ':' · مذكرة تسليم — ')+reason);
    return {ref};
  }
  async function purchaseHold(mode, body, actor) {
    const data = await load(mode);
    const records = preparePurchaseHolds(data,body,actor,latestMonth(data));
    for (const record of records) {
      if (body.action==='release') await masters.delete({...datasetKey(mode),kind:'purchaseHold',code:record.code});
      else await putMaster(mode,'purchaseHold',record);
      await audit(mode,'master',actor,'purchaseHold '+body.action+' · '+JSON.stringify(record));
    }
    return {count:records.length};
  }
  // A receiving company reserves its posting accounts and quote when the
  // owner grants access, even before the first counterpart has been posted.
  async function checkCenterAutomation(mode,data,ref) {
    const where=datasetKey(mode);
    const rules=await masters.findOneBy({...where,kind:'bankRules',code:'settings'});
    const uses=event=>event.center===ref || event.lines?.some(line=>line.center===ref);
    const schedules=await masters.findBy({...where,kind:'journalRepeat'});
    const active=new Set(schedules.map(r=>JSON.parse(r.payload)).filter(r=>r.enabled).map(r=>r.source));
    if ((rules && JSON.parse(rules.payload).items.some(uses)) ||
        [...data.journalEntries,...data.events].some(e=>active.has(e.ref) && uses(e)))
      fail('المركز مرتبط بقاعدة بنكية أو قيد متكرر. عدّل القاعدة أو أوقف التكرار أولًا.');
  }
  async function journalGrantUses(mode,matches) {
    const rules = await masters.find({where:{...datasetKey(mode),kind:'journalGrant'},select:{payload:true}});
    const day = today();
    return rules.some(record=>{
      const rule = JSON.parse(record.payload);
      return rule.enabled && rule.expires>=day && matches(rule);
    });
  }
  // Single and batch cancellations share all guards and replay only once.
  async function cancelEvents(mode, data, targets, reason, actor, language, voucher) {
    const refs = new Set(targets.map(e => e.ref));
    protectStockFinance(data,targets);
    checkVoucherCancellation(data.professional,refs,voucher?.kind==='stock-voucher'?voucher.code:undefined);
    for (const row of data.professional) {
      if (row.cancelled || row.kind===voucher?.kind && (row.code===voucher.code || voucher.codes?.includes(row.code))) continue;
      const protectedRefs=isTradeOrder(row.kind) ? (row.directInvoices ?? []).filter(b=>!b.cancelled).map(b=>b.ref)
        : ['stock-work-order','stock-subcontract-order'].includes(row.kind) ? productionRefs(row)
        : ['stock-purchase-receipt','stock-delivery-note'].includes(row.kind) ? fulfilmentRefs(row) : [];
      if (protectedRefs.some(ref=>refs.has(ref)))
        fail('ألغِ الحركة من مستند المخزون الأصلي {ref}.',{ref:row.code});
    }
    const stockLinks = stockDocumentLinks(data.professional,true);
    for (const ref of refs) if (stockLinks.has(ref))
      fail('المستند مرتبط بمستند المخزون {ref}. افصل الارتباط أولًا.', { ref: stockLinks.get(ref) });
    checkJournalLinks(data,refs);
    if (targets.some(e=>e.type==='fx_rate') && (data.professional.some(row=>row.kind==='budget-commitment' && refs.has(row.rateRef)) ||
        await journalGrantUses(mode,rule=>refs.has(rule.rateRef))))
      fail('التعريف مرتبط بإعداد محاسبي. عدّل الإعداد قبل الإلغاء.');
    for (const row of targets) if (row.type==='journal') {
      await repeats.guard(mode,row.ref);
      await companies.guard(mode,row.ref,true);
    }
    if (data.paymentEntries.some(({refs:legs}) => legs.some(ref => refs.has(ref)) && !legs.every(ref => refs.has(ref))))
      fail('ألغِ سند الدفعة كاملًا من تدوينات المدفوعات.');
    const where = { ...datasetKey(mode), ref:In([...refs]) };
    if (await db.manager.getRepository('tax_documents').existsBy(where))
      fail('للمستند سجل فوترة إلكترونية قائم.');
    for (const type of ['sale','purchase']) {
      const selected = targets.filter(e=>e.type===type).map(e=>e.ref);
      if (selected.length) checkUndelivered(type,data,selected);
    }
    for (const target of targets) {
      if (target.date <= data.closedThrough) fail('المستند في شهر مقفل؛ افتح الفترة أولًا بصلاحية المالك');
      if (fiscalYearAt(data, target.date)?.disabled) fail('السنة المالية معطّلة. راجع تاريخ الحركة.');
      if (target.type==='cost_center' && sessionRole!=='owner') fail('ليست لديك صلاحية لهذه العملية');
      if (target.type==='cost_center') {
        checkCenterRemoval(data,target);
        await checkCenterAutomation(mode,data,target.ref);
      }
      else checkDefinitionRemoval(data, target);
      if (target.type === 'return_item' && data.events.some(e =>
        e.type === 'return_item' && e.invoice === target.invoice && e.seq > target.seq))
        fail('ألغِ المرتجع الأحدث للفاتورة أولًا.');
      if (target.type === 'fx_account' && await db.manager.getRepository('bank_feed')
          .existsBy({...datasetKey(mode),fx_account:target.ref}))
        fail('لا يمكن إلغاء حساب عملة له حركات بنكية مستوردة.');
      if (['clearance','fx_clearance','cheque_clearance'].includes(target.type))
        await db.manager.getRepository('bank_feed').update({ ...datasetKey(mode), clearance_ref:target.ref }, { clearance_ref:null });
    }
    // Freeze actual GL postings before removing their sources. All checks,
    // voids and audit details are in the same transaction as the snapshot.
    const previous = compute(data,latestMonth(data));
    const snapshots = captureLedger(previous,targets);
    for (const bundle of data.professional) {
      if (!['stock-bundle','stock-inventory-allocation'].includes(bundle.kind) || !bundle.posted || bundle.cancelled || !refs.has(bundle.ref)) continue;
      const key=bundle.kind+':'+bundle.code;
      const version=bundle.version+1;
      await masters.update({...datasetKey(mode),kind:'professional',code:key},
        {payload:JSON.stringify({...bundle,version,cancelled:true,reason})});
      await audit(mode,'master',actor,key+' · cancel · '+version+' · '+bundle.ref);
    }
    await events.update(where, { voided: 1, void_reason: reason });
    await checkAll(mode, language, targets, previous,undefined,voucher);
    for (const target of targets) {
      const {time} = await audit(mode,'void',actor,target.ref+' — '+reason);
      const cancelledLedger = snapshots.get(target.ref);
      if (cancelledLedger || ['sale','purchase','pay','receive','advance','refund_advance','journal','reverse_journal'].includes(target.type)) {
        if (target.type==='purchase') await masters.delete({...datasetKey(mode),kind:'purchaseHold',code:target.ref});
        const {seq,voided,voidReason,created,author,...event} = target;
        await events.update({...datasetKey(mode),ref:target.ref},
          {payload:JSON.stringify({...event,cancelledBy:actor,cancelledAt:time,cancelledLedger})});
      }
    }
  }
  async function cancelledLedger(mode,month,data) {
    const rows = await events.find({
      where:{...datasetKey(mode),voided:1,date:LessThanOrEqual(monthEnd(month))},
      select:{seq:true,payload:true,author:true,created:true,void_reason:true},order:{seq:'ASC'},
    });
    return readCancelledLedger(data,rows,party=>partyKey(mode,party));
  }
  async function cancelInvoices(type,mode, body, actor, language) {
    const refs = invoiceReferences(type,body?.invoices);
    const reason = txt(body.reason,'سبب الإلغاء',500);
    const data = await load(mode);
    await cancelEvents(mode,data,invoiceSelection(type,data,refs),reason,actor,language);
    return {count:refs.length};
  }
  async function voidEvent(mode, ref, reason, actor, language) {
    ref = txt(ref, 'رقم المستند', 80);
    reason = txt(reason, 'سبب الإلغاء', 500);
    const data = await load(mode);
    const target = data.events.find(e => e.ref === ref);
    if (!target) fail('المستند غير موجود أو ملغى');
    if (target.type==='bank_profile')
      await bankDirectory.remove(mode,{...target,isCompanyAccount:true},data,actor,language,reason);
    else await cancelEvents(mode,data,[target],reason,actor,language);
    return { ref };
  }
  async function linkUnits(mode, data, item, previous) {
    const additions = checkItemUnits(item, previous, data);
    checkItemPackaging(item, data);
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
  async function saveAccount(mode, raw, actor, originalCode) {
    const data = await load(mode,true);
    const change = accountChange(data,raw,originalCode);
    if (!change) return null;
    const {account,remove,checkBank} = change;
    const {code:id} = account;
    if (checkBank && (await journalGrantUses(mode,rule=>rule.debit===id || rule.credit===id) ||
        bankConnections(tenant,mode,data.baseCurrency).some(c => c.cashAccount === id) ||
        await db.manager.getRepository('bank_feed').existsBy({...datasetKey(mode),cash_account:id})))
      fail('الحساب مرتبط بحركات أو إعدادات. لا يمكن حذفه أو تحويله.');
    if (remove) {
      await masters.delete({...datasetKey(mode),kind:'account',code:id});
    } else {
      if (account.balanceMustBe && originalCode !== undefined)
        checkBalanceSide(account,compute(data,latestMonth(data)).balances[id]);
      await putMaster(mode,'account',account);
      for (const command of accountCategoryChanges(data,account,raw.category)) {
        if (!await saveProfessional(mode,command,actor)) fail('راجع حسابات التصنيف ونوعها.');
      }
    }
    const action = remove ? 'حذف' : originalCode === undefined ? 'إضافة' : 'تعديل';
    await audit(mode,'master',actor,'account ' + id + ' · ' + action + ' · ' +
      (account.number ?? id) + ' · ' + (account.version ?? 0));
    editedScopes.add(mode);
    return remove ? {code:id,removed:true} : chart([account]).find(a => a.code === id);
  }
  async function saveMaster(mode, kind, raw, actor, language, originalCode) {
    if (!['barn', 'item', 'itemGroup', 'costItem', 'unit', 'unitCategory', 'unitConversion', 'location', 'account'].includes(kind) ||
        !raw || typeof raw !== 'object' || Array.isArray(raw))
      fail('تعريف غير صالح');
    let supplierData;
    if (raw.supplierRef) {
      if (kind !== 'item' && kind !== 'itemGroup') fail('تعريف غير صالح');
      supplierData = await load(mode);
      raw = { ...raw, supplier: partySource(supplierData, kind, raw, raw.supplierRef).party };
    }
    if (kind === 'account') return saveAccount(mode,raw,actor,originalCode);
    if (kind === 'costItem') {
      const t = translator(language);
      const data = await loadMasters(mode);
      const { start } = await datasets.findOneByOrFail(datasetKey(mode));
      const record = normalizeCostItem(raw, originalCode, { ...data, start }, t);
      if (!record) return false;
      if (originalCode && !record.active && data.costItems.some(c=>c.code===originalCode && c.active))
        checkDimensionSourceChange(data,'Cost Item',originalCode);
      if (originalCode === undefined) await insertMaster(mode, kind, record);
      else await putMaster(mode, kind, record);
      await audit(mode, 'master', actor, kind + ' ' + record.code + (originalCode ? ' · تعديل' : ''));
      editedScopes.add(mode);
      return displayCostItem(record, t);
    }
    if (['itemGroup', 'unit', 'unitCategory', 'unitConversion'].includes(kind)) {
      const data = supplierData ?? await loadMasters(mode);
      let record, previous, linkedConversion, newDefault;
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
        if (previous?.enabled && record && !record.enabled) checkDimensionSourceChange(data,'UOM',originalCode);
      } else {
        record = normalizeItemGroup(raw, originalCode, data, translator(language));
      }
      if (!record) return false;
      if (kind === 'unit') {
        protectStockMaster(data,'stock-uom',record,previous,raw);
        if (raw.expectedDefaultItemUnitCode !== undefined && raw.expectedDefaultItemUnitCode !== data.defaultItemUnitCode)
          return false;
        const preference = itemUnitPreference(raw, record, previous, data.defaultItemUnitCode);
        // Inline creation updates the open item editor without a state reload.
        const units = data.units.filter(unit => unit.code !== record.code);
        newDefault = defaultItemUnitCode([...units, record],
          preference === undefined ? data.preferredItemUnitCode : preference);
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
        if (preference !== undefined)
          await putMaster(mode, 'itemDefaults', { code: 'defaults', unitCode: preference });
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
      if (kind === 'unit') return {
        ...unitDetails(record, previous?.used),
        ...(linkedConversion && { linkedConversion }),
        ...(newDefault !== undefined && newDefault !== data.defaultItemUnitCode && { defaultItemUnitCode: newDefault }),
      };
      if (kind === 'unitCategory') return { ...record, used: previous?.used ?? false };
      if (kind === 'itemGroup') return withSupplierKey(mode, record);
      return record;
    }
    // Quick entry and spreadsheet imports need only group defaults and units.
    const creating = originalCode === undefined;
    const data = supplierData ?? (kind !== 'item' ? null : creating && !raw.itemDefaults?.length && !raw.variantOf
      ? await loadMasters(mode, !raw.barcode && !raw.defaultLocation && !raw.variantOf && !raw.salePackaging)
      : await load(mode));
    const x = data ? normalizeItem(raw, data, creating) : { code: code(raw.code), name: txt(raw.name, 'الاسم') };
    if (kind==='item') {
      protectStockMaster(data,'stock-item',x,creating?undefined:data.items.find(row=>row.code===originalCode),raw);
      if (data.professional) validateVariantItem(data,x);
    }
    if (originalCode !== undefined) {
      if (kind !== 'item') fail('تعريف غير صالح');
      if (x.code !== originalCode) fail('لا يمكن تغيير رمز الصنف.');
      const current = data.items.find((item) => item.code === originalCode);
      if (!current) fail('{label} غير موجود: {key}', { label: 'الصنف', key: originalCode });
      if (raw.modified !== undefined && raw.modified !== (current.modified ?? '')) return false;
      if (!current.disabled && x.disabled) checkDimensionSourceChange(data,'Item',originalCode);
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
      // Saving a translated starter item must not change the language of
      // its stored pack names. Keep factor edits on those same units.
      if (x.salesUom && x.salesUom === displayed.salesUom && original.salesUom) x.salesUom = original.salesUom;
      for (const row of x.uoms ?? []) {
        const i = displayed.uoms?.findIndex(entry => entry.unit === row.unit);
        if (i >= 0 && original.uoms?.[i]) row.unit = original.uoms[i].unit;
      }
      const remainsStock = isStockItem(x);
      changeTracking(original,x,data,()=>compute(data,latestMonth(data)));
      if (!x.allowAlternativeItem && data.professional.some(row => row.kind === 'stock-alternative' &&
          !row.disabled && (row.item === originalCode || row.twoWay && row.alternative === originalCode)))
        fail('فعّل السماح بصنف بديل في بطاقة الصنف {item}.', {item:originalCode});
      if (
        (changes.unit || x.group !== original.group || x.itemGroup !== original.itemGroup || !remainsStock) &&
        (stockItemInUse(data.professional, originalCode, { quantitiesOnly: remainsStock }) ||
          data.events.some(event => (isLineInvoice(event) ? event.lines : [event]).some(line =>
            invoiceItemCode(line) === originalCode || line.postedPackaging?.some(row => row.item === originalCode) ||
            line.postedBundle?.lines.some(row=>row.item===originalCode))))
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
      return withSupplierKey(mode, x);
    }
    if (kind === 'item') x.created = x.modified;
    if (kind === 'item' && await masters.existsBy({ ...datasetKey(mode), kind:'professional', code:'stock-product:' + x.code }))
      fail('رمز الحزمة مستخدم لصنف أو حزمة أخرى.');
    if (kind==='location' && sessionRole!=='owner')
      protectLocationName(await loadMasters(mode),['name','warehouse_name']);
    if (kind === 'location' && await masters.existsBy({ ...datasetKey(mode), kind: 'professional', code: 'stock-warehouse:' + x.code }))
      fail('الرمز مستخدم');
    if (await masters.existsBy({ ...datasetKey(mode), kind, code: x.code })) fail('الرمز مستخدم');
    if (kind === 'item') {
      await linkUnits(mode, data, x);
      editedScopes.add(mode);
    }
    await insertMaster(mode, kind, x);
    await texts.saveOriginal(mode, kind, x.code, x, language);
    await audit(mode, 'master', actor, kind + ' ' + x.code);
    return kind === 'item' ? withSupplierKey(mode, x) : x;
  }
  async function settings(mode, raw, actor, language = 'ar', t = translator(language)) {
    const old = await load(mode, true),
      start = date(raw.start, 'بداية التسجيل'),
      name = txt(raw.name, 'اسم المزرعة');
    if (start !== old.start && (old.events.length ||
        await db.manager.getRepository('bank_feed').existsBy({...datasetKey(mode),date:LessThan(start)})))
      fail('لا تتغير بداية التسجيل بعد إضافة حركة، حتى الملغاة');
    if (start > today()) fail('تاريخ البداية مستقبلي');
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
  // A plan is separate from actual postings. Replace one month's approved
  // targets atomically under the same tenant lock used by period closing.
  async function saveBudget(mode, { month, targets, version }, actor) {
    const data = await load(mode);
    const end = monthEnd(month);
    if (end < data.start || end <= data.closedThrough) fail('اختر شهرًا مفتوحًا للموازنة.');
    if (data.professional.some(row=>row.kind==='fiscal-year' && !row.deleted && row.disabled && row.from<=month && month<=row.to))
      fail('السنة المالية معطّلة. راجع تاريخ الحركة.');
    const previous = data.budgets.find(row => row.code === month);
    if ((previous?.version ?? 0) !== version) return null;
    const allowed = new Set(chart(data.customAccounts)
      .filter(row => !row.isGroup && ['income', 'expense'].includes(row.group))
      .map(row => row.code));
    if (!Array.isArray(targets) || targets.length > allowed.size) fail('راجع بنود الموازنة.');
    const money = moneyFor(data);
    const lines = targets.map(row => {
      if (!allowed.delete(row?.account)) fail('راجع بنود الموازنة.');
      return { account: row.account, amount: money(row.amount) };
    });
    const plan = { code: month, version: version + 1, lines };
    await masters.upsert(
      { ...datasetKey(mode), kind: 'budget', code: month, payload: JSON.stringify(plan) },
      ['tenant_id', 'mode', 'kind', 'code'],
    );
    await audit(mode, 'budget', actor, month + ' · ' + plan.version + ' · ' +
      lines.map(row => row.account + '=' + (row.amount / data.moneyScale).toFixed(data.basePrecision)).join(', '));
    return plan;
  }
  async function reconcilePayments(mode, { date:day, entries }, actor, language) {
    const postingDate = date(day);
    if (!Array.isArray(entries) || !entries.length || entries.length > 100)
      fail('اختر من حركة واحدة إلى 100 حركة للمطابقة.');
    const data = await load(mode);
    if (postingDate < data.start) fail('التاريخ قبل بداية التسجيل؛ راجع الإعدادات');
    if (postingDate <= data.closedThrough) fail('الفترة مقفلة؛ لا يمكن التعديل');
    if (postingDate > today()) fail('لا يمكن تسجيل مطابقة بتاريخ مستقبلي.');
    // Repeat the preview under the farm lock. A stale suggestion rejects the
    // entire batch, even if the new balances could still cover a smaller sum.
    const ledger = compute({ ...data, events:data.events.filter(e => e.date <= postingDate) }, postingDate.slice(0,7));
    const pair = row => JSON.stringify([row.transactionRef, row.invoice]);
    const expected = new Map(proposedMatches({...ledger,purchaseHolds:data.purchaseHolds},false,postingDate).map(row => [pair(row), row]));
    const refs = new Set();
    const fields = ['amount','currency','precision','invoiceAmount','invoiceCurrency','invoicePrecision',
      'paymentRateRef','settlementRateRef'];
    const decimal = (minor,precision) => {
      const digits = String(minor).padStart(precision+1,'0');
      return precision ? digits.slice(0,-precision)+'.'+digits.slice(-precision) : digits;
    };
    const batch = entries.map(row => {
      const match = row && expected.get(pair(row));
      if (!match || fields.some(key=>row[key] !== match[key]))
        fail('تغيرت المطابقات المتاحة. حدّث الصفحة وراجع الاقتراحات.');
      expected.delete(pair(row));
      const e = normalizeEvent({type:'allocate_advance', date:postingDate, ref:row.ref,
        invoice:row.invoice, transactionRef:row.transactionRef, amount:decimal(match.amount,match.precision ?? data.basePrecision),
        ...(match.invoiceCurrency && {invoiceAmount:decimal(match.invoiceAmount,match.invoicePrecision),
          paymentRateRef:match.paymentRateRef,settlementRateRef:match.settlementRateRef})},data.baseCurrency);
      if (refs.has(e.ref)) fail('رقم مستند مكرر: {ref}',{ ref:e.ref });
      refs.add(e.ref);
      return e;
    });
    const duplicate = await events.findOne({
      select: { ref:true }, where: { ...datasetKey(mode), ref:In([...refs]) },
    });
    if (duplicate) fail('رقم المستند مستخدم مسبقًا: {ref}', {ref:duplicate.ref});
    for (const e of batch) {
      await insertEvent(mode, e, actor);
      await audit(mode, 'add', actor, e.ref + ' · ' + e.type);
    }
    await freezeAllocations(mode,batch,await checkAll(mode, language));
    return { count:batch.length };
  }
  async function saveClearances(mode, body, actor, language) {
    const { cashAccount, entries } = body;
    if (!Array.isArray(entries) || !entries.length || entries.length > 100)
      fail('اختر من حركة واحدة إلى 100 حركة للمطابقة.');
    if (entries.some(row => row?.allocatedAmount !== undefined))
      return bank.statement(mode,body,actor,language);
    const scope = datasetKey(mode);
    const period = await datasets.findOneByOrFail(scope);
    const cutoff = today();
    const refs = new Set(), expected = new Map();
    const batch = entries.map(row => {
      if (!Number.isSafeInteger(row?.amount) || !row.amount) fail('راجع مبلغ الحركة البنكية بأجزاء العملة الأساسية.');
      // Persist only regular clearance fields. The signed statement amount
      // is a precondition for matching, never an input to the ledger.
      const e = normalizeEvent({
        type: 'clearance', ref: row.ref, date: row.date, transactionRef: row.transactionRef, cashAccount, lineNo: row.lineNo,
      });
      if (e.ref.includes('\0') || e.transactionRef.includes('\0') || ['__proto__', 'constructor', 'prototype'].includes(e.ref))
        fail('راجع {label}', { label: 'رقم المستند' });
      if (e.date < period.start) fail('التاريخ قبل بداية التسجيل؛ راجع الإعدادات');
      if (e.date <= period.closed_through) fail('الفترة مقفلة؛ لا يمكن التعديل');
      if (e.date > cutoff) fail('لا يمكن تسجيل مطابقة بتاريخ مستقبلي.');
      if (refs.has(e.ref)) fail('رقم مستند مكرر: {ref}', { ref: e.ref });
      const key = cashMovementKey(e.cashAccount, e.transactionRef, e.lineNo);
      if (expected.has(key)) fail('لا يمكن مطابقة الحركة نفسها مرتين.');
      refs.add(e.ref);
      expected.set(key, row.amount);
      return e;
    });
    const duplicate = await events.findOne({
      select: { ref: true }, where: { ...scope, ref: In([...refs]) },
    });
    if (duplicate) fail('رقم المستند مستخدم مسبقًا: {ref}', { ref: duplicate.ref });
    for (const e of batch) {
      await insertEvent(mode, e, actor);
      await audit(mode, 'add', actor, e.ref + ' · ' + e.type);
    }
    // Replay once under the farm lock. This rejects a previously matched
    // transaction, a non-cash line or a clearance predating its movement.
    // A stale statement amount also rolls back every event and audit row.
    const ledger = await checkAll(mode, language);
    if ((body.currency !== undefined && body.currency !== ledger.baseCurrency) ||
        (body.precision !== undefined && body.precision !== ledger.basePrecision))
      fail('تغيّرت عملة الشركة. حدّث الصفحة وراجع المبالغ قبل الحفظ.');
    for (const { ref, lines } of ledger.journal) {
      if (!expected.size) break;
      for (const line of lines) {
        if (line.account !== cashAccount) continue;
        const key = cashMovementKey(line.account, ref, line.lineNo);
        if (!expected.has(key)) continue;
        if (line.debit - line.credit !== expected.get(key))
          fail('مبلغ كشف البنك لا يطابق الحركة {ref}.', { ref });
        expected.delete(key);
      }
    }
    if (expected.size) fail('الحركة غير متاحة للمطابقة في هذا الحساب والتاريخ.');
    return { count: batch.length };
  }
  async function getAudit(mode) {
    const entries=await journal.find({
      select: { action: true, actor: true, time: true, detail: true },
      where: datasetKey(mode),
      order: { id: 'DESC' },
      take: 500,
    });
    // Old edits can contain before/after notes. Fetch their archived
    // grants only for audit pages containing document edits.
    if (sessionRole!=='owner' && entries.some(row=>row.action==='edit' && row.detail?.includes('"note"')))
      await load(mode,true);
    return entries;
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
  async function salesAssignees(language) {
    return (await listUsers(language))
      .filter(user => Number(user.active) === 1 && ['owner', 'accountant'].includes(user.role))
      .map(({ username, name }) => ({ username, name }));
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
  async function newSession(user, initialLanguage, term, maxAge) {
    requireFarmAccess(term ?? (await currentTerm()));
    // Rotating a session after a password change must not set a preference.
    let language = user.language ?? null;
    if (!language && initialLanguage) language = await changeLanguage(user.username, initialLanguage);
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    const timing = sessionTiming(now, maxAge);
    await sessions.delete({ tenant_id: tenant, expires: LessThan(now) });
    await sessions.insert({ ...accountKey(user.username), hash: sha(token), expires: timing.expires });
    return {
      user: {
        tenant,
        username: user.username,
        ...(user.email && { email: user.email }),
        name: user.name,
        role: user.role,
        language,
      },
      token,
      maxAge: timing.maxAge,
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
    return newSession(row, language, term, loginMaxAge(raw.rememberMe));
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

  function invoiceStore(type) {
    const organization = invoiceOrganizationStore(type,{masters,events,datasetKey,audit,salesAssignees});
    const drafts = invoiceDraftStore(type,{masters,events,datasetKey,saveEvent,load,loadMasters,audit,partyKey,checkBill,moveOrganization:organization.move});
    return {...drafts,organize:organization.save,payment:invoicePayment.bind(null,type),
      delivery:invoiceDelivery.bind(null,type),cancel:cancelInvoices.bind(null,type),cancelDelivery:cancelDelivery.bind(null,type)};
  }
  const sales = invoiceStore('sale');
  const purchases = invoiceStore('purchase');
  const companies = companyJournals({db,tenant,tenantCode,sessionRole,datasetKey,masters,audit,load,
    peer:target=>createStore(db,target,afterCommit,jobs,new Set())});
  const journals = journalEntryStore({masters,events,datasetKey,load,audit,saveEvent,cancelEvents,salesAssignees,companies});
  const repeats = journalRepeats({masters,datasetKey,users,audit,load,journals});
  const payments = paymentEntryStore({masters,events,datasetKey,load,latestMonth,partySource,partyKey,
    ensureBankEnabled:(...args)=>bank.ensureEnabled(...args),
    audit,insertEvent,checkAll,freezeAllocations,cancelEvents,texts,salesAssignees});
  const bank = bankFeedStore({db, tenant, load, latestMonth, loadMasters, audit, saveClearances, insertEvent, checkAll,
    journals, payments, saveEvent});
  const bankDirectory=bankAccountStore({db,tenant,datasetKey,load,latestMonth,insertEvent,cancelEvents,checkAll,bank,audit,partyKey});
  const chequeTemplates = chequeTemplateStore({ masters, events, datasetKey, audit });
  return {
    initialize, budgetWarnings,stockResponse,attachments,frappeSync,
    async commitAttachments() {
      if (fileMetadata.some(file=>!file.committed)) await attachments.commit('live');
    },
    async companyCurrency(mode) {
      const profile = await masters.findOneBy({ ...datasetKey(mode), kind:'professional', code:'company:company' });
      return profile ? JSON.parse(profile.payload).currency ?? 'SAR' : 'SAR';
    },
    bank,bankDirectory,chequeTemplates,
    rates: exchangeRateStore({db,tenant,audit,insertEvent,checkAll,loadMasters}),
    tax: taxDocumentStore({db, tenant, load, latestMonth, audit}),
    async connectionArchive(mode) {
      const where = datasetKey(mode);
      // An owner export must include the files referenced by saved documents.
      // Staged uploads and connector credentials stay out of the archive.
      const stockFiles=[],ids=(await attachments.list(mode)).filter(m=>m.committed).map(m=>m.id);
      for (let i=0;i<ids.length;i+=300) {
        stockFiles.push(...await masters.find({where:{...where,kind:In(['stockAttachment','stockFile']),
          code:In(ids.slice(i,i+300))},order:{code:'ASC',kind:'ASC'}}));
      }
      return { stockFiles,monthlyReports:await db.manager.getRepository('monthly_reports').find({where}),
        bankFeed:await db.manager.getRepository('bank_feed').find({where}),
        bankReview:await masters.find({where:{...where,kind:In(['bankBalance','bankImport','bankReceipt','bankFile','bankAccount','bankRules','bankTransaction','bankOffset','chequeTemplate'])}}),
        taxDocuments:await db.manager.getRepository('tax_documents').find({where}) };
    },
    modeOf,
    load,
    localizedData,
    saveAccountingSettings,
    saveStockDocument,payroll,carriers,pickups,routePlans,notifications,
    carrierSettings:{status:shippingSettings,update:carrierSettings.update,verified:carrierSettings.verified,
      automatic:carrierSettings.automatic},
    saveProfessional,
    saveCostCenter,
    importAccounting,
    inputTexts: (mode) => texts.inputTexts(modeOf(mode)),
    async editText(mode,kind,key,fields,...args) {
      const scope=modeOf(mode);
      if (kind==='event') protectStandardTexts(await load(scope),key,Object.keys(fields ?? {}));
      if (kind==='location' && fields?.name!=null) protectLocationName(await loadMasters(scope),['warehouse_name']);
      return texts.editText(scope,kind,key,fields,...args);
    },
    async listTranslations(mode,owner) {
      const data=await load(mode);
      if (!owner) data.events=stockResponse(data.events);
      return texts.listTranslations(data,owner);
    },
    async editTranslations(mode,body,actor) {
      const scope=modeOf(mode);
      if (body.kind==='event') protectStandardTexts(await load(scope),body.key,[body.field]);
      if (body.kind==='location' && body.field==='name') protectLocationName(await loadMasters(scope),['warehouse_name']);
      return texts.editTranslations(scope,body,actor);
    },
    displayUser: texts.displayUser,
    subscription: (username, language) => ownerSubscription(db, tenant, username, language),
    renewalHistory: (params, language) => renewalHistory(db, params, { tenant, language }),
    readRenewal: (username, requestId) => readRenewal(db, tenant, username, requestId, afterCommit),
    requestRenewal: (actor, version, plan, planVersion) =>
      requestRenewal(db, tenant, actor, version, afterCommit, { plan, planVersion }),
    requestExpiredRenewal,
    saveEvent,
    ...documentEditStore({db, datasetKey, events, load, texts, sha, latestMonth, checkBill, checkAll, audit}),
    voidEvent,
    saveMaster,
    saveBudget,
    salesAssignees,
    async shopUsers(language) {
      return (await listUsers(language)).filter(u=>Number(u.active)===1).map(({username,name,role})=>({username,name,role}));
    },
    journalRepeats:repeats,
    journalAutomation:companies.status,
    journalEntry(mode,body,actor,language) {
      if (body?.action==='disposal') return journals.preview(mode,body);
      if (body?.action==='repeat') return repeats.schedule(mode,body,actor,language);
      if (body?.action==='grant') return companies.grant(mode,body,actor);
      if (body?.action==='pair') return companies.pair(mode,body,actor,language);
      return journals.save(mode,body,actor,language);
    },
    cancelledJournals:journals.cancelled,
    cancelledLedger,
    paymentEntry:payments.save,
    cancelledPayments:payments.cancelled,
    salesDraft:sales.saveDraft,
    cancelledSales:sales.cancelled,
    organizeSales:sales.organize,
    salesPayment:sales.payment,
    salesDelivery:sales.delivery,
    cancelSales:sales.cancel,
    cancelSalesDelivery:sales.cancelDelivery,
    purchaseHold,
    purchaseDraft:purchases.saveDraft,
    cancelledPurchases:purchases.cancelled,
    organizePurchases:purchases.organize,
    purchasePayment:purchases.payment,
    purchaseReceipt:purchases.delivery,
    cancelPurchases:purchases.cancel,
    cancelPurchaseReceipt:purchases.cancelDelivery,
    saveClearances,
    updateClearanceDates:bankClearanceStore({db,datasetKey,load,latestMonth,bank,cancelEvents,saveClearances,audit}),
    reconcilePayments,
    settings,
    monthly: monthlyArchive({
      db, tenant, audit,
      // Resolve current Arabic corrections once, including names saved only
      // in input_texts. Voided events are kept solely for correction notes.
      reportData: mode => localizedData(mode, 'ar', undefined, true),
    }),
    getAudit,
    needsSetup,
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
