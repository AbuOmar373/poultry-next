import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('الشجرة المحاسبية تجمع الأرصدة وتفتح أستاذ المجموعة وتحفظ تغييرات الحساب الفرعي',
  'chart-browser', async ({ page, origin, post, submit }) => {
    const address = origin + '/accounts/chart-of-accounts?desk=professional&mode=demo&month=2025-02';
    const tree = page.locator('.acc-coa');
    const row = code => tree.locator('[data-coa-code="' + code + '"] > .coa-row');
    const action = name => page.locator('[data-action="' + name + '"]');
    const tools = tree.locator('.coa-tools:visible');
    const tool = name => tools.locator('[data-action="' + name + '"]');
    const field = name => page.locator('#dialog[open] [name="' + name + '"]');
    const expand = async () => {
      if (!await row('16011').isVisible()) await action('acc-coa-expand').click();
      await row('16011').waitFor();
    };
    const select = async code => {
      await expand();
      if (!await tree.locator('[data-coa-code="' + code + '"] > .coa-tools').isVisible())
        await row(code).locator('[data-action=acc-coa-select]').click();
      await tools.waitFor();
    };
    const layout = async () => {
      // A refresh can replace the chart between locator resolution and evaluation.
      // Read the live node and its style in the same browser task.
      const direction = await page.waitForFunction(() => {
        const chart = document.querySelector('.acc-coa');
        return chart && getComputedStyle(chart).direction;
      });
      assert.equal(await direction.jsonValue(), 'rtl');
      await direction.dispose();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.doesNotMatch(await tree.innerText(), /NaN|undefined|Infinity/);
    };
    const save = async id => {
      const before = await tree.elementHandle();
      const body = await submit(page.locator('#' + id), 'master');
      assert.equal(body.kind, 'account');
      // Wait for the server's refreshed chart, not just the closed dialog.
      await page.waitForFunction(el => !el.isConnected, before);
      await before.dispose();
      await expand();
    };

    await post('settings?mode=demo', { start: '2024-12-01', name: 'مزرعة بيّاض' });
    for (const value of [
      { code: '160', name: 'الودائع', isGroup: true },
      { code: '1601', name: 'ودائع قصيرة الأجل', parent: '160', isGroup: true },
      { code: '16011', name: 'وديعة الفرع', parent: '1601' },
    ]) await post('master?mode=demo', { kind: 'account', value: { group: 'asset', ...value } });
    // The old year's entry contributes only to the opening balance. The
    // unrelated entry must never appear in the group's general ledger.
    for (const [ref, date, account, amount] of [
      ['PREV', '2024-12-22', '16011', '10'],
      ['CURRENT', '2025-01-12', '16011', '90.01'],
      ['OUTSIDE', '2025-02-03', '111', '30.02'],
    ]) await post('event?mode=demo', { event: { type: 'journal', ref, date, note: 'تمويل',
      lines: [{ account, debit: amount }, { account: '301', credit: amount }] } });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(address, { waitUntil: 'domcontentloaded' });
    await tree.waitFor();
    assert.equal(await page.locator('.sidebar .professional-nav [aria-current=page]').innerText(), 'الشجرة المحاسبية');
    await expand();
    await layout();
    for (const code of ['160', '1601', '16011']) {
      assert.match(await row(code).innerText(), /100\.01/);
      assert.match(await row(code).innerText(), /مدين/);
    }
    assert.match(await row('301').innerText(), /دائن/);
    await action('acc-coa-collapse').click();
    await row('16011').waitFor({ state: 'hidden' });
    await action('acc-coa-list').click();
    await row('16011').waitFor();
    await action('acc-coa-list').click();
    if (await row('16011').isVisible()) await action('acc-coa-collapse').click();
    await page.locator('#coa-search').fill('وديعة الفرع');
    for (const code of ['160', '1601', '16011']) await row(code).waitFor();
    assert(await row('111').isHidden());
    await page.locator('#coa-search').clear();

    await select('160');
    assert.equal(await tool('acc-coa-convert').count(), 0);
    await tool('acc-account').click();
    assert.equal(await field('parentCode').inputValue(), '160');
    await field('code').fill('1602');
    await field('name').fill('وديعة مؤقتة');
    await field('kind').selectOption('ledger');
    await save('acc-account');
    assert.match(await row('1602').innerText(), /وديعة مؤقتة/);
    await select('1602');
    await tool('acc-coa-move').click();
    await field('parentCode').selectOption('1601');
    await save('acc-coa-move');
    await select('1602');
    await tool('acc-coa-edit').click();
    assert.equal(await field('parentCode').inputValue(),'1601');
    await page.locator('#dialog [data-action=close-dialog]').first().click();
    for (const isGroup of [true, false]) {
      await select('1602');
      await tool('acc-coa-convert').click();
      await save('acc-coa-convert');
      await select('1602');
      assert.equal(await tool('acc-account').count(), Number(isGroup));
    }
    await tool('acc-coa-delete').click();
    await save('acc-coa-delete');
    assert.equal(await row('1602').count(), 0);

    await select('1601');
    await tool('acc-coa-edit').click();
    assert.equal(await field('kind').inputValue(),'group');
    assert(await field('kind').isDisabled());
    assert.equal(await field('parentCode').locator('option[value="1601"]').count(),0);
    await page.locator('#dialog [data-action=close-dialog]').first().click();

    // Create through Add account. The wallet must be a genuine FX account
    // under FX1 with its own ledger rather than a second base-currency leaf.
    await action('acc-coa-collapse').click();
    await tree.locator('.page-head [data-action=acc-account]').click();
    await field('name').fill('صندوق الكويت');
    await field('code').fill('KWT1');
    await field('currency').selectOption('KWD');
    assert.equal(await field('precision').inputValue(),'3');
    assert(await field('kind').isHidden());
    const wallet = await submit(page.locator('#acc-account'),'event');
    assert.equal(wallet.event.type,'fx_account');
    await row('fx:KWT1').waitFor();
    assert.match(await row('fx:KWT1').innerText(),/0\.000 KWD/);
    assert.equal(await row('KWT1').count(),0);

    // Renumber the posted leaf, reload, and check both the new badge and
    // the old posting's inclusion under the original branch.
    await select('16011');
    await tool('acc-coa-rename').click();
    await field('code').fill('16019');
    await field('name').fill('وديعة المزرعة');
    await save('acc-coa-rename');
    await select('16011');
    await tool('acc-coa-edit').click();
    assert.equal(await field('code').inputValue(), '16019');
    await field('frozen').check();
    await save('acc-account');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await tree.waitFor();
    await expand();
    const renamed = await row('16011').innerText();
    for (const value of ['16019', 'وديعة المزرعة', '100.01']) assert(renamed.includes(value), renamed);
    const exportButton = action('acc-export');
    if (!await exportButton.isVisible())
      await exportButton.locator('xpath=ancestor::details[1]').locator('summary').first().click();
    const [file] = await Promise.all([page.waitForEvent('download'), exportButton.click()]);
    const csv = await readFile(await file.path(), 'utf8');
    assert.match(csv, /وديعة المزرعة/);
    assert.match(csv, /16019/);
    assert.doesNotMatch(csv, /وديعة مؤقتة/);

    await page.setViewportSize({ width: 375, height: 812 });
    await select('160');
    await layout();
    await tools.locator('a[href^="/accounts/general-ledger"]').click();
    await page.locator('[data-action=detail][data-value=CURRENT]').first().waitFor();
    const params = new URL(page.url()).searchParams;
    for (const [key, value] of Object.entries({ desk: 'professional', account: '160', from: '2025-01', month: '2025-02' }))
      assert.equal(params.get(key), value, key);
    assert.equal(await page.locator('[data-acc-filter=account]').inputValue(), '160');
    for (const ref of ['PREV', 'OUTSIDE'])
      assert.equal(await page.locator('[data-action=detail][data-value=' + ref + ']').count(), 0);
    assert.match(await page.locator('.accounting tbody').innerText(), /10\.00/);

    await page.goBack();
    await tree.waitFor();
    await expand();
    await row('16011').locator('.coa-balance').waitFor();
    await post('accounting/professional?mode=demo', {
      kind: 'policy', code: 'policy', version: 0, values: { showBalances: false },
    });
    await action('acc-coa-refresh').click();
    await tree.locator('.coa-balance:visible').first().waitFor({ state: 'hidden' });
    await expand();
    assert.doesNotMatch(await row('16011').innerText(), /100\.01/);
    await layout();
  });
