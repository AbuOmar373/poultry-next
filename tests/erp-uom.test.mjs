import assert from 'node:assert/strict';
import test from 'node:test';
import erp from '../lib/erp-uom.json' with { type: 'json' };
import { unitCatalog, unitCategoryCatalog, unitIndex, displayUnit } from '../lib/units.mjs';
import { normalizeUnitConversion, unitConversions } from '../lib/unit-conversions.mjs';
import { translator } from '../lib/server-locales.mjs';
import {
  availableConversions, conversionFactor, conversionRatio, convertFormula, formulaFor, reverseFormula, stockFormulaQuantity,
} from '../public/conversion-factors.js';
import { decimalRatio, divide, inverse, multiply } from '../public/conversion-ratios.js';
import { standardRatio } from '../lib/uom-standards/index.mjs';
import { stockConversions } from '../public/stock-units.js';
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
  for (const source of erp.conversions) {
    const { categoryCode, fromCode, toCode, value, ratio, formula } = unitConversions.find((row) => row.erpId === source.id);
    assert.equal(categoryCode, source.categoryCode);
    assert.deepEqual([fromCode, toCode].sort(), [source.fromCode, source.toCode].sort());
    assert.equal(value, formula ? convertFormula(formula, '1') : decimalRatio(ratio));
    assert.notEqual(value, '0');
    assert.equal(index.get(fromCode).categoryCode, categoryCode);
    assert.equal(index.get(toCode).categoryCode, categoryCode);
  }
});

test('تطبيق المعاملات الصالحة بدقة واستبعاد السجلات المرجعية من المخزون', () => {
  const data = catalog();
  const factor = (from, to) => conversionFactor(data, from, to);
  const groups = Object.groupBy(data.unitConversions, (row) => row.formula ? 'formula' : row.referenceOnly ?? 'active');
  assert.deepEqual([groups.active.length, groups.identity.length, groups.formula.length], [213, 17, 5]);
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
  for (const row of groups.formula) {
    assert.equal(formulaFor(data, row.fromCode, row.toCode), row.formula);
    assert.equal(convertFormula(row.formula, '1'), row.value);
    assert.equal(factor(row.fromCode, row.toCode), undefined);
    assert.throws(() => normalizeUnitConversion({ ...row, value: '2' }, row.code, data), /معادلة خاصة/);
  }
  for (const row of groups.identity) {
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
  const ell = data.unitConversions.find((row) => row.code === 'ERP-UOM-CNV-00010');
  assert.equal(factor('ellsUk', 'meter'), '1.143');
  assert.equal(factor('meter', 'ellsUk'), '0.874890639');
  assert.throws(() => normalizeUnitConversion({ ...ell, value: '0' }, ell.code, data));
  const custom = normalizeUnitConversion({ ...ell, fromCode: 'meter', toCode: 'ellsUk', value: '0.9' }, ell.code, data);
  assert.equal(conversionFactor(catalog([], [custom]), 'meter', 'ellsUk'), '0.9');
  assert.equal(factor('ellsUk', 'meter'), '1.143');
});

test('المعادلات تراعي الصفر المطلق وإشارات درجات الحرارة وبادئات التردد والطول الموجي', () => {
  const data = catalog();
  const value = (a, b, x) => convertFormula(formulaFor(data, a, b), x, 15);
  assert.equal(value('celsius', 'kelvin', '-273.15'), '0');
  assert.equal(value('celsius', 'kelvin', '-273.150000001'), undefined);
  assert.equal(value('fahrenheit', 'kelvin', '-459.67'), '0');
  assert.equal(value('kelvin', 'fahrenheit', '0'), '-459.67');
  assert.equal(value('kelvin', 'celsius', '-0.001'), undefined);
  assert.equal(value('fahrenheit', 'celsius', '32'), '0');
  assert.equal(value('celsius', 'fahrenheit', '0'), '32');
  assert.equal(value('fahrenheit', 'celsius', '-40'), '-40');
  assert.equal(value('celsius', 'fahrenheit', '100'), '212');
  assert.equal(value('kelvin', 'fahrenheit', '273.15'), '32');
  assert.equal(value('megahertz', 'wavelengthInGigametres', '1'), '0.000000299792458');
  assert.equal(value('wavelengthInGigametres', 'megahertz', '0.000000299792458'), '1');
  assert.equal(value('hertz', 'wavelengthInKilometres', 0), undefined);
  assert.equal(value('wavelengthInMegametres', 'nanohertz', -1), undefined);
  assert.equal(value('cycleSecond', 'wavelengthInKilometres', '2'), '149896.229');
  assert.equal(conversionFactor(data, 'wavelengthInGigametres', 'wavelengthInKilometres'), '1000000');
  assert.equal(availableConversions(data, 'fahrenheit').length, 2);
  const formula = formulaFor(data, 'kilohertz', 'wavelengthInKilometres');
  assert.equal(stockFormulaQuantity(formula, '2'), '149.896');
  assert.equal(stockFormulaQuantity(reverseFormula(formula), '149.896'), '2');
  assert.equal(stockFormulaQuantity('celsius:fahrenheit', '0', true), undefined);
  assert.equal(stockFormulaQuantity('fahrenheit:celsius', '32'), undefined);
  assert.equal(stockFormulaQuantity('fahrenheit:celsius', '32', true), '0');
  assert.equal(stockFormulaQuantity('fahrenheit:celsius', '20'), undefined);
  assert.equal(stockFormulaQuantity('megahertz:wavelengthInGigametres', '1', true), undefined);
  assert.equal(stockFormulaQuantity('celsius:fahrenheit', '1000000000'), undefined);
  for (const input of ['', null, '1e2', '0.1.2', NaN, Infinity]) assert.equal(convertFormula(formula, input), undefined);
  assert.equal(convertFormula('celsius:kelvin:invalid', 50), undefined);
  const ell = stockConversions(data, { unit: 'Ells (UK)' }).find((row) => row.code === 'meter');
  assert.equal(stockFormulaQuantity(ell.formula, '1.143'), '1');
  assert.equal(stockFormulaQuantity(ell.formula, '1'), '0.875');
  const custom = stockConversions(data, { unit: 'Ells (UK)', uoms: [{ unit: 'متر', factor: '0.75' }] });
  assert.equal(custom.find((row) => row.code === 'meter').factor, '0.75');
});

test('التحويلات المباشرة والعكسية والمركبة تتفق دون تقريب الخطوات الوسيطة', () => {
  const data = catalog();
  const groups = Object.groupBy(data.units, (row) => row.categoryCode);
  const wavelength = { wavelengthInGigametres: '1000000000', wavelengthInMegametres: '1000000', wavelengthInKilometres: '1000' };
  let linear = 0, formulas = 0;
  for (const [category, units] of Object.entries(groups)) {
    if (['', 'count', 'packing'].includes(category)) continue;
    for (const to of units) {
      const choices = availableConversions(data, to.code);
      assert.equal(choices.length, units.length - 1, to.code);
      for (const from of units) {
        if (from === to) continue;
        const a = from.code, b = to.code;
        const selected = choices.find((r) => r.code === a);
        assert(selected, a + ' → ' + b);
        const formula = formulaFor(data, a, b);
        if (formula) {
          formulas++;
          assert.equal(selected.formula, formula);
          const reverse = formulaFor(data, b, a);
          assert.equal(reverseFormula(formula), reverse);
          assert.equal(convertFormula(reverse, convertFormula(formula, '1', 18)), '1');
          continue;
        }
        linear++;
        const exact = conversionRatio(data, a, b);
        const expected = wavelength[a] ? divide(wavelength[a], wavelength[b]) : standardRatio(category, a, b);
        assert.equal(exact, expected, a + ' → ' + b);
        assert.equal(multiply(exact, conversionRatio(data, b, a)), '1/1');
        if (selected.formula) assert.equal(selected.formula, 'ratio:' + expected);
        else assert.equal(selected.ratio ?? divide(selected.factor, '1'), expected);
      }
    }
  }
  assert.deepEqual([linear, formulas], [4456, 42]);
});

test('التعريفات المرجعية مستقلة عن القيم المقربة في ملف المصدر', () => {
  const data = catalog();
  for (const [from, to, value] of [
    ['mile', 'meter', '1609.344'], ['mileNautical', 'meter', '1852'], ['foot', 'inch', '12'],
    ['link', 'meter', '0.201168'], ['chain', 'meter', '79200/3937'], ['ellsUk', 'inch', '45'],
    ['acre', 'squareFoot', '43560'], ['squareMile', 'acre', '640'], ['squareMile', 'squareMeter', '2589988.110336'],
    ['mileHour', 'meterSecond', '0.44704'], ['meterSecond', 'kilometerHour', '3.6'], ['knot', 'kilometerHour', '1.852'],
    ['pound', 'kg', '0.45359237'], ['pound', 'ounce', '16'], ['ounce', 'gram', '28.349523125'],
    ['grain', 'milligram', '64.79891'], ['tonne', 'microgram', '1000000000000'],
    ['gallonUk', 'liter', '4.54609'], ['gallonLiquidUs', 'liter', '3.785411784'], ['cup', 'millilitre', '250'],
    ['bushelUsDryLevel', 'liter', '35.23907016688'], ['gallonLiquidUs', 'fluidOunceUs', '128'],
    ['gallonUk', 'fluidOunceUk', '160'], ['tablespoonUs', 'teaspoon', '3'], ['week', 'second', '604800'],
    ['atmosphere', 'pascal', '101325'], ['atmosphere', 'torr', '760'], ['millimeterOfMercury', 'pascal', '133.322387415'],
    ['kilogramForce', 'newton', '9.80665'], ['poundForce', 'newton', '4.4482216152605'],
    ['kilowattHour', 'joule', '3600000'], ['calorieFood', 'joule', '4184'], ['btuIt', 'joule', '1055.05585262'],
    ['horsepower', 'watt', '745.69987158227022'], ['kilogramCubicMeter', 'gramLitre', '1'],
    ['poundCubicFoot', 'ounceCubicFoot', '16'], ['gramCubicCentimeter', 'kilogramCubicMeter', '1000'],
    ['megahertz', 'nanohertz', '1000000000000000'], ['ampereHour', 'coulomb', '3600'],
    ['faraday', 'coulomb', '96485.3321233100184'], ['biot', 'ampere', '10'],
    ['tesla', 'gamma', '1000000000'], ['percent', 'partsPerMillion', '10000'],
  ]) {
    assert.equal(conversionRatio(data, from, to), divide(value, '1'), from + ' → ' + to);
    assert.equal(conversionRatio(data, to, from), inverse(value), to + ' → ' + from);
  }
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
