import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesSearch, normalizeSearch, unitSearchFields } from '../public/search-text.js';
import { unitCatalog } from '../lib/units.mjs';
import { categoryByName } from '../public/unit-categories.js';
import { findUnit } from '../public/units.js';

test('يتجاوز البحث التشكيل والتطويل واختلافات الكتابة مع إبقاء الحركات الهندية', () => {
  assert.equal(normalizeSearch('  إِضـافَةُ \t ٱلأَصْنَاف '), 'اضافه الاصناف');
  assert(matchesSearch('اعلاف  بياض', 'دجاج بيّاض', 'أعلاف'));
  assert(matchesSearch('عبوة', 'عـبوه'));
  assert(matchesSearch('كيس', 'کیس'));
  assert(matchesSearch('علي', 'على'));
  assert(matchesSearch('Cafe', 'CAFÉ'));
  assert(matchesSearch('किलोग्राम', 'किलोग्राम'));
  assert(!matchesSearch('किलो', 'कल'));
  assert(!matchesSearch('कला', 'किला'));
});

test('يقبل البحث أرقام اللغات الثلاث ويحافظ على فواصل الرموز ويشترط مطابقة كل الكلمات', () => {
  assert(matchesSearch('٢٠ علف', 'كيس علف 20 كجم'));
  assert(matchesSearch('١٬٢٣٤٫٥', '1,234.5'));
  assert(matchesSearch('ERP-uom-CNV-٠۰००१', 'ERP-UOM-CNV-00001'));
  assert(matchesSearch('١٢٣\u200f ab-1', 'AB-1', 123));
  assert(!matchesSearch('AB-1', 'AB1'));
  assert(!matchesSearch('AB/1', 'AB-1'));
  assert(!matchesSearch('بيض ٣٠', 'طبق بيض 20'));
  assert(!matchesSearch('.*', 'كل الأصناف'));
  assert(!matchesSearch('undefined', null, undefined));
  assert(matchesSearch('   '));
  assert(matchesSearch(0, 'الكمية', 0));
  assert(!matchesSearch(0, 1));
});

test('تجمع المطابقة بين رمز الوحدة ومعرّفها وتسمياتها دون تغيير المعرّفات أو مطابقة الحفظ', () => {
  const units = unitCatalog([], []);
  const kg = findUnit({ units }, '', 'kg');
  const pound = findUnit({ units }, '', 'pound');
  const aliases = [...kg.aliases];
  for (const query of ['KGM رِطل', 'كغ Pound', 'किलोग्राम LB', 'كيلوغرام رطل', 'Kilogramme رطل'])
    assert(matchesSearch(query, unitSearchFields(kg), unitSearchFields(pound)), query);
  assert(!matchesSearch('KGM GRM', unitSearchFields(kg), unitSearchFields(pound)));
  assert.deepEqual(kg.aliases, aliases);
  assert.equal(findUnit({ units }, 'كِجْم'), undefined);
  assert.equal(categoryByName({ unitCategories: [{ name: 'الكتلة' }] }, 'الكتله'), undefined);
});
