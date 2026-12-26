import { date as checkDate, dayNo, fail, fromDay, today } from './engine.mjs';

const endpoint = 'https://api.frankfurter.dev/v2/rates';
const maxBytes = 512 * 1024;
const maxAgeDays = 7;
const caches = new WeakMap();
const invalid = () => fail('أرسل مزوّد أسعار الصرف بيانات غير صالحة.');

// Preserve the decimal token supplied by the provider. A binary float can
// change which side of a half-micro-unit a cross rate lands on.
function parseRate(key, value, context) {
  if (key !== 'rate') return value;
  if (!Number.isFinite(value) || value <= 0 || context.source.length > 48) invalid();
  const match = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(context.source);
  if (!match || Math.abs(Number(match[3] || 0)) > 50) invalid();
  const [, whole, fraction = '', exponent = '0'] = match;
  const scale = fraction.length - Number(exponent);
  return {
    n: BigInt(whole + fraction) * 10n ** BigInt(Math.max(-scale, 0)),
    d: 10n ** BigInt(Math.max(scale, 0)),
  };
}

function crossRate(base, quote) {
  const n = base.n * quote.d * 1_000_000n;
  const d = base.d * quote.n;
  const micros = (n + d / 2n) / d;
  if (micros < 1n || micros > 1_000_000_000_000n) invalid();
  const digits = String(micros).padStart(7, '0');
  return (digits.slice(0, -6) + '.' + digits.slice(-6)).replace(/\.?0+$/, '');
}

function dailyTables(rows, from, to) {
  if (!Array.isArray(rows)) invalid();
  const days = new Map();
  for (const row of rows) {
    const { date, base, quote, rate } = row ?? {};
    if (base !== 'USD' || typeof quote !== 'string' || !/^[A-Z0-9]{3,12}$/.test(quote) ||
        typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(dayNo(date)) || fromDay(dayNo(date)) !== date || date > to ||
        typeof rate?.n !== 'bigint' || (quote === 'USD' && rate.n !== rate.d)) invalid();
    // Time series may include an earlier observation before the first day.
    if (date < from || !/^[A-Z]{3}$/.test(quote)) continue;
    if (!days.has(date)) days.set(date, new Map());
    const table = days.get(date);
    if (table.has(quote)) invalid();
    table.set(quote, rate);
  }
  const tables = [];
  for (const day of [...days.keys()].sort().reverse()) {
    const table = days.get(day);
    table.set('USD', {n:1n,d:1n}); // USD is the reference currency of the public table.
    tables.push({sourceDate:day, table});
  }
  return tables;
}

async function request(date, fetch) {
  // The ledger also validates sourceDate against its first supported year.
  const from = fromDay(Math.max(dayNo('2000-01-01'), dayNo(date) - maxAgeDays));
  // Only the date window leaves the server. The same public table serves
  // all farms, independent of which currencies they actually use.
  const url = endpoint + '?base=USD&from=' + from + '&to=' + date;
  let bytes;
  try {
    const response = await fetch(url, {
      method:'GET', headers:{Accept:'application/json'}, credentials:'omit',
      redirect:'error', cache:'no-store', signal:AbortSignal.timeout(8000),
    });
    if (response.status !== 200 || response.redirected ||
        Number(response.headers.get('content-length')) > maxBytes) {
      await response.body?.cancel();
      throw new Error();
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxBytes) throw new Error();
      chunks.push(chunk);
    }
    bytes = Buffer.concat(chunks);
  } catch {
    fail('تعذّر الاتصال بمزوّد أسعار الصرف. أعد المحاولة لاحقًا.');
  }
  try {
    const text = new TextDecoder('utf-8', {fatal:true}).decode(bytes);
    return dailyTables(JSON.parse(text, parseRate), from, date);
  } catch {
    invalid();
  }
}

function cachedTables(date, fetch) {
  if (!caches.has(fetch)) caches.set(fetch, {entries:new Map(), starts:[], active:0});
  const cache = caches.get(fetch);
  const now = Date.now();
  for (const [day, entry] of cache.entries) {
    if (entry.until <= now) cache.entries.delete(day);
  }
  const existing = cache.entries.get(date);
  if (existing) return existing.promise;
  cache.starts = cache.starts.filter(time => now - time < 60_000);
  if (cache.active >= 4 || cache.starts.length >= 20)
    fail('طلبات أسعار الصرف كثيرة. أعد المحاولة بعد دقيقة.');
  if (cache.entries.size >= 32) {
    for (const [day, entry] of cache.entries) {
      if (entry.until === Infinity) continue;
      cache.entries.delete(day);
      break;
    }
  }
  cache.active++;
  cache.starts.push(now);
  const entry = {until:Infinity};
  entry.promise = request(date, fetch).then(tables => {
    entry.until = Date.now() + 15 * 60_000;
    return tables;
  }, error => {
    entry.until = Date.now() + 10_000;
    throw error;
  }).finally(() => { cache.active--; });
  cache.entries.set(date, entry);
  return entry.promise;
}

export async function fetchExchangeRates({currencies, date, baseCurrency = 'SAR'}, {fetch = globalThis.fetch} = {}) {
  date = checkDate(date);
  if (date > today()) fail('لا يمكن جلب أسعار صرف لتاريخ مستقبلي.');
  if (!Array.isArray(currencies) || currencies.length > 512)
    fail('راجع قائمة العملات المطلوبة.');
  const codes = new Set();
  for (const code of currencies) {
    if (typeof code !== 'string' || !/^[a-zA-Z]{3}$/.test(code.trim()))
      fail('أدخل رمز عملة أجنبية من ثلاثة أحرف لاتينية مثل USD.');
    const currency = code.trim().toUpperCase();
    if (currency !== baseCurrency) codes.add(currency);
  }
  if (!codes.size) return [];
  const tables = await cachedTables(date, fetch);
  const rates = [];
  for (const currency of codes) {
    // Use the newest day with both legs. Missing currencies are omitted.
    const match = tables.find(({table}) => table.has(baseCurrency) && table.has(currency));
    if (!match) continue;
    const {sourceDate, table} = match;
    const fxRate = crossRate(table.get(baseCurrency), table.get(currency));
    rates.push({currency, fxRate, sourceDate, provider:'Frankfurter'});
  }
  return rates;
}
