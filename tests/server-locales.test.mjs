import { loadReferenceFarm } from './fixtures/reference-farm.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { messages } from '../lib/server-messages.mjs';
import { displayAudit, translator } from '../lib/server-locales.mjs';
import { handle } from '../lib/server.mjs';
import { closeDatabase } from '../lib/database.mjs';

test('Every server translation preserves its placeholders', () => {
  const fields = (text) => (text.match(/\{\w+\}/g) || []).sort();
  for (const [source, translations] of Object.entries(messages)) {
    assert.equal(translations.length, 2);
    for (const translation of translations) {
      assert.ok(translation.length > 0);
      assert.deepEqual(fields(translation), fields(source), source);
    }
  }
});

test('Farm translation history hides the internal key and preserves user-defined item codes', () => {
  const entries = ['farm', 'item'].map(kind => ({ action: 'translation', detail: kind + ' live · name · en' }));
  for (const [lang, expected] of [
    ['ar', 'مزرعة · الاسم · en'],
    ['en', 'Farm · name · en'],
    ['hi', 'फ़ार्म · नाम · en'],
  ]) {
    const [farm, item] = displayAudit(entries, 'live', translator(lang));
    assert.equal(farm.detail, expected);
    assert.match(item.detail, / live · /);
  }
  assert.equal(entries[0].detail, 'farm live · name · en');
});

test('API uses request language and preserves original data and accounting values', async (t) => {
  delete process.env.DATABASE_URL;
  const dir = mkdtempSync(path.join(tmpdir(), 'poultry-locales-'));
  process.env.FARM_DATA_DIR = dir;
  t.after(async () => {
    await closeDatabase();
    rmSync(dir, { recursive: true, force: true });
  });

  let cookie = '';
  const origin = 'http://localhost:3000';
  async function request(language, endpoint, body, status = 200) {
    const response = await handle(
      new Request(origin + '/api/' + endpoint + (endpoint.includes('?') ? '&' : '?') + 'mode=live', {
        method: body ? 'POST' : 'GET',
        headers: {
          'X-Farm-Language': language,
          'Content-Type': 'application/json',
          Origin: origin,
          Cookie: cookie,
        },
        body: JSON.stringify(body),
      }),
    );
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result.error));
    if (endpoint === 'setup' && response.ok) cookie = response.headers.get('set-cookie').split(';')[0];
    return result;
  }

  assert.equal((await request('unknown', 'state', undefined, 401)).error, 'يرجى تسجيل الدخول');
  assert.equal((await request('en', 'setup', {}, 400)).error, 'Enter the username.');
  assert.match((await request('hi', 'setup', {}, 400)).error, /उपयोगकर्ता नाम/);
  await request('hi', 'setup', { username: 'owner', name: 'मालिक', password: 'Language-test-password' }, 201);

  await loadReferenceFarm();
  const future = { type: 'capital', ref: 'FUTURE', date: '2099-01-01', amount: '5' };
  for (const [lang, staleRequest, futureDate] of [
    ['ar', 'طلب غير صالح. حدّث الصفحة وأعد المحاولة.', 'اختر تاريخ اليوم أو تاريخًا سابقًا.'],
    ['en', 'Invalid request. Refresh the page and try again.', 'Choose today’s date or an earlier date.'],
    ['hi', 'अनुरोध अमान्य है। पेज रीफ़्रेश करें और फिर से कोशिश करें।', 'आज की या उससे पहले की तारीख चुनें।'],
  ]) {
    assert.equal((await request(lang, 'state?mode=demo', undefined, 400)).error, staleRequest);
    assert.equal((await request(lang, 'event', { event: future }, 400)).error, futureDate);
  }
  const [ar, en, hi] = await Promise.all(['ar', 'en', 'hi'].map((language) => request(language, 'state')));
  for (const state of [ar, en, hi]) assert.equal(state.name, 'مزرعة مرجعية');
  for (const [state, bank, cash] of [[ar, 'البنك', 'الصندوق'], [en, 'Bank', 'Cash'], [hi, 'बैंक', 'नकद']]) {
    assert.equal(state.accounts['111'][0], bank);
    assert.equal(state.accounts['1001'][0], cash);
  }
  for (const state of [en, hi]) {
    assert.deepEqual(state.report, ar.report);
    assert.equal(state.trialTotal, ar.trialTotal);
    assert.deepEqual(
      state.events.map((e) => e.ref),
      ar.events.map((e) => e.ref),
    );
    assert.deepEqual(state.events.map(e => e.note), ar.events.map(e => e.note));
    assert.equal(state.trial[0].name, state.accounts['111'][0]);
  }
  const july = await request('hi', 'state?month=2026-07');
  assert.ok(july.warnings.length);
  assert.ok(july.warnings.every((w) => /[\u0900-\u097f]/.test(w.message)));
  const audit = await request('en', 'audit');
  assert.equal(audit.audit[0].actor, 'النظام');

  const invalid = { type: 'capital', ref: 'A-{ref}', date: ar.start, amount: '0.001' };
  assert.match((await request('en', 'event', { event: invalid }, 400)).error, /2 decimal places/);
  const lost = {
    type: 'waste',
    item: 'F01',
    location: 'MAIN',
    qty: '999999',
    ref: 'W-{ref}',
    note: 'check',
    date: ar.start,
  };
  const error = (await request('en', 'event', { event: lost }, 400)).error;
  assert.match(error, /W-\{ref\}.*Insufficient stock of Starter feed at MAIN/);

  await request('hi', 'settings', { name: hi.name, start: hi.start });
  const customItem = { code: 'दाना', name: 'علف بادئ', group: 'feed', unit: 'किग्रा' };
  const saved = await request('hi', 'master', { kind: 'item', value: customItem }, 201);
  assert.equal(saved.unit, 'किग्रा');
  const settingsAudit = await request('en', 'audit');
  assert.ok(settingsAudit.audit.find((e) => e.action === 'settings').detail.startsWith(en.name));
  const updated = await request('en', 'state');
  const custom = updated.items.find((item) => item.code === customItem.code);
  assert.equal(custom.name, 'Starter feed');
  assert.equal(
    (await request('hi', 'state')).items.find((item) => item.code === customItem.code).name,
    customItem.name,
  );
  assert.equal(custom.unit, 'kg');
  assert.equal(updated.name, en.name);
  const backup = await request('en', 'backup');
  assert.equal(backup.dataset.name, ar.name);
  assert.equal(backup.dataset.items.find((item) => item.code === customItem.code).unit, 'كجم');
  assert.deepEqual(backup.dataset.events, ar.events);
});
