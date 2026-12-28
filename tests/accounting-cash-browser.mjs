import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

async function cashFlow({ page, origin }) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + '/accounts/cash-flow?desk=professional&mode=demo&month=2025-02',
    { waitUntil: 'domcontentloaded' });
  const report = page.locator('.cf-report');
  const form = report.locator('#acc-profit-filters');
  const field = name => form.locator('[name="' + name + '"]');
  const flag = value => form.locator('[name=plFlags][value="' + value + '"]');
  const row = code => report.locator('.cf-table tr[data-pl-code="' + code + '"]');
  const options = () => form.locator('details.tb-options:not([open]) > summary').click();
  const apply = async () => {
    const old = await form.elementHandle();
    await form.locator('button[type=submit]').click();
    await page.waitForFunction(node => !node.isConnected, old);
    await old.dispose();
    await row('net').waitFor();
  };
  const check = async expected => {
    for (const [code, values] of Object.entries(expected)) {
      const cells = await row(code).locator(':scope > :is(td,th)').allInnerTexts();
      assert.deepEqual(cells.slice(1).map(text => Number.parseFloat(text.replace(/[\s\u200e\u200f,]/g, ''))), values, code);
    }
  };
  await row('net').waitFor();
  return { report, form, field, flag, row, options, apply, check };
}

itemBrowserTest('تفصل التدفقات بين الربح والتحصيل والتمويل والاستثمار وتربط حركة الدائنين بفترة الأستاذ',
  'cash-periods', async fixture => {
    const { page, post } = fixture;
    const start = '2025-01-01';
    await post('settings?mode=demo', { start, name: 'مزرعة بيّاض' });
    await post('master?mode=demo', { kind: 'account', value: { code: '119', group: 'asset', cash: true, name: 'البنك' } });
    const item = { item: 'F01', location: 'MAIN' };
    for (const event of [
      { type: 'open_cash', ref: 'OPEN', date: start, amount: '100', cashAccount: '111' },
      { type: 'capital', ref: 'FUND', date: '2025-01-02', amount: '200', cashAccount: '111' },
      { type: 'asset', ref: 'LAND', date: '2025-01-05', category: 'land', code: 'L1', name: 'أرض',
        barn: 'H01', party: 'مالك', amount: '60', residual: '60', lifeMonths: '0', readyNow: 'yes' },
      { ...item, type: 'purchase', ref: 'FEED', date: '2025-01-08', price: '10', qty: '2', party: 'مورد' },
      { type: 'journal', ref: 'MOVE', date: '2025-01-25', note: 'تحويل داخلي',
        lines: [{ account: '111', credit: '40' }, { account: '119', debit: '40' }] },
      { type: 'pay', ref: 'PAY', invoice: 'LAND', date: '2025-02-03', amount: '60', cashAccount: '111' },
      { ...item, type: 'sale', ref: 'SALE', date: '2025-02-07', price: '25', qty: '1', product: 'item', party: 'عميل' },
      { type: 'receive', ref: 'PART', invoice: 'SALE', date: '2025-02-20', amount: '15', cashAccount: '119' },
      { type: 'receive', ref: 'LATE', invoice: 'SALE', date: '2025-02-21', amount: '10', cashAccount: '119' },
    ]) await post('event?mode=demo', { event });

    const { report, field, flag, row, options, apply, check } = await cashFlow(fixture);
    assert.equal(await flag('accumulate').isChecked(), false);
    assert.equal(await flag('balances').isChecked(), false);
    assert.equal(await row('opening').count(), 0);
    assert.equal(await row('closing').count(), 0);
    await check({ net: [165] });
    await field('plBasis').selectOption('range');
    await field('plFrom').fill(start);
    await field('plTo').fill('2025-02-20');
    await field('plFreq').selectOption('monthly');
    await options();
    await flag('balances').check();
    await apply();
    // The land was acquired on credit in January. Neither that purchase nor
    // the bank transfer changes cash until the supplier is paid in February.
    await check({
      result: [0, 15, 15], payable: [80, -60, 20], receivable: [0, -10, -10], stock: [-20, 10, -10],
      operating: [60, -45, 15], investing: [-60, 0, -60], financing: [200, 0, 200],
      opening: [100, 300, 100], net: [200, -45, 155], closing: [300, 255, 255],
    });
    assert(await report.locator('.pl-chart[data-pl-chart=bar]').isVisible());
    const balance = report.locator('.pl-statements a[href*="/accounts/balance-sheet"]');
    assert.equal(new URL(await balance.getAttribute('href'), page.url()).searchParams.get('plTo'), '2025-02-20');
    await options();
    await flag('accumulate').check();
    await apply();
    await check({ opening: [100, 100], operating: [60, 15], net: [200, 155], closing: [300, 255] });
    await options();
    await flag('accumulate').uncheck();
    await apply();
    await row('payable').locator('td').nth(2).locator('a.acc-link').click();
    const ledger = page.locator('.gl-report');
    await ledger.waitFor();
    const params = new URL(page.url()).searchParams;
    for (const [key, value] of Object.entries({
      desk: 'professional', mode: 'demo', glFrom: '2025-02-01', glTo: '2025-02-20',
    })) assert.equal(params.get(key), value, key);
    // The payment row also links to LAND in its against-voucher column.
    // Only the reference column identifies an entry in this period.
    const entry = ref => ledger.locator('tbody td:nth-child(2) [data-action=detail][data-value="' + ref + '"]');
    await entry('PAY').first().waitFor();
    assert.equal(await ledger.locator('tbody [data-action=detail][data-value="LAND"]').count(),1);
    for (const ref of ['FUND', 'LAND', 'FEED', 'MOVE', 'SALE', 'PART', 'LATE']) assert.equal(await entry(ref).count(), 0,ref);
  });

itemBrowserTest('يبدأ تراكم التدفقات من كل سنة ولكل مركز مستقلًا ويحافظ على المجاميع في التصدير والطباعة',
  'cash-groups', async fixture => {
    const { page, post } = fixture;
    const start = '2024-11-01';
    await post('settings?mode=demo', { start, name: 'مزرعة بيّاض' });
    const add = event => post('event?mode=demo', { event });
    for (const ref of ['A1', 'B2'])
      await add({ type: 'cost_center', ref, name: 'مركز ' + ref, date: start });
    for (const [ref, date, center, debit, credit, amount] of [
      ['NOV', '2024-11-14', 'A1', '111', '406', '10'],
      ['DEC', '2024-12-20', 'A1', '111', '406', '20'],
      ['JAN-A', '2025-01-10', 'A1', '111', '406', '60'],
      ['JAN-B', '2025-01-11', 'B2', '111', '406', '80'],
      ['FEB-A', '2025-02-07', 'A1', '519', '111', '5'],
      ['FEB-B', '2025-02-12', 'B2', '519', '111', '13'],
    ]) await add({ type: 'journal', ref, date, center, note: 'حركة', lines: [
      { account: debit, debit: amount }, { account: credit, credit: amount },
    ] });
    await add({ type: 'statement_template', date: start, ref: 'ST', name: 'حسابات مختارة', accounts: ['111', '406'] });
    const { report, form, field, flag, row, options, apply, check } = await cashFlow(fixture);
    await field('plStart').selectOption('2024-01');
    await field('plFreq').selectOption('monthly');
    await options();
    await flag('balances').check();
    await flag('accumulate').check();
    await apply();
    await check({ opening: [0, 0, 30, 30], net: [10, 30, 140, 122], closing: [10, 30, 170, 152] });
    await options();
    await field('plGroup').selectOption('center');
    assert(await flag('balances').isHidden());
    await apply();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await row('net').waitFor();
    assert.equal(await field('plGroup').inputValue(), 'center');
    assert(await flag('accumulate').isChecked());
    assert.equal(await row('closing').count(), 0);
    await check({ net: [10, 30, 60, 55, 0, 0, 80, 67, 152] });
    const button = page.locator('.acc-detail [data-action=acc-export]');
    if (!await button.isVisible())
      await button.locator('xpath=ancestor::details[not(@open)][1]').locator('summary').first().click();
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
    assert.match(file.suggestedFilename(), /cash-flow.*\.csv$/);
    const csv = await readFile(await file.path(), 'utf8');
    for (const value of ['A1', 'B2', 'SAR', '55', '67', '152']) assert(csv.includes(value), value);
    const pdf = await page.pdf({ preferCSSPageSize: true });
    assert(pdf.length > 2000);
    assert.equal(await report.locator('.pl-sheet').count(), 0);
    await page.setViewportSize({ width: 375, height: 812 });
    assert.equal(await report.evaluate(el => getComputedStyle(el).direction), 'rtl');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.doesNotMatch(await report.innerText(), /NaN|undefined|Infinity/);
    await options();
    await field('plTemplate').selectOption('ST');
    assert(await field('plGroup').isHidden());
    assert(await flag('accumulate').isHidden());
    await flag('details').check();
    await apply();
    assert.equal(await field('plTemplate').inputValue(), 'ST');
    assert(await flag('details').isChecked());
    await form.locator('[data-action=acc-pl-reset]').click();
    await page.waitForURL(url => !url.searchParams.has('plTemplate'));
    await row('net').waitFor();
    await options();
    await field('plTemplate').selectOption('IFRS');
    await apply();
    await check({ CF_OP100:[122], CF_FREE_CASH:[122], CF_VALIDATION:[0], CF_COVERAGE:[0] });
    await field('plView').selectOption('direct');
    assert(await field('plFreq').isHidden());
    await form.locator('button[type=submit]').click();
    await page.waitForURL(url => url.searchParams.get('plView')==='direct');
    const table=report.locator('table');
    assert.match(await table.innerText(),/مقبوضات/);
    assert.match(await table.innerText(),/152\.00/);
    await field('plView').selectOption('report');
    await apply();
    await check({net:[122]});
    await check({ net: [122] });
  });
