import assert from 'node:assert/strict';
import test from 'node:test';
import { farmRoute, workspaceURL } from '../public/farm-routes.js';
import { generalLedger } from '../app/accounts/_components/reports/gl-report.js';

const ledger = '/accounts/general-ledger';
const route = filters => farmRoute(ledger + '?' + new URLSearchParams(filters));

test('يحتفظ رابط دفتر الأستاذ بعد إعادة فتحه بأسماء الأطراف والفترات والأبعاد المتعددة وغير المحددة', () => {
  const multi = {
    account:['111', 'FX1', 'liability'],
    party:['شركة "زراعة" وفرعها', 'اسم مع فاصلة, مسافة & +'],
    center:['', 'C1'],
    'dimension-PROJECT':['', 'مزرعة_2'],
  };
  const filters = {
    desk:'professional', glFrom:'2024-02-29', glTo:'2024-03-01', against:'PI / 003',
    partyType:'supplier', groupBy:'party', glCurrency:'KWD', glMulti:JSON.stringify(multi),
    glFlags:'remarks,transaction,remarks,unknown',
  };
  const link = workspaceURL(route(filters).url, new URLSearchParams('mode=live&month=2024-03'));
  const {params,url} = farmRoute(link);
  assert.equal(url, link);
  assert.deepEqual(JSON.parse(params.get('glMulti')), multi);
  assert.deepEqual(params.get('glFlags').split(',').sort(), ['remarks','transaction']);
  for (const [key,value] of Object.entries(filters)) if (key !== 'glFlags') assert.equal(params.get(key), value);
  assert.equal(params.get('month'), '2024-03');
  assert.equal(params.has('mode'),false);
});

test('ترفض روابط دفتر الأستاذ التواريخ غير الفعلية والاختيارات المشوهة وتقتصر على صفحة التقرير', () => {
  assert.equal(route({
    glFrom:'2025-02-29', glTo:'2025-04-31', glCurrency:'KD', glFlags:'other',
    groupBy:'branch', partyType:'guest', against:'bad\nreference', glMulti:'invalid',
  }).url, ledger);
  for (const value of [
    {account:['111', 'bad/path']}, {party:[null]}, {party:['']}, {center:['A\rB']},
    {'dimension-__proto__':['A']}, {'dimension-TEAM':['A/B']}, {account:Array(101).fill('111')},
    {party:Array(50).fill('x'.repeat(155))}, {password:['data']}, ['111'],
  ]) assert.equal(route({glMulti:JSON.stringify(value)}).url, ledger);
  const at = '/accounts/trial-balance';
  const extra = new URLSearchParams({
    glFrom:'2025-01-01', glTo:'2025-01-31', glMulti:'{"account":["111"]}',
    groupBy:'voucher', partyType:'other', glCurrency:'SAR', against:'A', glFlags:'remarks',
  });
  assert.equal(farmRoute(at + '?' + extra).url, at);
  for (const account of ['GRNI','SDNB']) {
    const glMulti=JSON.stringify({account:['111',account]});
    assert.equal(route({account}).params.get('account'),account);
    assert.equal(route({glMulti}).params.get('glMulti'),glMulti);
  }
  assert.equal(route({account:'FAKE'}).params.has('account'),false);
  assert.equal(farmRoute(ledger + '?account=111&from=2025-02&voucher=J1&day=2025-02-01').params.get('voucher'), 'J1');
});

test('يقتصر الرقم الضريبي في كشف الطرف على العميل المختار ولا ينتقل إلى عميل آخر', () => {
  const date = '2025-02-03', month = '2025-02';
  const invoices = ['شركة أولى','شركة ثانية'].map((party,i) =>
    ({party,date,side:'ar',ref:'SI-' + i,account:'112'}));
  const document = {ref:'SI-0',status:'cleared',buyerTaxId:'310000000000003'};
  const state = {
    start:'2025-02-01',month,history:[{month}],invoices,taxDocuments:{rows:[document]},
    trial:[{account:'112',name:'العملاء',group:'asset'},{account:'405',name:'المبيعات',group:'income'}],
    events:invoices.map(({ref,party}) => ({ref,party,date,type:'sale'})),
    journal:invoices.map(({ref}) => ({date,ref,desc:'بيع',
      lines:[{account:'112',debit:3500,credit:0},{account:'405',debit:0,credit:3500}]})),
  };
  const statement = party => generalLedger({state,tr:String,
    params:route({groupBy:'party',partyType:'customer',party}).params},month);
  const unregistered = statement(invoices[1].party);
  assert.equal(unregistered.count, 1);
  assert.equal(unregistered.partyTax, null);
  assert.equal(statement(invoices[0].party).partyTax?.buyerTaxId, document.buyerTaxId);
  assert.equal(statement('').partyTax, null);
  state.taxDocuments.rows.push({...document,ref:'SI-1',buyerTaxId:'320000000000003'});
  assert.equal(statement(invoices[1].party).partyTax?.buyerTaxId, '320000000000003');
});
