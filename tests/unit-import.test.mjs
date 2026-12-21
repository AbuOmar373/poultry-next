import assert from 'node:assert/strict';
import test from 'node:test';
import { exportUnits, parseUnitImport } from '../public/unit-import.js';

const tr = (text, params) => text.replace(/\{(\w+)\}/g, (_, key) => params[key]);
const parse = (source) => parseUnitImport(source, tr);
const defaults = { symbol: '', commonCode: '', category: '', description: '', enabled: true, wholeUnit: false };

test('Units can be pasted by name only, with a localized heading or with empty optional fields', () => {
  assert.deepEqual(parse('\ufeffاسم الوحدة\r\n كيس \r\n\r\nعلبة').map(({ value }) => value), [
    { name: 'كيس', ...defaults },
    { name: 'علبة', ...defaults },
  ]);
  assert.deepEqual(parse('Bag\t\t\t\t\t\t')[0].value, { name: 'Bag', ...defaults });
  assert.deepEqual(parse('name,symbol,commonCode,category,description,enabled,wholeUnit\n'), []);
  assert.deepEqual(parse(''), []);
});

test('CSV recognizes quoted separators, doubled quotes and line breaks and retains leading zeroes', () => {
  const source = '"Crate, ""A""";cr;007;Packing;"First line\nSecond, line";0;1\r\nBox;bx';
  const [crate, box] = parse(source);
  assert.deepEqual(crate.value, {
    name: 'Crate, "A"', symbol: 'cr', commonCode: '007', category: 'Packing',
    description: 'First line\nSecond, line', enabled: false, wholeUnit: true,
  });
  assert.deepEqual(box.value, { name: 'Box', ...defaults, symbol: 'bx' });
});

test('ERPNext unit fields and optional columns work in their own order, including on retry', () => {
  const source = '\ufeffsymbol\tuom_name\tcommon_code\tdescription\tcategory\tenabled\tmust_be_whole_number\n' +
    'm\tMetre\tMTR\t"First\nunit"\tLength\t1\t0\n' +
    'dz\tDozen\tDZN\t12, units\tCount\t0\t1\n' +
    't\tTonne\tTNE';
  const rows = parse(source);
  assert.deepEqual(rows[1].value, {
    name: 'Dozen', symbol: 'dz', category: 'Count', commonCode: 'DZN',
    description: '12, units', wholeUnit: true, enabled: false,
  });
  const remaining = source.slice(0, rows[0].start) + source.slice(rows[1].start);
  assert.deepEqual(parse(remaining).map((row) => row.value), rows.slice(1).map((row) => row.value));
  assert.deepEqual(parse('اسم الوحدة,أعداد صحيحة فقط\nربطة,1')[0].value, {
    name: 'ربطة', ...defaults, wholeUnit: true,
  });
});

test('Export has seven localized columns and round trips through the CSV reader', () => {
  const data = [
    { name: '१२ का डिब्बा', ...defaults, description: 'Carton, "large"', enabled: false, wholeUnit: true },
    { name: 'طن', ...defaults },
  ];
  const csv = (name, headers, rows) => {
    assert.equal(name, 'units');
    assert.deepEqual(headers, ['اسم الوحدة', 'الرمز', 'الرمز المشترك', 'الفئة', 'الوصف', 'مفعّلة', 'أعداد صحيحة فقط']);
    assert.deepEqual(rows.map((row) => row.slice(-2)), [[0, 1], [1, 0]]);
    return '\ufeff' + [headers, ...rows].map((row) =>
      row.map((value) => '"' + String(value).replaceAll('"', '""') + '"').join(','),
    ).join('\r\n');
  };
  const source = exportUnits({ csv, tr }, [data[0], { name: 'طن' }]);
  assert.deepEqual(parse(source).map((row) => row.value), data);
});

test('Unit fields accept their maximum lengths and reject longer values before saving', () => {
  const row = [30, 30, 3, 80, 2000].map((length) => 'x'.repeat(length));
  assert.equal(parse(row.join(','))[0].value.description.length, 2000);
  for (const i of row.keys()) assert.throws(() => parse(row.with(i, row[i] + 'x').join(',')), /1/);
});

test('Malformed quotes, headers, flags, missing names and equivalent names fail preview', () => {
  for (const line of [
    '"bad', 'un"quoted', '"bad"more', 'a\0b', ',s', 'a,,,,,2,1', 'b,,,,,1,true', 'a,,,,,1,0,x',
  ]) assert.throws(() => parse('name,symbol,commonCode,category,description,enabled,wholeUnit\n' + line), /2/);
  for (const header of ['name,symbol,symbol', 'name,unknown', 'symbol,description', 'name,__proto__', 'symbol,name,bad'])
    assert.throws(() => parse(header + '\nBox,b'), /1/);
  assert.throws(() => parse('name\nBag,g'), /2/);
  assert.throws(() => parse('Box A\n  box   a '), /box/);
  assert.throws(() => parse('Café\nCafe\u0301'), /Cafe/);
});
