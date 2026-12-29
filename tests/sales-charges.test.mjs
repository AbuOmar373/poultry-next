import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateSalesCharges, validateSalesCharges } from '../public/sales-charges.js';

const actual = amount => ({ chargeType:'Actual', amount });
const net = rate => ({ chargeType:'On Net Total', rate });
const quantity = rate => ({ chargeType:'On Item Quantity', rate });
const amount = (rowId, rate) => ({ chargeType:'On Previous Row Amount', rowId, rate });
const total = (rowId, rate) => ({ chargeType:'On Previous Row Total', rowId, rate });
const included = row => ({ ...row, includedInPrintRate:true });

test('طرق احتساب ضرائب المبيعات الخمس وتوزيع المبلغ الثابت على صافي البنود', () => {
  const rows = [actual('3.000'), net('5'), amount(2, '10'), total(1, '2'), quantity('0.5')];
  const items = [{ net:10000, qty:'1.5' }, { net:20000, qty:'3' }];
  assert.deepEqual(calculateSalesCharges(rows, items), {
    net:30000, tax:2781, total:32781,
    charges:[
      { net:30000, amount:300, total:30300 },
      { net:30000, amount:1500, total:31800 },
      { net:1500, amount:150, total:31950 },
      { net:30300, amount:606, total:32556 },
      { net:0, amount:225, total:32781 },
    ],
    items:[
      { net:10000, tax:927, total:10927, charges:[100, 500, 50, 202, 75] },
      { net:20000, tax:1854, total:21854, charges:[200, 1000, 100, 404, 150] },
    ],
  });
});

test('استخراج الرسوم المشمولة في السعر بعملة ثلاثية وإضافة الضريبة الخارجية إلى صافي البند', () => {
  const rows = [included(quantity('2.5')), included(amount(1, '10')), included(net('6')),
    included(total(3, '5')), { ...net('15'), includedInPaidAmount:true }];
  const quote = calculateSalesCharges(rows, [{ net:117075, qty:'2' }], 3);
  assert.deepEqual(quote.items, [{ net:100000, tax:32075, total:132075, charges:[5000, 500, 6000, 5575, 15000] }]);
  assert.equal(quote.charges[3].total, 117075);
  assert.equal(quote.total, 132075);
});

test('يبقى أساس الضريبة التابعة دقيقًا حتى التقريب النهائي ويُحمّل آخر بند مجاني الرسم الثابت', () => {
  const quote = calculateSalesCharges([net('1'), amount(1, '50')], [{ net:50 }]);
  assert.deepEqual(quote.items[0].charges, [1, 0]);
  const fixed = calculateSalesCharges([actual('0.01')], [{ net:0 }, { net:0 }]);
  assert.deepEqual(fixed.items.map(line => line.tax), [0, 1]);
  const large = calculateSalesCharges([net('0.000001')], [{ net:8_000_000_050_000_000 }]);
  assert.equal(large.tax, 80_000_001);
});

test('تتطابق مجاميع البنود وصفوف الرسوم مع الفاتورة حتى عند تكرار فروق التقريب', () => {
  for (const precision of [0, 1, 2, 3]) {
    const rows = [included(net('12.345678')), included(net('3')), included(amount(1, '7.5')),
      included(total(3, '15')), actual('1'), net('5')];
    const items = Array.from({ length:50 }, (_, i) => ({ net:i % 7 }));
    const quote = calculateSalesCharges(rows, items, precision);
    const sum = fn => quote.items.reduce((acc, line) => acc + fn(line), 0);
    assert.equal(sum(line => line.net), quote.net);
    assert.equal(sum(line => line.tax), quote.tax);
    assert.equal(sum(line => line.total), quote.total);
    assert.equal(quote.charges[4].amount, 10 ** precision);
    for (const [i, charge] of quote.charges.entries()) {
      assert.equal(sum(line => line.charges[i]), charge.amount);
    }
    for (const [i, line] of quote.items.entries()) {
      assert(line.charges.every(value => value >= 0));
      assert.equal(line.net + line.charges.slice(0, 4).reduce((a, b) => a + b, 0), items[i].net);
      assert.equal(line.total, line.net + line.tax);
    }
  }
});

test('التحقق من مرجع الصف وتسلسل شمول السعر والمبلغ المدفوع ودقّة الأرقام', () => {
  for (const rows of [
    [amount(1, '5')], [net('5'), total(2, '1')], [net('5'), total(0, '1')],
    [net('1'), { ...quantity('2'), rowId:1 }], [included(actual('1'))],
    [net('1'), included(amount(1, '1'))], [net('1'), included(net('2')), included(total(2, '10'))],
    [{ ...actual('1'), includedInPaidAmount:true }], [included(net('2')), { ...amount(1, '1'), includedInPaidAmount:true }],
    [actual('1.231')], [net('0.0000001')], [quantity('-1')], [net('1e2')], [net('')], [{}],
  ]) assert.throws(() => validateSalesCharges(rows, 2), RangeError, JSON.stringify(rows));
  validateSalesCharges([net('1'), included(net('2')), included(amount(2, '10'))]);
  assert.throws(() => calculateSalesCharges([included(quantity('1'))], [{ net:99, qty:'1' }]), RangeError);
  assert.throws(() => calculateSalesCharges([net('1')], [{ net:Number.MAX_SAFE_INTEGER }]), RangeError);
  assert.throws(() => calculateSalesCharges([], [{ net:0.1 }]), RangeError);
});
