import assert from 'node:assert/strict';
import test from 'node:test';
import { authApi } from '../app/login/_api/auth.js';
import { settingsApi } from '../app/settings/_api/settings.js';
import { reportsApi } from '../app/reports/_api/reports.js';
import { createFields } from '../app/_components/fields.js';
import { createFlockForm } from '../app/flocks/_components/flock-fields.js';
import { flockEvents } from '../app/flocks/_api/flocks.js';
import { assetEvents } from '../app/assets/_api/assets.js';
import { productionEvents } from '../app/daily/_api/daily.js';
import { stockEvents } from '../app/inventory/_api/inventory.js';
import { saleEvents } from '../app/sales/_api/sales.js';
import { financeEvents } from '../app/accounts/_api/events.js';

const capture = (path, body) => ({ path, body });

test('تسجيل المزرعة وإضافة موظف عمليتان مستقلتان ولا تُرسل لغة فارغة لحساب الموظف', () => {
  const owner = { name: 'مالك', username: 'owner', tenant: 'sample-farm', farmName: 'المزرعة' };
  const staff = { name: 'عامل', username: 'worker', role: 'worker' };
  const settings = settingsApi();
  assert.deepEqual(authApi().register(capture, owner), { path: 'register', body: owner });
  assert.deepEqual(settings.addUser(capture, { ...staff, language: '' }), { path: 'users', body: staff });
  const localized = { ...staff, language: 'hi' };
  assert.deepEqual(settings.addUser(capture, localized), { path: 'users', body: localized });
});

test('تقتصر اقتراحات رمز القطيع والحظيرة على القطيع الأول ولا تعدّل بيانات المزرعة', () => {
  const ui = { model: { state: { flocks: [] } }, format: {}, widgets: {}, i18n: { tr: key => key } };
  ui.fields = createFields(ui);
  const { flockFields } = createFlockForm(ui);
  const { tf, nf } = ui.fields;
  const helpers = {
    barn: value => tf('barn', 'الحظيرة', value),
    amount: label => nf('amount', label),
    price: label => nf('price', label),
    party: () => tf('party', 'المورد'),
  };
  const identifiers = type => flockFields(type, helpers).specific.slice(0, 2).map(field => field.value);
  assert.deepEqual(identifiers('flock'), ['F01', 'H01']);
  assert.deepEqual(identifiers('open_flock'), ['F01', 'H01']);
  assert.deepEqual(ui.model.state.flocks, []);
  ui.model.state.flocks.push({ code: 'F01' });
  assert.deepEqual(identifiers('flock'), ['', '']);
  assert.deepEqual(identifiers('open_flock'), ['', '']);
});

test('يرسل كل نموذج حركة واحدة بنوعها الصحيح ومرجعها الأصلي إلى المسار المشترك', () => {
  const sections = [flockEvents, assetEvents, productionEvents, stockEvents, saleEvents, financeEvents];
  const entries = sections.flatMap(section => Object.entries(section));
  const expected = [
    'flock', 'open_flock', 'ready', 'mortality', 'dispose', 'asset', 'asset_edit', 'open_asset', 'asset_add',
    'asset_ready', 'daily', 'egg_waste', 'open_egg', 'sale', 'purchase', 'consume', 'transfer', 'waste', 'adjust',
    'open_stock', 'capital', 'draw', 'expense', 'receive', 'pay', 'open_cash', 'open_due',
  ];
  assert.deepEqual(entries.map(([type]) => type).sort(), expected.sort());
  for (const [type, submit] of entries) {
    const values = Object.freeze({ type: 'other', ref: 'REF-01', date: '2026-06-01', note: 'بيان' });
    const requests = [];
    submit((path, body) => requests.push({ path, body }), values);
    assert.deepEqual(requests, [{ path: 'event', body: { event: { ...values, type } } }]);
  }
});

test('يعتمد إقفال الشهر وإعادة فتحه رقم الإصدار المحفوظ مع النموذج', () => {
  const reports = reportsApi(capture);
  assert.deepEqual(reports.close('2026-06', 2), {
    path: 'close', body: { method: 'POST', body: { month: '2026-06', confirmed: true, previousVersion: 2 } },
  });
  const reason = 'تصحيح';
  assert.deepEqual(reports.reopen({ reason }, { through: '2026-06-30', version: '3' }), {
    path: 'reopen', body: { method: 'POST', body: { reason, closedThrough: '2026-06-30', closedVersion: 3 } },
  });
});
