import assert from 'node:assert/strict';
import test from 'node:test';
import { installNumberInput, numericText } from '../app/_client/number-input.js';
import { latinDigits } from '../public/digits.js';

test('توحيد الأرقام يحافظ على الأصفار والدقة وإشارة السالب والفاصلة العشرية', () => {
  assert.equal(latinDigits('٠١٢٣٤٥٦٧٨٩'), '0123456789');
  assert.equal(latinDigits('۰۱۲۳۴۵۶۷۸۹'), '0123456789');
  assert.equal(latinDigits('०१२३४५६७८९'), '0123456789');
  assert.equal(numericText('؜−١٬٢٣٤٬٥٦٧٫٠٠١۰'), '-1234567.0010');
  assert.equal(numericText('٠٫'), '0.');
  assert.equal(numericText('١٢٬٣٤'), '12٬34');
  assert.equal(numericText('12345678901234567890.000001'), '12345678901234567890.000001');
});

test('تطبيع حقول الأرقام النصية قبل الحساب دون تغيير كلمات المرور والبحث والنصوص', () => {
  const input = new EventTarget();
  const controller = new AbortController();
  installNumberInput(input, controller.signal);
  Object.assign(input, {
    tagName: 'INPUT', type: 'text', matches: () => false,
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
  });
  const enter = (value, name, inputMode = '', type = 'text') => {
    Object.assign(input, { value, type, inputMode, name, selectionStart: 2, selectionEnd: 2 });
    input.dispatchEvent(new Event('input'));
    return input.value;
  };
  assert.equal(enter('٠٠١٢٣٤٥٦', 'code', 'numeric'), '00123456');
  assert.equal(input.selectionStart, 2);
  assert.equal(enter('٢٫٥٠', 'fee', 'decimal'), '2.50');
  assert.equal(enter('+٩٦٦ ٠٥', 'phone', 'tel'), '+966 05');
  assert.equal(enter('SA٠٠۱۲', 'iban'), 'SA0012');
  assert.equal(enter('٣٠، ٦٠', 'arRanges'), '30، 60');
  assert.equal(enter('١٢٣', 'password', 'numeric', 'password'), '١٢٣');
  assert.equal(enter('F٠١', 'search'), 'F٠١');
  assert.equal(enter('عنبر ٢', 'name'), 'عنبر ٢');
  controller.abort();
  assert.equal(enter('٥', 'code', 'numeric'), '٥');
});
