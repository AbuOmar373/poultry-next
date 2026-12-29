import assert from 'node:assert/strict';
import test from 'node:test';
import { baseCurrencies, currencyPrecision } from '../public/base-currency.js';
import { chequeWords } from '../public/cheque-words.js';

test('تفقيط الشيك السعودي يميز إفراد الريال والهللة وتثنيتهما وجمعهما ومضاعفات الألف', () => {
  for (const [minor,words] of [
    [0,'صفر ريال سعودي'],
    [101,'ريال سعودي واحد وهللة واحدة'],
    [202,'ريالان سعوديان وهللتان'],
    [303,'ثلاثة ريالات سعودية وثلاث هللات'],
    [1111,'أحد عشر ريالًا سعوديًا وإحدى عشرة هللة'],
    [1212,'اثنا عشر ريالًا سعوديًا واثنتا عشرة هللة'],
    [2121,'واحد وعشرون ريالًا سعوديًا وإحدى وعشرون هللة'],
    [20000,'مائتا ريال سعودي'],
    [200000,'ألفا ريال سعودي'],
    [200318,'ألفان وثلاثة ريالات سعودية وثماني عشرة هللة'],
    [1200000,'اثنا عشر ألف ريال سعودي'],
    [100000000,'مليون ريال سعودي'],
  ]) assert.equal(chequeWords(minor,'SAR',2),words+' فقط لا غير');
});

test('عملة الدفع تحدد الفلس والدرهم والبيسة حتى إذا كانت قيمة الشيك أقل من وحدة واحدة', () => {
  assert.equal(chequeWords(2939,'KWD',3),'ديناران كويتيان وتسعمائة وتسعة وثلاثون فلسًا فقط لا غير');
  assert.equal(chequeWords(1,'BHD',3),'صفر دينار بحريني وفلس واحد فقط لا غير');
  assert.equal(chequeWords(2,'OMR',3),'صفر ريال عماني وبيستان فقط لا غير');
  assert.equal(chequeWords(104,'QAR',2),'ريال قطري واحد وأربعة دراهم فقط لا غير');
  assert.equal(chequeWords(112,'AED',2),'درهم إماراتي واحد واثنا عشر فلسًا فقط لا غير');
  assert.equal(chequeWords(370,'JPY',0),'ثلاثمائة وسبعون ينًا يابانيًا فقط لا غير');
});

test('الإنجليزية والهندية تعرضان الصافي مع وحدة الكسر ومجموعات العدد المناسبة', () => {
  assert.equal(chequeWords(2939,'KWD',3,'en'),'Two Kuwaiti dinars and nine hundred and thirty-nine fils only');
  assert.equal(chequeWords(100,'USD',2,'en'),'One US dollar only');
  assert.equal(chequeWords(202,'GBP',2,'en'),'Two pounds sterling and two pence only');
  assert.equal(chequeWords(101,'INR',2,'hi'),'एक भारतीय रुपया और एक पैसा मात्र');
  assert.equal(chequeWords(1234567899,'INR',2,'hi'),
    'एक करोड़ तेईस लाख पैंतालीस हज़ार छह सौ अठहत्तर भारतीय रुपये और निन्यानवे पैसे मात्र');
});

test('محافظ العملات ذات الدقة المخصصة تحافظ على كامل الكسر ولا تخمن وحدة صغرى', () => {
  assert.equal(chequeWords(11,'USD',1,'en'),'One US dollar and ten cents only');
  assert.equal(chequeWords(1,'KWD',2,'en'),'Zero Kuwaiti dinars and ten fils only');
  assert.equal(chequeWords(1001,'USD',3,'en'),'One US dollar and one over one thousand only');
  assert.equal(chequeWords(1001,'ZZZ',3),'واحد ZZZ وواحد من ألف فقط لا غير');
  assert.equal(chequeWords(12,'ZZZ',1,'hi'),'एक ZZZ और दो बटा दस मात्र');
  assert.equal(chequeWords(152,'ZZZ',2,'en'),'One ZZZ and fifty-two over one hundred only');
});

test('تفقيط جميع العملات الأساسية والمدى الصحيح حتى آخر منزلة دون تقريب', () => {
  for (const lang of ['ar','en','hi']) {
    for (const currency of baseCurrencies) {
      const words=chequeWords(Number.MAX_SAFE_INTEGER,currency,currencyPrecision(currency),lang);
      assert(words && !/undefined|NaN|Infinity|\d/.test(words));
    }
    assert.notEqual(chequeWords(Number.MAX_SAFE_INTEGER,'KWD',3,lang),
      chequeWords(Number.MAX_SAFE_INTEGER-1,'KWD',3,lang));
  }
  for (const input of [[-1,'SAR',2],['100','SAR',2],[Number.MAX_SAFE_INTEGER+1,'SAR',2],
    [1.5,'USD',2],[100,'KWD',4],[10,'<X>',1]]) assert.equal(chequeWords(...input),'');
});
