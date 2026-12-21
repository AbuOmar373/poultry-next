import assert from 'node:assert/strict';
import test from 'node:test';
import { unitCatalog, unitCategoryCatalog } from '../lib/units.mjs';
import { unitConversions } from '../lib/unit-conversions.mjs';
import { calculatorUnits, calculatorTargets, calculateConversion } from '../public/unit-calculator-math.js';

function catalog(records = []) {
  const units = unitCatalog(records, []);
  return { units, unitCategories: unitCategoryCatalog([], units), unitConversions: unitConversions([], units) };
}

const codes = (units) => units.map((u) => u.code);

test('تقتصر الوجهات على التحويلات المتاحة وتستبعد الوحدة نفسها والوحدات المعطّلة', () => {
  const data = catalog([{ code: 'pound', name: 'رطل', categoryCode: 'mass', builtIn: true, enabled: false }]);
  assert(!codes(calculatorUnits(data)).includes('pound'));
  assert(codes(calculatorUnits(data)).includes('carton'));
  const targets = codes(calculatorTargets(data, null, 'kg'));
  assert(targets.includes('gram') && targets.includes('tonne'));
  for (const code of ['kg', 'pound', 'liter', 'carton', 'unknown']) {
    assert(!targets.includes(code));
    assert.equal(calculateConversion(data, null, 'kg', code, '1'), undefined);
    assert.equal(calculateConversion(data, null, code, 'kg', '1'), undefined);
  }
  for (const code of ['pound', 'carton', 'unknown'])
    assert.deepEqual(calculatorTargets(data, null, code), []);
});

test('تُحسب النسبة المباشرة والعكسية والمركبة من الكمية كاملة دون تقريب المخزون', () => {
  const data = catalog();
  const convert = (...args) => calculateConversion(data, null, ...args);
  assert.deepEqual(convert('kg', 'pound', '1'), {
    value: '2.204622621848775807', approximate: true, ratio: '100000000/45359237',
  });
  assert.deepEqual(convert('pound', 'kg', '1000'), {
    value: '453.59237', approximate: false, ratio: '45359237/100000000',
  });
  assert.equal(convert('minute', 'hour', '90').value, '1.5');
  assert.equal(convert('hour', 'minute', '+.5').value, '30');
  assert.equal(convert('gram', 'kg', '-0').value, '0');
  assert.equal(convert('gram', 'kg', '-.25').value, '-0.00025');
  assert.equal(convert('tonne', 'microgram', '9007199254740993').value, '9007199254740993000000000000');
  assert.equal(convert('microgram', 'tonne', '0.000000000000000001').value, '0.000000000000000000000000000001');
  for (const invalid of ['', null, undefined, '  ', '1e2', '1.2.3', Infinity, '1'.repeat(41), '1.' + '1'.repeat(19)])
    assert.equal(convert('kg', 'gram', invalid), undefined);
});

test('تُطبّق معادلات الحرارة والتردد والطول الموجي في الاتجاهين ضمن حدودها', () => {
  const data = catalog();
  const convert = (...args) => calculateConversion(data, null, ...args);
  assert.deepEqual(convert('celsius', 'fahrenheit', '0'), {
    value: '32', approximate: false, formula: 'celsius:fahrenheit',
  });
  assert.equal(convert('fahrenheit', 'celsius', '-40').value, '-40');
  assert.equal(convert('fahrenheit', 'celsius', '1').approximate, true);
  assert.equal(convert('kelvin', 'fahrenheit', '0').value, '-459.67');
  assert.equal(convert('celsius', 'kelvin', '-273.151'), undefined);
  assert.equal(convert('megahertz', 'wavelengthInGigametres', '1000000000000').value, '0.000000000000000000299792458');
  assert.equal(convert('wavelengthInKilometres', 'kilohertz', '149.896229').value, '2');
  assert.equal(convert('hertz', 'wavelengthInMegametres', '0'), undefined);
  assert.equal(convert('wavelengthInKilometres', 'hertz', '-1'), undefined);
  const item = { unit: 'Celsius', uoms: [{ unit: 'Fahrenheit', factor: '33.8' }] };
  assert.deepEqual(codes(calculatorTargets(data, item, 'fahrenheit')).sort(), ['celsius', 'kelvin']);
  assert.equal(calculateConversion(data, item, 'fahrenheit', 'kelvin', '32').value, '273.15');
});

test('يستخدم تحويل الكرتون والطبق عبوات الصنف ذاته في الاتجاهين', () => {
  const data = catalog();
  const eggs = { unit: 'حبة', uoms: [{ unit: 'كرتون', factor: '360' }, { unit: 'طبق', factor: '30' }] };
  assert.deepEqual(codes(calculatorUnits(data, eggs)), ['each', 'carton', 'tray']);
  assert.deepEqual(codes(calculatorTargets(data, eggs, 'carton')), ['each', 'tray']);
  assert.equal(calculateConversion(data, eggs, 'carton', 'tray', '2').value, '24');
  assert.equal(calculateConversion(data, eggs, 'tray', 'carton', '3').value, '0.25');
  assert.equal(calculateConversion(data, eggs, 'kg', 'gram', '1'), undefined);
  assert.equal(calculateConversion(data, null, 'carton', 'tray', '1'), undefined);
});

test('تتصل وحدات الصنف بوحدات الدليل مع أولوية المعامل الخاص ودعم مسودات العبوات', () => {
  const data = catalog();
  data.units.push({ code: 'draft', name: 'كيس جديد', enabled: true });
  const feed = { unit: 'Translated stock label', unitCode: 'kg', uoms: [{ unit: 'كيس جديد', factor: '20' }] };
  const convert = (...args) => calculateConversion(data, feed, ...args);
  assert(codes(calculatorTargets(data, feed, 'draft')).includes('gram'));
  assert.equal(convert('draft', 'gram', '1').value, '20000');
  assert.equal(convert('gram', 'draft', '1250').value, '0.0625');
  feed.uoms.push({ unit: 'Gram', factor: '0.002' });
  assert.equal(convert('draft', 'gram', '1').value, '10000');
  assert.equal(convert('gram', 'kg', '1').value, '0.002');
  assert.equal(calculateConversion(data, null, 'gram', 'kg', '1').value, '0.001');
  const small = { unit: 'Tonne', uoms: [{ unit: 'Microgram', formula: 'ratio:1/1000000000000' }] };
  assert.equal(calculateConversion(data, small, 'microgram', 'gram', '1').value, '0.000001');
  assert.equal(calculateConversion(data, { unit: 'Ells (UK)' }, 'meter', 'inch', '1.143').value, '45');
});
