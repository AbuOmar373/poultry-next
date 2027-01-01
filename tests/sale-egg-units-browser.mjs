import assert from 'node:assert/strict';
import { addMonths } from '../lib/engine.mjs';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('فاتورة بيض القطيع تستخدم وحدات الصنف وسعره وتخصم البيض من القطيع فقط',
  'egg-sale-browser', async ({ page, origin, post, submit }) => {
    const state = async () => (await page.request.get(origin + '/api/state')).json();
    const { start: date, barns, locations } = await state();
    const item = {
      code: 'EGG24', name: 'بيض المزرعة', group: 'other', unit: 'حبة', wholeUnit: true,
      barcode: '9700024', standardRate: '0.50', salesUom: 'طبق', linkedToFlock: true, flockProduct: 'eggs',
      uoms: [{ unit: 'طبق', factor: '24' }, { unit: 'عبوة صغيرة', factor: '6' }],
    };
    await post('master', { kind: 'item', value: item });
    await post('master', { kind: 'item', value: {
      ...item, code: 'EGG30', barcode: '9700030', name: 'بيض مشترى', linkedToFlock: false, flockProduct: undefined,
      uoms: [{ unit: 'طبق', factor: '30' }],
    } });
    await post('master', { kind: 'item', value: {
      code: 'SINGLE', name: 'بيض المائدة', group: 'other', unit: 'Nos', standardRate: '0.5', linkedToFlock: true,
    } });
    for (const event of [
      { type: 'open_flock', ref: 'FLOCK', code: 'F1', barn: barns[0].code, count: '100', amount: '0',
        producing: 'yes', lastDay: addMonths(date, 1) },
      { type: 'open_egg', ref: 'EGGS', flock: 'F1', qty: '180', amount: '36' },
      { type: 'open_stock', ref: 'STOCK', item: item.code, location: locations[0].code, qty: '300', amount: '60' },
    ]) await post('event', { event: { date, ...event } });

    await page.goto(origin + '/sales', { waitUntil: 'domcontentloaded' });
    await page.locator('.workspace [data-action=event][data-value=sale]').click();
    assert.equal(await page.locator('#dialog[open] .dialog-head .caption').innerText(), 'لغة الإدخال · العربية');
    const form = page.locator('#event-form[data-type=sale]');
    const field = name => form.locator('[name=' + name + ']');
    const preview = form.locator('#stock-unit-preview');
    assert.equal(await form.locator('[name=product], [name=eggItem], [name=pack], [name=eggUnit]').count(), 0);
    assert(await field('flock').isHidden());
    await field('item').selectOption('POULTRY-EGGS');
    assert.equal(await field('uom').inputValue(), 'طبق');
    assert.equal(await field('uom').locator('option:checked').getAttribute('data-factor'), '30');
    assert(await field('flock').isVisible());
    assert(await field('flock').evaluate(input => input.required && input.validity.valueMissing));
    await field('flock').selectOption('F1');
    await field('item').selectOption('POULTRY-MANURE');
    assert(await field('flock').evaluate(input => input.required && input.validity.valueMissing));
    assert(await field('location').isHidden());
    await field('item').selectOption('EGG30');
    assert.equal(await field('price').inputValue(), '15');
    assert(await field('flock').isHidden());
    assert(await field('flock').isDisabled());
    assert(await field('location').isVisible());

    await field('item').selectOption('SINGLE');
    assert.equal(await field('flock').inputValue(), '');
    assert.equal(await field('uom').locator('option:checked').getAttribute('data-factor'), '1');
    assert.equal(await field('price').inputValue(), '0.5');
    await field('flock').selectOption('F1');
    await post('master', { kind: 'item', originalCode: 'SINGLE', value: {
      code: 'SINGLE', name: 'بيض المائدة', group: 'other', unit: 'Nos', standardRate: '0.5', linkedToFlock: false,
    } });
    await page.waitForFunction(() => document.querySelector('#event-form [name=item]')?.value === '');
    assert(await field('flock').isHidden());
    assert.equal(await field('price').inputValue(), '');
    await field('item').click();
    await page.locator('#choice-search').fill(item.barcode);
    await page.locator('#choice-results [role=option]').filter({ hasText: item.name }).click();
    assert.equal(await field('item').inputValue(), item.code);
    assert.equal(await form.locator('[data-record-link=f-item]').getAttribute('href'), '/items?code=EGG24#details');
    assert(await field('location').isHidden());
    assert.equal(await field('uom').inputValue(), item.salesUom);
    assert.equal(await field('price').inputValue(), '12');
    await field('qty').fill('0.1');
    await field('qty').blur();
    assert(await field('qty').evaluate(input => input.validity.customError));
    await field('qty').fill('1.5');
    assert(await field('qty').evaluate(input => input.validity.customError));
    assert.match(await form.locator('.sale-packaging').innerText(), /عددًا صحيحًا/);
    await field('qty').fill('2');
    assert.match(await preview.innerText(), /48\s*(?:بيضة|حبة)/);
    assert.match(await preview.innerText(), /24\.00/);

    await field('uom').selectOption('عبوة صغيرة');
    assert.equal(await field('price').inputValue(), '3');
    assert.match(await preview.innerText(), /12\s*(?:بيضة|حبة)/);
    await field('qty').fill('3');
    assert.match(await preview.innerText(), /18\s*(?:بيضة|حبة)/);
    assert.match(await preview.innerText(), /9\.00/);
    await field('party').fill('عميل المزرعة');
    await form.locator('button[type=submit]').click();
    assert(await field('flock').evaluate(input => input.validity.valueMissing));
    await field('flock').selectOption('F1');
    const { event } = await submit(form, 'event');
    assert.equal(event.flock, 'F1');
    assert.equal(event.product, 'eggs');
    assert.equal(event.eggItem, item.code);
    assert.equal(event.item, undefined);
    assert.equal(event.location, undefined);
    assert.equal(event.pack, undefined);
    assert.equal(event.expectedFactor, '6');
    const row = page.locator('.workspace tbody tr').filter({ hasText: event.ref }).first();
    await row.waitFor();
    assert.match(await row.innerText(), /18\s*بيضة/);
    const after = await state();
    const saved = after.events.find(row => row.ref === event.ref);
    assert.deepEqual([saved.eggItem, saved.eggUom, saved.pack, saved.qty], [item.code, 'عبوة صغيرة', '6', '3']);
    assert.equal(saved.stockQty, '18');
    assert.equal(after.invoices.find(row => row.ref === event.ref).total, 900);
    assert.equal(after.report.eggQty, 162);
    assert.equal(after.report.flocks[0].sold, 18);
    assert.equal(after.inventory.find(row => row.code === item.code).qty, 300000);
    assert(!after.materialMoves.some(row => row.ref === event.ref));

    await page.goto(origin + '/accounts/sales-invoices?desk=professional', { waitUntil: 'domcontentloaded' });
    await page.locator('[data-sales-ref="' + event.ref + '"] [data-action=acc-sales-open]').first().click();
    await page.locator('#dialog [data-action=acc-lines-copy]').first().click();
    const copy = page.locator('#acc-lines-sale');
    assert.equal(await copy.locator('[name=item_1]').inputValue(), item.code);
    assert.equal(await copy.locator('[name=flock_1]').inputValue(), 'F1');
    assert.equal(await copy.locator('[name=uom_1]').inputValue(), 'عبوة صغيرة');
    assert.match(await copy.locator('[data-stock]').innerText(), /18\s*بيضة/);
    await copy.locator('[name=uom_1]').selectOption('طبق');
    assert.equal(await copy.locator('[name=price_1]').inputValue(), '12');
    assert.match(await copy.locator('[data-stock]').innerText(), /72\s*بيضة/);
  });
