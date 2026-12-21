import assert from 'node:assert/strict';
import test from 'node:test';
import erp from '../lib/erp-uom.json' with { type: 'json' };
import { unitCatalog, unitCategoryCatalog, unitIndex, displayUnit } from '../lib/units.mjs';
import { normalizeUnitConversion, unitConversions } from '../lib/unit-conversions.mjs';
import { translator } from '../lib/server-locales.mjs';
import { conversionFactor } from '../public/conversion-factors.js';
import { snapshotStock } from '../lib/engine.mjs';

function catalog(records = [], overrides = []) {
  const units = unitCatalog(records, []);
  const unitCategories = unitCategoryCatalog([], units);
  return { units, unitCategories, unitConversions: unitConversions(overrides, units) };
}

test('دليل الموقع المحلي يضم الوحدات والفئات ومراجع التحويل بأسمائها المترجمة', () => {
  const { units, unitCategories, unitConversions } = catalog();
  assert.deepEqual([erp.units.length, erp.categories.length, erp.conversions.length], [244, 17, 235]);
  assert.deepEqual([units.length, unitCategories.length, unitConversions.length], [252, 19, 235]);
  const index = new Map(units.map((u) => [u.code, u]));
  const find = unitIndex(units);
  assert.equal(index.size, units.length);
  assert.equal(new Set(unitConversions.map((row) => row.code)).size, 235);
  for (const unit of units) {
    assert(unit.enabled && unit.builtIn);
    for (const language of ['ar', 'en', 'hi']) {
      const { name } = displayUnit(unit, translator(language));
      assert(name && name.length <= 30);
      assert.equal(find(name), unit);
      if (language !== 'ar') assert.doesNotMatch(name, /\p{Script=Arabic}/u);
    }
    for (const alias of unit.aliases) assert.equal(find(alias), unit);
    if (unit.categoryCode) assert(unitCategories.some((c) => c.code === unit.categoryCode && c.name === unit.category));
  }
  for (const source of erp.units) {
    const unit = index.get(source.code);
    assert.equal(unit.wholeUnit, !!source.wholeUnit);
    for (const field of ['symbol', 'commonCode', 'categoryCode'])
      if (source[field]) assert.equal(unit[field], source[field]);
    if (!source.code.startsWith('local')) assert.equal(find(source.name), unit);
  }
  assert.equal(find('جرام').code, 'gram');
  assert.equal(find('جرام (محلي)').symbol, 'G');
  assert.equal(find('صندوق (محلي)').wholeUnit, false);
  assert.equal(find('Box').wholeUnit, true);
  const seconds = { minute: '60', hour: '3600', day: '86400', week: '604800' };
  for (const source of erp.conversions) {
    const { erpId, categoryCode, fromCode, toCode, value } = unitConversions.find((row) => row.erpId === source.id);
    const expected = { ...source };
    if (source.fromCode === 'second' && seconds[source.toCode])
      Object.assign(expected, { fromCode: source.toCode, toCode: 'second', value: seconds[source.toCode] });
    if (source.fromCode === 'joule' && source.toCode === 'kilojoule') expected.value = '0.001';
    assert.deepEqual({ id: erpId, categoryCode, fromCode, toCode, value }, expected);
    assert.equal(index.get(fromCode).categoryCode, categoryCode);
    assert.equal(index.get(toCode).categoryCode, categoryCode);
  }
});

test('تطبيق المعاملات الصالحة بدقة واستبعاد السجلات المرجعية من المخزون', () => {
  const data = catalog();
  const factor = (from, to) => conversionFactor(data, from, to);
  const groups = Object.groupBy(data.unitConversions, (row) => row.referenceOnly ?? 'active');
  assert.deepEqual([groups.active.length, groups.identity.length, groups.formula.length, groups.zero.length],
    [212, 17, 5, 1]);
  for (const row of groups.active) assert.equal(factor(row.fromCode, row.toCode), row.value);
  assert.equal(factor('tonne', 'gram'), '1000000');
  assert.equal(factor('joule', 'kilojoule'), '0.001');
  assert.equal(factor('kilojoule', 'joule'), '1000');
  assert.equal(factor('minute', 'second'), '60');
  assert.equal(factor('hour', 'minute'), '60');
  assert.equal(factor('day', 'hour'), '24');
  assert.equal(factor('week', 'day'), '7');
  assert.equal(factor('nanometer', 'meter'), '0.000000001');
  assert.equal(factor('meter', 'nanometer'), '1000000000');
  const event = { uom: 'متر', qty: '1' };
  snapshotStock(event, {}, '1000000000', factor('meter', 'nanometer'));
  assert.equal(event.stockQty, '1000000000');
  for (const row of [...groups.formula, ...groups.identity]) {
    assert.throws(() => normalizeUnitConversion({ ...row, value: '2' }, row.code, data), /للقراءة فقط/);
    assert.equal(factor(row.fromCode, row.toCode), row.fromCode === row.toCode ? '1' : undefined);
  }
  assert.equal(factor('kelvin', 'fahrenheit'), undefined);
  assert.equal(factor('wavelengthInMegametres', 'kilohertz'), undefined);
  for (const [fromCode, toCode] of [['kelvin', 'fahrenheit'], ['wavelengthInMegametres', 'kilohertz']]) {
    const categoryCode = data.units.find((u) => u.code === fromCode).categoryCode;
    const row = { fromCode, toCode, categoryCode, value: '1' };
    assert.throws(() => normalizeUnitConversion(row, undefined, data), /معادلة خاصة/);
    assert.throws(() => normalizeUnitConversion({ ...row, fromCode: toCode, toCode: fromCode }, undefined, data), /معادلة خاصة/);
  }
  const [zero] = groups.zero;
  assert.equal(factor('meter', 'ellsUk'), undefined);
  assert.throws(() => normalizeUnitConversion(zero, zero.code, data));
  const corrected = normalizeUnitConversion({ ...zero, value: '0.9' }, zero.code, data);
  assert.equal(conversionFactor(catalog([], [corrected]), 'meter', 'ellsUk'), '0.9');
  assert.equal(factor('meter', 'ellsUk'), undefined);
});

test('لا يحجب الاسم البديل الجديد للتر وحدة المزرعة أو تحويلات اللتر الأصلية', () => {
  const data = catalog([{ code: 'UOM-old', name: 'Litre', categoryCode: 'volume' }]);
  const find = unitIndex(data.units);
  assert.equal(find('Liter').code, 'liter');
  assert.equal(find('لتر').code, 'liter');
  assert.equal(find('Litre').code, 'UOM-old');
  assert(!find('Liter').aliases.includes('Litre'));
  assert.equal(conversionFactor(data, 'liter', 'millilitre'), '1000');
  assert.equal(conversionFactor(data, 'UOM-old', 'millilitre'), undefined);
  assert.equal(unitIndex(catalog().units)('Litre').code, 'liter');
});

test('احتفاظ المزرعة بالوحدة السابقة وبالمعامل المعكوس ورقم السجل المحلي', () => {
  const prior = { code: 'UOM-CUSTOM', name: 'طن', categoryCode: 'mass', symbol: 'T', wholeUnit: true };
  const custom = { code: 'MAT-UOM-CNV-00002', fromCode: prior.code, toCode: 'kg', categoryCode: 'mass', value: '999' };
  const data = catalog([prior], [custom]);
  assert.equal(data.units.length, 252);
  assert.equal(data.units.filter((u) => u.name === prior.name).length, 1);
  assert.equal(unitIndex(data.units)(prior.name).symbol, prior.symbol);
  assert.equal(data.unitConversions.length, 235);
  assert.equal(conversionFactor(data, prior.code, 'kg'), '999');
  assert.equal(conversionFactor(catalog([prior]), prior.code, 'kg'), '1000');
  assert.equal(conversionFactor(catalog([{ ...prior, categoryCode: '' }]), prior.code, 'kg'), undefined);
  const other = catalog();
  assert.equal(conversionFactor(other, 'tonne', 'kg'), '1000');
  other.units[0].aliases.push('custom alias');
  other.unitConversions[0].value = '500';
  const fresh = catalog();
  assert.equal(unitIndex(fresh.units)('custom alias'), undefined);
  assert.equal(conversionFactor(fresh, 'kg', 'gram'), '1000');
});
