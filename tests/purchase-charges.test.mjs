import test from 'node:test';
import assert from 'node:assert/strict';
import { calculatePurchaseCharges, validatePurchaseCharges } from '../public/purchase-charges.js';
import { priceLines } from '../public/invoice-lines.js';

const stock = 'Valuation', both = 'Valuation and Total';
const actual = (amount, category = 'Total') => ({chargeType:'Actual',amount,category});
const net = (rate, category = 'Total') => ({chargeType:'On Net Total',rate,category});
const quantity = (rate, category = 'Total') => ({chargeType:'On Item Quantity',rate,category});
const amount = (rowId, rate) => ({chargeType:'On Previous Row Amount',rowId,rate});
const total = (rowId, rate) => ({chargeType:'On Previous Row Total',rowId,rate});
const deduct = row => ({...row,addDeductTax:'Deduct'});
const included = row => ({...row,includedInPrintRate:true});
const priced = (rows, items, precision = 2, rate = 1_000_000, bookPrecision = 2) => priceLines(
  items.map(item=>({...item,vat:0,template:{kind:'purchase-tax-template',code:'T',rows}})),
  precision,rate,bookPrecision,
);

test('مبلغ البند السابق يحتفظ بقيمته ويحسب الإجمالي السابق أثر الخصم دون رسوم التقييم فقط', () => {
  const rows = [actual('10',stock),actual('4',both),net('15'),deduct(net('5')),
    amount(1,'10'),total(4,'10'),amount(4,'20')];
  const quote = calculatePurchaseCharges(rows,[{net:10000}]);
  assert.deepEqual(quote.charges.map(r=>[r.amount,r.total]), [
    [1000,10000],[400,10400],[1500,11900],[500,11400],[100,11500],[1140,12640],[100,12740],
  ]);
  assert.deepEqual([quote.net,quote.tax,quote.total,quote.valuation],[10000,2740,12740,1400]);
  assert.equal(quote.items[0].valuation,1400);
});

test('استخراج ضرائب السعر الشامل مع خصم ورسم للكمية ثم نسبة من الإجمالي', () => {
  const rows = [net('15'),deduct(net('5')),quantity('1',both),total(3,'10')].map(included);
  const quote = calculatePurchaseCharges(rows,[{net:12320,qty:'2'}]);
  assert.deepEqual(quote.items,[{
    net:10000,tax:2320,total:12320,valuation:200,charges:[1500,500,200,1120],
  }]);
  const cancelled = calculatePurchaseCharges([included(net('15')),included(deduct(net('15')))],[{net:10000}]);
  assert.deepEqual(cancelled.items[0].charges,[1500,1500]);
  assert.equal(cancelled.tax,0);
  const discount = calculatePurchaseCharges([included(deduct(net('10',both)))],[{net:9000}]);
  assert.deepEqual(discount.items,[{net:10000,tax:-1000,total:9000,valuation:-1000,charges:[1000]}]);
});

test('يمكن تخصيص كامل الشحن للمخزون أو توزيع حصته على المواد والخدمات دون تغيير ذمة المورد', () => {
  const items = [{net:10000},{net:10000,isStockItem:false},{net:10000}];
  const freight = actual('30',both);
  const full = calculatePurchaseCharges([freight],items);
  const partial = calculatePurchaseCharges([{...freight,allocateFullAmountToStockItems:false}],items);
  assert.deepEqual(full.items.map(line=>line.valuation),[1500,0,1500]);
  assert.deepEqual(partial.items.map(line=>line.valuation),[1000,0,1000]);
  assert.equal(full.total,33000);
  assert.equal(full.total,partial.total);
  const mixed = priced([freight,{...actual('15',stock),allocateFullAmountToStockItems:false}],items);
  assert.deepEqual(mixed.lines.map(line=>line.bookValuation),[2000,0,2000]);
  assert.equal(mixed.bookValuation,4000);
  assert.equal(mixed.bookTax,3000);
  const free = calculatePurchaseCharges([actual('3',stock)],[{net:0,qty:'2'},{net:0,qty:'1'}]);
  assert.deepEqual(free.items.map(line=>line.valuation),[200,100]);
});

test('الاحتساب التراكمي لرسوم الشراء بعملتين يفصل التقييم عن ذمة المورد حتى آخر هللة', () => {
  const rows = [net('15'),deduct(net('2')),actual('0.555',both),actual('0.333',stock)];
  const quote = priced(rows,[{net:10000},{net:20000}],3,12_500_000);
  assert.deepEqual(quote.lines.map(l=>l.charges),[[1500,200,185,111],[3000,400,370,222]]);
  assert.deepEqual(quote.lines.map(l=>l.bookCharges),[[1875,250,231,139],[3750,500,463,277]]);
  assert.deepEqual([quote.net,quote.tax,quote.valuation],[30000,4455,888]);
  assert.deepEqual([quote.bookNet,quote.bookTax,quote.bookValuation],[37500,5569,1110]);
  const discount = priced([deduct(net('15',both))],[{net:1234},{net:2345}],3,12_500_000);
  assert.deepEqual([discount.tax,discount.bookTax,discount.bookValuation],[-537,-671,-671]);
  assert.deepEqual(discount.lines.map(l=>l.bookCharges),[[231],[440]]);
});

test('لا ينحاز التقريب لحساب الشحن عند تكرار الضريبة على بنود فاتورة أجنبية', () => {
  const items = Array.from({length:4},()=>({net:100}));
  // Four USD 1.00 lines at 3.75. VAT is SAR 2.25 and freight is SAR 0.15.
  const quote = priced([net(15),actual('0.04',both)],items,2,3_750_000);
  const sum = (q,j)=>q.lines.reduce((n,line)=>n+line.bookCharges[j],0);
  assert.deepEqual([sum(quote,0),sum(quote,1),quote.bookTax,quote.bookValuation],[225,15,240,15]);
  for (const line of quote.lines) {
    assert.equal(line.bookTax,60);
    assert.equal(line.bookTax,line.bookCharges[0]+line.bookCharges[1]);
  }
  const landed = priced([actual('0.04',stock),actual('0.12',stock)],items,2,3_750_000);
  assert.deepEqual([sum(landed,0),sum(landed,1),landed.bookTax,landed.bookValuation],[15,45,0,60]);
  const discount = priced([net(5),deduct(net(15))],items,2,3_750_000);
  assert.deepEqual([sum(discount,0),sum(discount,1),discount.bookTax],[75,225,-150]);
  for (const line of discount.lines) {
    assert(line.bookCharges.every(n=>n>=0));
    assert.equal(line.bookTax,line.bookCharges[0]-line.bookCharges[1]);
  }
});

test('يتوازن فرق التحويل بين القوالب المتداخلة وتبقى البنود السابقة بلا تعديل', () => {
  const row = code=>({net:100,vat:0,template:{kind:'purchase-tax-template',code,rows:[net(1),net(0)]}});
  const repeated = Array.from({length:4},()=>[row('A'),row('B')]).flat();
  const result = priceLines(repeated,2,500_000);
  assert.equal(result.bookTax,4);
  for (const parity of [0,1]) {
    const lines = result.lines.filter((_,i)=>i%2===parity);
    assert.equal(lines.reduce((n,l)=>n+l.bookCharges[0],0),2);
    assert(lines.every(l=>l.bookCharges[1]===0 && l.bookCharges[0]===l.bookTax));
  }
  const legacy = Array.from({length:4},()=>[row('A'),{net:100,vat:100}]).flat();
  const fallback = priceLines(legacy,2,500_000);
  assert.deepEqual(fallback.lines.map(l=>l.bookTax),[1,0,1,0,1,0,1,0]);
  assert.equal(fallback.bookTax,4);
  assert(fallback.lines.filter((_,i)=>i%2===1).every(l=>!l.bookCharges));
});

test('تحافظ الكسور المشمولة المتعاكسة على السعر الظاهر لكل بند ولا تغيّر سلوك بنود المبيعات', () => {
  const items = Array.from({length:40},(_,i)=>({net:(i+1)%4}));
  const rows = [net(0),deduct(net(4)),net(9),deduct(net(1))].map(included);
  const quote = calculatePurchaseCharges(rows,items);
  assert.deepEqual(quote.charges.map(r=>r.amount),[0,2,5,1]);
  assert.equal(quote.total,60);
  for (const [i,line] of quote.items.entries()) {
    assert.equal(line.total,items[i].net);
    assert(line.charges.every(n=>n>=0));
  }
  const prices = priceLines([
    {net:10000,vat:0,template:{kind:'purchase-tax-template',code:'T',rows:[deduct(net(5))]}},
    {net:10000,vat:0,template:{kind:'sales-tax-template',code:'T',rows:[net(15)]}},
    {net:10000,vat:1000},
  ],2,1_000_000);
  assert.deepEqual(prices.lines.map(line=>line.bookTax),[-500,1500,1000]);
  assert.equal(prices.bookTax,2000);
});

test('رفض الإعدادات المتعارضة والخصومات التي تنتج تكلفة أو ذمة سالبة', () => {
  for (const row of [
    net('5','Unknown'),{...net('5'),addDeductTax:'Other'},deduct(net('5',stock)),
    included(net('5',stock)),{...net('5',stock),includedInPaidAmount:true},
    {...net('2',stock),allocateFullAmountToStockItems:true},
    {...actual('1'),allocateFullAmountToStockItems:true},
    {...actual('1',both),allocateFullAmountToStockItems:'0'},
  ]) assert.throws(()=>validatePurchaseCharges([row]), RangeError);
  validatePurchaseCharges([deduct(actual('1',both))]);
  for (const rows of [[deduct(actual('2'))],[net('150'),deduct(actual('2',both))],
    [included(deduct(net('100')))],[actual('0.111')]]) {
    assert.throws(()=>calculatePurchaseCharges(rows,[{net:100}]),RangeError);
    assert.equal(priced(rows,[{net:100}]),null);
  }
});
