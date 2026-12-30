import assert from 'node:assert/strict';
import test from 'node:test';
import { createStockUnits, stockConversions, stockThousandths, suggestedRate } from '../public/stock-units.js';

const catalog = () => ({
  units: [
    { code: 'gram', name: 'Gram', aliases: ['جرام'], categoryCode: 'mass', enabled: true },
    { code: 'kg', name: 'kg', categoryCode: 'mass', enabled: true },
    { code: 'ton', name: 'Ton', categoryCode: 'mass', enabled: false },
    { code: 'bag', name: 'Bag', categoryCode: 'packing', enabled: true },
  ],
  unitConversions: [
    { code: '1', categoryCode: 'mass', fromCode: 'kg', toCode: 'gram', value: '1000' },
    { code: '2', categoryCode: 'mass', fromCode: 'ton', toCode: 'kg', value: '1000' },
  ],
  items: [{ code: 'A', unit: 'Translated stock label', unitCode: 'kg', uoms: [{ unit: 'Bag', factor: '20' }] }],
});
const stockClient = (data) => createStockUnits({
  farm: () => data, tr: String, E: String, M: (amount) => (amount / 100).toFixed(2), locale: () => 'en',
});

test('Stock uses the base first, keeps explicit conversions and adds active global alternatives once', () => {
  const data = catalog();
  const [item] = data.items;
  assert.deepEqual(stockConversions(data, item), [
    { unit: item.unit, code: 'kg', factor: '1' },
    { unit: 'Bag', code: 'bag', factor: '20' },
    { unit: 'Gram', code: 'gram', factor: '0.001' },
  ]);
  const stock = stockClient(data);
  const inventory = { code: 'A', qty: 2000 };
  assert.match(stock.equivalents(inventory), /2,000.*Gram/);
  item.uoms.push({ unit: 'جرام', factor: '0.002' });
  const labeled = stock.equivalents(inventory);
  assert.match(labeled, /1,000.*جرام/);
  assert.doesNotMatch(labeled, /Gram|Ton/);
  assert.equal(stockConversions(data, item).length, 3);
});

test('A transaction submits the selected snapshot and rejects a changed or disabled global conversion', () => {
  const data = catalog();
  const stock = stockClient(data);
  const base = { dataset: { code: 'kg', factor: '1' } };
  const alt = { dataset: { code: 'gram', factor: '0.001' } };
  const uom = { value: 'Gram', selectedIndex: 1, options: [base, alt], selectedOptions: [alt] };
  const form = { elements: { uom, namedItem: () => ({ value: 'A' }) } };
  const movement = { qty: '3', uom: 'Gram' };
  stock.prepare(form, movement);
  assert.deepEqual(movement, { qty: '3', uom: 'Gram', expectedFactor: '0.001' });
  data.unitConversions[0].value = '500';
  assert.throws(() => stock.prepare(form, {}), /تغيّرت/);
  assert.equal(movement.expectedFactor, '0.001');
  data.unitConversions[0].value = '1000';
  data.units[0].enabled = false;
  assert.throws(() => stock.prepare(form, {}), /تغيّرت/);
  Object.assign(uom, { value: data.items[0].unit, selectedIndex: 0, selectedOptions: [base] });
  const standard = { uom: uom.value };
  stock.prepare(form, standard);
  assert.deepEqual(standard, { expectedFactor: '1' });
});

test('stock preview keeps exact quantities and rejects sub-gram stock changes', () => {
  assert.equal(stockThousandths('1', '360'), 360000);
  assert.equal(stockThousandths('1250', '0.001'), 1250);
  assert.equal(stockThousandths('.1', '0.001'), null);
  assert.equal(stockThousandths('1000000', '0.000000001'), 1);
  assert.equal(stockThousandths('1', '1000000000'), 1000000000000);
  assert.equal(stockThousandths('1', '999999999.999999999'), null);
  assert.equal(stockThousandths('0.001', '1000000001'), null);
  assert.equal(stockThousandths('1', '0'), null);
});

test('Stock preview uses the exact inverse of a billion and excludes reference rows', () => {
  const data = catalog();
  data.unitConversions[0].value = '1000000000';
  const [item] = data.items;
  assert.equal(stockConversions(data, item).at(-1).factor, '0.000000001');
  const inventory = { code: 'A', qty: 999999999999 };
  const stock = stockClient(data);
  assert.match(stock.equivalents(inventory), /999,999,999,999,000,000.*Gram/);
  data.unitConversions[0].referenceOnly = 'formula';
  assert.doesNotMatch(stock.equivalents(inventory), /Gram/);
});

test('Large catalogs keep item-specific units, purchase defaults and grams visible in inventory', () => {
  const data = catalog();
  for (let i = 1; i <= 5; i++) {
    const code = 'unit' + i;
    data.units.push({ name: 'Unit ' + i, code, categoryCode: 'mass', enabled: true });
    data.unitConversions.push({ code, categoryCode: 'mass', fromCode: code, toCode: 'kg', value: String(i) });
  }
  data.items[0].purchaseUom = 'Unit 5';
  const [visible, extras] = stockClient(data).equivalents({ code: 'A', qty: 2000 }).split('<details>');
  assert.match(visible, /Bag/);
  assert.match(visible, /2,000.*Gram/);
  assert.match(visible, /Unit 5/);
  assert.doesNotMatch(visible, /Unit 1/);
  assert.match(extras, /<summary>.*<\/summary>.*Unit 1.*Unit 4/);
  assert.doesNotMatch(extras, /Gram|Bag|Ton|Unit 5/);
});

test('A stock form previews a large nine-place factor without rounding it to a billion', () => {
  const data = { ...catalog(), inventory: [] };
  const qty = { value: '1', setCustomValidity(message) { this.error = message; } };
  const alt = { dataset: { code: 'bag', factor: '999999999.999999999' } };
  const uom = { value: 'Bag', selectedIndex: 1, selectedOptions: [alt] };
  const panel = {};
  const form = {
    elements: { qty, uom, namedItem: () => ({ value: 'A' }) },
    dataset: { type: 'consume' },
    querySelector: () => panel,
  };
  stockClient(data).input({ name: 'qty', form });
  assert.match(panel.innerHTML, /999,999,999\.999999999/);
  assert.match(qty.error, /ثلاث منازل/);
});

test('A one-billionth change to a large item factor invalidates an open transaction', () => {
  const data = catalog();
  data.items[0].uoms[0].factor = '999999999.999999998';
  const base = { dataset: { code: 'kg', factor: '1' } };
  const alt = { dataset: { code: 'bag', factor: '999999999.999999999' } };
  const uom = { value: 'Bag', selectedIndex: 1, options: [base, alt], selectedOptions: [alt] };
  const form = { elements: { uom, namedItem: () => ({ value: 'A' }) } };
  assert.throws(() => stockClient(data).prepare(form, {}), /تغيّرت/);
});

test('suggested selling rate rounds half up to four places and never proposes a zero price', () => {
  assert.equal(suggestedRate('0.50', '30'), '15');
  assert.equal(suggestedRate('1.2345', '0.5'), '0.6173');
  assert.equal(suggestedRate('0.0001', '0.001'), '');
  assert.equal(suggestedRate('0.0001', '1000000000'), '100000');
  assert.equal(suggestedRate('0.0001', '1000000000.000000001'), '');
  assert.equal(suggestedRate('100000000', '20'), '');
  assert.equal(suggestedRate(undefined, '30'), '');
});

function formulaForm(type, from, to) {
  const categoryCode = from === 'hertz' ? 'frequencyAndWavelength' : 'temperature';
  const formula = from + ':' + to;
  const item = { code: 'A', unit: to, standardRate: '10' };
  const data = {
    units: [to, from].map((code) => ({ code, name: code, categoryCode, enabled: true })),
    unitConversions: [{ code: '1', categoryCode, fromCode: from, toCode: to, formula }],
    items: [item], inventory: [],
  };
  const base = { dataset: { code: to, factor: '1' } };
  const alt = { dataset: { code: from, formula } };
  const uom = { value: from, selectedIndex: 1, options: [base, alt], selectedOptions: [alt] };
  const qty = { value: '', setCustomValidity(message) { this.error = message; } };
  const price = { value: '', setCustomValidity() {}, closest: () => ({ querySelector: () => ({}) }) };
  const panel = {};
  const form = {
    elements: { qty, price, uom, namedItem: () => ({ value: item.code }) },
    dataset: { type }, querySelector: () => panel,
  };
  const stock = stockClient(data);
  function fill(name, value) {
    form.elements[name].value = value;
    stock.input({ form, name });
    return panel.innerHTML;
  }
  return { stock, item, data, form, fill, qty, price, alt };
}

function quickInvoice(type, rows) {
  const { form, data, fill } = formulaForm(type, 'celsius', 'fahrenheit');
  data.professional = [{ kind: type === 'sale' ? 'sales-tax-template' : 'purchase-tax-template',
    code:'T', version:1, date:'2026-01-01', name:'Tax', rows }];
  Object.assign(form.elements, {
    date:{value:'2026-01-01'}, taxRate:{value:'0'},
    taxTemplate:{value:'T', setCustomValidity(message) { this.error = message; }},
  });
  fill('qty', '1');
  return { fill, data, fields:form.elements };
}

test('Quick purchase preview separates supplier deductions from inventory charges and validates the effective date', () => {
  const rows = [
    {chargeType:'On Net Total', account:'113', rate:'15', category:'Total', addDeductTax:'Add'},
    {chargeType:'Actual', account:'513', amount:'10', category:'Valuation and Total'},
    {chargeType:'Actual', account:'406', amount:'2', category:'Total', addDeductTax:'Deduct'},
  ];
  const { fill, fields } = quickInvoice('purchase', rows);
  const preview = fill('price','100');
  assert.match(preview, /إجمالي الفاتورة.*123\.00/);
  assert.match(preview, /أثر الرسوم على المخزون.*10\.00/);
  rows[1].category = 'Valuation';
  assert.match(fill('price','100'), /إجمالي الفاتورة.*113\.00/);
  assert.doesNotMatch(fill('date','2025-12-31'), /إجمالي الفاتورة/);
  assert.ok(fields.taxTemplate.error);
  fill('date','2026-01-01');
  assert.equal(fields.taxTemplate.error, '');
  fill('taxTemplate','');
  assert.match(fill('taxRate','10'), /إجمالي الفاتورة.*110\.00/);
});

test('Quick sale preview extracts inclusive VAT only once and converts the result at the invoice rate', () => {
  const { fill, fields, data } = quickInvoice('sale', [
    {chargeType:'On Net Total', account:'213', rate:'15', includedInPrintRate:true},
  ]);
  fields.taxRate.value = '15';
  assert.match(fill('price','115'), /الضرائب والرسوم.*15\.00.*إجمالي الفاتورة.*115\.00/);
  data.fx = {accounts:[{currency:'KWD',precision:3}],
    rates:[{ref:'K',fxRate:'12.5',currency:'KWD',date:'2026-01-01'}]};
  fields.invoiceRateRef = {value:'',setCustomValidity() {}};
  assert.match(fill('invoiceRateRef','K'), /إجمالي الفاتورة.*115.*KWD.*المقابل بالريال.*1437\.50/);
});

test('Stock submits the current formula and never falls back to a stale fixed multiplier', () => {
  const { stock, data, item, alt, form } = formulaForm('sale', 'celsius', 'fahrenheit');
  const formula = 'celsius:fahrenheit';
  item.uoms = [{ unit: 'celsius', factor: '33.8' }];
  assert.deepEqual(stockConversions(data, item)[1], { unit: 'celsius', code: 'celsius', formula });
  const raw = { qty: '20' };
  stock.prepare(form, raw);
  assert.deepEqual(raw, { product: 'item', qty: '20', uom: 'celsius', expectedFormula: formula });
  assert.match(stock.equivalents({ code: 'A', qty: 68000 }), /20.*celsius/);
  assert.equal(stock.equivalents({ code: 'A', qty: 0 }), '—');
  alt.dataset.formula = 'kelvin:fahrenheit';
  assert.throws(() => stock.prepare(form, {}), /تغيّرت/);
  alt.dataset.formula = formula;
  data.units[1].categoryCode = 'other';
  assert.equal(stockConversions(data, item).length, 1);
  data.units[1].categoryCode = 'temperature';
  data.units[1].enabled = false;
  assert.throws(() => stock.prepare(form, {}), /تغيّرت/);
});

test('Formula sales use the quantity-dependent rate and preserve a manually entered price', () => {
  const { fill, price, qty } = formulaForm('sale', 'celsius', 'fahrenheit');
  const first = fill('qty', '20');
  assert.match(first, /معادلة تحويل الكمية/);
  assert.doesNotMatch(first, /معامل التحويل/);
  assert.match(first, /كمية المخزون.*68.*fahrenheit/);
  assert.match(first, /سعر وحدة المخزون.*10.*إجمالي الفاتورة.*680\.00/);
  assert.equal(price.value, '34');
  assert.match(fill('qty', '40'), /كمية المخزون.*104.*إجمالي الفاتورة.*1040\.00/);
  assert.equal(price.value, '26');
  fill('qty', '0');
  assert(qty.error);
  assert.equal(price.value, '');
  fill('price', '7');
  assert.match(fill('qty', '20'), /إجمالي الفاتورة.*140\.00/);
  assert.equal(price.value, '7');
  assert.equal(qty.error, '');
});

test('Wave previews use the reciprocal equation and hide movements below stock precision', () => {
  const { fill, qty, price } = formulaForm('purchase', 'hertz', 'wavelengthInKilometres');
  fill('price', '15');
  assert.match(fill('qty', '2'), /كمية المخزون.*149,896\.229.*إجمالي الفاتورة.*30\.00/);
  assert.match(fill('qty', '3'), /كمية المخزون.*≈ .*99,930\.819/);
  assert.equal(price.value, '15');
  assert.doesNotMatch(fill('qty', '1000000000'), /إجمالي الفاتورة|كمية المخزون/);
  assert(qty.error);
  const count = formulaForm('adjust', 'fahrenheit', 'celsius');
  count.fill('qty', '31');
  assert(count.qty.error);
  assert.match(count.fill('qty', '32'), /كمية المخزون.*0.*celsius/);
  assert.equal(count.qty.error, '');
});
