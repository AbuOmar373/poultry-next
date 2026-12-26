import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shell } from '../lib/shell.mjs';

const read = (file) => readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');

test('Every UI message has English and Hindi text with matching placeholders', () => {
  const keys = new Set();
  const params = (text) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const name of ['main', 'reports', 'forms', 'units', 'accounting']) {
    for (const [source, translations] of Object.entries(JSON.parse(read('i18n/' + name + '.json')))) {
      assert.ok(!keys.has(source), 'Duplicate message: ' + source);
      keys.add(source);
      assert.equal(translations.length, 2, source);
      for (const translated of translations) {
        assert.ok(translated.trim(), source);
        assert.doesNotMatch(translated, /[<>\u0600-\u06ff]/, source);
        assert.deepEqual(params(translated), params(source), source);
      }
    }
  }
  // Each call uses a literal Arabic key. Dynamic values are passed as parameters.
  const calls = [
    'accounting-statement.js',
    'accounting-extensions.js', 'accounting-fx.js', 'accounting-accruals.js', 'accounting-shares.js',
    'accounting-banking.js', 'accounting-collections.js', 'accounting-setup.js', 'accounting-performance.js',
    'accounting-consolidation.js', 'accounting-import.js', 'accounting-audit.js', 'accounting-credit.js',
    'accounting-feed.js', 'accounting-tax.js', 'invoice-currency.js',
    'accounting-lines.js', 'invoice-lines.js',
    'accounting.js', 'accounting-menu.js', 'accounting-reports.js', 'accounting-parties.js', 'accounting-forms.js', 'accounting-books.js', 'accounting-invoice.js', 'accounting-analytics.js',
    'farm.js', 'monthly-reports.js', 'items.js', 'item-import.js', 'item-groups.js', 'stock-units.js',
    'units.js', 'unit-import.js', 'unit-categories.js', 'unit-directory.js',
    'unit-conversions.js', 'unit-calculator.js', 'conversion-factors.js', 'linked-masters.js', 'record-target.js',
  ].flatMap((file) =>
    [...read(file).matchAll(/\btr\(\s*['"]([^'"]+)['"]/gu)],
  );
  assert.deepEqual(new Set(calls.map((match) => match[1])), keys);
});

test('Initial HTML uses the saved language and defaults to Arabic', () => {
  for (const [lang, dir] of [
    ['ar', 'rtl'],
    ['en', 'ltr'],
    ['hi', 'ltr'],
  ]) {
    const page = shell(lang);
    assert.equal(page.lang, lang);
    assert.equal(page.dir, dir);
    assert.ok(page.loading && page.title && page.description && page.noscript);
  }
  for (const unknown of [undefined, 'fr', '__proto__', 'invalid']) assert.deepEqual(shell(unknown), shell('ar'));
});
