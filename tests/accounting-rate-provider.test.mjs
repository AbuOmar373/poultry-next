import test from 'node:test';
import assert from 'node:assert/strict';
import { FarmError } from '../lib/engine.mjs';
import { fetchExchangeRates } from '../lib/exchange-rates.mjs';

const date = '2024-03-03';
const row = (quote, rate, day = date) => ({date:day, base:'USD', quote, rate});
const result = (currency, fxRate, sourceDate = date) => ({currency, fxRate, sourceDate, provider:'Frankfurter'});
const get = (fetch, currencies = ['USD'], day = date) => fetchExchangeRates({currencies,date:day}, {fetch});

test('Frankfurter receives a fixed public date range without tenant or currency details', async () => {
  const calls = [];
  const fetch = async (...args) => {
    calls.push(args);
    return Response.json([row('USD',1),row('SAR',3.75),row('EUR',0.9),row('USDC',1)]);
  };
  const rates = await fetchExchangeRates({
    date, currencies:['eur','USD','SAR','EUR','ZZZ'], tenant:'private', url:'https://example.invalid/',
  }, {fetch});
  assert.deepEqual(rates,[result('EUR','4.166667'),result('USD','3.75')]);
  assert.equal(calls.length,1);
  const [[url,init]] = calls;
  assert.equal(url,'https://api.frankfurter.dev/v2/rates?base=USD&from=2024-02-25&to=2024-03-03');
  assert.deepEqual(init.headers,{Accept:'application/json'});
  assert.equal(init.credentials,'omit');
  assert.equal(init.method,'GET');
  assert.equal(init.redirect,'error');
  assert.equal(init.cache,'no-store');
  assert.equal(init.body,undefined);
  assert.ok(init.signal instanceof AbortSignal);
});

test('Nearest common publication day wins, including day seven but never older or mixed-date legs', async () => {
  const fetch = async () => Response.json([
    row('SAR',3.6,'2024-02-25'),row('GBP',0.75,'2024-02-25'),
    row('SAR',3.75),row('JPY',150,'2024-03-02'),
    row('SAR',3.72,'2024-03-01'),row('JPY',155,'2024-03-01'),
    row('SAR',3.71,'2024-02-24'),row('CHF',0.91,'2024-02-24'),
    row('SAR',3.7,'2024-02-26'),row('JPY',160,'2024-02-26'),
  ]);
  assert.deepEqual(await get(fetch,['USD','JPY','GBP','CHF','XXX']),[
    result('USD','3.75'),result('JPY','0.024','2024-03-01'),result('GBP','4.8','2024-02-25'),
  ]);
  for (const rows of [[], [row('EUR',0.9)], [row('SAR',3.75,'2024-02-24')]])
    assert.deepEqual(await get(async () => Response.json(rows),['USD','EUR']),[]);
  const old = async () => Response.json([row('SAR',3.75,'1999-12-31')]);
  assert.deepEqual(await get(old,['USD'],'2000-01-01'),[]);
});

test('Cross rates round half up once with exact JSON decimals and exponent notation', async () => {
  const payload = JSON.stringify([row('SAR',3.75),row('JPY',32),row('OMR',0.375),row('IDR',15000)]);
  const fetch = async () => new Response(payload.replace('3.75','3750e-3'));
  assert.deepEqual(await get(fetch,['JPY','OMR','IDR']),[
    result('JPY','0.117188'),result('OMR','10'),result('IDR','0.00025'),
  ]);
  const belowTie = async () => new Response(payload.replace('3.75','3.74999999999999999999'));
  assert.deepEqual(await get(belowTie,['JPY']),[result('JPY','0.117187')]);
});

test('Invalid or future requests are rejected locally using the farm calendar', async t => {
  t.mock.timers.enable({apis:['Date'], now:Date.parse('2024-03-02T21:00:00Z')});
  let calls = 0;
  const fetch = async () => { calls++; return Response.json([row('SAR',3.75)]); };
  for (const day of ['2024-03-04','2024-02-30','2024-03-03&to=2024-05-01','bad',null])
    await assert.rejects(get(fetch,['USD'],day), FarmError);
  for (const currencies of [null,'USD',['USD&from='],[{}],['US'],['€€€'],Array(513).fill('USD')])
    await assert.rejects(get(fetch,currencies), FarmError);
  assert.deepEqual(await get(fetch,[]),[]);
  assert.deepEqual(await get(fetch,['SAR']),[]);
  assert.equal(calls,0);
  assert.deepEqual(await get(fetch),[result('USD','3.75')]);
  assert.equal(calls,1);
});

test('Bad rows, conflicting observations, future data and unrepresentable rates fail closed', async () => {
  const sar = row('SAR',3.75);
  for (const data of [
    null, sar, [null], [sar,sar], [sar,row('USD',1.1)], [sar,{...sar,base:'EUR'}],
    [sar,row('EUR',1,'2024-03-04')], [sar,row('JPY',1,'2024-02-30')], [sar,row('???',4)],
    ...[undefined, {}, null, 0, -1, '3.75', true, 0.0000004, 1_000_001].map(rate => [row('SAR',rate)]),
  ]) await assert.rejects(get(async () => Response.json(data)),FarmError);
  for (const text of ['not JSON',JSON.stringify([sar]).replace('3.75','1e1000')])
    await assert.rejects(get(async () => new Response(text)),FarmError);
});

test('Errors are sanitized and limits apply to declared and streamed body sizes', async () => {
  for (const fetch of [
    async () => { throw new Error('private upstream detail'); },
    async () => new Response('private upstream detail',{status:500}),
    async () => new Response('private upstream detail',{status:302}),
    async () => new Response('[]',{headers:{'content-length':'900000'}}),
    async () => new Response('[]' + ' '.repeat(512 * 1024)),
    async () => new Response(new Uint8Array([0xff,0x5b,0x5d])),
  ]) await assert.rejects(get(fetch),error => error instanceof FarmError && !error.message.includes('private'));
});

test('Concurrent requests share one public table, with isolated results, expiry and failure cooldown', async t => {
  t.mock.timers.enable({apis:['Date'], now:Date.now()});
  let calls = 0;
  const fetch = async () => { calls++; return Response.json([row('SAR',3.75),row('EUR',0.9)]); };
  const [usd,eur] = await Promise.all([get(fetch),get(fetch,['EUR'])]);
  assert.deepEqual(eur,[result('EUR','4.166667')]);
  usd[0].fxRate = '123';
  assert.deepEqual(await get(fetch),[result('USD','3.75')]);
  assert.equal(calls,1);
  t.mock.timers.tick(15 * 60_000);
  await get(fetch);
  assert.equal(calls,2);
  let attempts = 0;
  const retry = async () => ++attempts === 1 ? new Response('',{status:503}) : Response.json([row('SAR',3.7)]);
  await assert.rejects(get(retry),FarmError);
  await assert.rejects(get(retry),FarmError);
  assert.equal(attempts,1);
  t.mock.timers.tick(10_000);
  assert.deepEqual(await get(retry),[result('USD','3.7')]);
});

test('The request budget limits parallel and rapid unique date lookups while allowing cache hits', async t => {
  t.mock.timers.enable({apis:['Date'], now:Date.now()});
  let calls = 0;
  const fetch = async () => { calls++; return Response.json([]); };
  const lookup = n => get(fetch,['USD'],'2024-01-' + String(n).padStart(2,'0'));
  const batch = [1,2,3,4].map(lookup);
  await assert.rejects(lookup(5),FarmError);
  await Promise.all(batch);
  for (let i=5;i<=20;i++) await lookup(i);
  await assert.rejects(lookup(21),FarmError);
  await lookup(1);
  assert.equal(calls,20);
  t.mock.timers.tick(60_000);
  await lookup(21);
  assert.equal(calls,21);
});
