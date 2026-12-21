import assert from 'node:assert/strict';
import test from 'node:test';
import { itemImportTemplate, itemUnitSheet, parseItemImport } from '../public/item-import.js';
import { unitCatalog, unitCategoryCatalog } from '../lib/units.mjs';
import { unitConversions } from '../lib/unit-conversions.mjs';

const groups = { feed: 'أعلاف', medicine: 'أدوية', packing: 'تعبئة', other: 'مواد أخرى' };
const tr = (text, params) => text.replace(/\{(\w+)\}/g, (_, key) => params[key]);
const parse = (text) => parseItemImport(text, groups, tr);
const catalog = {
  units: [
    { code: 'kg', name: 'كجم', aliases: ['kg'], categoryCode: 'mass', enabled: true },
    { code: 'gram', name: 'جرام', aliases: ['Gram'], categoryCode: 'mass', enabled: true },
    { code: 'ton', name: 'Ton', categoryCode: 'mass', enabled: false },
  ],
  unitConversions: [
    { code: '1', categoryCode: 'mass', fromCode: 'kg', toCode: 'gram', value: '1000' },
    { code: '2', categoryCode: 'mass', fromCode: 'ton', toCode: 'kg', value: '1000' },
  ],
};

test('Item CSV suggests missing factors from the catalog and retains explicit overrides', () => {
  const data = 'code,name,group,unit,purchaseUom,salesUom,wholeUnit,uom1,factor1\n' +
    'A,,feed,kg,Gram,,0,جرام,\nB,,other,Gram,kg,,0,kg\nC,,feed,kg,,جرام,0,Gram,0.002';
  const [a, b, c] = parseItemImport(data, groups, tr, catalog).map((row) => row.value);
  assert.deepEqual(a.uoms, [{ unit: 'جرام', factor: '0.001' }]);
  assert.equal(a.purchaseUom, 'جرام');
  assert.deepEqual(b.uoms, [{ unit: 'kg', factor: '1000' }]);
  assert.deepEqual(c.uoms, [{ unit: 'Gram', factor: '0.002' }]);
  assert.equal(c.salesUom, 'Gram');
  const [{ value }] = parseItemImport('D,,other,kg,Gram,جرام,0', groups, tr, catalog);
  assert.equal(value.purchaseUom, 'جرام');
  assert.equal(value.salesUom, 'جرام');
  assert.deepEqual(value.uoms, []);
});

test('Catalog lookups never repair invalid numbers, duplicate units or unavailable conversions', () => {
  for (const pair of ['Gram,0', 'Gram,bad', 'Gram,,جرام,2', 'Ton,', 'Ton,1000', 'Bag', 'kg,', 'Gram,,']) {
    assert.throws(() => parseItemImport('A,,feed,kg,,,0,' + pair, groups, tr, catalog), /1/, pair);
  }
  assert.throws(() => parseItemImport('A,,feed,kg,Ton,,0', groups, tr, catalog), /1/);
  assert.throws(() => parseItemImport('A,,other,Ton', groups, tr, catalog), /1/);
  assert.throws(() => parseItemImport('code,name,group,unit,purchaseUom,salesUom,wholeUnit,uom1', groups, tr, catalog));
});

test('Item CSV retains nine decimal places up to a billion and ignores reference values', () => {
  const data = structuredClone(catalog);
  data.unitConversions[0].value = '1000000000';
  const line = 'A,,other,Gram,,,0,kg,';
  const read = (value) => parseItemImport(line + value, groups, tr, data)[0].value.uoms[0].factor;
  assert.equal(read(''), '1000000000');
  assert.equal(read('999999999.999999999'), '999999999.999999999');
  assert.throws(() => read('1000000000.000000001'), /1/);
  data.unitConversions[0].referenceOnly = true;
  assert.throws(() => read(''), /1/);
});

test('Item CSV keeps formulas dynamic and rejects numeric overrides in both directions', () => {
  const units = unitCatalog([{ code: 'UOM-old', categoryCode: 'temperature', name: 'Kelvin' }], []);
  unitCategoryCatalog([], units);
  const data = { units, unitConversions: unitConversions([], units) };
  const read = (source) => parseItemImport(source, groups, tr, data)[0].value;
  const item = read('T,,other,Celsius,Fahrenheit,Kelvin,0,درجة فهرنهايت,,Kelvin,');
  assert.deepEqual(item.uoms, [{ unit: 'درجة فهرنهايت', factor: '' }, { unit: 'Kelvin', factor: '' }]);
  assert.equal(item.purchaseUom, 'درجة فهرنهايت');
  assert.equal(item.salesUom, 'Kelvin');
  const saved = { ...item, uoms: [
    { unit: 'درجة فهرنهايت', formula: 'fahrenheit:celsius' }, { unit: 'Kelvin', factor: '274.15' },
  ] };
  const cells = itemUnitSheet([saved], tr, data).cells(saved);
  assert.deepEqual(cells, ['درجة فهرنهايت', 'Kelvin', 0, 'درجة فهرنهايت', '', 'Kelvin', '']);
  assert.deepEqual(read([item.code, item.name, item.group, item.unit, ...cells].join(',')), item);
  assert.equal(read('F,,other,Fahrenheit,Kelvin,,0').purchaseUom, 'Kelvin');
  assert.deepEqual(read('H,,other,Hertz,,,0,Wavelength In Kilometres').uoms,
    [{ unit: 'Wavelength In Kilometres', factor: '' }]);
  for (const pair of ['Celsius,,,0,Fahrenheit,33.8', 'Kelvin,,,0,Celsius,274.15',
    'Hertz,,,0,Wavelength In Kilometres,1', 'Wavelength In Kilometres,,,0,Kilohertz,2']) {
    assert.throws(() => read('X,,other,' + pair), /فارغًا في الصف 1/);
  }
  units.find((unit) => unit.code === 'fahrenheit').enabled = false;
  assert.throws(() => read('T,,other,Celsius,,,0,Fahrenheit,'), /1/);
  assert.throws(() => read('T,,other,Celsius,Fahrenheit,,0'), /1/);
});

test('Item CSV reads the UTF-8 template, escaped quotes, commas and embedded line breaks', () => {
  const source =
    '\ufeff"code","name","group","unit"\r\n"01","Feed, ""A""","feed","kg"\r\n\r\n' +
    '"02","First\nSecond","مواد أخرى","قطعة"\r\n';
  const rows = parse(source);
  assert.deepEqual(
    rows.map(({ value }) => value),
    [
      { code: '01', name: 'Feed, "A"', group: 'feed', unit: 'kg' },
      { code: '02', name: 'First\nSecond', group: 'other', unit: 'قطعة' },
    ],
  );
  assert.deepEqual(parse(source.slice(rows[1].start)), [{ start: 0, value: rows[1].value }]);
});

test('A pasted sheet accepts translated headings, an optional name and no final newline', () => {
  const data = 'الرمز\tالاسم\tالمجموعة\tالوحدة\nP01\t\tتعبئة\tطبق\nP02\tأ, ب\tPACKING\tطبق';
  assert.deepEqual(
    parse(data).map(({ value }) => value.name),
    ['P01', 'أ, ب'],
  );
  assert.equal(parse('M;Medicine;medicine;ml')[0].value.group, 'medicine');
  assert.deepEqual(parse('code,name,group,unit\n\n'), []);
});

test('A custom item group can be imported by its name or stable code', () => {
  const code = 'IG-0123456789ABCDEF';
  const rows = parseItemImport('A,,مستلزمات,kg\nB,,ig-0123456789abcdef,kg', { ...groups, [code]: 'مستلزمات' }, tr);
  assert.deepEqual(rows.map(({ value }) => value.group), [code, code]);
});

test('The download template imports the alternate feed units and their defaults', () => {
  const { headings, sample } = itemImportTemplate(groups, tr);
  assert.deepEqual(headings, [
    'code', 'name', 'group', 'unit', 'purchaseUom', 'salesUom', 'wholeUnit', 'uom1', 'factor1', 'uom2', 'factor2',
  ]);
  const source = '\ufeff' + [headings, sample].map((row) => row.map((s) => `"${s}"`).join(',')).join('\r\n');
  const [{ value }] = parse(source);
  assert.deepEqual(value, {
    code: 'FEED-01', name: groups.feed, group: 'feed', unit: 'كجم',
    purchaseUom: 'كيس علف 20 كجم', salesUom: '', wholeUnit: false,
    uoms: [{ unit: 'كيس علف 20 كجم', factor: '20' }, { unit: 'جرام', factor: '0.001' }],
  });
});

test('Unit sheet uses translated headings, preserves precision and pads shorter rows for import', () => {
  const eggs = parse('E,,other,حبة,كرتون,طبق,1,طبق,30,كرتون,360')[0].value;
  assert.equal(eggs.wholeUnit, true);
  assert.equal(eggs.purchaseUom, 'كرتون');
  assert.equal(eggs.salesUom, 'طبق');
  const grain = parse('G,,feed,kg,كجم,,0,µg,.000000001')[0].value;
  const sheet = itemUnitSheet([eggs, grain], tr);
  assert.deepEqual(sheet.cells(grain), ['kg', 'kg', 0, 'µg', '0.000000001', '', '']);
  assert.deepEqual(sheet.cells(eggs), ['كرتون', 'طبق', 1, 'طبق', '30', 'كرتون', '360']);
  const data = [
    ['الرمز', 'الاسم', 'المجموعة', 'الوحدة', ...sheet.headings],
    ...[eggs, grain].map((item) => [item.code, item.name, item.group, item.unit, ...sheet.cells(item)]),
  ].map((row) => row.join('\t')).join('\n');
  const rows = parse(data);
  assert.deepEqual(rows.map((row) => row.value), [eggs, grain]);
  assert.deepEqual(parse(data.slice(rows[1].start))[0].value, grain);
});

test('Blank pairs are optional and up to 50 alternate units are accepted', () => {
  const line = 'P,,packing,Box,,,1';
  assert.equal(parse(line + ',,')[0].value.uoms.length, 0);
  const fifty = line + Array.from({ length: 50 }, (_, i) => ',u' + (i + 1) + ',1000000').join('');
  assert.equal(parse(fifty)[0].value.uoms.length, 50);
  assert.throws(() => parse(fifty + ',u51,1'));
});

test('Malformed unit columns and invalid defaults fail preview with their row number', () => {
  const sample = itemImportTemplate(groups, tr).headings.join(',');
  for (const fields of [
    'Bag,kg', 'Bag,kg,yes,Bag,20', 'Bag,kg,,Bag,20', 'Bag,,1,Bag', 'Bag,,1,Bag,', ',,1,,20',
    'other,,0,Bag,20', ',other,0,Bag,20', ',,0,كجم,20', ',,0,Bag,20,bag,30',
    ',,0,Bag,0', ',,0,Bag,-1', ',,0,Bag,1e3', ',,0,Bag,1000000001', ',,0,Bag,0.0000000001',
    ',,0,' + 'x'.repeat(31) + ',20', ',,0,Bag,20,Gram,0.001,Ton,1000',
  ]) assert.throws(() => parse(sample + '\nF,,feed,kg,' + fields), /2/, fields);
  assert.throws(() => parse(sample.replace('factor1', 'factor2')), /1/);
  assert.throws(() => parse(sample + '\nF,,feed,bag,,,0,kg,0.05'), /2/);
});

test('A partial save can resume at any item without importing successful rows again', () => {
  const source = '\ufeffF1,أعلاف,feed,kg\nF2,"B,C",feed,kg\nF3,,feed,kg';
  const rows = parse(source);
  for (const [i, row] of rows.entries()) {
    const rest = parse(source.slice(row.start));
    assert.deepEqual(
      rest.map((r) => r.value),
      rows.slice(i).map((r) => r.value),
    );
  }
});

test('Malformed, ambiguous or repeated item rows fail preview before any requests', () => {
  for (const line of [
    'M1,"unclosed,medicine,ml',
    'M1,"name"mixed,medicine,ml',
    'M1,a"b,medicine,ml',
    'M1,medicine,ml',
    'M1,,medicine,ml,extra',
    'M1,,medicine,',
    ',,medicine,kg',
    'M1,,__proto__,kg',
    'M1,,unknown,kg',
    'M 1,,medicine,ml',
  ])
    assert.throws(() => parse('code,name,group,unit\n' + line), /2/);
  assert.throws(() => parse('M1,one,medicine,ml\nM1,two,medicine,ml'), /M1/);
});
