import assert from 'node:assert/strict';
import test from 'node:test';
import { partySide } from '../public/party-side.js';
import { invoiceTax } from '../public/professional-tax.js';
import { isolate } from './fixtures/isolate.mjs';

test('ترتبط الحركات والإعدادات بالطرف المختار عند تشابه الأسماء المترجمة', async t => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000', date = '2025-01-01';
  const tenant = 'party-links', password = 'Temporary-owner-123';
  let owner = '';
  async function request(path, body, status = 200, language = 'ar', cookie = owner) {
    const response = await handle(new Request(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-Farm-Language': language },
    }));
    const result = await response.json();
    assert.equal(response.status, status, [path, body?.event?.ref, result.error].filter(Boolean).join(' '));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  owner = await request('register', {
    tenant, username: 'owner', password, farmName: tenant, name: 'مالك', email: tenant + '@example.test',
  }, 201);
  await request('settings', { name: 'المزرعة', start: date });
  const state = (language, cookie) => request('state?month=2025-01', undefined, 200, language, cookie);
  const post = (type, ref, fields, status = 201, language = 'en') =>
    request('event', { event: { type, ref, date, ...fields } }, status, language);
  const cash = { cashAccount: '111', amount: 10 };
  const names = { IN: 'متجر النور', OUT: 'مورد النور', OTHER: 'مورد الندى' };
  await post('capital', 'START', { amount: 1000 });
  for (const [ref, party] of Object.entries(names)) {
    await post('advance', ref, { ...cash, direction: ref === 'IN' ? 'ar' : 'ap', party }, 201, 'ar');
    await request('input-text', { kind: 'event', key: ref, fields: { party: 'Shared' } }, 200, 'en');
  }
  const initial = await state('en');
  const key = ref => initial.collections.advances.find(row => row.ref === ref).key;
  assert.notEqual(key('OTHER'), key('OUT'));

  await t.test('يرفض مرجع الجهة المقابلة ويتبع اتجاه الذمة ونوع العقد وخطة الاشتراك', async () => {
    await post('subscription_plan', 'PLAN', { name: 'Plan', flow: 'expense', amount: 20, interval: 1 });
    const contract = { ...cash, name: 'Service', serviceStart: date, serviceEnd: '2025-01-31', basis: 'days' };
    const rows = [
      ['open_due', 'WAGES', 'OUT', { direction: 'wages', amount: 20 }],
      ['open_due', 'DUE', 'IN', { direction: 'ar', amount: 50 }],
      ['expense', 'EXP', 'OTHER', { category: 'Transport', admin: 'yes', wages: 'no', amount: 10 }],
      ['advance', 'NEXT', 'IN', { ...cash, direction: 'ar' }],
      ['deferred_contract', 'CONTRACT', 'IN', { ...contract, flow: 'income' }],
      ['subscription', 'SUB', 'OUT', { planRef: 'PLAN', serviceStart: date, cycles: 2 }],
      ['asset', 'BUILD', 'OUT', {
        code: 'A', barn: 'H01', category: 'equipment', name: 'A', amount: 100, readyNow: 'no', lifeMonths: 24,
      }],
      ['asset_add', 'ADD', 'OTHER', { asset: 'A', amount: 20 }],
      ['flock', 'CHICKS', 'OUT', { code: 'B', barn: 'H01', count: 10, price: 2 }],
    ];
    for (const [type, ref, source, fields] of rows) {
      await post(type, ref, { ...fields, party: 'Shared', partyRef: source === 'IN' ? 'OUT' : 'IN' }, 400);
      await post(type, ref, { ...fields, party: 'Shared', partyRef: source });
    }
    await post('ready', 'READY', { flock: 'B', date: '2025-01-02', lastDay: '2025-01-31' });
    const disposal = { flock: 'B', date: '2025-01-03', note: 'End', amount: 10 };
    await post('dispose', 'DISPOSE', { ...disposal, partyRef: 'OUT' }, 400);
    await post('dispose', 'DISPOSE', { ...disposal, partyRef: 'IN' });
    rows.push(['dispose', 'DISPOSE', 'IN']);
    const guarantee = { ...cash, bank: 'Bank', cover: 2, dueDate: '2025-02-01' };
    for (const source of ['IN', 'OUT']) {
      await post('bank_guarantee', 'G-' + source, { ...guarantee, partyRef: source });
      rows.push(['bank_guarantee', 'G-' + source, source]);
    }
    for (const language of ['ar', 'en']) {
      const saved = await state(language);
      for (const [type, ref, source] of rows) {
        const event = saved.events.find(row => row.ref === ref);
        assert.equal(event.party, language === 'ar' ? names[source] : 'Shared', ref);
        const side = source === 'IN' ? 'ar' : 'ap';
        assert.equal(partySide(type, event, saved), type === 'bank_guarantee' ? 'both' : side, ref);
        if (['open_due', 'expense', 'asset', 'asset_add', 'flock', 'dispose'].includes(type)) {
          const bill = saved.invoices.find(row => row.ref === ref);
          assert.equal(bill.partyKey, key(source), ref);
          assert.equal(bill.side, side, ref);
        }
      }
      assert.equal(saved.collections.advances.find(row => row.ref === 'NEXT').key, key('IN'));
      assert.equal(saved.invoices.find(row => row.ref === 'WAGES').account, '212');
    }
  });

  await t.test('تتبّع دفعة مفكوكة إلى الطرف الأصلي ورفض المصادر غير المتاحة في وضع العمل', async () => {
    await post('open_due', 'AR', { partyRef: 'IN', direction: 'ar', amount: 20 });
    await post('receive', 'RECEIPT', { ...cash, invoice: 'AR' });
    await post('unlink_payment', 'DETACHED', { transactionRef: 'RECEIPT', invoice: 'AR', note: 'Reassign' });
    const advance = { ...cash, direction: 'ar', partyRef: 'DETACHED' };
    await post('advance', 'INVALID', { ...advance, partyRef: 'RECEIPT' }, 400);
    const demo = await request('state?mode=demo');
    await request('event?mode=demo', { event: { ...advance, type: 'advance', ref: 'INVALID', date: demo.start } }, 400);
    await post('advance', 'LINKED', advance);
    assert.equal((await post('advance', 'LINKED', advance)).alreadySaved, true);
    const linked = data => data.collections.advances.find(row => row.ref === 'LINKED');
    assert.equal(linked(await state('en')).party, 'Shared');
    const original = linked(await state('ar'));
    assert.equal(original.key, key('IN'));
    assert.equal(original.party, names.IN);
  });

  await t.test('يرث الصنف المورد من المجموعة وتحجب مفاتيح الموردين عن أمين المستودع', async () => {
    const create = (kind, value, status = 201) => request('master', { kind, value }, status, 'en');
    const defaults = { name: 'Supplies', parent: 'all', stockGroup: 'feed', isGroup: false, supplier: 'Shared' };
    await create('itemGroup', { ...defaults, supplierRef: 'IN' }, 400);
    const group = await create('itemGroup', { ...defaults, supplierRef: 'OUT' });
    const item = { name: 'Feed', code: 'MIX', group: group.code, unit: 'kg' };
    await create('item', { ...item, supplierRef: 'IN' }, 400);
    await create('item', { ...item, supplier: 'Shared', supplierRef: 'OTHER' });
    await create('item', { ...item, code: 'DEFAULT', name: 'Starter' });
    for (const language of ['ar', 'en']) {
      const data = await state(language);
      for (const [rows, code, source] of [[data.items, 'MIX', 'OTHER'], [data.items, 'DEFAULT', 'OUT'],
        [data.itemGroups, group.code, 'OUT']]) {
        const row = rows.find(r => r.code === code);
        assert.equal(row.supplier, names[source]);
        assert.equal(row.supplierKey, key(source));
      }
    }
    await request('users', { role: 'warehouse', name: 'مخزن', username: 'store', password }, 201);
    const warehouse = await request('login', { tenant, username: 'store', password });
    const hidden = await state('ar', warehouse);
    assert([...hidden.items, ...hidden.itemGroups].every(r => !('supplier' in r) && !('supplierKey' in r)));
  });

  await t.test('تطبق قاعدة الضريبة على المورد المختار فقط في فاتورة متعددة البنود', async () => {
    await post('tax_template', 'VAT', { name: 'VAT', appliesTo: 'purchase', percent: 5 });
    const rule = (partyRef, status) => request('accounting/professional', {
      kind: 'tax-rule', code: 'RULE', version: 0, values: { name: 'Rule', template: 'VAT', party: 'Shared', partyRef },
    }, status, 'en');
    await rule('IN', 400);
    await rule('OTHER', 200);
    const line = { item: 'F01', location: 'MAIN', qty: 1, price: 10 };
    for (const partyRef of ['OTHER', 'OUT'])
      await post('purchase', 'PO-' + partyRef, { lines: [line, line], partyRef });
    const data = await state('en');
    const saved = data.professional.find(r => r.code === 'RULE');
    assert.equal(partySide('tax-rule', saved, data), 'ap');
    assert.equal(saved.partyKey, key('OTHER'));
    assert.equal(saved.party, names.OTHER);
    const preview = { type: 'purchase', date, party: 'Shared · PO-OTHER', partyKey: key('OTHER') };
    assert.equal(invoiceTax(data, preview, line).code, 'RULE');
    assert.equal(invoiceTax(data, { ...preview, party: names.OTHER, partyKey: key('OUT') }, line), undefined);
    const invoice = ref => data.invoices.find(r => r.ref === ref);
    assert.equal(invoice('PO-OTHER').partyKey, key('OTHER'));
    assert.equal(invoice('PO-OUT').partyKey, key('OUT'));
    assert.equal(invoice('PO-OTHER').tax, 100);
    assert.equal(invoice('PO-OUT').tax, 0);
  });
});
