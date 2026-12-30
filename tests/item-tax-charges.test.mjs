import test from 'node:test';
import assert from 'node:assert/strict';
import { priceLines } from '../public/invoice-lines.js';
import { calculateSalesCharges } from '../public/sales-charges.js';

const net = rate => ({chargeType:'On Net Total',rate});
const actual = amount => ({chargeType:'Actual',amount});
const quantity = rate => ({chargeType:'On Item Quantity',rate});
const amount = (rowId, rate) => ({chargeType:'On Previous Row Amount',rowId,rate});
const total = (rowId, rate) => ({chargeType:'On Previous Row Total',rowId,rate});
const included = row => ({...row,includedInPrintRate:true});
const exempt = row => ({...row,notApplicable:true});
const sale = (value, rows, qty = '1') => ({
  net:value,qty,vat:0,template:{kind:'sales-tax-template',code:'T',rows},
});
const purchase = (value, rows, qty) => ({
  ...sale(value,rows,qty),template:{kind:'purchase-tax-template',code:'T',rows},
});

test('يُستخرج الصافي بنسب كل صنف ويُوزّع الشحن مرة واحدة على البنود الخاضعة له', () => {
  const rows = (rate, freight) => [included(net(rate)),freight,amount(1,10),total(2,10)];
  const items = [
    sale(11500,rows(15,exempt(actual(9)))),
    sale(10500,rows(5,actual(9))),
    sale(10000,rows(0,{...actual(9),rate:0})),
    sale(10000,[exempt(included(net(15))),actual(9),amount(1,10),exempt(total(2,10))]),
  ];
  const quote = priceLines(items,2,1_000_000);
  assert.deepEqual(quote.lines.map(line=>line.net),[10000,10000,10000,10000]);
  assert.deepEqual(quote.lines.map(line=>line.charges),[
    [1500,0,150,1150],[500,300,50,1080],[0,300,0,1030],[0,300,0,0],
  ]);
  assert.deepEqual([quote.net,quote.tax,quote.total],[40000,6360,46360]);
  const reversed = priceLines(items.toReversed(),2,1_000_000);
  assert.deepEqual(reversed.lines.toReversed(),quote.lines);
});

test('النسبة الصفرية تبقي وعاء الرسم وتستبعد علامة عدم الانطباق وعاء كل صف على حدة', () => {
  const rows = [net(0),actual(1),actual(1),amount(2,10),total(3,10)];
  const variants = [
    rows,
    rows.map((row,i)=>[0,1,4].includes(i) ? exempt(row) : row),
    rows.map((row,i)=>[2,3].includes(i) ? exempt(row) : row),
  ];
  const items = [{net:100},{net:200},{net:300}];
  const quote = calculateSalesCharges(rows,items,2,variants);
  assert.deepEqual(quote.items.map(line=>line.charges),[
    [0,25,33,3,16],[0,0,67,0,0],[0,75,0,0,37],
  ]);
  assert.deepEqual(quote.charges.map(row=>row.net),[400,400,300,25,533]);
  assert.equal(quote.total,856);
});

test('يذهب الرسم الثابت لآخر بند ينطبق عليه عند غياب الصافي ولآخر بند إذا استُثنيت جميع البنود', () => {
  const fee = actual('0.05');
  const quote = priceLines([sale(0,[fee]),sale(0,[fee]),sale(200,[exempt(fee)])],2,1_000_000);
  assert.deepEqual(quote.lines.map(line=>line.tax),[0,5,0]);
  const all = priceLines([sale(500,[exempt(fee)]),sale(500,[exempt(fee)])],2,1_000_000);
  assert.deepEqual(all.lines.map(line=>line.tax),[0,5]);
  assert.equal(all.total,1005);
});

test('يشمل سعر كل بند رسم الكمية والصفوف التابعة له بنسب الأصناف بعملة ثلاثية', () => {
  const rows = (fee, onFee, vat, onTotal) => [fee,amount(1,onFee),net(vat),total(3,onTotal)].map(included);
  const quote = priceLines([
    sale(120120,rows(quantity(2),10,10,5),'2'),
    sale(119460,rows(quantity(1),20,5,10),'3'),
    sale(110000,rows(exempt(quantity(2)),10,0,10),'2'),
  ],3,1_000_000,3);
  assert.deepEqual(quote.lines.map(line=>line.charges),[
    [4000,400,10000,5720],[3000,600,5000,10860],[0,0,0,10000],
  ]);
  assert.deepEqual(quote.lines.map(line=>line.net),[100000,100000,100000]);
  assert.equal(quote.total,349580);
});

test('يقتصر تقريب الصافي الشامل على النسب المتطابقة ويتراكم تقريب الضريبة الخارجية بحسب الصف', () => {
  const variants = [included(net(15)),included(net(5)),exempt(included(net(15))),included(net(0))];
  const lines = Array.from({length:10},()=>variants.map(row=>sale(4,[row]))).flat();
  const mixed = priceLines(lines,2,1_000_000);
  for (const j of variants.keys()) {
    const matches = (_,i)=>i%variants.length===j;
    const standalone = priceLines(lines.filter(matches),2,1_000_000);
    assert.deepEqual(mixed.lines.filter(matches),standalone.lines);
  }
  const external = priceLines([sale(1,[net(30)]),sale(1,[exempt(net(50))]),sale(1,[net(25)])],2,1_000_000);
  assert.deepEqual(external.lines.map(line=>line.tax),[0,0,1]);
});

test('تحافظ المشتريات الأجنبية على فصل تقييم المخزون عن الخصم وذمة المورد حسب الصنف', () => {
  const discount = rate => ({...net(rate),addDeductTax:'Deduct'});
  const freight = {...actual(6),category:'Valuation and Total'};
  const duty = rate => ({...net(rate),category:'Valuation'});
  const items = [
    purchase(11500,[included(net(15)),discount(5),freight,duty(2)]),
    purchase(10500,[included(net(5)),discount(10),exempt(freight),exempt(duty(2))]),
    purchase(20000,[exempt(included(net(15))),exempt(discount(5)),freight,duty(3)]),
  ];
  const quote = priceLines(items,2,3_750_000);
  assert.deepEqual(quote.lines.map(line=>line.charges),[
    [1500,500,200,200],[500,1000,0,0],[0,0,400,600],
  ]);
  assert.deepEqual(quote.lines.map(line=>line.bookCharges),[
    [5625,1875,750,750],[1875,3750,0,0],[0,0,1500,2250],
  ]);
  assert.deepEqual(quote.lines.map(line=>line.bookValuation),[1500,0,3750]);
  assert.deepEqual([quote.net,quote.tax,quote.valuation,quote.total],[40000,1100,1400,41100]);
  assert.deepEqual([quote.bookNet,quote.bookTax,quote.bookValuation],[150000,4125,5250]);
});

test('لا يسمح تخصيص نسب الأصناف بتبديل نوع الرسم أو حسابه أو مبلغه الثابت ضمن القالب', () => {
  const base = sale(100,[net(15),actual('0.01')]);
  for (const rows of [
    [net(5)], [net(5),actual('0.02')], [net(5),quantity('0.01')],
    [{...net(5),account:'999'},actual('0.01')], [{...net(5),notApplicable:'0'},actual('0.01')],
    [included(net(5)),actual('0.01')], [net(-1),actual('0.01')],
  ]) assert.equal(priceLines([base,sale(100,rows)],2,1_000_000),null);
});
