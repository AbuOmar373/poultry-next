import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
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
  const files = ['public', 'app'].flatMap((dir) => {
    const root = new URL('../' + dir + '/', import.meta.url);
    return readdirSync(root, { recursive: true })
      .filter(file => file.endsWith('.js'))
      .map(file => new URL(file, root));
  });
  const calls = files.flatMap(file =>
    [...readFileSync(file, 'utf8').matchAll(/\btr\(\s*['"]([^'"]+)['"]/gu)],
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
