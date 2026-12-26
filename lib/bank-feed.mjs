// Read-only AIS connections for accounts already consented through the provider.
// The tenant and dataset come from the server session, never the request body.
import { currencyPrecision } from '../public/base-currency.js';
import { createHash } from 'node:crypto';
import { date, dayNo, fail, scale, today } from './engine.mjs';

const key = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const value = text => typeof text === 'string' && text.length > 0 && text.length <= 4096 && !/\s/.test(text);
const invalid = () => fail('استجابة البنك غير مكتملة أو غير متسقة. أعد المزامنة.');
const unavailable = () => fail('الربط البنكي غير متاح لهذا الحساب في وضع العمل المحدد.');
const refused = () => fail('تعذّر تفويض الربط البنكي. راجع صلاحية الموافقة وإعدادات الخادم.');
const maxRows = 1000;
const currencies = new Set(Intl.supportedValuesOf('currency'));

function validTarget(r,baseCurrency) {
  if (r.cashAccount !== undefined) return typeof r.cashAccount === 'string' &&
    /^\d{1,12}$/.test(r.cashAccount) && r.fxAccount === undefined &&
    r.currency === undefined && r.precision === undefined;
  return typeof r.fxAccount === 'string' && r.fxAccount.length > 0 && r.fxAccount.length <= 80 &&
    r.fxAccount.trim() === r.fxAccount && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(r.fxAccount) &&
    r.currency !== baseCurrency && currencies.has(r.currency) &&
    Number.isInteger(r.precision) && r.precision >= 0 && r.precision <= 3;
}

// Wallet references can be numeric, even identical to a cash ledger code.
const sameTarget = (a,b) => (a.cashAccount !== undefined && a.cashAccount === b.cashAccount) ||
  (a.fxAccount !== undefined && a.fxAccount === b.fxAccount);
const targetFields = c => c.fxAccount !== undefined
  ? {fxAccount:c.fxAccount,currency:c.currency,precision:c.precision} : {cashAccount:c.cashAccount};

function configured(tenant, mode, baseCurrency) {
  if (!value(tenant) || !['live','demo'].includes(mode)) return [];
  let rows;
  try {
    rows = JSON.parse(process.env.FARM_BANK_CONNECTIONS || '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  // Never guess between two ledger accounts for one bank account or
  // silently share an external account between unrelated farms.
  const active = rows.filter(r => r && r.mode === mode);
  return active.filter(r => r.tenant === tenant && validTarget(r,baseCurrency) &&
    value(r.clientId) && value(r.clientSecret) && value(r.accountId) &&
    ((r.provider === 'lean' && uuid.test(r.accountId) && value(r.entityId) && uuid.test(r.entityId)) ||
      (r.provider === 'plaid' && value(r.accessToken))) &&
    !active.some(other => r !== other && (
      (r.tenant === other.tenant && sameTarget(r,other)) ||
      (r.provider === other.provider && typeof other.accountId === 'string' &&
        r.accountId.toLowerCase() === other.accountId.toLowerCase()))));
}

function publicConnection(c,baseCurrency) {
  const {tenant, mode, provider, accountId, entityId} = c;
  const external = provider === 'lean' ? [entityId.toLowerCase(),accountId.toLowerCase()] : [accountId];
  return {...targetFields(c), ...(baseCurrency !== 'SAR' && {baseCurrency}),
    provider, sandbox:mode === 'demo', id:key(tenant,mode,provider,external)};
}

export function bankConnections(tenant, mode, baseCurrency = 'SAR') {
  return configured(tenant,mode,baseCurrency).map(c=>publicConnection(c,baseCurrency));
}

// Number() may round an over-precise provider amount to a valid wallet amount.
// Keep the original JSON number token on Node 24 until its precision is checked.
class NumericAmount {
  constructor(source) { this.source = source; }
}
function revive(key, value, context) {
  return key === 'amount' && typeof value === 'number' ? new NumericAmount(context.source) : value;
}

function minorAmount(text, precision) {
  if (typeof text !== 'string' || text.length > 32 || !/^\d+(?:\.\d+)?$/.test(text)) invalid();
  const [whole, fraction = ''] = text.split('.');
  if (/[1-9]/.test(fraction.slice(precision))) fail('دقة مبلغ الحركة البنكية تتجاوز المنازل العشرية للحساب.');
  const decimal = fraction.slice(0,precision);
  return scale(decimal ? whole + '.' + decimal : whole,precision,'المبلغ',false);
}

async function request(fetch, url, init, signal) {
  let response, output;
  try {
    response = await fetch(url, {...init, redirect:'error', signal});
    if (response.status === 200) {
      // A page has at most 100 entries. Bound the uncompressed payload too.
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > 4 * 1024 * 1024) throw new Error();
        chunks.push(chunk);
      }
      output = JSON.parse(Buffer.concat(chunks).toString('utf8'),revive);
    } else await response.body?.cancel();
  } catch {
    fail('تعذّر الاتصال بمزوّد البنك. أعد المحاولة لاحقًا.');
  }
  if (response.status === 401 || response.status === 403) refused();
  if (response.status !== 200 || !output || typeof output !== 'object') invalid();
  return output;
}

// Short-lived API tokens only in process memory. Keyed by tenant, environment
// and credential version so secret rotation cannot reuse an old bearer token.
const tokens = new Map();
async function leanToken(c, fetch, signal) {
  const hash = key(c.tenant,c.mode,c.clientId,c.clientSecret);
  const now = Date.now();
  const previous = tokens.get(hash);
  if (previous?.expires > now && previous.fetch === fetch) return previous;
  const url = c.mode === 'demo' ? 'https://auth.sandbox.sa.leantech.me' : 'https://auth.sa.leantech.me';
  const result = await request(fetch, url + '/oauth2/token', {
    method:'POST',
    headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:c.clientId, client_secret:c.clientSecret, grant_type:'client_credentials', scope:'api'}),
  }, signal);
  if (!value(result.access_token) || (result.token_type && String(result.token_type).toLowerCase() !== 'bearer')) refused();
  const expires = now + (Math.min(Number(result.expires_in) || 0,3600) - 60) * 1000;
  const token = {hash, expires, fetch, bearer:result.access_token};
  if (tokens.size >= 64) tokens.delete(tokens.keys().next().value);
  tokens.set(hash, token);
  return token;
}

async function leanPage({c, from, to, fetch, signal, token}, page) {
  const host = c.mode === 'demo' ? 'https://sandbox.sa.leantech.me' : 'https://api2.sa.leantech.me';
  const params = new URLSearchParams({entity_id:c.entityId, start_date:from, end_date:to,
    page:String(page), size:'100'});
  const url = host + '/data/v2/accounts/' + c.accountId + '/transactions?' + params;
  const response = await request(fetch,url,{
    method:'GET', headers:{Accept:'application/json', Authorization:'Bearer ' + token.bearer},
  },signal);
  if (response.status === 'RECONNECT_REQUIRED') refused();
  const {transactions, page:meta} = response.data ?? {};
  if (response.status !== 'OK' || !Array.isArray(transactions) || meta?.number !== page ||
      !Number.isInteger(meta.size) || meta.size < 1 || meta.size > 100 ||
      meta.total_pages !== Math.ceil(meta.total_elements / meta.size) ||
      transactions.length !== Math.min(meta.size,meta.total_elements - page*meta.size)) invalid();
  return {transactions,total:meta.total_elements};
}

async function plaidPage({c, from, to, fetch, signal}, offset) {
  const host = c.mode === 'demo' ? 'https://sandbox.plaid.com' : 'https://production.plaid.com';
  const result = await request(fetch,host + '/transactions/get',{
    method:'POST', headers:{'Content-Type':'application/json','Plaid-Version':'2020-09-14'},
    body:JSON.stringify({client_id:c.clientId, secret:c.clientSecret, access_token:c.accessToken,
      start_date:from, end_date:to, options:{account_ids:[c.accountId],count:100,offset}}),
  },signal);
  return {transactions:result.transactions,total:result.total_transactions};
}

function movement(c, transaction, connection, from, to, bearer) {
  const t = transaction;
  if (!t || t.account_id !== c.accountId) invalid();
  let time, incoming, raw, currency, description;
  if (c.provider === 'lean') {
    if (t.entity_id !== c.entityId) invalid();
    if (t.status === 'PENDING' || t.transaction_mutability === 'MUTABLE') return;
    if (t.status !== 'BOOKED' || !['CREDIT','DEBIT'].includes(t.credit_debit_indicator)) invalid();
    if (typeof t.booking_date_time !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(t.booking_date_time) ||
        !Number.isFinite(Date.parse(t.booking_date_time))) invalid();
    date(t.booking_date_time.slice(0,10));
    time = new Date(t.booking_date_time).toISOString().slice(0,10);
    currency = t.amount?.currency;
    raw = t.amount?.amount instanceof NumericAmount ? t.amount.amount.source : t.amount?.amount;
    incoming = t.credit_debit_indicator === 'CREDIT';
    description = t.transaction_information || t.transaction_reference;
  } else {
    if (t.pending === true) return;
    if (t.pending !== false || !(t.amount instanceof NumericAmount) || t.unofficial_currency_code != null) invalid();
    time = date(t.date);
    currency = t.iso_currency_code;
    // Plaid signs outflows as positive, the ledger signs deposits as positive.
    incoming = t.amount.source.startsWith('-');
    raw = incoming ? t.amount.source.slice(1) : t.amount.source;
    description = t.merchant_name || t.name;
  }
  if (currency !== (c.currency ?? connection.baseCurrency ?? 'SAR')) {
    if (!c.fxAccount) fail('اختر حسابًا بنكيًا بعملة الشركة الأساسية للمطابقة المباشرة.');
    fail('عملة الحركة البنكية لا تطابق عملة الحساب المرتبط.');
  }
  if (time < from || time > to || !value(t.transaction_id)) invalid();
  const amount = minorAmount(raw,c.precision ?? currencyPrecision(connection.baseCurrency));
  // Keep the display narrative, never the underlying provider payload.
  const privateValues = [c.clientSecret,c.accessToken,bearer,c.clientId,c.accountId,c.entityId];
  if (typeof description === 'string' && privateValues.some(secret => secret && description.includes(secret)))
    description = '••••';
  const note = typeof description === 'string' ? description
    .replace(/[\p{Cc}\p{Cf}]+/gu,' ').replace(/\b(?:SA)?\d{10,}\b/gi, digits => '••••' + digits.slice(-4))
    .trim().slice(0,200) : '';
  return {id:key(connection.id,t.transaction_id),date:time,amount:incoming ? amount : -amount,description:note,
    ...(c.fxAccount ? targetFields(c) : {})};
}

export async function fetchBankFeed({tenant, mode, cashAccount, fxAccount, from, to},
  {fetch = globalThis.fetch, baseCurrency = 'SAR'} = {}) {
  const c = configured(tenant,mode,baseCurrency).find(r => r.cashAccount === cashAccount && r.fxAccount === fxAccount);
  if (!c) unavailable();
  from = date(from);
  to = date(to);
  if (to < from || dayNo(to)-dayNo(from) > 30 || (mode === 'live' && to > today()))
    fail('اختر فترة بنكية لا تتجاوز 31 يومًا وتنتهي اليوم أو قبله.');
  const signal = AbortSignal.timeout(25000);
  const connection = publicConnection(c,baseCurrency);
  const context = {c, from, to, fetch, signal};
  const rows = [], seen = new Set();
  let offset = 0, total;
  try {
    if (c.provider === 'lean') context.token = await leanToken(c,fetch,signal);
    for (let page = 0; ; page++) {
      const result = c.provider === 'lean' ? await leanPage(context,page) : await plaidPage(context,offset);
      if (total !== undefined && result.total !== total) invalid();
      total = result.total;
      if (!Number.isSafeInteger(total) || total < 0 || !Array.isArray(result.transactions)) invalid();
      if (total > maxRows) fail('تجاوز الكشف 1000 حركة. اختر فترة أقصر.');
      const count = result.transactions.length;
      if (offset + count > total || count > 100 || (offset < total && !count)) invalid();
      for (const transaction of result.transactions) {
        const row = movement(c,transaction,connection,from,to,context.token?.bearer);
        if (!row) continue;
        if (seen.has(row.id)) invalid();
        rows.push(row);
        seen.add(row.id);
      }
      offset += count;
      if (offset === total) break;
    }
  } catch (error) {
    if (context.token) tokens.delete(context.token.hash);
    throw error;
  }
  return {connection,rows};
}
