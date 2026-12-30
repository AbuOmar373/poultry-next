import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { loadReferenceFarm } from './fixtures/reference-farm.mjs';

test('إضافة الأصناف وتحريرها وحماية الحركات السابقة', async (t) => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const sessions = new Map();
  async function request(path, body, { as = 'owner', mode = 'live', lang = 'ar', status = 200 } = {}) {
    const response = await handle(
      new Request(origin + '/api/' + path + '?mode=' + mode, {
        method: body ? 'POST' : 'GET',
        headers: {
          Origin: origin,
          Cookie: sessions.get(as) ?? '',
          'Content-Type': 'application/json',
          'X-Farm-Language': lang,
        },
        body: JSON.stringify(body),
      }),
    );
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + (data.error ?? ''));
    if (path === 'setup' || path === 'login' || path === 'register')
      sessions.set(body.username, response.headers.get('set-cookie').split(';')[0]);
    return data;
  }
  const password = 'Item-test-password';
  await request('setup', { username: 'owner', name: 'المالك', password }, { status: 201 });
  for (const role of ['accountant', 'warehouse']) {
    const login = { username: role, password };
    await request('users', { ...login, name: role, role }, { status: 201 });
    await request('login', login);
  }
  const state = (options) => request('state', undefined, options);
  const create = (value, options) => request('master', { kind: 'item', value }, { status: 201, ...options });
  const edit = (value, options) =>
    request('master', { kind: 'item', originalCode: value.code, value }, options);
  const item = { code: 'PACK', name: 'أطباق البيض', group: 'packing', unit: 'صندوق' };
  const starterCodes = ['F01', 'F02', 'F03', 'L01', 'M01', 'P01', 'POULTRY-EGGS', 'POULTRY-MANURE'];
  const pack = (rows) => rows.find((entry) => entry.code === item.code);
  const invalid = { status: 400 };
  const denied = { as: 'warehouse', status: 403 };
  const en = { lang: 'en' };
  await create(item, denied);
  await create(item, { as: 'accountant' });
  await create(item, invalid);
  await edit(item, denied);
  await edit(item, { mode: 'demo', ...invalid });
  await request('master', { kind: 'barn', originalCode: 'H01', value: { code: 'H01', name: 'X' } }, invalid);
  await request('master', { kind: 'item', originalCode: item.code, value: { ...item, code: 'X' } }, invalid);
  assert.deepEqual((await state()).items.map((x) => x.code), [...starterCodes, item.code].sort());
  assert.deepEqual((await state({ mode: 'demo' })).items.map((x) => x.code), starterCodes);

  await t.test('يحتفظ صنف إنتاج القطيع بوحداته عند تعديل المعامل بلغة أخرى', async () => {
    const eggs = async options => (await state(options)).items.find(i => i.code === 'POULTRY-EGGS');
    const initial = await eggs(en);
    assert.equal(initial.linkedToFlock, true);
    assert.equal(initial.salesUom, 'Tray');
    initial.uoms[0].factor = '24';
    await edit(initial, en);
    const arabic = await eggs();
    assert.equal(arabic.salesUom, 'طبق');
    assert.deepEqual(arabic.uoms.map(r => [r.unit, r.factor]), [['طبق','24'],['كرتون','360']]);
  });

  await t.test('يبقى تصحيح ترجمة الصنف المبدئي محفوظًا عند تعديل إعداداته', async () => {
    const trays = async (options) => (await state(options)).items.find((row) => row.code === 'P01');
    const initial = await trays(en);
    assert.equal(initial.name, 'Empty egg trays');
    assert.equal(initial.unit, 'Tray');
    await edit({ ...initial, name: 'Spare egg trays' }, en);
    const arabic = await trays();
    assert.equal(arabic.name, 'أطباق بيض فارغة');
    assert.equal(arabic.unit, 'طبق');
    await edit({ ...arabic, safetyStock: '2' });
    const edited = await trays(en);
    assert.equal(edited.name, 'Spare egg trays');
    assert.equal(edited.unitCode, 'tray');
    const hindi = await trays({ lang: 'hi' });
    assert.equal(hindi.name, 'अंडों की खाली ट्रे');
    assert.equal(hindi.unit, 'ट्रे');
  });

  const purchase = {
    type: 'purchase',
    ref: 'P1',
    date: (await state()).start,
    item: item.code,
    location: 'MAIN',
    qty: '3',
    price: '4',
    party: 'مورد',
  };
  await request('event', { event: purchase }, { status: 201 });
  const before = await state();
  const original = pack(before.items);
  assert.equal(original.used, true);
  for (const changes of [{ group: 'other' }, { unit: 'قطعة' }, { isStockItem: false }, { hasVariants: true }])
    await edit({ ...item, ...changes }, invalid);
  const translated = pack((await state(en)).items);
  assert.equal(translated.unit, 'Box');
  await edit({ ...translated, name: 'New trays', disabled: true }, { ...en, as: 'accountant' });
  assert.equal(pack((await state(en)).items).name, 'New trays');
  const after = await state();
  await edit(translated, { ...en, status: 409 });
  const updated = pack(after.items);
  assert.equal(updated.created, original.created);
  assert.ok(updated.modified > original.modified);
  assert.equal(updated.name, item.name);
  assert.equal(updated.unit, item.unit);
  assert.equal(updated.disabled, true);
  assert.deepEqual(after.report, before.report);
  assert.deepEqual(after.journal, before.journal);
  const retry = await request('event', { event: purchase }, { status: 201 });
  assert.equal(retry.alreadySaved, true);
  const another = { event: { ...purchase, ref: 'P2' } };
  await request('event', another, invalid);
  await edit({ ...item, disabled: false });
  await request('event', another, { status: 201 });
  assert.equal(pack((await state()).inventory).qty, 6000);
  assert.equal(pack((await state(en)).items).name, 'New trays');
  const { audit } = await request('audit', undefined, en);
  assert.ok(
    audit.some(
      (entry) =>
        entry.actor === 'accountant' && entry.action === 'master' && entry.detail.includes('PACK · Edited'),
    ),
  );

  await t.test('الحقول الإضافية وترجمات الوحدة وتقييد تفاصيل التسعير', async () => {
    const details = {
      ...item,
      code: 'PACK2',
      name: '',
      defaultLocation: 'MAIN',
      standardRate: '4.12',
      supplier: 'مورد خاص',
      maxDiscount: '2.50',
      barcode: '01234567',
      uoms: [{ unit: 'حزمة', factor: '10' }],
      purchaseUom: 'حزمة',
    };
    const saved = await create(details);
    assert.equal(saved.name, details.code);
    assert.equal(saved.created, saved.modified);
    await create({ ...details, code: 'PACK3' }, invalid);
    const getItem = async (options) => (await state(options)).items.find((x) => x.code === details.code);
    const current = await getItem();
    assert.equal(current.used, false);
    assert.equal(current.standardRate, details.standardRate);
    assert.equal(current.purchaseUom, details.purchaseUom);
    assert.deepEqual(current.uoms, details.uoms);
    const warehouse = await state({ as: 'warehouse' });
    for (const rows of [warehouse.items, warehouse.inventory]) {
      const row = rows.find((x) => x.code === details.code);
      assert.ok(row);
      for (const key of ['supplier', 'standardRate', 'maxDiscount', 'value']) assert.equal(row[key], undefined);
    }
    assert.equal((await getItem({ as: 'warehouse' })).defaultLocation, 'MAIN');
    assert.equal((await getItem(en)).unit, 'Box');
    await edit({ ...current, group: 'feed', unit: 'kg' });
    assert.equal((await getItem(en)).unit, 'kg');
    assert.equal((await getItem()).unit, 'كجم');
    await edit({ ...details, group: 'other', unit: 'صندوق' });
    assert.equal((await getItem(en)).unit, 'Box');
    const withKg = await edit(
      {
        ...(await getItem(en)),
        uoms: [{ unit: 'kg', factor: '0.5' }],
        purchaseUom: 'kg',
      },
      en,
    );
    assert.equal(withKg.purchaseUom, 'kg');
    assert.equal((await getItem(en)).uoms[0].unit, 'kg');
    assert.equal((await getItem()).uoms[0].unit, 'كجم');
  });

  await t.test('منع الحركات للأصناف غير المخزنية والقوالب وحماية قيود الشراء', async () => {
    for (const definition of [
      { code: 'ASSET', isStockItem: false, isFixedAsset: true, assetCategory: 'equipment' },
      { code: 'SERVICE', isStockItem: false },
      { code: 'TEMPLATE', hasVariants: true },
      { code: 'SUPPLIED', isCustomerProvidedItem: true, isPurchaseItem: false },
      { code: 'OLD', endOfLife: '2000-01-01' },
    ]) {
      await create({ ...item, ...definition });
      await request('event', { event: { ...purchase, item: definition.code, ref: definition.code } }, invalid);
    }
    const inventory = (await state()).inventory.map((entry) => entry.code);
    assert.deepEqual(inventory, [...starterCodes, 'OLD', 'PACK', 'PACK2', 'SUPPLIED'].sort());
    for (const value of [
      null,
      { ...item, code: 'X', group: 'feed' },
      { ...item, code: 'X', isStockItem: false, isFixedAsset: true },
      { ...item, code: 'X', isStockItem: false, isFixedAsset: true, assetCategory: 'INVALID' },
      { ...item, code: 'X', isFixedAsset: true, assetCategory: 'equipment' },
      { ...item, code: 'X', disabled: 'false' },
      { ...item, code: 'X', isCustomerProvidedItem: true },
      { ...item, code: 'X', defaultLocation: 'MISSING' },
      { ...item, code: 'X', uoms: [{ unit: item.unit, factor: 1 }] },
      { ...item, code: 'X', uoms: [{ unit: 'Box', factor: 0 }] },
      { ...item, code: 'X', purchaseUom: 'حزمة' },
      { ...item, code: 'X', maxDiscount: '100.01' },
      { ...item, code: 'X', standardRate: '-50' },
    ])
      await create(value, invalid);
    assert.ok(!(await state()).items.some((entry) => entry.code === 'X'));
  });

  await t.test('حماية الترجمة الأحدث عند حفظ بيانات الصنف', async () => {
    const getItem = async () => (await state(en)).items.find((x) => x.code === 'PACK2');
    for (const [field, value] of [
      ['name', 'Small trays'],
      ['unit', 'Carton'],
    ]) {
      const draft = await getItem();
      await request('input-text', { kind: 'item', key: draft.code, fields: { [field]: value } }, en);
      const save = (x, status) =>
        edit({ ...x, originalName: x.name, originalUnit: x.unit, brand: 'New' }, { ...en, status });
      await save(draft, 409);
      const latest = await getItem();
      assert.equal(latest[field], value);
      await save(latest, 200);
    }
  });

  await t.test('ربط المتغيّرات بقالب من نفس المزرعة والوضع وحماية الروابط القائمة', async () => {
    const template = { ...item, code: 'TEMPLATE', hasVariants: true };
    const variant = { ...item, code: 'SMALL', variantOf: template.code };
    for (const variantOf of ['MISSING', item.code, variant.code])
      await create({ ...variant, variantOf }, invalid);
    await create({ ...variant, hasVariants: true }, invalid);
    await create(variant, { mode: 'demo', ...invalid });
    await create(variant);
    const linked = () => state().then((s) => s.items.find((x) => x.code === variant.code).variantOf);
    assert.equal(await linked(), template.code);
    await edit({ ...template, hasVariants: false }, invalid);
    await edit({ ...template, disabled: true });
    await create({ ...variant, code: 'LARGE' }, invalid);
    await edit({ ...variant, name: 'صغير' });
    assert.equal(await linked(), template.code);
    await edit({ ...variant, variantOf: '' });
    assert.equal(await linked(), undefined);
    await edit(variant, invalid);
    await edit({ ...template, hasVariants: false });
  });

  await t.test('تحرير صنف قديم دون تغيير ترجمته المدمجة أو إعادة حساب الحركات', async () => {
    await loadReferenceFarm();
    const demo = { mode: 'demo', lang: 'en' };
    const seeded = await state(demo);
    const feed = seeded.items.find((entry) => entry.code === 'F01');
    assert.equal(feed.used, true);
    assert.equal(feed.modified, undefined);
    await edit({ ...feed, modified: '', disabled: true }, demo);
    const updated = await state(demo);
    assert.equal(updated.items.find((entry) => entry.code === 'F01').disabled, true);
    assert.deepEqual(updated.report, seeded.report);
    const arabic = await state({ mode: 'demo' });
    assert.equal(arabic.items.find((entry) => entry.code === 'F01').name, 'علف بادئ');
  });

  const addGroup = (value, options) =>
    request('master', { kind: 'itemGroup', value }, { status: 201, ...options });
  const editGroup = (value, options) =>
    request('master', { kind: 'itemGroup', originalCode: value.code, value }, options);
  const groups = async (options) => (await state(options)).itemGroups;
  const folder = { name: 'Supplies', parent: 'all', isGroup: true, stockGroup: 'other' };

  await t.test('تحرير المجموعات الأساسية مع حفظ التسمية الافتراضية بحسب اللغة', async () => {
    const initial = await groups(en);
    assert.deepEqual(initial.map((g) => g.code), ['feed', 'medicine', 'packing', 'other']);
    assert.ok(initial.every((g) => g.builtIn && !g.isGroup && g.parent === 'all' && g.code === g.stockGroup));
    const feed = initial[0];
    assert.equal(feed.name, 'Feed');
    await addGroup(folder, denied);
    await editGroup(feed, denied);
    await editGroup({ ...feed, code: 'all' }, invalid);
    await editGroup({ ...feed, isGroup: true }, invalid);
    await editGroup({ ...feed, stockGroup: 'other' }, invalid);
    await addGroup({ ...folder, name: 'feed' }, invalid);
    await addGroup({ ...folder, name: 'كل مجموعات الأصناف' }, invalid);
    const saved = await editGroup({ ...feed, defaultLocation: 'MAIN' }, en);
    assert.equal(saved.name, feed.name);
    assert.equal((await groups())[0].name, 'أعلاف');
    await editGroup(feed, { ...en, status: 409 });
    await editGroup({ ...saved, name: 'طبقات' }, { as: 'accountant' });
    assert.equal((await groups(en))[0].name, 'طبقات');
    assert.equal((await groups({ mode: 'demo' }))[0].name, 'أعلاف');
    assert.equal((await create({ ...item, code: 'FOOD', group: 'feed', unit: 'kg' })).defaultLocation, 'MAIN');
  });

  await t.test('التحقق من شجرة المجموعات ومنع الدورات وتكرار الأسماء والتعديلات المتزامنة', async () => {
    const first = await addGroup(folder);
    assert.match(first.code, /^IG-/);
    await addGroup({ ...folder, name: ' supplies ' }, invalid);
    await addGroup({ ...folder, name: 'bad', defaultLocation: 'UNKNOWN' }, invalid);
    await addGroup({ ...folder, name: 'bad', parent: 'packing' }, invalid);
    await addGroup({ ...folder, name: 'bad', parent: first.code }, { mode: 'demo', ...invalid });
    await request('register', {
      tenant: 'another', farmName: 'مزرعة أخرى', username: 'otherOwner', name: 'مالك',
      email: 'groups@example.test', password,
    }, { as: 'guest', status: 201 });
    const other = { as: 'otherOwner' };
    assert.equal((await groups(other)).length, 4);
    await addGroup({ ...folder, parent: first.code }, { ...other, ...invalid });
    await editGroup(first, { ...other, ...invalid });
    await addGroup(folder, other);
    assert.equal((await groups(other)).length, 5);
    const second = await addGroup({ ...folder, name: 'Second', parent: first.code });
    await editGroup({ ...first, parent: second.code }, invalid);
    await editGroup({ ...first, parent: first.code }, invalid);
    await editGroup({ ...first, isGroup: false }, invalid);
    await create({ ...item, code: 'CHILD', group: first.code }, invalid);
    const leaf = await editGroup({ ...second, isGroup: false });
    await editGroup({ ...second, name: 'Stale' }, { status: 409 });
    assert.equal((await editGroup({ ...leaf, isGroup: true })).isGroup, true);
    const history = (await request('audit', undefined, en)).audit;
    assert.ok(history.some((x) => x.detail === 'Item group ' + first.code));
  });

  await t.test('يرث الصنف إعدادات أقرب مجموعة مرة واحدة ويبقى حساب المخزون مستقلًا عن الشجرة', async () => {
    const parent = await addGroup({
      ...folder, name: 'Inputs', supplier: 'Original supplier', defaultLocation: 'MAIN',
      purchaseTaxCategory: 'A', salesTaxCategory: 'B',
    });
    const leaf = await addGroup({
      name: 'Feed mix', parent: parent.code, isGroup: false, stockGroup: 'feed', purchaseTaxCategory: 'C',
    });
    const value = { code: 'MIX', group: leaf.code, name: 'خلطة', unit: 'كجم' };
    await create({ ...value, unit: 'صندوق' }, invalid);
    await create(value, { mode: 'demo', ...invalid });
    const saved = await create(value);
    assert.equal(saved.group, 'feed');
    assert.equal(saved.itemGroup, leaf.code);
    assert.equal(saved.defaultLocation, 'MAIN');
    assert.equal(saved.supplier, 'Original supplier');
    assert.equal(saved.purchaseTaxCategory, 'C');
    assert.equal(saved.salesTaxCategory, 'B');
    await editGroup({ ...leaf, isGroup: true }, invalid);
    await editGroup({ ...leaf, stockGroup: 'packing' }, invalid);
    await editGroup({ ...parent, supplier: 'Later supplier' });
    const current = (await state()).items.find((x) => x.code === saved.code);
    assert.equal(current.supplier, saved.supplier);
    assert.equal((await edit(current)).itemGroup, leaf.code);
    const override = await create({ ...value, code: 'MIX2', supplier: 'Override' });
    assert.equal(override.supplier, 'Override');
    const cleared = await edit({ ...override, supplier: '' });
    assert.equal(cleared.supplier, undefined);
    await request('event', { event: { ...purchase, ref: 'MIX-P', item: saved.code } }, { status: 201 });
    await edit({ ...value, group: 'feed' }, invalid);
    const ledger = await state();
    assert.equal(ledger.balances['121'], 1200);
    const stock = await state({ as: 'warehouse' });
    for (const rows of [stock.items, stock.inventory]) {
      const entry = rows.find((x) => x.code === saved.code);
      assert.equal(entry.itemGroup, leaf.code);
      assert.equal(entry.supplier, undefined);
    }
    assert.ok(stock.itemGroups.every((g) => !g.supplier && !g.purchaseTaxCategory && !g.salesTaxCategory));
    const { backfillTranslations } = await import('../lib/backfill.mjs');
    await backfillTranslations();
    assert.equal((await request('backup')).dataset.itemGroups.length, ledger.itemGroups.length);
  });
});
