import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تعبئة البيع في بطاقة الصنف تتبع وحداته وتحفظ مقاسات الطبق والكرتون وتزيلها',
  'item-sale-packaging', async ({ page, origin, post }) => {
    const form = page.locator('#item-form');
    const field = name => form.locator('[name=' + name + ']');
    const configure = field('enableSalePackaging');
    const summary = form.locator('[data-packaging-summary]');
    const save = async () => {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/master'),
        form.locator('.item-heading button[type=submit]').click(),
      ]);
      assert(response.ok(), await response.text());
      const saved = await response.json();
      await page.locator('#item-form[data-modified="' + saved.modified + '"] #item-panel-uom').waitFor();
      const { value } = response.request().postDataJSON();
      for (const key of ['enableSalePackaging', 'trayUnit', 'trayItem', 'cartonUnit', 'cartonItem'])
        assert(!Object.hasOwn(value, key));
      assert.deepEqual(saved.salePackaging, value.salePackaging ?? undefined);
      return value.salePackaging;
    };

    await post('master', { kind: 'item', value: { code: 'BOX', group: 'packing', unit: 'كرتون' } });
    await post('master', { kind: 'item', value: { code: 'OLD', group: 'packing', unit: 'طبق', disabled: true } });
    await page.goto(origin + '/items?new=1', { waitUntil: 'domcontentloaded' });
    await field('code').fill('PACK-EGGS');
    await field('group').selectOption('other');
    await field('unit').fill('حبة');
    await field('linkedToFlock').check();
    await form.locator('#item-tab-uom').click();
    await form.locator('[data-action=item-unit-preset][data-value=eggs]').click();
    assert(await form.locator('[data-egg-packaging]').isVisible());
    assert(await field('trayUnit').isHidden());
    await configure.check();
    assert.equal(await field('trayItem').locator('option:is([value=BOX],[value=OLD],[value=F01])').count(), 0);
    assert.equal(await field('cartonItem').locator('option[value=P01]').count(), 0);
    const setup = { trayUnit: 'طبق', trayItem: 'P01', cartonUnit: 'كرتون', cartonItem: 'BOX' };
    for (const [key, choice] of Object.entries(setup)) await field(key).selectOption(choice);
    assert.match(await summary.innerText(), /12/);
    await field('factor').last().fill('359');
    assert(await field('cartonUnit').evaluate(el => el.validity.customError));
    await field('factor').last().fill('240');
    assert.match(await summary.innerText(), /8/);
    assert.deepEqual(await save(), setup);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await configure.waitFor();
    assert(await configure.isChecked());
    for (const [key, choice] of Object.entries(setup)) assert.equal(await field(key).inputValue(), choice);
    await field('factor').first().fill('20');
    await page.locator('#language').selectOption('en');
    await page.locator('html[dir=ltr] #item-panel-uom').waitFor();
    assert.match(await summary.innerText(), /12 trays/);
    assert.equal(await field('cartonItem').inputValue(), 'BOX');
    await page.locator('#language').selectOption('ar');
    await page.locator('html[dir=rtl] #item-panel-uom').waitFor();
    await field('cartonItem').selectOption('');
    assert(await field('cartonItem').evaluate(el => el.validity.valueMissing));
    await field('cartonUnit').selectOption('');
    assert.deepEqual(await save(), { trayUnit: 'طبق', trayItem: 'P01' });
    await configure.uncheck();
    assert(await field('trayItem').isHidden());
    assert.equal(await save(), null);
    assert(!(await configure.isChecked()));

    await post('master', { kind: 'item', value: {
      code: 'PACK-TEMPLATE', group: 'other', unit: 'طبق', hasVariants: true, uoms: [{ unit: 'كرتون', factor: '6' }],
    } });
    await page.goto(origin + '/items?new=1', { waitUntil: 'domcontentloaded' });
    await field('code').fill('PACK-VARIANT');
    await field('group').selectOption('other');
    await field('unit').fill('طبق');
    await field('variantOf').selectOption('PACK-TEMPLATE');
    await form.locator('#item-tab-uom').click();
    assert.equal(await field('altUnit').count(), 0);
    await configure.check();
    for (const [key, choice] of Object.entries(setup)) await field(key).selectOption(choice);
    assert.match(await summary.innerText(), /6/);
    assert.deepEqual(await save(), setup);

    // An item-specific translation can differ from every alias of its stock unit.
    const { rows } = await (await page.request.get(origin + '/api/translations')).json();
    const { kind, key, version } = rows.find(row =>
      row.kind === 'item' && row.key === 'PACK-VARIANT' && row.field === 'unit');
    await post('translations', { kind, key, version, field: 'unit', values: { en: 'Family tray' } });
    await page.locator('#language').selectOption('en');
    await page.locator('html[dir=ltr] #item-panel-uom').waitFor();
    assert.equal(await field('trayUnit').locator('option:checked').innerText(), 'Family tray');
    assert.match(await summary.innerText(), /6 trays/);
  });
