import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { translateFields } from '../lib/auto-translate.mjs';
import { lookupTranslation } from '../lib/farm-glossary.mjs';

test('المحرك المحلي يترجم نصوصًا من خارج القاموس في الاتجاهات الستة ويحفظ الأرقام', async (t) => {
  if (process.env.FARM_TRANSLATION === 'glossary' || !existsSync('.translation/venv'))
    return t.skip('شغّل pnpm translation:setup لاختبار المحرك المحلي');

  const samples = {
    ar: ['مستودع الأدوية البيطرية', /\p{Script=Arabic}/u],
    en: ['Veterinary medicine warehouse', /\p{Script=Latin}/u],
    hi: ['पशु चिकित्सा गोदाम', /\p{Script=Devanagari}/u],
  };
  const jobs = [];
  for (const [from, [phrase]] of Object.entries(samples)) {
    for (const to of Object.keys(samples)) {
      if (from === to) continue;
      const suffix = ' ' + (32 + jobs.length);
      const text = phrase + suffix;
      assert.equal(lookupTranslation(text, from, to), undefined);
      jobs.push({ from, to, text, suffix });
    }
  }
  await Promise.all(jobs.map((job) => translateFields([job])));
  for (const { to, result, suffix } of jobs) {
    assert.match(result, samples[to][1]);
    assert.ok(result.endsWith(suffix));
  }
});
