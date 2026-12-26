import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { baseCurrency, baseCurrencies, currencyLocked, currencyPrecision, moneyScale } from '../public/base-currency.js';
import { createI18n } from '../app/_client/language.js';

test('تتبع دقة الدفتر عملة الشركة ولا تغيّر اسم عملة أجنبية أو سعر اشتراك بيّاض', () => {
  assert.equal(baseCurrency({}), 'SAR');
  assert.equal(baseCurrencies.length, new Set(baseCurrencies).size);
  for (const currency of baseCurrencies) {
    const expected = ['BHD','IQD','JOD','KWD','LYD','OMR','TND'].includes(currency) ? 3 : 2;
    assert.equal(currencyPrecision(currency),expected,currency);
    assert.equal(moneyScale({professional:[{kind:'company',currency}]}),10 ** expected);
  }
  const { tr } = createI18n({model:{ language:'ar',state:{baseCurrency:'AED'} }});
  assert.equal(tr('ر.س'),'AED');
  assert.equal(tr('ر.س',undefined,'SAR'),'ر.س');
  assert.equal(tr('المقابل بالريال'),'المقابل بعملة AED');
  assert.equal(tr('ريال · {value}', {value:'SAR'}),'AED · SAR');
  assert(currencyLocked({items:[{standardRate:'15'}]}));
  assert(currencyLocked({budgets:[{lines:[{amount:1}]}]}));
  assert(!currencyLocked({events:[{type:'cost_center'}]}));
});

test('تغيير العملة قبل الحركة فقط ومنع الترحيل من تبويب قديم وتثبيت عملة التقرير', async t => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  let cookie = '';
  async function api(path, body, status = 200, currency) {
    const response = await handle(new Request(origin + '/api/' + path, {
      method:body ? 'POST' : 'GET', body:JSON.stringify(body),
      headers:{Origin:origin, Cookie:cookie, 'Content-Type':'application/json',
        ...(currency ? {'X-Farm-Currency':currency} : {})},
    }));
    const value = await response.json();
    assert.equal(response.status,status,path + ' ' + (value.error ?? ''));
    if (!cookie) cookie = response.headers.get('set-cookie').split(';')[0];
    return value;
  }
  const start = '2025-01-01';
  await api('register',{tenant:'books',farmName:'بيّاض',name:'مالك',username:'owner',
    password:'Temporary-owner-123',email:'books@example.test'},201);
  await api('settings',{name:'بيّاض',start});
  const state = () => api('state?month=2025-01');
  const company = (version,currency,status = 200) => api('accounting/professional',{
    kind:'company',code:'company',values:{name:'مزرعة',abbr:'HQ',currency},version,
  },status);
  const event = {type:'capital',date:start,ref:'A1',amount:'10.50'};
  assert.equal((await state()).baseCurrency,'SAR');
  await company(0,'XXX',400);
  await company(0,'USD');
  await company(1,'AED');
  await company(1,'USD',409);
  assert.equal((await api('state?mode=demo')).baseCurrency,'SAR');
  await api('event',{event},409,'USD');
  assert.equal((await state()).events.length,0);
  await api('event',{event},201,'AED');
  const posted = await state();
  assert.equal(posted.balances['111'],1050);
  assert.equal(posted.currencyLocked,true);
  await company(2,'USD',400);
  assert.equal((await company(2,undefined)).currency,'AED');
  const {snapshot,html} = await api('monthly-report?month=2025-01');
  assert.equal(snapshot.currency,'AED');
  assert.equal(snapshot.policies.currency,'AED');
  assert.match(html,/AED/);
  assert.doesNotMatch(html,/ريال سعودي|هللة/);
});
